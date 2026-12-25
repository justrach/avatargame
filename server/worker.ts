import * as Sentry from '@sentry/cloudflare';
import { DurableObject } from 'cloudflare:workers';
import { BEATS } from '../shared/kindling.ts';
import { realmSeed, WorldGen } from '../shared/world.ts';
import { Cloud, sqlLedger, type CloudEnv } from './cloud.ts';
import { Kindling, type Guest } from './kindling.ts';
import { Sim, type Session } from './sim.ts';
import type { GuildRec, PlayerRec, Store } from './store.ts';

interface Env extends CloudEnv {
  REALM: DurableObjectNamespace<RealmBase>;
  KINDLING: DurableObjectNamespace<KindlingRoomBase>;
  /** Comma-separated site origins allowed to connect. Empty allows any. */
  ALLOWED_ORIGINS?: string;
  /** Optional Sentry DSN. Leave unset to disable error reporting. */
  SENTRY_DSN?: string;
  /** Optional Sentry environment override. Defaults to production when ALLOWED_ORIGINS is set. */
  SENTRY_ENVIRONMENT?: string;
  /** Optional explicit release name for Sentry source maps; falls back to CF_VERSION_METADATA.id. */
  SENTRY_RELEASE?: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

const sentryOptions = (env: Env): Sentry.CloudflareOptions => {
  const environment = env.SENTRY_ENVIRONMENT?.trim() || (env.ALLOWED_ORIGINS?.trim() ? 'production' : 'development');
  return {
    dsn: env.SENTRY_DSN?.trim() || undefined,
    enabled: Boolean(env.SENTRY_DSN?.trim()),
    environment,
    release: env.SENTRY_RELEASE?.trim() || env.CF_VERSION_METADATA?.id,
    tracesSampleRate: environment === 'development' ? 1.0 : 0.1,
    rpcTracePropagationBindings: [],
  };
};

const TICK_MS = 1000 / 30;
const SAVE_EVERY = 30;
// Movement arrives 30 times a second, and after a network stall a few seconds of it arrive
// at once, so the allowance refills steadily and holds a deep reserve.
const MSGS_PER_SEC = 80;
const MSG_BURST = 400;
// The map is played with taps, not a stream of movement, and steps ten times a second.
const MAP_STEP_MS = 1000 / BEATS;
const MAP_PER_SEC = 12;
const MAP_BURST = 60;
const MAP_LINGER_MS = 40000;
/** A socket that has said nothing for this long is gone, even if nobody told us. Clients ping every second. */
const SILENT_MS = 20000;

function clientIp(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf.toLowerCase();
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return fwd ? fwd.toLowerCase() : '';
}

class SqlStore implements Store {
  private sql: SqlStorage;
  constructor(sql: SqlStorage) {
    this.sql = sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS players (
        pid TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        gid TEXT NOT NULL DEFAULT '', kills INTEGER NOT NULL DEFAULT 0, lvl INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS players_gid ON players (gid);
      CREATE TABLE IF NOT EXISTS guilds (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS beacons (key TEXT PRIMARY KEY, gid TEXT NOT NULL);
    `);
  }
  // gid lives in its own column so an offline member can be removed without rewriting data.
  private rec = (r: Record<string, SqlStorageValue>): PlayerRec => ({ ...JSON.parse(r.data as string), gid: r.gid as string });

  byToken(hash: string) {
    const [r] = this.sql.exec('SELECT gid, data FROM players WHERE token = ?', hash).toArray();
    return r ? this.rec(r) : null;
  }
  create(p: PlayerRec, hash: string) {
    this.sql.exec('INSERT INTO players (pid, token, name, gid, kills, lvl, data) VALUES (?, ?, ?, ?, ?, ?, ?)', p.pid, hash, p.name, p.gid, p.kills, p.lvl, JSON.stringify(p));
  }
  save(p: PlayerRec) {
    this.sql.exec('UPDATE players SET gid = ?, kills = ?, lvl = ?, data = ? WHERE pid = ?', p.gid, p.kills, p.lvl, JSON.stringify(p), p.pid);
  }
  nameTaken(name: string) {
    return this.sql.exec('SELECT 1 FROM players WHERE name = ?', name).toArray().length > 0;
  }
  members(gid: string) {
    return this.sql.exec('SELECT gid, data FROM players WHERE gid = ?', gid).toArray().map(this.rec);
  }
  setGuild(pid: string, gid: string) {
    this.sql.exec('UPDATE players SET gid = ? WHERE pid = ?', gid, pid);
  }
  top(n: number) {
    return this.sql.exec('SELECT gid, data FROM players ORDER BY kills DESC, lvl DESC LIMIT ?', n).toArray().map(this.rec);
  }
  guilds() {
    return this.sql.exec('SELECT data FROM guilds').toArray().map((r) => JSON.parse(r.data as string) as GuildRec);
  }
  saveGuild(g: GuildRec) {
    this.sql.exec('INSERT OR REPLACE INTO guilds (id, data) VALUES (?, ?)', g.id, JSON.stringify(g));
  }
  dropGuild(id: string) {
    this.sql.exec('DELETE FROM guilds WHERE id = ?', id);
  }
  beacons() {
    return this.sql.exec('SELECT key, gid FROM beacons').toArray() as { key: string; gid: string }[];
  }
  saveBeacon(key: string, gid: string) {
    if (gid) this.sql.exec('INSERT OR REPLACE INTO beacons (key, gid) VALUES (?, ?)', key, gid);
    else this.sql.exec('DELETE FROM beacons WHERE key = ?', key);
  }
  rekey(pid: string, hash: string) {
    this.sql.exec('UPDATE players SET token = ? WHERE pid = ?', hash, pid);
  }
}

/** One Durable Object per realm: a single live world everyone in it shares. */
class RealmBase extends DurableObject<Env> {
  private sim: Sim | null = null;
  private store: SqlStore;
  private cloud: Cloud;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last = 0;
  private due = 0;
  private saveIn = SAVE_EVERY;
  private lastErrAt = 0;
  private sessions = new Map<Session, { heard: number; close(): void }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SqlStore(ctx.storage.sql);
    // Signed-in players: checked with Convex on the way in, saved to it on the way out. An alarm
    // carries each save, so one still goes out after everyone has left and this object has slept.
    this.cloud = new Cloud(env, this.store, sqlLedger(ctx.storage.sql), (ms) => void ctx.storage.setAlarm(Date.now() + ms));
  }

  async alarm() {
    await this.cloud.flush();
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const realm = url.searchParams.get('realm')!;
    if (url.pathname === '/status') return Response.json({ realm, online: this.sim?.players.size ?? 0 });

    if (!this.sim) {
      const sim = new Sim(new WorldGen(realmSeed(realm), 900), this.cloud.store, realm);
      this.cloud.guildStats = (gid) => ({
        power: sim.social.guildPower(gid),
        beacons: sim.social.view(gid)?.beacons ?? 0,
        raidable: sim.social.isRaidable(gid),
      });
      sim.onFactionEvent = (kind, summary, guildTag, amount) => {
        void this.cloud.recordEvent({ realm, kind, summary, guildTag, amount });
      };
      this.sim = sim;
    }
    const sim = this.sim;
    const { 0: client, 1: server } = new WebSocketPair();
    // The runtime's default is Blob, which can only be read later. Commands are wanted now, in order.
    server.binaryType = 'arraybuffer';
    server.accept();
    const s = sim.connect({ send: (d) => server.send(d), close: (c, r) => server.close(c, r) }, clientIp(req));
    const link = { heard: Date.now(), close: () => server.close(1001, 'silent') };
    this.sessions.set(s, link);

    let allowance = MSG_BURST;
    server.addEventListener('message', (e) => {
      const now = Date.now();
      allowance = Math.min(MSG_BURST, allowance + ((now - link.heard) / 1000) * MSGS_PER_SEC) - 1;
      link.heard = now;
      if (allowance < 0) return server.close(1008, 'too many messages');
      if (typeof e.data !== 'string') return sim.binary(s, new Uint8Array(e.data));
      // A hello carrying a ticket is a signed-in player; everything else is the simulation's to read.
      if (!this.cloud.hello(sim, s, e.data, realm))
        void sim.message(s, e.data).catch((err) => {
          console.error('message failed', err);
          Sentry.logger.error('realm message failed', { area: 'realm-message', realm });
          Sentry.captureException(err, { tags: { area: 'realm-message', realm } });
        });
    });
    const gone = () => {
      if (!this.sessions.delete(s)) return;
      sim.disconnect(s);
      if (!this.sessions.size) this.sleep();
    };
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    this.wake();
    return new Response(null, { status: 101, webSocket: client });
  }

  private wake() {
    if (this.timer) return;
    this.last = this.due = Date.now();
    this.schedule();
  }

  /**
   * Timers only count whole milliseconds, so a repeating 33.3 ms timer runs slow and
   * the world with it. Aim each tick at its own moment on the clock instead.
   */
  private schedule() {
    const now = Date.now();
    this.due += TICK_MS;
    // After a long pause, start again from here rather than firing a burst to make up.
    if (this.due < now - 100) this.due = now + TICK_MS;
    this.timer = setTimeout(() => {
      this.loop();
      if (this.timer) this.schedule();
    }, Math.max(0, this.due - now));
  }

  /** Nobody is here: save, stop the clock, and let Cloudflare evict (and stop billing) us. */
  private sleep() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.sim?.saveAll();
    this.sim = null;
  }

  private loop() {
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (dt <= 0 || !this.sim) return;
    try {
      this.sim.tick(dt);
      this.saveIn -= dt;
      if (this.saveIn <= 0) {
        this.saveIn = SAVE_EVERY;
        this.sim.saveAll();
        for (const link of this.sessions.values()) if (now - link.heard > SILENT_MS) link.close();
      }
    } catch (err) {
      console.error('tick failed', err);
      if (now - this.lastErrAt > 10_000) {
        this.lastErrAt = now;
        Sentry.logger.error('realm tick failed', { area: 'realm-tick' });
        Sentry.captureException(err, { tags: { area: 'realm-tick' } });
      }
    }
  }
}

/** One Durable Object per map room: rounds of the Kindling, one after another, while anyone is there. Nothing is kept. */
class KindlingRoomBase extends DurableObject<Env> {
  private room: Kindling | null = null;
  private links = new Map<Guest, { heard: number; close(): void }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = 0;
  private empty = 0;
  private lastErrAt = 0;

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/kindling/status') return Response.json({ online: this.links.size });
    // Rounds start from the clock, so a room that has slept does not replay the same maps.
    const room = (this.room ??= new Kindling(url.searchParams.get('realm')!, Math.floor(Date.now() / 1000)));
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    const g = room.connect({ send: (d) => server.send(d), close: (c, r) => server.close(c, r) }, clientIp(req));
    const link = { heard: Date.now(), close: () => server.close(1001, 'silent') };
    this.links.set(g, link);
    let allowance = MAP_BURST;
    server.addEventListener('message', (e) => {
      const now = Date.now();
      allowance = Math.min(MAP_BURST, allowance + ((now - link.heard) / 1000) * MAP_PER_SEC) - 1;
      link.heard = now;
      if (allowance < 0) return server.close(1008, 'too many messages');
      if (typeof e.data !== 'string' || e.data.length > 400) return;
      try {
        room.message(g, e.data);
      } catch (err) {
        console.error('map message failed', err);
        Sentry.logger.error('kindling message failed', { area: 'kindling-message' });
        Sentry.captureException(err, { tags: { area: 'kindling-message' } });
      }
    });
    const gone = () => {
      if (!this.links.delete(g)) return;
      room.disconnect(g);
      this.empty = Date.now();
    };
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    if (!this.timer) {
      this.due = Date.now();
      this.schedule();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Aims each step at its own moment, like Realm.schedule. */
  private schedule() {
    const now = Date.now();
    this.due += MAP_STEP_MS;
    if (this.due < now - 500) this.due = now + MAP_STEP_MS;
    this.timer = setTimeout(() => {
      this.loop();
      if (this.timer) this.schedule();
    }, Math.max(0, this.due - now));
  }

  private loop() {
    const now = Date.now();
    // Play on for a moment after the last person drops, in case they are on their way back.
    if (!this.links.size && now - this.empty > MAP_LINGER_MS) {
      this.timer = null;
      this.room = null;
      return;
    }
    try {
      this.room!.step();
    } catch (err) {
      console.error('map step failed', err);
      if (now - this.lastErrAt > 10_000) {
        this.lastErrAt = now;
        Sentry.logger.error('kindling step failed', { area: 'kindling-step' });
        Sentry.captureException(err, { tags: { area: 'kindling-step' } });
      }
    }
    for (const link of this.links.values()) if (now - link.heard > SILENT_MS) link.close();
  }
}

export const Realm = Sentry.instrumentDurableObjectWithSentry(sentryOptions, RealmBase);
export const KindlingRoom = Sentry.instrumentDurableObjectWithSentry(sentryOptions, KindlingRoomBase);

const cors = { 'Access-Control-Allow-Origin': '*' };

export default Sentry.withSentry(sentryOptions, {
  async fetch(req, env) {
    const url = new URL(req.url);
    const map = url.pathname.startsWith('/kindling');
    if (!['/ws', '/status', '/kindling', '/kindling/status'].includes(url.pathname)) return new Response('Wickwild world server is up.\n', { headers: cors });

    const realm = url.searchParams.get('realm') ?? 'main';
    if (!/^[a-z0-9-]{1,24}$/.test(realm)) return new Response('Bad realm name', { status: 400, headers: cors });
    url.searchParams.set('realm', realm);
    const stub = map ? env.KINDLING.get(env.KINDLING.idFromName(realm)) : env.REALM.get(env.REALM.idFromName(realm));

    if (url.pathname.endsWith('/status')) {
      const r = await stub.fetch(url.toString());
      return new Response(r.body, { headers: { ...cors, 'content-type': 'application/json' } });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (allowed.length && !allowed.includes(req.headers.get('Origin') ?? '')) return new Response('Origin not allowed', { status: 403 });
    return stub.fetch(new Request(url.toString(), req));
  },
} satisfies ExportedHandler<Env>);

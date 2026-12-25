import { MIN_SECRET, SAVE_BATCH, type CloudCharacter, type CloudGuild, type FactionEventRequest, type JoinReply, type SaveItem, type SaveRequest } from '../shared/account.ts';
import { MAX_LEVEL } from '../shared/moves.ts';
import { CLOAKS, HATS, PROTOCOL } from '../shared/protocol.ts';
import type { Session, Sim } from './sim.ts';
import type { PlayerRec, Store } from './store.ts';

// Accounts for the world server.
//
// A guest proves who they are with a key their browser holds. A signed-in player proves
// it with a ticket from Convex, which this file checks by asking Convex. The simulation
// never sees the difference: an account's character sits in the same store as everyone
// else's, filed under `acct:<user id>` where a guest has the hash of their key. No hash
// can ever look like that, so nothing a browser sends can reach an account's character
// except a ticket.
//
// Convex is the copy of record. The local row is the working copy: it is replaced on
// join when Convex has a newer one (another world server, or this one after losing its
// storage), and sent back after every save until Convex confirms it.

export interface CloudEnv {
  /** The Convex deployment's HTTP address, the one ending in .convex.site. */
  CONVEX_SITE_URL?: string;
  /** Shared with Convex. On Cloudflare: `wrangler secret put WORLD_SECRET`. */
  WORLD_SECRET?: string;
}

/** Which stored characters belong to accounts, and which of those Convex has not confirmed yet. Survives restarts. */
export interface Ledger {
  get(pid: string): { uid: string; realm: string; rev: number } | null;
  set(pid: string, uid: string, realm: string, rev: number, dirty: boolean): void;
  /** Convex has this revision. A no-op if the character changed again while it was on its way. */
  sent(pid: string, rev: number): void;
  dirty(limit: number): { pid: string; uid: string; realm: string; rev: number }[];
}

export class MemoryLedger implements Ledger {
  private rows = new Map<string, { uid: string; realm: string; rev: number; dirty: boolean }>();
  get(pid: string) {
    return this.rows.get(pid) ?? null;
  }
  set(pid: string, uid: string, realm: string, rev: number, dirty: boolean) {
    this.rows.set(pid, { uid, realm, rev, dirty });
  }
  sent(pid: string, rev: number) {
    const r = this.rows.get(pid);
    if (r && r.rev === rev) r.dirty = false;
  }
  dirty(limit: number) {
    return [...this.rows].filter(([, r]) => r.dirty).slice(0, limit).map(([pid, r]) => ({ pid, uid: r.uid, realm: r.realm, rev: r.rev }));
  }
}

/** The part of a Durable Object's SQLite that the ledger needs. */
interface Sql {
  exec(query: string, ...bindings: any[]): { toArray(): Record<string, unknown>[] };
}

export function sqlLedger(sql: Sql): Ledger {
  sql.exec(`CREATE TABLE IF NOT EXISTS cloud_accounts (
    pid TEXT PRIMARY KEY, uid TEXT NOT NULL, realm TEXT NOT NULL, rev INTEGER NOT NULL, dirty INTEGER NOT NULL
  )`);
  return {
    get(pid) {
      const [r] = sql.exec('SELECT uid, realm, rev FROM cloud_accounts WHERE pid = ?', pid).toArray();
      return r ? { uid: r.uid as string, realm: r.realm as string, rev: r.rev as number } : null;
    },
    set(pid, uid, realm, rev, dirty) {
      sql.exec('INSERT OR REPLACE INTO cloud_accounts (pid, uid, realm, rev, dirty) VALUES (?, ?, ?, ?, ?)', pid, uid, realm, rev, dirty ? 1 : 0);
    },
    sent(pid, rev) {
      sql.exec('UPDATE cloud_accounts SET dirty = 0 WHERE pid = ? AND rev = ?', pid, rev);
    },
    dirty(limit) {
      return sql.exec('SELECT pid, uid, realm, rev FROM cloud_accounts WHERE dirty = 1 LIMIT ?', limit).toArray() as { pid: string; uid: string; realm: string; rev: number }[];
    },
  };
}

// ------------------------------------------------------------------- mapping

const int = (n: unknown, lo: number, hi: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : lo);

/** Guild membership is not part of the character: it travels beside it, as the guild itself. */
export function toCloud(rec: PlayerRec): CloudCharacter {
  const { pid, name, look, el, att, lvl, xp, kills, deaths, wins, gid: _gid, ...rest } = rec;
  const c: CloudCharacter = { pid, name, look: { c: look.c, h: look.h }, el, att, lvl, xp, kills, deaths, wins };
  // Anything the game has added since goes along as JSON, so an older database loses nothing.
  if (Object.keys(rest).length) c.extra = JSON.stringify(rest);
  return c;
}

/** Numbers are clamped on the way in, so a damaged row cannot hand the simulation something impossible. */
export function fromCloud(c: CloudCharacter): PlayerRec {
  let extra: Record<string, unknown> = {};
  try {
    const e: unknown = c.extra ? JSON.parse(c.extra) : null;
    if (e && typeof e === 'object' && !Array.isArray(e)) extra = e as Record<string, unknown>;
  } catch {
    /* unreadable extras are dropped; the known fields below still load */
  }
  const el = int(c.el, 0, 4);
  const max = Number.MAX_SAFE_INTEGER;
  const extraOut: Record<string, unknown> = { ...extra };
  if ('spoils' in extra) extraOut.spoils = int(extra.spoils, 0, max);
  if ('power' in extra) {
    const rawPower = typeof extra.power === 'number' && Number.isFinite(extra.power) ? extra.power : 10;
    extraOut.power = Math.min(10, Math.max(-10, rawPower));
  }
  // A row saved before the game gained a field loads without it, exactly as an old guest row does.
  return {
    ...extraOut,
    pid: String(c.pid), name: String(c.name),
    look: { c: int(c.look?.c, 0, CLOAKS.length - 1), h: int(c.look?.h, 0, HATS - 1) },
    el, att: int(c.att, 0, 31) | (1 << el),
    lvl: int(c.lvl, 1, MAX_LEVEL), xp: int(c.xp, 0, max), kills: int(c.kills, 0, max), deaths: int(c.deaths, 0, max), wins: int(c.wins, 0, max),
    gid: '',
  } as PlayerRec;
}

// --------------------------------------------------------------------- cloud

const KEY = 'acct:';
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
// The same hash the simulation takes of a guest key, so a key made here is found by it.
const sha256 = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));

/** Asked through a function because the simulation fills it in while we wait, which the type checker cannot see. */
const joined = (s: Session) => s.player;

export class Cloud {
  /** The store the simulation uses: the real one, with accounts handled where they differ. */
  readonly store: Store;
  /** Optional live Factions stats lookup supplied by the world server. */
  guildStats?: (gid: string) => { power: number; beacons: number; raidable: boolean } | null;
  private url: string;
  private secret: string;
  private inner: Store;
  private ledger: Ledger;
  private wakeHost: (ms: number) => void;
  private send: typeof fetch;
  /** One-time keys for joins in progress: hash -> user id. Never stored, never sent to a browser. */
  private entering = new Map<string, string>();
  private busy = new WeakSet<Session>();
  private wakeAt = 0;
  private sending = false;
  private tries = 0;
  /** After Convex refuses a batch, send characters one at a time to find the one it will not take. */
  private oneByOne = false;

  /** `wake` asks the host to call flush() after that many milliseconds, even if it has gone to sleep by then. */
  constructor(env: CloudEnv, inner: Store, ledger: Ledger, wake: (ms: number) => void, send: typeof fetch = (...a) => fetch(...a)) {
    this.url = (env.CONVEX_SITE_URL ?? '').replace(/\/$/, '');
    const secret = env.WORLD_SECRET ?? '';
    this.secret = secret.length >= MIN_SECRET ? secret : '';
    this.inner = inner;
    this.ledger = ledger;
    this.wakeHost = wake;
    this.send = send;
    const mine: Partial<Store> = {
      byToken: (hash) => {
        const uid = this.entering.get(hash);
        return inner.byToken(uid ? KEY + uid : hash);
      },
      save: (rec) => {
        inner.save(rec);
        this.changed(rec.pid);
      },
      // Reaches members who are offline, such as when a guild disbands.
      setGuild: (pid, gid) => {
        inner.setGuild(pid, gid);
        this.changed(pid);
      },
    };
    // Everything else passes straight through, including methods the store gains later.
    this.store = new Proxy(inner, {
      get: (target, k) => {
        const own = mine[k as keyof Store];
        if (own) return own;
        const v = Reflect.get(target, k);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  }

  get ready() {
    return this.url !== '' && this.secret !== '';
  }

  /**
   * Takes a hello that carries a ticket and returns true. Everything else returns false
   * and goes to the simulation untouched, so guests never pass through this file.
   */
  hello(sim: Sim, s: Session, raw: string, realm: string): boolean {
    if (s.player || raw.length > 4096 || !raw.includes('"ticket"')) return false;
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return false;
    }
    // An out-of-date page is told so by the simulation, before anything is asked of Convex.
    if (m?.t !== 'hello' || typeof m.ticket !== 'string' || m.v !== PROTOCOL) return false;
    if (this.busy.has(s)) return true;
    this.busy.add(s);
    void this.enter(sim, s, m, realm)
      .catch((err) => {
        console.error('account join failed', err);
        this.refuse(s, 'Something went wrong joining with your account. Try again in a moment.');
      })
      .finally(() => this.busy.delete(s));
    return true;
  }

  private refuse(s: Session, m: string, fatal = false) {
    try {
      s.conn.send(JSON.stringify({ t: 'err', m, fatal }));
      // Closing lets a client that was reconnecting try again with a fresh ticket.
      if (!fatal) s.conn.close(4002, 'account');
    } catch {
      /* already gone */
    }
  }

  private post(path: string, body: unknown) {
    return this.send(this.url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.secret}` },
      body: JSON.stringify(body),
    });
  }

  private async enter(sim: Sim, s: Session, m: any, realm: string) {
    if (!this.ready) return this.refuse(s, 'Accounts are not set up on this world server yet. You can still play as a guest.');
    let reply: JoinReply;
    try {
      const r = await this.post('/world/join', { ticket: m.ticket, realm });
      if (r.status === 403) return this.refuse(s, 'Your sign-in could not be checked. Try again, or sign out and back in.', true);
      if (!r.ok) throw new Error(`join answered ${r.status}`);
      reply = (await r.json()) as JoinReply;
    } catch (err) {
      console.error('account check failed', err);
      return this.refuse(s, 'The account service did not answer. Try again in a moment.');
    }
    const uid = reply.userId;
    const key = KEY + uid;
    // A guest key is only looked at when this account has nothing here yet and the player asked to bring the guest along.
    const guestHash = m.claim === true && typeof m.token === 'string' && m.token.length === 48 ? await sha256(m.token) : '';
    const once = hex(crypto.getRandomValues(new Uint8Array(24)));
    const onceHash = await sha256(once);
    // Nothing below waits, so the checks and the changes they guard cannot be interleaved with another join.
    if (s.gone || s.player || s.joining) return;

    const cloud = reply.character;
    const mine = this.inner.byToken(key);
    if (cloud && (!mine || cloud.rev > (this.ledger.get(mine.pid)?.rev ?? 0))) {
      if (!this.adopt(uid, realm, cloud, mine)) return this.refuse(s, 'Your character could not be loaded here. Try another realm name.');
    } else if (!mine && guestHash) {
      const guest = this.inner.byToken(guestHash);
      if (guest) {
        this.inner.rekey(guest.pid, key);
        this.ledger.set(guest.pid, uid, realm, 1, true);
        this.wake(0);
      }
    }

    this.entering.set(onceHash, uid);
    try {
      await sim.message(s, JSON.stringify({ t: 'hello', v: m.v, name: m.name, el: m.el, look: m.look, token: once }));
    } finally {
      this.entering.delete(onceHash);
    }
    // No character before this join: the simulation has just made one, and it becomes the account's.
    const p = joined(s);
    if (p && !this.ledger.get(p.rec.pid) && !this.inner.byToken(key)) {
      this.inner.rekey(p.rec.pid, key);
      this.ledger.set(p.rec.pid, uid, realm, 1, true);
      this.wake(0);
    }
  }

  /** Put Convex's copy into the local store. Returns false only if no free name or id could be found for it. */
  private adopt(uid: string, realm: string, cloud: NonNullable<JoinReply['character']>, mine: PlayerRec | null): boolean {
    const rec = fromCloud(cloud);
    if (mine) {
      // This server's own id, name and guild for the character stay: other rows here refer to them.
      Object.assign(rec, { pid: mine.pid, name: mine.name, gid: mine.gid });
      this.inner.save(rec);
    } else {
      if (cloud.gid && this.inner.guilds().some((g) => g.id === cloud.gid)) rec.gid = cloud.gid;
      // Names are unique per world server. A guest here may have taken this one since.
      const base = rec.name;
      for (let n = 2; this.inner.nameTaken(rec.name); n++) {
        if (n > 99) return false;
        rec.name = `${base.slice(0, 13)} ${n}`;
      }
      try {
        this.inner.create(rec, KEY + uid);
      } catch {
        return false;
      }
    }
    this.ledger.set(rec.pid, uid, realm, cloud.rev, false);
    return true;
  }

  private changed(pid: string) {
    const a = this.ledger.get(pid);
    if (!a) return;
    this.ledger.set(pid, a.uid, a.realm, a.rev + 1, true);
    this.wake(0);
  }

  private wake(ms: number) {
    const at = Date.now() + ms;
    if (this.wakeAt && this.wakeAt <= at) return;
    this.wakeAt = at;
    this.wakeHost(ms);
  }

  /** Send every unconfirmed character to Convex. Called by the host when a wake comes due. */
  async flush(): Promise<void> {
    this.wakeAt = 0;
    if (this.sending || !this.ready) return;
    const rows = this.ledger.dirty(this.oneByOne ? 1 : SAVE_BATCH);
    if (!rows.length) return;
    this.sending = true;
    try {
      const guilds = new Map(this.inner.guilds().map((g) => [g.id, g]));
      const byRealm = new Map<string, { pid: string; item: SaveItem }[]>();
      for (const row of rows) {
        const rec = this.inner.byToken(KEY + row.uid);
        if (!rec || rec.pid !== row.pid) {
          this.ledger.sent(row.pid, row.rev);
          continue;
        }
        const g = guilds.get(rec.gid);
        const liveStats = g ? this.guildStats?.(g.id) : null;
        const guild: CloudGuild | null = g
          ? {
              gid: g.id, name: g.name, tag: g.tag, col: g.col, score: g.score, leader: g.leader,
              vault: Math.floor(g.vault ?? 0),
              home: g.home ?? '',
              allies: g.allies ?? [],
              enemies: g.enemies ?? [],
              ...(liveStats ? { power: liveStats.power, beacons: liveStats.beacons, raidable: liveStats.raidable } : {}),
            }
          : null;
        const list = byRealm.get(row.realm) ?? [];
        list.push({ pid: row.pid, item: { userId: row.uid, rev: row.rev, character: toCloud(rec), guild } });
        byRealm.set(row.realm, list);
      }
      for (const [realm, list] of byRealm) {
        const r = await this.post('/world/save', { realm, saves: list.map((x) => x.item) } satisfies SaveRequest);
        if (r.status === 400 && list.length === 1) {
          // Convex will never take this one as it is. Keep it locally and stop resending it.
          console.error('account save refused', list[0].pid);
        } else if (r.status === 400) {
          this.oneByOne = true;
          continue;
        } else if (!r.ok) throw new Error(`save answered ${r.status}`);
        for (const x of list) this.ledger.sent(x.pid, x.item.rev);
      }
      this.tries = 0;
      if (this.oneByOne && !this.ledger.dirty(1).length) this.oneByOne = false;
    } catch (err) {
      console.error('account save failed, will retry', err);
      this.tries++;
    } finally {
      this.sending = false;
    }
    // More to send (another batch, or something changed meanwhile), or a retry: 4 s, 8 s, ... up to 5 minutes.
    if (this.ledger.dirty(1).length) this.wake(this.tries ? Math.min(300_000, 2000 * 2 ** this.tries) : 0);
  }

  /** Send a notable Factions event to Convex without ever blocking or breaking gameplay. */
  async recordEvent(req: FactionEventRequest): Promise<void> {
    if (!this.ready) return;
    try {
      await this.post('/world/event', req);
    } catch (err) {
      console.error('faction event failed', err);
    }
  }
}

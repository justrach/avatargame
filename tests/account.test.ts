import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readTicket, sameSecret, signTicket, type JoinReply, type SaveRequest } from '../shared/account.ts';
import { Cloud, fromCloud, MemoryLedger, toCloud } from '../server/cloud.ts';
import type { Conn, Session, Sim } from '../server/sim.ts';
import { MemoryStore, type PlayerRec, type Store } from '../server/store.ts';
import { noMobs, world } from './helpers.ts';
import { PROTOCOL } from '../shared/protocol.ts';

const SECRET = 'a-shared-secret-long-enough-for-the-tests-0123456789';
const NOW = 1_800_000_000_000;

describe('tickets', () => {
  const claims = { id: 'row1', uid: 'user1', realm: 'main', exp: NOW + 60_000 };

  test('a signed ticket reads back as what was signed', async () => {
    const t = await signTicket(claims, SECRET);
    expect(await readTicket(t, SECRET, 'main', NOW)).toEqual({ ok: true, claims });
  });

  test('changing any part of a ticket makes it a forgery', async () => {
    const t = await signTicket(claims, SECRET);
    const [body, sig] = t.split('.');
    // Same signature over a body that names another user.
    const other = (await signTicket({ ...claims, uid: 'user2' }, SECRET)).split('.')[0];
    expect(await readTicket(`${other}.${sig}`, SECRET, 'main', NOW)).toEqual({ ok: false, why: 'forged' });
    const flipped = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
    expect(await readTicket(`${body}.${flipped}`, SECRET, 'main', NOW)).toEqual({ ok: false, why: 'forged' });
    expect(await readTicket(`${body}.`, SECRET, 'main', NOW)).toEqual({ ok: false, why: 'shape' });
  });

  test('a ticket signed with another secret is a forgery', async () => {
    const t = await signTicket(claims, SECRET.replace('a-', 'b-'));
    expect(await readTicket(t, SECRET, 'main', NOW)).toEqual({ ok: false, why: 'forged' });
  });

  test('a ticket stops working when its time is up', async () => {
    const t = await signTicket(claims, SECRET);
    expect((await readTicket(t, SECRET, 'main', claims.exp - 1)).ok).toBe(true);
    expect(await readTicket(t, SECRET, 'main', claims.exp)).toEqual({ ok: false, why: 'expired' });
  });

  test('a ticket for one realm does not open another', async () => {
    const t = await signTicket(claims, SECRET);
    expect(await readTicket(t, SECRET, 'friends', NOW)).toEqual({ ok: false, why: 'realm' });
  });

  test('rubbish is refused without throwing', async () => {
    for (const bad of [undefined, null, 7, {}, '', 'x', 'a.b.c', '!!.??', 'x'.repeat(600)])
      expect((await readTicket(bad, SECRET, 'main', NOW)).ok).toBe(false);
  });

  test('a missing or short secret signs nothing and accepts nothing', async () => {
    await expect(signTicket(claims, '')).rejects.toThrow();
    await expect(signTicket(claims, 'short')).rejects.toThrow();
    const t = await signTicket(claims, SECRET);
    expect((await readTicket(t, '', 'main', NOW)).ok).toBe(false);
  });

  test('secrets compare by value', async () => {
    expect(await sameSecret(SECRET, SECRET)).toBe(true);
    expect(await sameSecret(SECRET + 'x', SECRET)).toBe(false);
    expect(await sameSecret('', SECRET)).toBe(false);
  });
});

describe('what is saved for a character', () => {
  const rec: PlayerRec = { pid: 'p1', name: 'Asha', look: { c: 3, h: 1 }, el: 2, att: 0b00101, lvl: 7, xp: 120, kills: 9, deaths: 4, wins: 2, gid: 'g1' };

  test('a character survives the trip to the database and back', () => {
    // Guild membership travels separately, so it comes back empty here.
    expect(fromCloud(toCloud(rec))).toEqual({ ...rec, gid: '' });
  });

  test('fields the database has never heard of survive too', () => {
    const newer = { ...rec, moves: ['ember:4'], trinket: { id: 3 } } as PlayerRec;
    const c = toCloud(newer);
    expect(Object.keys(c).sort()).toEqual(['att', 'deaths', 'el', 'extra', 'kills', 'look', 'lvl', 'name', 'pid', 'wins', 'xp']);
    expect(fromCloud(c)).toEqual({ ...newer, gid: '' });
  });

  test('extras cannot overwrite the real fields', () => {
    const c = { ...toCloud(rec), extra: JSON.stringify({ lvl: 99, pid: 'someone-else', gid: 'g9' }) };
    expect(fromCloud(c)).toMatchObject({ lvl: 7, pid: 'p1', gid: '' });
  });

  test('a damaged row loads as something the game can run', () => {
    const c = { ...toCloud(rec), el: 9, att: 0, lvl: 1e9, xp: -5, kills: NaN, look: { c: 99, h: -1 }, extra: '{not json' };
    expect(fromCloud(c)).toMatchObject({ el: 4, att: 0b10000, lvl: 25, xp: 0, kills: 0, look: { c: 7, h: 0 } });
  });
});

// ------------------------------------------------------------ the world server

/** Stands in for the two Convex routes the world server calls, with the same rules. */
class FakeConvex {
  chars = new Map<string, NonNullable<JoinReply['character']>>();
  spent = new Set<string>();
  down = false;
  calls: string[] = [];
  private n = 0;

  ticket(uid: string, realm = 'test', ttl = 60_000) {
    return signTicket({ id: `t${++this.n}`, uid, realm, exp: Date.now() + ttl }, SECRET);
  }

  fetch: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    this.calls.push(path);
    if (this.down) return Response.json({}, { status: 500 });
    if (new Headers(init?.headers).get('authorization') !== `Bearer ${SECRET}`) return Response.json({}, { status: 401 });
    const body = JSON.parse(String(init?.body));
    if (path === '/world/join') {
      const check = await readTicket(body.ticket, SECRET, body.realm, Date.now());
      if (!check.ok || this.spent.has(check.claims.id)) return Response.json({ error: 'ticket' }, { status: 403 });
      this.spent.add(check.claims.id);
      const reply: JoinReply = { userId: check.claims.uid, character: this.chars.get(`${check.claims.uid}/${body.realm}`) ?? null };
      return Response.json(reply);
    }
    const { realm, saves } = body as SaveRequest;
    for (const s of saves) {
      const key = `${s.userId}/${realm}`;
      if ((this.chars.get(key)?.rev ?? 0) < s.rev) this.chars.set(key, { ...s.character, rev: s.rev, gid: s.guild?.gid ?? '' });
    }
    return Response.json({ written: saves.length });
  };
}

/** One world server: a store, the account layer over it, and a simulation. */
class Server {
  store: Store = new MemoryStore();
  wakes: number[] = [];
  cloud: Cloud;
  sim: Sim;
  constructor(convex: FakeConvex, env = { CONVEX_SITE_URL: 'https://db.test', WORLD_SECRET: SECRET }) {
    this.cloud = new Cloud(env, this.store, new MemoryLedger(), (ms) => void this.wakes.push(ms), convex.fetch);
    this.sim = world(this.cloud.store);
    noMobs(this.sim);
  }
  /** What worker.ts does with a message from a socket. */
  async deliver(s: Session, m: unknown) {
    const raw = JSON.stringify(m);
    if (!this.cloud.hello(this.sim, s, raw, 'test')) await this.sim.message(s, raw);
  }
  async join(extra: Record<string, unknown>, name = 'Asha') {
    const msgs: any[] = [];
    let closed = 0;
    const conn: Conn = { send: (d) => void (typeof d === 'string' && msgs.push(JSON.parse(d))), close: (c) => void (closed = c ?? 1) };
    const s = this.sim.connect(conn);
    await this.deliver(s, { t: 'hello', v: PROTOCOL, name, el: 1, look: { c: 2, h: 3 }, ...extra });
    // The account path answers after a round trip to the (fake) database.
    for (let i = 0; i < 50 && !s.player && !msgs.some((m) => m.t === 'err'); i++) await new Promise((r) => setTimeout(r, 1));
    return { s, msgs, err: () => msgs.find((m) => m.t === 'err'), welcome: () => msgs.find((m) => m.t === 'welcome'), closed: () => closed };
  }
}

describe('joining with an account', () => {
  let convex: FakeConvex;
  let a: Server;
  beforeEach(() => {
    convex = new FakeConvex();
    a = new Server(convex);
    // Failed saves and checks are logged on purpose; the tests that cause them say so in their names.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => void vi.restoreAllMocks());

  test('guests never touch the account layer', async () => {
    const g = await a.join({});
    expect(g.s.player?.rec.name).toBe('Asha');
    expect(g.welcome().token).toHaveLength(48);
    expect(convex.calls).toEqual([]);
  });

  test('a ticket makes a character that belongs to the account and reaches the database', async () => {
    const j = await a.join({ ticket: await convex.ticket('u1') });
    expect(j.s.player?.rec).toMatchObject({ name: 'Asha', el: 1, lvl: 1 });
    await a.cloud.flush();
    expect(convex.chars.get('u1/test')).toMatchObject({ name: 'Asha', el: 1, lvl: 1, rev: 1 });
    // The key the simulation hands a new guest is useless for an account's character.
    a.sim.disconnect(j.s);
    const thief = await a.join({ token: j.welcome().token }, 'Thief');
    expect(thief.s.player?.rec.name).toBe('Thief');
  });

  test('a forged, expired, reused or wrong-realm ticket gets nobody in', async () => {
    const good = await convex.ticket('u1');
    // Use a different test signer. Editing the last Base64 character can
    // leave the decoded test fixture unchanged, depending on the timestamp.
    const forged = await signTicket({ id: 't1', uid: 'u1', realm: 'test', exp: Date.now() + 60_000 }, SECRET + '-other');
    const cases = [forged, await convex.ticket('u1', 'test', -1), await convex.ticket('u1', 'elsewhere'), 'u1'];
    for (const ticket of cases) {
      const j = await a.join({ ticket });
      expect(j.s.player).toBeNull();
      expect(j.err()).toMatchObject({ fatal: true });
    }
    expect((await a.join({ ticket: good })).s.player).not.toBeNull();
    a.sim.players.clear();
    expect((await a.join({ ticket: good })).err()).toMatchObject({ fatal: true });
  });

  test('saying who you are without a ticket is just being a guest', async () => {
    const mine = await a.join({ ticket: await convex.ticket('u1') });
    a.sim.disconnect(mine.s);
    const liar = await a.join({ userId: 'u1', uid: 'u1', token: 'acct:u1' }, 'Liar');
    expect(liar.s.player?.rec.name).toBe('Liar');
    expect(liar.s.player?.rec.pid).not.toBe(mine.s.player?.rec.pid);
  });

  test('progress is saved on leaving, and the same account finds it on a different server', async () => {
    const j = await a.join({ ticket: await convex.ticket('u1') });
    const p = j.s.player!;
    a.sim.giveXp(p, 5000);
    const lvl = p.rec.lvl;
    expect(lvl).toBeGreaterThan(1);
    a.sim.disconnect(j.s);
    expect(a.wakes.length).toBeGreaterThan(0);
    await a.cloud.flush();
    expect(convex.chars.get('u1/test')).toMatchObject({ lvl, xp: p.rec.xp });

    // A second world server with empty storage: everything it knows comes from the database.
    const b = new Server(convex);
    const again = await b.join({ ticket: await convex.ticket('u1') }, 'Ignored');
    expect(again.s.player?.rec).toMatchObject({ name: 'Asha', lvl, xp: p.rec.xp, pid: p.rec.pid });
    expect(again.welcome().token).toBeUndefined();
  });

  test('saves that fail are kept and sent again, each wait longer than the last', async () => {
    const j = await a.join({ ticket: await convex.ticket('u1') });
    await a.cloud.flush();
    const rec = j.s.player!.rec;
    a.sim.giveXp(j.s.player!, 300);
    a.sim.saveAll();
    convex.down = true;
    a.wakes.length = 0;
    await a.cloud.flush();
    await a.cloud.flush();
    expect(a.wakes).toEqual([4000, 8000]);
    expect(convex.chars.get('u1/test')).toMatchObject({ lvl: 1, xp: 0 });
    convex.down = false;
    await a.cloud.flush();
    expect(convex.chars.get('u1/test')).toMatchObject({ lvl: rec.lvl, xp: rec.xp });
    expect(rec.lvl).toBeGreaterThan(1);
    // Nothing left to send, so nothing more is asked of the database.
    const before = convex.calls.length;
    await a.cloud.flush();
    expect(convex.calls.length).toBe(before);
  });

  test('an old save arriving late cannot undo a newer one', async () => {
    const j = await a.join({ ticket: await convex.ticket('u1') });
    a.sim.giveXp(j.s.player!, 300);
    a.sim.saveAll();
    await a.cloud.flush();
    const { rev, lvl } = convex.chars.get('u1/test')!;
    await convex.fetch('https://db.test/world/save', {
      method: 'POST',
      headers: { authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ realm: 'test', saves: [{ userId: 'u1', rev: rev - 1, character: { ...toCloud(j.s.player!.rec), lvl: 1 }, guild: null }] }),
    });
    expect(lvl).toBeGreaterThan(1);
    expect(convex.chars.get('u1/test')?.lvl).toBe(lvl);
  });

  test('a guest can be moved into an account, once, and their old key stops working', async () => {
    const guest = await a.join({}, 'Bram');
    const token = guest.welcome().token as string;
    a.sim.giveXp(guest.s.player!, 5000);
    const { pid, lvl } = guest.s.player!.rec;
    a.sim.disconnect(guest.s);

    const moved = await a.join({ ticket: await convex.ticket('u1'), claim: true, token }, 'Bram');
    expect(moved.s.player?.rec).toMatchObject({ pid, lvl, name: 'Bram' });
    a.sim.disconnect(moved.s);
    await a.cloud.flush();
    expect(convex.chars.get('u1/test')).toMatchObject({ name: 'Bram', lvl });

    const stale = await a.join({ token }, 'Cleo');
    expect(stale.s.player?.rec.name).toBe('Cleo');
    a.sim.disconnect(stale.s);

    // An account that already has a character here cannot swallow another guest.
    const other = await a.join({}, 'Dara');
    const otherToken = other.welcome().token as string;
    a.sim.disconnect(other.s);
    const second = await a.join({ ticket: await convex.ticket('u1'), claim: true, token: otherToken }, 'Dara');
    expect(second.s.player?.rec.name).toBe('Bram');
    a.sim.disconnect(second.s);
    expect((await a.join({ token: otherToken }, 'x')).s.player?.rec.name).toBe('Dara');
  });

  test('guild membership is saved beside the character', async () => {
    const j = await a.join({ ticket: await convex.ticket('u1') });
    a.sim.social.guildOp(j.s.player!, { op: 'create', name: 'Lamplighters', tag: 'LMP', col: 2 });
    expect(j.s.player!.rec.gid).not.toBe('');
    a.sim.saveAll();
    await a.cloud.flush();
    expect(convex.chars.get('u1/test')?.gid).toBe(j.s.player!.rec.gid);
  });

  test('a world server with no account settings turns accounts away and keeps guests', async () => {
    const bare = new Server(convex, { CONVEX_SITE_URL: '', WORLD_SECRET: '' });
    const j = await bare.join({ ticket: await convex.ticket('u1') });
    expect(j.s.player).toBeNull();
    expect(j.err().m).toMatch(/not set up/);
    expect(j.closed()).toBe(4002);
    expect((await bare.join({}, 'Guest')).s.player?.rec.name).toBe('Guest');
    expect(convex.calls).toEqual([]);
  });

  test('when the database does not answer, the player is told and the socket is closed so they can retry', async () => {
    convex.down = true;
    const j = await a.join({ ticket: await convex.ticket('u1') });
    expect(j.s.player).toBeNull();
    expect(j.err()).toMatchObject({ fatal: false });
    expect(j.closed()).toBe(4002);
  });
});

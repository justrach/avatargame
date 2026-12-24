import { describe, expect, it } from 'vitest';
import { Kindling, type Guest, type Seat } from '../server/kindling.ts';
import { EMBER, GALE, STONE, TIDE, VOLT } from '../shared/moves.ts';
import {
  ART_FROM_S, at, BEATS, beside, buildField, capOf, CELLS, cellX, cellY, encodeBeat, encodeFull, G_FORD, growth, KIND_PROTOCOL, LAST_S, PICK_S,
  readBeat, readFull, SEATS, START_GAP, TRUCE_S, type KindServerMsg,
} from '../shared/kindling.ts';
import { Writer } from '../shared/protocol.ts';

interface Client extends Guest {
  log: KindServerMsg[];
  /** the board as this client has pieced it together from frames alone */
  board: Uint8Array;
  closed: number;
}
type Got<T extends KindServerMsg['t']> = Extract<KindServerMsg, { t: T }>;

function enter(k: Kindling, name = 'Tester', el = EMBER, key?: string): Client {
  const log: KindServerMsg[] = [];
  const board = new Uint8Array(CELLS);
  const extra = { log, board, closed: 0 };
  const g = k.connect({
    send: (d) => {
      if (typeof d === 'string') return void log.push(JSON.parse(d));
      if (readFull(d, board)) return;
      const f = readBeat(d)!;
      for (let i = 0; i < f.cells.length; i += 2) board[f.cells[i]] = f.cells[i + 1];
    },
    close: (code) => (extra.closed = code ?? 0),
  });
  const c = Object.defineProperties(g, Object.getOwnPropertyDescriptors({ log, board })) as Client;
  Object.defineProperty(c, 'closed', { get: () => extra.closed });
  say(k, c, { t: 'join', v: KIND_PROTOCOL, name, el, key });
  return c;
}
const say = (k: Kindling, g: Guest, m: unknown) => k.message(g, JSON.stringify(m));
const last = <T extends KindServerMsg['t']>(c: Client, t: T) => c.log.filter((m): m is Got<T> => m.t === t).at(-1);
const run = (k: Kindling, secs: number) => {
  for (let i = 0; i < secs * BEATS; i++) k.step();
};
/** Comparing 65,536 numbers through expect is slow. */
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
/** Nobody but the test makes choices from here on. */
const hush = (k: Kindling) => {
  for (const s of k.seats) if (s) (s.auto = false), s.mind.wake(1e9);
};
/** Empties the board and gives each seat listed a rectangle of it, on plain meadow. */
function stage(k: Kindling, ...plots: [Seat, number, number, number, number][]) {
  hush(k);
  k.field.ground.fill(1);
  k.field.marks.length = 0;
  k.owner.fill(0);
  (k as unknown as { gloom: Uint8Array }).gloom.fill(0);
  (k as unknown as { markAt: Uint8Array }).markAt.fill(0);
  (k as unknown as { reckon(): void }).reckon();
  for (const s of k.seats) {
    if (!s) continue;
    s.pushes.clear();
    s.land = 0;
    s.alive = plots.some((p) => p[0] === s);
  }
  for (const [s, x0, y0, x1, y1] of plots) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) (k.owner[at(x, y)] = s.id), s.land++;
    s.heart = at((x0 + x1) >> 1, (y0 + y1) >> 1);
    s.bank = capOf(s.land, 0) * 0.5;
  }
  k.survey();
}
function duel(elA = VOLT, elB = VOLT) {
  const k = new Kindling('test', 5);
  const a = enter(k, 'Ann', elA);
  const b = enter(k, 'Bee', elB);
  run(k, PICK_S);
  expect(k.phase).toBe('play');
  stage(k, [a.seat!, 40, 40, 79, 79], [b.seat!, 80, 40, 119, 79]);
  return { k, a, b, A: a.seat!, B: b.seat! };
}

describe('the board', () => {
  it('is the same for everyone and different every round', () => {
    const a = buildField('main', 11);
    const b = buildField('main', 11);
    expect(same(b.ground, a.ground)).toBe(true);
    expect(b.marks).toEqual(a.marks);
    expect(same(buildField('main', 12).ground, a.ground)).toBe(false);
  });

  it('is one connected piece with room for everyone, whatever the round', () => {
    for (let r = 1; r <= 12; r++) {
      const f = buildField('main', r * 7919);
      const seen = new Uint8Array(CELLS);
      const queue = [f.ground.findIndex((g) => g > 0)];
      seen[queue[0]] = 1;
      for (let i = 0; i < queue.length; i++)
        for (let d = 0; d < 4; d++) {
          const n = beside(queue[i], d);
          if (n >= 0 && f.ground[n] && !seen[n]) (seen[n] = 1), queue.push(n);
        }
      expect(queue.length).toBe(f.land);
      expect(f.land).toBeGreaterThan(CELLS * 0.45);
      expect(f.marks.length).toBeGreaterThan(12);
      for (const m of f.marks) expect(f.ground[m.cell]).toBeGreaterThan(0);
    }
  });
});

describe('the wire', () => {
  it('carries a whole board and any set of changes', () => {
    const w = new Writer();
    const owner = new Uint8Array(CELLS);
    for (let c = 0; c < CELLS; c++) owner[c] = (cellX(c) >> 4) % 5;
    const got = new Uint8Array(CELLS);
    expect(readFull(encodeFull(w, owner), got)).toBe(true);
    expect(same(got, owner)).toBe(true);

    const f = readBeat(encodeBeat(w, 70000, [CELLS - 1, 0, 500, 501, 9000], owner, [[3, 1234, 99.6]], [{ by: 3, to: 4, force: 12.2 }]))!;
    expect(f.beat).toBe(70000);
    const map = new Map<number, number>();
    for (let i = 0; i < f.cells.length; i += 2) map.set(f.cells[i], f.cells[i + 1]);
    expect([...map.keys()].sort((a, b) => a - b)).toEqual([0, 500, 501, 9000, CELLS - 1]);
    for (const [c, o] of map) expect(o).toBe(owner[c]);
    expect(f.stats).toEqual([[3, 1234, 100]]);
    expect(f.pushes).toEqual([{ by: 3, to: 4, force: 12 }]);
  });

  it('shrugs off nonsense', () => {
    expect(readBeat(new Uint8Array([12, 5]))).toBeNull();
    expect(readBeat(new Uint8Array([99]))).toBeNull();
    expect(readFull(new Uint8Array([11, 1, 200, 1]), new Uint8Array(CELLS))).toBe(false);
    const k = new Kindling('test', 1);
    const c = enter(k);
    run(k, PICK_S + 1);
    for (const bad of ['', '{', 'null', '7', '[]', '{"t":"push"}', '{"t":"push","c":-1,"pct":50}', '{"t":"push","c":1e9,"pct":50}', '{"t":"push","c":"x","pct":{}}', '{"t":"art","c":65536}', '{"t":"truce","to":99}', '{"t":"truce","to":null}', '{"t":"nope"}'])
      expect(() => k.message(c, bad)).not.toThrow();
    const bank = c.seat!.bank;
    say(k, c, { t: 'push', c: c.seat!.heart + 20, pct: 1e9 });
    expect(c.seat!.bank).toBeGreaterThanOrEqual(0);
    expect(c.seat!.bank).toBeLessThanOrEqual(bank);
  });
});

describe('glow', () => {
  it('grows fastest at half full and not at all when full', () => {
    const cap = capOf(1000, 0);
    const g = (f: number) => growth(1000, cap * f, 0, false);
    expect(g(0.5)).toBeGreaterThan(g(0.1));
    expect(g(0.5)).toBeGreaterThan(g(0.95));
    expect(g(1.5)).toBeLessThan(0);
    expect(growth(1000, 300, 2, false)).toBeGreaterThan(growth(1000, 300, 0, false));
  });
});

describe('a round', () => {
  it('starts everyone apart, on the spot they picked', () => {
    const k = new Kindling('test', 3);
    const c = enter(k);
    const spot = k.field.marks.find((m) => m.kind === 'beacon')!.cell;
    say(k, c, { t: 'place', c: spot });
    expect(Math.hypot(cellX(c.seat!.heart) - cellX(spot), cellY(c.seat!.heart) - cellY(spot))).toBeLessThan(6);
    const hearts = k.seats.filter(Boolean).map((s) => s.heart);
    for (const [i, a] of hearts.entries()) for (const b of hearts.slice(i + 1)) expect(Math.hypot(cellX(a) - cellX(b), cellY(a) - cellY(b))).toBeGreaterThanOrEqual(START_GAP - 0.01);
    run(k, PICK_S);
    expect(k.phase).toBe('play');
    expect(k.owner[c.seat!.heart]).toBe(c.seat!.id);
  });

  it('keeps its books straight from start to finish, and so does a client watching', () => {
    const k = new Kindling('test', 21);
    const c = enter(k, 'Watcher');
    let checks = 0;
    while (k.phase !== 'over') {
      k.step();
      if (k.beat % 97) continue;
      checks++;
      const land = new Array(SEATS + 1).fill(0);
      for (const o of k.owner) land[o]++;
      for (const s of k.seats) {
        if (!s) continue;
        expect(s.land).toBe(land[s.id]);
        expect(s.bank).toBeGreaterThanOrEqual(0);
        if (k.phase === 'play') expect(s.alive).toBe(land[s.id] > 0);
        if (s.alive && k.phase === 'play') expect(k.owner[s.heart]).toBe(s.id);
      }
      expect(same(c.board, k.owner)).toBe(true);
      for (let i = 0; i < CELLS; i++) if (k.owner[i] && !k.field.ground[i]) throw new Error('lit the void');
    }
    expect(checks).toBeGreaterThan(20);
    const over = last(c, 'over')!;
    expect(over.list).toHaveLength(SEATS);
    expect(over.list[0].share).toBeGreaterThanOrEqual(over.list[1].share);
    const round = k.round;
    run(k, 15);
    expect(k.round).not.toBe(round);
    expect(k.phase).toBe('pick');
    expect(last(c, 'round')!.round).toBe(k.round);
    expect(c.seat!.name).toBe('Watcher');
  });
});

describe('pushing', () => {
  it('spends glow to take free ground, mostly the way you pointed', () => {
    const { k, a, A } = duel();
    k.owner.forEach((o, c) => o === A.id && cellX(c) > 60 && (k.owner[c] = 0));
    A.land = k.owner.filter((o) => o === A.id).length;
    k.survey();
    const land = A.land;
    say(k, a, { t: 'push', c: at(50, 10), pct: 50 });
    run(k, 6);
    expect(A.land).toBeGreaterThan(land + 100);
    let north = 0;
    let south = 0;
    k.owner.forEach((o, c) => o === A.id && (cellY(c) < 40 ? north++ : cellY(c) > 79 ? south++ : 0));
    expect(north).toBeGreaterThan(south * 2);
  });

  it('takes light off a rival, and costs them glow too', () => {
    const { k, a, A, B } = duel();
    B.bank = 200;
    const land = B.land;
    say(k, a, { t: 'push', c: at(100, 60), pct: 60 });
    run(k, 5);
    expect(B.land).toBeLessThan(land);
    expect(A.land + B.land).toBe(3200);
  });

  it('meets another push head on', () => {
    const { k, a, b, A, B } = duel();
    A.bank = B.bank = 1000;
    say(k, a, { t: 'push', c: at(100, 60), pct: 50 });
    say(k, b, { t: 'push', c: at(50, 60), pct: 30 });
    expect(B.pushes.size).toBe(0);
    expect(B.bank).toBeCloseTo(700);
    expect(A.pushes.get(B.id)!.force).toBeCloseTo(200);
  });

  it('costs more against a dense rival, over rough ground, and into Stone', () => {
    const { k, A, B } = duel();
    const c = at(80, 60);
    B.bank = 200;
    const thin = k.costOf(c, A, B.id);
    B.bank = 2000;
    const thick = k.costOf(c, A, B.id);
    expect(thick).toBeGreaterThan(thin * 1.3);
    B.gifts |= 1 << STONE;
    expect(k.costOf(c, A, B.id)).toBeCloseTo(thick * 1.25);
    A.gifts |= 1 << EMBER;
    expect(k.costOf(c, A, B.id)).toBeCloseTo(thick);
    k.field.ground[c] = G_FORD;
    const ford = k.costOf(c, A, 0);
    A.gifts |= 1 << TIDE;
    expect(k.costOf(c, A, 0)).toBeLessThan(ford);
  });

  it('says why not', () => {
    const { k, a, A } = duel();
    say(k, a, { t: 'push', c: A.heart, pct: 50 });
    expect(last(a, 'no')!.m).toMatch(/already yours/);
  });
});

describe('cutting off', () => {
  it('puts out light that has lost its way back to a Heart, and only that', () => {
    const { k, A } = duel();
    for (let y = 40; y < 80; y++) (k.owner[at(70, y)] = 0), A.land--;
    run(k, 2);
    expect(k.owner[at(75, 60)]).toBe(A.id);
    run(k, 8);
    expect(k.owner[at(75, 60)]).toBe(0);
    expect(k.owner[at(65, 60)]).toBe(A.id);
  });

  it('is saved by a beacon', () => {
    const { k, A } = duel();
    k.field.marks.push({ key: 'x', kind: 'beacon', el: -1, name: 'Test', cell: at(75, 60) });
    for (let y = 40; y < 80; y++) (k.owner[at(70, y)] = 0), A.land--;
    run(k, 10);
    expect(k.owner[at(75, 41)]).toBe(A.id);
  });

  it('moves a Heart that is taken, for a third of what they had', () => {
    const { k, a, A, B } = duel();
    B.heart = at(80, 60);
    B.bank = 300;
    A.bank = 1500;
    say(k, a, { t: 'push', c: B.heart, pct: 30 });
    run(k, 3);
    const news = last(a, 'heart')!;
    expect(news).toMatchObject({ id: B.id, by: A.id });
    expect(k.owner[B.heart]).toBe(B.id);
    expect(B.heart).not.toBe(at(80, 60));
  });
});

describe('truces', () => {
  it('needs both sides, then holds until it runs out', () => {
    const { k, a, b, A, B } = duel();
    say(k, a, { t: 'push', c: at(100, 60), pct: 20 });
    say(k, a, { t: 'truce', to: B.id });
    expect(last(b, 'truceask')).toMatchObject({ from: A.id });
    expect(k.truced(A.id, B.id)).toBe(false);
    say(k, b, { t: 'truce', to: A.id });
    expect(k.truced(A.id, B.id)).toBe(true);
    expect(A.pushes.size).toBe(0);
    say(k, a, { t: 'push', c: at(100, 60), pct: 50 });
    expect(last(a, 'no')!.m).toMatch(/truce/);
    run(k, TRUCE_S + 1);
    expect(k.truced(A.id, B.id)).toBe(false);
  });

  it('ends for everyone in the last minute', () => {
    const { k, a, b, A, B } = duel();
    say(k, a, { t: 'truce', to: B.id });
    say(k, b, { t: 'truce', to: A.id });
    k.ends = k.beat + LAST_S * BEATS;
    run(k, 1);
    expect(k.truced(A.id, B.id)).toBe(false);
    say(k, a, { t: 'truce', to: B.id });
    expect(last(a, 'no')!.m).toMatch(/last minute/);
  });
});

describe('arts', () => {
  const ready = (el: number) => {
    const d = duel(el);
    d.A.art = 0;
    return d;
  };

  it('wait until the round has got going', () => {
    const k = new Kindling('test', 5);
    const a = enter(k, 'Ann', TIDE);
    run(k, PICK_S);
    expect(a.seat!.art - k.beat).toBeGreaterThan((ART_FROM_S - 2) * BEATS);
    say(k, a, { t: 'art', c: a.seat!.heart });
    expect(last(a, 'no')!.m).toMatch(/not ready/);
  });

  it('Kilnfall puts a rival out, never you and never a Heart', () => {
    const { k, a, A, B } = ready(EMBER);
    B.heart = at(82, 60);
    const mine = A.land;
    say(k, a, { t: 'art', c: at(81, 60) });
    expect(k.owner[at(81, 57)]).toBe(0);
    expect(k.owner[B.heart]).toBe(B.id);
    expect(A.land).toBe(mine);
    expect(A.art).toBeGreaterThan(k.beat);
  });

  it('Stillpool fills the lantern without spilling it', () => {
    const { k, a, A } = ready(TIDE);
    const cap = capOf(A.land, 0);
    A.bank = cap * 0.2;
    say(k, a, { t: 'art', c: 0 });
    expect(A.bank).toBeCloseTo(cap * 0.45);
    A.art = 0;
    A.bank = cap * 0.9;
    say(k, a, { t: 'art', c: 0 });
    expect(A.bank).toBeCloseTo(cap);
  });

  it('Rampart makes your own light dear, inside its ring, for a while', () => {
    const { k, a, A, B } = ready(STONE);
    const c = at(79, 60);
    const before = k.costOf(c, B, A.id);
    say(k, a, { t: 'art', c });
    expect(k.costOf(c, B, A.id)).toBeCloseTo(before * 4);
    expect(k.costOf(at(79, 40), B, A.id)).toBeLessThan(before * 1.1);
    run(k, 15);
    expect(k.costOf(c, B, A.id)).toBeLessThan(before * 2);
  });

  it('Updraft lands past other people and holds without a way back', () => {
    const { k, a, A } = ready(GALE);
    const c = at(60, 25);
    say(k, a, { t: 'art', c });
    expect(k.owner[c]).toBe(A.id);
    run(k, 12);
    expect(k.owner[c]).toBe(A.id);
    run(k, 30);
    expect(k.owner[c]).toBe(0);
    A.art = 0;
    say(k, a, { t: 'art', c: at(200, 200) });
    expect(last(a, 'no')!.m).toMatch(/Too far/);
  });

  it('Skyfork breaks a push and holds them still', () => {
    const { k, a, b, A, B } = ready(VOLT);
    say(k, b, { t: 'push', c: at(50, 60), pct: 50 });
    const force = B.pushes.get(A.id)!.force;
    say(k, a, { t: 'art', c: at(100, 60) });
    expect(B.pushes.get(A.id)!.force).toBeCloseTo(force / 2);
    say(k, b, { t: 'push', c: at(50, 60), pct: 50 });
    expect(last(b, 'no')!.m).toMatch(/Skyfork/);
  });
});

describe('coming and going', () => {
  it('drops a latecomer straight into a bot’s light', () => {
    const k = new Kindling('test', 8);
    enter(k, 'First');
    run(k, PICK_S + 60);
    const late = enter(k, 'Late');
    expect(late.seat!.alive).toBe(true);
    expect(late.seat!.land).toBeGreaterThan(50);
    expect(same(late.board, k.owner)).toBe(true);
    expect(last(late, 'round')).toMatchObject({ you: late.seat!.id, phase: 'play' });
  });

  it('minds your light while you are away and hands it back', () => {
    const k = new Kindling('test', 8);
    const one = enter(k, 'Ann', TIDE);
    enter(k, 'Bee');
    run(k, PICK_S + 20);
    const { key, you } = last(one, 'round')!;
    k.disconnect(one);
    expect(k.seats[you].bot).toBe(true);
    run(k, 5);
    const again = enter(k, 'Ann', TIDE, key);
    expect(again.seat!.id).toBe(you);
    expect(again.seat!.bot).toBe(false);
  });

  it('never tells anyone else your key, and never lets a guess in', () => {
    const k = new Kindling('test', 8);
    const one = enter(k, 'Ann');
    const two = enter(k, 'Bee');
    const { key } = last(one, 'round')!;
    expect(JSON.stringify(two.log)).not.toContain(key);
    const three = enter(k, 'Cee', EMBER, 'x'.repeat(24));
    expect(three.seat!.id).not.toBe(one.seat!.id);
  });

  it('moves to the newest tab when opened twice', () => {
    const k = new Kindling('test', 8);
    const one = enter(k, 'Ann');
    const { key, you } = last(one, 'round')!;
    const two = enter(k, 'Ann', EMBER, key);
    expect(two.seat!.id).toBe(you);
    expect(one.closed).toBe(4001);
    expect(one.seat).toBeNull();
  });

  it('turns people away once every seat has a person, and refuses bad names and old pages', () => {
    const k = new Kindling('test', 8);
    for (let i = 0; i < SEATS; i++) expect(enter(k, `Player ${i}`).seat).not.toBeNull();
    expect(last(enter(k, 'One more'), 'full')).toBeDefined();
    expect(last(enter(k, '<b>'), 'no')!.m).toMatch(/Names/);
    const old = enter(k, 'Old');
    say(k, old, { t: 'join', v: 0, name: 'Old', el: 0 });
    expect(last(old, 'old')).toBeDefined();
  });

  it('lets someone who is out back in', () => {
    const k = new Kindling('test', 8);
    const c = enter(k, 'Ann');
    run(k, PICK_S + 30);
    const was = c.seat!;
    for (let i = 0; i < CELLS; i++) if (k.owner[i] === was.id) (k as unknown as { douse(c: number): void }).douse(i);
    for (let i = 0; i < CELLS; i++) if (k.owner[i] === was.id) (k as unknown as { douse(c: number): void }).douse(i);
    expect(was.alive).toBe(false);
    say(k, c, { t: 'back' });
    expect(c.seat!.alive).toBe(true);
    expect(c.seat!.id).not.toBe(was.id);
    expect(k.owner[c.seat!.heart]).toBe(c.seat!.id);
  });
});

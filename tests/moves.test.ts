import { beforeEach, describe, expect, test } from 'vitest';
import { HULK } from '../shared/mobs.ts';
import { castOf, CAST_DODGE, EMBER, GALE, MOVES, moveIndex, RECALL_LOCK, RX_BRAND, SLOT_LEVELS, STONE, TIDE, VOLT } from '../shared/moves.ts';
import { cdAt, F_BRACE, F_MARK, PROTOCOL } from '../shared/protocol.ts';
import type { Sim } from '../server/sim.ts';
import { Client, FIELD, noMobs, run, world } from './helpers.ts';

// The fifth and sixth move of every element.

let sim: Sim;
let a: Client;
let b: Client;

const FIFTH = castOf(4);
const SIXTH = castOf(5);

beforeEach(async () => {
  sim = world();
  noMobs(sim);
  a = await new Client(sim).join('Asha', EMBER);
  b = await new Client(sim).join('Bram', TIDE);
});

/** Put the caster at the middle of the field as this element, with everything open, and the other player `gap` metres up +z. */
const ready = (el: number, gap = 6) => {
  a.p.rec.lvl = 5;
  a.p.rec.att = 31;
  a.p.rec.el = el;
  a.p.focus = 100;
  a.p.cds.clear();
  a.put(FIELD.x, FIELD.z);
  b.put(FIELD.x, FIELD.z + gap); // +z is yaw 0
  return sim.dmgMul(a.p);
};
const cast = (c: Client, code: number, extra = {}) => c.cmd({ cast: code, ay: 0, ap: 0, ...extra });
const lost = (c: Client) => c.p.maxHp - c.p.hp;
const flagsOf = (c: Client) => c.last('s').me.b[6] as number;
const casts = (c: Client, el: number, slot: number) => c.events('c').filter((e) => e[2] === moveIndex(el, slot)).length;

describe('the two extra slots', () => {
  test('they open at levels three and five, and the server is the one that says so', () => {
    expect(SLOT_LEVELS).toEqual([1, 1, 1, 1, 3, 5]);
    ready(EMBER);
    for (const [lvl, fifth, sixth] of [[1, 0, 0], [3, 1, 0], [5, 2, 1]]) {
      a.p.rec.lvl = lvl;
      a.p.cds.clear();
      a.p.focus = 100;
      cast(a, FIFTH);
      run(sim, 0.1);
      cast(a, SIXTH);
      run(sim, 0.1);
      expect([casts(a, EMBER, 4), casts(a, EMBER, 5)], `level ${lvl}`).toEqual([fifth, sixth]);
    }
  });
  test('levelling past one says which move it opened', () => {
    a.put(FIELD.x, FIELD.z);
    sim.giveXp(a.p, 100000);
    const said = a.of('toast').map((t) => t.m).filter((m: string) => m.startsWith('New move'));
    expect(said).toHaveLength(2);
    expect(said[0]).toContain(MOVES[EMBER][4].name);
    expect(said[1]).toContain(MOVES[EMBER][5].name);
  });
  test('their cooldowns ride after the dodge in the snapshot, so the first five places mean what they always did', () => {
    expect(PROTOCOL).toBe(2);
    expect([0, 1, 2, 3, 4, 5].map(cdAt)).toEqual([0, 1, 2, 3, 5, 6]);
    ready(EMBER);
    cast(a, FIFTH);
    run(sim, 0.2);
    const cd = a.last('s').me.cd;
    expect(cd).toHaveLength(7);
    expect(cd[cdAt(4)]).toBeGreaterThan(MOVES[EMBER][4].cd - 1);
    expect(cd[4]).toBe(0);
  });
  test('every one of them has a name, a description and a kind of its own', () => {
    const fresh = MOVES.flatMap((row) => row.slice(4));
    expect(fresh).toHaveLength(10);
    expect(new Set(fresh.map((m) => m.name)).size).toBe(10);
    for (const m of fresh) expect(m.desc.length, m.name).toBeGreaterThan(20);
    // Swallowtail is a shot that turns round; the other nine are kinds the first four moves never used.
    const old = new Set(MOVES.flatMap((row) => row.slice(0, 4)).map((m) => m.kind));
    expect(fresh.filter((m) => old.has(m.kind)).map((m) => m.name)).toEqual(['Swallowtail']);
    expect(new Set(fresh.map((m) => m.kind)).size).toBe(10);
  });
});

describe('Ember', () => {
  test('Brand marks its target, and the caster\'s next Ember hit sets it off', () => {
    const mul = ready(EMBER);
    cast(a, FIFTH);
    run(sim, 0.4);
    expect(b.p.st.mark).toBeGreaterThan(sim.now);
    expect(flagsOf(b) & F_MARK).toBeTruthy();
    expect(lost(b)).toBeCloseTo(MOVES[EMBER][4].dmg * mul, 1);
    b.p.hp = b.p.maxHp;
    b.p.st.burn = 0;
    cast(a, 1);
    run(sim, 0.4);
    expect(a.events('r')).toContainEqual(['r', b.p.id, RX_BRAND]);
    expect(b.p.st.mark).toBe(0);
    expect(lost(b)).toBeGreaterThan((MOVES[EMBER][0].dmg + MOVES[EMBER][4].pop!.dmg) * mul - 1);
  });
  test('a brand only answers to whoever laid it, and only to fire', async () => {
    ready(EMBER);
    const c = await new Client(sim).join('Cyd', EMBER);
    c.put(FIELD.x + 6, FIELD.z + 6);
    cast(a, FIFTH);
    run(sim, 0.4);
    c.cmd({ cast: 1, ay: -Math.PI / 2, ap: 0 });
    run(sim, 0.4);
    expect(b.p.st.mark).toBeGreaterThan(sim.now);
    a.p.rec.el = GALE;
    cast(a, 1);
    run(sim, 0.4);
    expect(b.p.st.mark).toBeGreaterThan(sim.now);
    expect(a.events('r').filter((e) => e[2] === RX_BRAND)).toHaveLength(0);
  });
  test('Whiteheat burns along the line for as long as it is held, and follows the aim', () => {
    const mul = ready(EMBER, 8);
    const mv = MOVES[EMBER][5];
    cast(a, SIXTH);
    run(sim, 0.7);
    const pulses = a.events('n').length;
    expect(pulses).toBeGreaterThanOrEqual(3);
    expect(lost(b)).toBeGreaterThan(mv.dmg * mul * 2.5);
    expect(a.last('s').me.sp).toBeLessThan(0.5); // rooted in all but name while it burns
    // Swing it away: the pulses go on, the burning stops.
    b.p.hp = b.p.maxHp;
    b.p.st.burn = 0;
    run(sim, 0.6, () => a.cmd({ ay: Math.PI, ap: 0 }));
    expect(a.events('n').length).toBeGreaterThan(pulses);
    expect(lost(b)).toBe(0);
    run(sim, 1);
    expect(a.p.st.chan).toBeLessThanOrEqual(sim.now);
    const done = a.events('n').length;
    run(sim, 0.5);
    expect(a.events('n').length).toBe(done);
    expect(done).toBeLessThanOrEqual(Math.round(mv.channel! / mv.tick!) + 1);
  });
  test('Whiteheat stops at a wall, and dodging or being stunned lets go of it', () => {
    ready(EMBER, 9);
    b.p.rec.el = STONE;
    b.cmd({ cast: 2, ay: Math.PI, yaw: Math.PI });
    run(sim, 0.2);
    cast(a, SIXTH);
    run(sim, 0.5);
    expect(lost(b)).toBe(0);
    const n = a.events('n').length;
    expect(n).toBeGreaterThan(0);
    a.cmd({ cast: CAST_DODGE });
    run(sim, 0.5);
    expect(a.events('n').length).toBe(n);
    a.p.cds.clear();
    a.p.focus = 100;
    cast(a, SIXTH);
    run(sim, 0.3);
    a.p.st.stun = sim.now + 0.5;
    run(sim, 0.1);
    const m = a.events('n').length;
    run(sim, 1);
    expect(a.events('n').length).toBe(m);
  });
});

describe('Tide', () => {
  test('Moorline ties a target to the caster and hauls them back when they run', () => {
    const mul = ready(TIDE, 10);
    b.p.rec.el = EMBER;
    cast(a, FIFTH);
    run(sim, 0.1);
    expect(sim.tethers.size).toBe(1);
    expect(a.events('t')[0].slice(2, 5)).toEqual([a.p.id, b.p.id, moveIndex(TIDE, 4)]);
    expect(b.p.st.soak).toBeGreaterThan(sim.now);
    expect(lost(b)).toBeCloseTo(MOVES[TIDE][4].dmg * mul, 1);
    // Three seconds of running flat out would cover twenty-five metres.
    run(sim, 3, () => b.cmd({ mz: 1 }));
    const far = Math.hypot(b.p.b.x - a.p.b.x, b.p.b.z - a.p.b.z);
    expect(far).toBeLessThan(MOVES[TIDE][4].leash! + 3.5);
    expect(lost(b)).toBeGreaterThan(MOVES[TIDE][4].dmg * mul + MOVES[TIDE][4].dps! * mul * 2);
    run(sim, 1.2);
    expect(sim.tethers.size).toBe(0);
    run(sim, 1.5, () => b.cmd({ mz: 1 }));
    expect(Math.hypot(b.p.b.x - a.p.b.x, b.p.b.z - a.p.b.z)).toBeGreaterThan(far + 5);
  });
  test('Moorline with nobody in front costs nothing and can be tried again at once', () => {
    ready(TIDE, 10);
    cast(a, FIFTH, { ay: Math.PI });
    run(sim, 0.1);
    expect(sim.tethers.size).toBe(0);
    expect(a.p.focus).toBeGreaterThan(99);
    expect(a.last('s').me.cd[cdAt(4)]).toBeLessThanOrEqual(1);
  });
  test('Slackwater mends allies, washes their troubles off and hurries them along', async () => {
    await a.send({ t: 'guild', op: 'create', name: 'Night Moths', tag: 'moth', col: 2 });
    await b.send({ t: 'guild', op: 'join', id: a.p.rec.gid });
    const c = await new Client(sim).join('Cyd', EMBER);
    ready(TIDE, 5);
    c.put(FIELD.x + 4, FIELD.z);
    const mv = MOVES[TIDE][5];
    for (const u of [a, b, c]) {
      u.p.hp = 40;
      u.p.lastHurt = sim.now;
      Object.assign(u.p.st, { burn: sim.now + 9, slow: sim.now + 9, root: sim.now + 9, mark: sim.now + 9 });
    }
    cast(a, SIXTH);
    run(sim, 0.1);
    for (const u of [a, b]) {
      expect(u.p.hp).toBeCloseTo(40 + mv.heal!, 0);
      expect([u.p.st.burn, u.p.st.slow, u.p.st.root, u.p.st.mark]).toEqual([0, 0, 0, 0]);
      expect(u.p.st.haste).toBeGreaterThan(sim.now + 3);
    }
    // Not in the guild: no help for them.
    expect(c.p.hp).toBeLessThanOrEqual(40);
    expect(c.p.st.root).toBeGreaterThan(sim.now);
    expect(a.events('h').map((e) => e[1]).sort()).toEqual([a.p.id, b.p.id].sort());
  });
});

describe('Stone', () => {
  test('Deadfall arms after a beat, waits, then shuts on the first enemy to step in it', () => {
    const mul = ready(STONE, 30);
    const mv = MOVES[STONE][4];
    cast(a, FIFTH);
    run(sim, 0.1);
    expect(sim.traps.size).toBe(1);
    const z = a.events('z').at(-1)!;
    expect(z.slice(2, 4)).toEqual([a.p.id, moveIndex(STONE, 4)]);
    expect(z[10]).toBe(mv.delay);
    // Standing on it while it is still arming is safe. So is being its owner.
    b.put(FIELD.x, FIELD.z);
    run(sim, mv.delay! - 0.3);
    expect(lost(b)).toBe(0);
    b.put(FIELD.x, FIELD.z + 30);
    run(sim, 3);
    expect(sim.traps.size).toBe(1);
    expect(lost(a)).toBe(0);
    b.put(FIELD.x + 1, FIELD.z);
    run(sim, 0.1);
    expect(sim.traps.size).toBe(0);
    expect(lost(b)).toBeCloseTo(mv.pop!.dmg * mul, 0);
    expect(b.p.st.root).toBeGreaterThan(sim.now + 1);
    expect(a.events('p').at(-1)![1]).toBe(moveIndex(STONE, 4));
    expect(a.events('u').map((e) => e[1])).toContain(z[1]);
  });
  test('only two Deadfalls at a time: a third digs up the first, and they rot away in the end', () => {
    ready(STONE, 40);
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      a.put(FIELD.x + i * 6, FIELD.z);
      a.p.cds.clear();
      a.p.focus = 100;
      cast(a, FIFTH);
      run(sim, 0.1);
      ids.push(a.events('z').at(-1)![1]);
    }
    expect([...sim.traps.keys()]).toEqual(ids.slice(1));
    expect(a.events('u').map((e) => e[1])).toContain(ids[0]);
    run(sim, MOVES[STONE][4].ttl! + 1.2);
    expect(sim.traps.size).toBe(0);
  });
  test('Grudge swallows one hit whole and sends a spike back under whoever threw it', () => {
    const mul = ready(STONE, 8);
    const mv = MOVES[STONE][5];
    b.p.rec.el = EMBER;
    cast(a, SIXTH);
    run(sim, 0.1);
    expect(flagsOf(a) & F_BRACE).toBeTruthy();
    expect(a.last('s').me.sp).toBeLessThan(0.7);
    b.cmd({ cast: 1, ay: Math.PI, ap: 0 });
    run(sim, 0.5);
    expect(lost(a)).toBe(0);
    expect(a.p.st.burn).toBeLessThanOrEqual(sim.now);
    expect(lost(b)).toBeCloseTo(mv.pop!.dmg * mul, 0);
    expect(b.p.st.stun).toBeGreaterThan(sim.now - 0.5);
    expect(a.events('p').at(-1)![1]).toBe(moveIndex(STONE, 5));
    // One hit only: the brace is spent.
    expect(a.p.st.counter).toBe(0);
    b.p.cds.clear();
    b.p.st.stun = 0;
    b.put(FIELD.x, FIELD.z + 8);
    b.cmd({ cast: 1, ay: Math.PI, ap: 0 });
    run(sim, 0.5);
    expect(lost(a)).toBeGreaterThan(0);
  });
  test('a Grudge nobody hits simply runs out', () => {
    ready(STONE, 8);
    b.p.rec.el = EMBER;
    cast(a, SIXTH);
    run(sim, MOVES[STONE][5].ttl! + 0.2);
    expect(flagsOf(a) & F_BRACE).toBeFalsy();
    b.cmd({ cast: 1, ay: Math.PI, ap: 0 });
    run(sim, 0.5);
    expect(lost(a)).toBeGreaterThan(0);
    expect(lost(b)).toBe(0);
  });
});

describe('Gale', () => {
  test('Swallowtail cuts on the way out and again on the way home', () => {
    const mul = ready(GALE, 6);
    const mv = MOVES[GALE][4];
    cast(a, FIFTH);
    run(sim, 0.25);
    expect(lost(b)).toBeCloseTo(mv.dmg * mul, 0);
    run(sim, 1.2);
    expect(lost(b)).toBeCloseTo(mv.dmg * mul * 2, 0);
    expect(sim.shots.size).toBe(0);
    // It turns round short of anyone standing past its reach.
    b.p.hp = b.p.maxHp;
    b.put(FIELD.x, FIELD.z + 19);
    a.p.cds.clear();
    cast(a, FIFTH);
    run(sim, 1.5);
    expect(lost(b)).toBe(0);
  });
  test('Tradewind swaps places with an enemy and leaves them slowed', () => {
    const mul = ready(GALE, 9);
    const [ax, az, bx, bz] = [a.p.b.x, a.p.b.z, b.p.b.x, b.p.b.z];
    cast(a, SIXTH);
    run(sim, 0.05);
    expect([a.p.b.x, a.p.b.z]).toEqual([bx, bz]);
    expect([b.p.b.x, b.p.b.z]).toEqual([ax, az]);
    expect(lost(b)).toBeCloseTo(MOVES[GALE][5].dmg * mul, 1);
    expect(b.p.st.slow).toBeGreaterThan(sim.now);
    const blinks = a.events('b');
    expect(blinks.map((e) => e[1]).sort()).toEqual([a.p.id, b.p.id].sort());
    expect(blinks[0][8]).toBe(GALE);
  });
  test('Tradewind works on an ally without hurting them, and not on anything too heavy to shift', async () => {
    await a.send({ t: 'guild', op: 'create', name: 'Night Moths', tag: 'moth', col: 2 });
    await b.send({ t: 'guild', op: 'join', id: a.p.rec.gid });
    ready(GALE, 9);
    cast(a, SIXTH);
    run(sim, 0.05);
    expect(a.p.b.z).toBeCloseTo(FIELD.z + 9, 3);
    expect(b.p.b.z).toBeCloseTo(FIELD.z, 3);
    expect(lost(b)).toBe(0);
    ready(GALE, 60);
    const hulk = sim.gloam.spawn(HULK, FIELD.x, FIELD.z + 9, 0);
    hulk.def = { ...hulk.def, heavy: 0.2 };
    cast(a, SIXTH);
    run(sim, 0.05);
    expect(a.p.b.z).toBeCloseTo(FIELD.z, 3);
    expect(a.p.focus).toBeGreaterThan(99);
  });
});

describe('Volt', () => {
  test('Stormjar sits where it is put and bites whatever comes near until it runs dry', () => {
    const mul = ready(VOLT, 30);
    const mv = MOVES[VOLT][4];
    cast(a, FIFTH);
    run(sim, 0.1);
    const z = a.events('z').at(-1)!;
    expect(z.slice(2, 4)).toEqual([a.p.id, moveIndex(VOLT, 4)]);
    expect(z[6]).toBeCloseTo(FIELD.z + mv.range!, 1);
    a.put(FIELD.x - 40, FIELD.z);
    run(sim, 1.5);
    expect(lost(b)).toBe(0); // out of its reach
    b.put(FIELD.x + 5, FIELD.z + 5);
    run(sim, 2.9);
    const zaps = a.events('l').length + b.events('l').length;
    expect(b.events('l').length).toBeGreaterThanOrEqual(3);
    expect(lost(b)).toBeCloseTo(b.events('l').length * mv.dmg * mul, 0);
    run(sim, mv.ttl!);
    expect(sim.zones.size).toBe(0);
    const after = a.events('l').length + b.events('l').length;
    run(sim, 2);
    expect(a.events('l').length + b.events('l').length).toBe(after);
    expect(after).toBeGreaterThan(zaps);
  });
  test('a second Stormjar replaces the first', () => {
    ready(VOLT, 30);
    cast(a, FIFTH);
    run(sim, 0.1);
    const first = a.events('z').at(-1)![1];
    a.p.cds.clear();
    a.p.focus = 100;
    a.put(FIELD.x + 8, FIELD.z);
    cast(a, FIFTH);
    run(sim, 0.1);
    expect([...sim.zones.values()].filter((z) => z.mv.kind === 'sentry')).toHaveLength(1);
    expect(a.events('u').map((e) => e[1])).toContain(first);
  });
  test('Double Back leaves a spark; the second press returns to it and bursts where you were', () => {
    const mul = ready(VOLT, 30);
    const mv = MOVES[VOLT][5];
    cast(a, SIXTH);
    run(sim, 0.1);
    const spark = a.events('z').at(-1)!;
    expect(spark[3]).toBe(moveIndex(VOLT, 5));
    expect(a.last('s').me.cd[cdAt(5)]).toBeLessThanOrEqual(RECALL_LOCK);
    const focus = a.p.focus;
    a.put(FIELD.x + 12, FIELD.z);
    b.put(FIELD.x + 13.5, FIELD.z);
    run(sim, RECALL_LOCK);
    a.p.focus = focus;
    cast(a, SIXTH);
    run(sim, 0.1);
    expect([a.p.b.x, a.p.b.z]).toEqual([FIELD.x, FIELD.z]);
    expect(a.p.focus).toBeGreaterThanOrEqual(focus); // the way back is free
    expect(lost(b)).toBeCloseTo(mv.pop!.dmg * mul, 0);
    expect(b.p.st.slow).toBeGreaterThan(sim.now);
    expect(a.events('u').map((e) => e[1])).toContain(spark[1]);
    expect(a.last('s').me.cd[cdAt(5)]).toBeGreaterThan(mv.cd - 1);
  });
  test('a spark left alone goes out, and still costs the cooldown', () => {
    ready(VOLT, 30);
    const mv = MOVES[VOLT][5];
    cast(a, SIXTH);
    run(sim, mv.ttl! + 0.2);
    expect(a.last('s').me.cd[cdAt(5)]).toBeGreaterThan(mv.cd - 1);
    a.put(FIELD.x + 12, FIELD.z);
    a.p.cds.clear();
    cast(a, SIXTH); // this is a fresh spark, not a trip back to the dead one
    run(sim, 0.1);
    expect(a.p.b.x).toBeCloseTo(FIELD.x + 12, 3);
  });
});

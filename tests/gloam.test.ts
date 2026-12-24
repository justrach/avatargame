import { beforeEach, describe, expect, test } from 'vitest';
import {
  ACT_BURY, ACT_CALL, ACT_CHARGE, ACT_DAZE, ACT_ERUPT, ACT_LOB, ACT_MEND, ACT_RUSH, ACT_SWEEP, CHARGE_WINDUP, ERUPT_RADIUS, ERUPT_WINDUP, GLASSHORN, GLOAMLING, KNOT,
  KNOTLING, LOB_DELAY, MEND_WINDUP, MENDMOTH, MOBS, RIMEBACK, SWEEP_WINDUP, UNDERLURK, WICKEATER,
} from '../shared/mobs.ts';
import { EMBER, MOB_CHARGE, MOB_DRAIN, MOB_ERUPT, MOB_LOB, MOB_MEND, MOB_SWEEP, STONE } from '../shared/moves.ts';
import { F_HIDE, F_SHIELD } from '../shared/protocol.ts';
import { COPPER, DUNES, FROST, MEADOW, MIRE } from '../shared/world.ts';
import type { Mob } from '../server/gloam.ts';
import type { Sim } from '../server/sim.ts';
import { Client, FIELD, run, tame, world } from './helpers.ts';

// The newer Gloam: what each one does, and that it warns before it does it.

let sim: Sim;
let a: Client;

beforeEach(async () => {
  sim = world();
  tame(sim);
  a = await new Client(sim).join('Asha', EMBER);
  a.put(FIELD.x, FIELD.z);
});

const lost = (c: Client) => c.p.maxHp - c.p.hp;
const acts = (c: Client, m: Mob, act: number) => c.events('a').filter((e) => e[1] === m.id && e[2] === act);
const zones = (c: Client, move: number) => c.events('z').filter((e) => e[3] === move);
const dist = (m: Mob, c: Client) => Math.hypot(m.b.x - c.p.b.x, m.b.z - c.p.b.z);
/** Step until something is true, and say how long it took. */
const until = (ok: () => unknown, max = 12, each?: () => void) => {
  let t = 0;
  for (; t < max && !ok(); t += 1 / 30) {
    each?.();
    sim.tick(1 / 30);
  }
  expect(ok(), 'never happened').toBeTruthy();
  return t;
};
const mobRow = (c: Client, m: Mob) => (c.last('s').m as number[][]).find((r) => r[0] === m.id)!;

describe('Glasshorn', () => {
  test('it paints its run on the ground, then commits to it', () => {
    const m = sim.gloam.spawn(GLASSHORN, FIELD.x, FIELD.z + 12, 0);
    until(() => acts(a, m, ACT_CHARGE).length);
    const [z] = zones(a, MOB_CHARGE);
    expect(z[2]).toBe(m.id);
    expect(z[10]).toBe(CHARGE_WINDUP);
    // The strip points at the player it has picked.
    expect(Math.atan2(z[7], z[8])).toBeCloseTo(Math.atan2(a.p.b.x - m.b.x, a.p.b.z - m.b.z), 1);
    const from = { x: m.b.x, z: m.b.z };
    run(sim, CHARGE_WINDUP - 0.15);
    expect(lost(a)).toBe(0);
    expect(Math.hypot(m.b.x - from.x, m.b.z - from.z)).toBeLessThan(0.3); // planted while it winds up
    until(() => acts(a, m, ACT_RUSH).length, 1);
    until(() => lost(a) > 0, 1.2);
    expect(lost(a)).toBeCloseTo(MOBS[GLASSHORN].dmg, 0);
    expect(Math.hypot(a.p.b.vx, a.p.b.vz)).toBeGreaterThan(5); // bowled over
  });
  test('stepping off the strip makes it miss, and it cannot turn', () => {
    const m = sim.gloam.spawn(GLASSHORN, FIELD.x, FIELD.z + 12, 0);
    until(() => acts(a, m, ACT_CHARGE).length);
    a.put(FIELD.x + 6, FIELD.z);
    run(sim, CHARGE_WINDUP + 1);
    expect(lost(a)).toBe(0);
    // It ran the line it showed: straight down -z past where the player had been.
    expect(m.b.z).toBeLessThan(FIELD.z + 2);
    expect(Math.abs(m.b.x - FIELD.x)).toBeLessThan(1.5);
  });
  test('a wall across the strip stops it dead and leaves it reeling', () => {
    a.p.rec.el = STONE;
    a.p.rec.att = 31;
    const m = sim.gloam.spawn(GLASSHORN, FIELD.x, FIELD.z + 13, 0);
    until(() => acts(a, m, ACT_CHARGE).length);
    a.cmd({ cast: 2, ay: 0, ap: 0 }); // Rampart, raised toward it
    until(() => acts(a, m, ACT_DAZE).length, 3);
    expect(lost(a)).toBe(0);
    expect(m.st.stun).toBeGreaterThan(sim.now + 1);
    expect(m.rush).toBe(0);
  });
});

describe('Underlurk', () => {
  test('it lies buried and still until someone walks over it, then bursts out', () => {
    const m = sim.gloam.spawn(UNDERLURK, FIELD.x, FIELD.z + 12, 0);
    const at = { x: m.b.x, z: m.b.z };
    run(sim, 4);
    expect(m.st.hide).toBeGreaterThan(sim.now);
    expect(mobRow(a, m)[7] & F_HIDE).toBeTruthy();
    expect([m.b.x, m.b.z]).toEqual([at.x, at.z]);
    expect(acts(a, m, ACT_ERUPT)).toHaveLength(0);
    a.put(FIELD.x, FIELD.z + 7.4);
    const warned = until(() => acts(a, m, ACT_ERUPT).length, 2);
    expect(warned).toBeLessThan(0.3);
    // The ground it will break is marked for as long as it takes to come up.
    expect(zones(a, MOB_ERUPT)[0].slice(9, 11)).toEqual([ERUPT_RADIUS, ERUPT_WINDUP]);
    expect(lost(a)).toBe(0);
    const t = until(() => a.events('p').some((e) => e[1] === MOB_ERUPT), 2);
    expect(t).toBeGreaterThan(ERUPT_WINDUP - 0.2);
    expect(m.st.hide).toBe(0);
    expect(mobRow(a, m)[7] & F_HIDE).toBeFalsy();
    expect(lost(a)).toBe(0); // close enough to wake it, too far for the burst
    until(() => lost(a) > 0, 6); // and now it hunts
  });
  test('standing on it when it comes up hurts and throws you', () => {
    const m = sim.gloam.spawn(UNDERLURK, FIELD.x, FIELD.z + 12, 0);
    a.put(FIELD.x + 1, FIELD.z + 12);
    until(() => a.events('p').some((e) => e[1] === MOB_ERUPT), 2);
    expect(lost(a)).toBeCloseTo(MOBS[UNDERLURK].dmg, 0);
    expect(a.p.b.vy).toBeGreaterThan(3);
    expect(m.hp).toBe(m.maxHp);
  });
  test('shooting a buried one digs it up, and left alone it buries itself again', () => {
    const m = sim.gloam.spawn(UNDERLURK, FIELD.x, FIELD.z + 14, 0);
    run(sim, 1);
    a.cmd({ cast: 1, ay: 0, ap: -0.08 });
    until(() => acts(a, m, ACT_ERUPT).length, 2);
    until(() => m.st.hide === 0, 2);
    // Out of its reach for a while.
    a.put(FIELD.x + 70, FIELD.z);
    until(() => acts(a, m, ACT_BURY).length, 9);
    until(() => m.st.hide > sim.now, 2);
    expect(Math.hypot(m.homeX - m.b.x, m.homeZ - m.b.z)).toBeLessThan(0.5);
  });
});

describe('Mendmoth', () => {
  test('it threads a hurt creature, then heals and shields it', () => {
    a.put(FIELD.x, FIELD.z - 40);
    const g = sim.gloam.spawn(GLOAMLING, FIELD.x, FIELD.z + 8, 0);
    const m = sim.gloam.spawn(MENDMOTH, FIELD.x + 4, FIELD.z + 8, 0);
    g.hp = g.maxHp * 0.3;
    until(() => acts(a, m, ACT_MEND).length, 4);
    const thread = a.events('t').find((e) => e[4] === MOB_MEND)!;
    expect(thread.slice(2, 4)).toEqual([m.id, g.id]);
    expect(thread[5]).toBe(MEND_WINDUP);
    expect(g.hp).toBeCloseTo(g.maxHp * 0.3, 3);
    run(sim, MEND_WINDUP + 0.15);
    expect(g.hp).toBeCloseTo(g.maxHp * 0.55, 1);
    expect(g.st.shield).toBeGreaterThan(0);
    expect(mobRow(a, g)[7] & F_SHIELD).toBeTruthy();
    expect(a.events('h').at(-1)!.slice(1)).toEqual([g.id, Math.round(g.maxHp * 0.25 * 100) / 100]);
    // No second helping while the first shield holds.
    const n = acts(a, m, ACT_MEND).length;
    run(sim, 2);
    expect(acts(a, m, ACT_MEND).length).toBe(n);
  });
  test('stunning it while the thread is out breaks the heal', () => {
    a.put(FIELD.x, FIELD.z - 40);
    const g = sim.gloam.spawn(GLOAMLING, FIELD.x, FIELD.z + 8, 0);
    const m = sim.gloam.spawn(MENDMOTH, FIELD.x + 4, FIELD.z + 8, 0);
    g.hp = g.maxHp * 0.3;
    until(() => acts(a, m, ACT_MEND).length, 4);
    m.st.stun = sim.now + 0.6;
    run(sim, MEND_WINDUP + 0.3);
    expect(g.hp).toBeCloseTo(g.maxHp * 0.3, 3);
    expect(g.st.shield).toBe(0);
  });
  test('it never fights: alone with a player it only backs away', () => {
    const m = sim.gloam.spawn(MENDMOTH, FIELD.x, FIELD.z + 5, 0);
    run(sim, 3);
    expect(lost(a)).toBe(0);
    expect(dist(m, a)).toBeGreaterThan(9);
    expect(a.events('a')).toHaveLength(0);
  });
});

describe('Gloamknot', () => {
  test('killing one throws out three Knotlings that go for the killer; they do not split again', () => {
    const m = sim.gloam.spawn(KNOT, FIELD.x, FIELD.z + 6, 0);
    m.hp = 3;
    a.cmd({ cast: 1, ay: 0, ap: 0 });
    until(() => !sim.mobs.has(m.id), 1);
    const young = [...sim.mobs.values()];
    expect(young.map((k) => k.mob)).toEqual([KNOTLING, KNOTLING, KNOTLING]);
    for (const k of young) {
      expect(k.target).toBe(a.p.id);
      expect(Math.hypot(k.b.vx, k.b.vz)).toBeGreaterThan(3); // flung outward
    }
    until(() => lost(a) > 0, 5);
    for (const k of young) {
      k.hp = 1;
      k.hurtBy.set(a.p.id, sim.now);
    }
    a.p.rec.el = EMBER;
    for (const k of young) sim.gloam.provoke(k, a.p);
    a.put(FIELD.x, FIELD.z);
    until(() => {
      a.p.cds.clear();
      a.p.focus = 100;
      a.p.hp = a.p.maxHp;
      const k = [...sim.mobs.values()][0];
      if (k) a.cmd({ cast: 2, ay: Math.atan2(k.b.x - a.p.b.x, k.b.z - a.p.b.z), ap: 0 });
      return sim.mobs.size === 0;
    }, 15);
    expect(sim.mobs.size).toBe(0);
  });
});

describe('Rimeback', () => {
  test('it marks where its shard will fall, and the shard only hurts whoever is still there', () => {
    const m = sim.gloam.spawn(RIMEBACK, FIELD.x, FIELD.z + 15, 0);
    until(() => zones(a, MOB_LOB).length);
    const z = zones(a, MOB_LOB)[0];
    expect(acts(a, m, ACT_LOB)).toHaveLength(1);
    expect(z[10]).toBe(LOB_DELAY);
    expect(Math.hypot(z[4] - a.p.b.x, z[6] - a.p.b.z)).toBeLessThan(1);
    run(sim, LOB_DELAY - 0.15);
    expect(lost(a)).toBe(0);
    run(sim, 0.3);
    expect(lost(a)).toBeCloseTo(MOBS[RIMEBACK].dmg, 0);
    expect(a.p.st.slow).toBeGreaterThan(sim.now);
    // The next one, sidestepped.
    a.p.hp = a.p.maxHp;
    const n = zones(a, MOB_LOB).length;
    until(() => zones(a, MOB_LOB).length > n);
    a.put(FIELD.x + 7, FIELD.z);
    run(sim, LOB_DELAY + 0.2);
    expect(lost(a)).toBe(0);
  });
  test('it keeps its distance instead of closing in', () => {
    const m = sim.gloam.spawn(RIMEBACK, FIELD.x, FIELD.z + 5, 0);
    run(sim, 5, () => (a.p.hp = a.p.maxHp));
    expect(dist(m, a)).toBeGreaterThan(8);
  });
});

describe('Wickeater', () => {
  const beacon = () => sim.gen.landmarksNear(0, 0, 700).find((l) => l.kind === 'beacon')!;
  /** Hold the player a fixed way off the elite and keep them alive, so a long fight can be watched. */
  const hold = (m: Mob, gap: number) => () => {
    a.put(m.b.x, m.b.z - gap);
    a.p.hp = a.p.maxHp;
  };

  test('one comes for a beacon on its own, and the people nearby are told', async () => {
    sim = world();
    a = await new Client(sim).join('Asha', EMBER);
    const at = beacon();
    a.put(at.x + 20, at.z);
    sim.gloam.tick = ((tick) => (dt: number) => {
      (sim.gloam as any).spawnIn = 9; // nothing else, so the test is about the elite alone
      tick.call(sim.gloam, dt);
    })(sim.gloam.tick);
    run(sim, 101);
    const m = sim.gloam.elite!;
    expect(m.mob).toBe(WICKEATER);
    expect(MOBS[WICKEATER].boss).toBe(true);
    expect(a.of('toast').some((t) => /Wickeater is gnawing/.test(t.m))).toBe(true);
    // Its health bar is for whoever is close enough to do something about it.
    a.put(m.b.x + 30, m.b.z);
    run(sim, 1.2);
    expect(a.last('boss')).toMatchObject({ name: 'Wickeater' });
    expect(a.last('boss').hp).toBeGreaterThan(0);
    // Out of sight, the bar goes away. The creature does not.
    a.put(m.b.x + 600, m.b.z);
    run(sim, 1.5);
    expect(a.last('boss').hp).toBe(0);
    expect(sim.gloam.elite).toBe(m);
  });
  test('its sweep is shown as a fan before it lands, and the fan is where it hits', () => {
    const m = sim.gloam.rouseElite(beacon());
    m.spent = true;
    const stay = hold(m, 5);
    until(() => zones(a, MOB_SWEEP).length, 8, stay);
    const z = zones(a, MOB_SWEEP)[0];
    expect(z[10]).toBe(SWEEP_WINDUP);
    expect(acts(a, m, ACT_SWEEP)).toHaveLength(1);
    a.p.hp = a.p.maxHp;
    run(sim, SWEEP_WINDUP - 0.15);
    expect(lost(a)).toBe(0);
    run(sim, 0.3);
    expect(lost(a)).toBeGreaterThan(MOBS[WICKEATER].dmg - 1);
    // Behind it, the next one misses.
    const n = zones(a, MOB_SWEEP).length;
    until(() => zones(a, MOB_SWEEP).length > n, 8, stay);
    const dir = zones(a, MOB_SWEEP).at(-1)!;
    a.put(m.b.x - dir[7] * 5, m.b.z - dir[8] * 5);
    a.p.hp = a.p.maxHp;
    run(sim, SWEEP_WINDUP + 0.2);
    expect(lost(a)).toBe(0);
  });
  test('from range it throws three shards and feeds through a line that distance breaks', () => {
    const m = sim.gloam.rouseElite(beacon());
    m.spent = true;
    const stay = hold(m, 13);
    until(() => zones(a, MOB_LOB).length, 10, stay);
    expect(zones(a, MOB_LOB)).toHaveLength(3);
    m.hp = m.maxHp * 0.6;
    const drains = () => a.events('t').filter((e) => e[4] === MOB_DRAIN).length;
    const n = drains();
    until(() => drains() > n, 60, stay);
    expect(sim.tethers.size).toBe(1);
    const before = m.hp;
    run(sim, 1.2, () => a.put(m.b.x, m.b.z - 12)); // not healed here: the drain has to bite
    expect(lost(a)).toBeGreaterThan(0);
    expect(m.hp).toBeGreaterThan(before);
    a.put(m.b.x, m.b.z - 40);
    run(sim, 0.2);
    expect(sim.tethers.size).toBe(0);
  });
  test('at half health it calls three Knotlings, once', () => {
    const m = sim.gloam.rouseElite(beacon());
    const stay = hold(m, 6);
    run(sim, 2, stay);
    expect(acts(a, m, ACT_CALL)).toHaveLength(0);
    m.hp = m.maxHp * 0.45;
    until(() => acts(a, m, ACT_CALL).length, 8, stay);
    until(() => [...sim.mobs.values()].filter((k) => k.mob === KNOTLING).length === 3, 2, stay);
    run(sim, 8, stay);
    expect(acts(a, m, ACT_CALL)).toHaveLength(1);
  });
  test('driving it off pays the players and their guild, and clears the bar', async () => {
    await a.send({ t: 'guild', op: 'create', name: 'Night Moths', tag: 'moth', col: 2 });
    const score = sim.social.guilds.get(a.p.rec.gid)!.score;
    const at = beacon();
    a.put(at.x, at.z);
    const m = sim.gloam.rouseElite(at);
    expect(a.last('boss')).toMatchObject({ name: 'Wickeater', place: at.name });
    a.put(m.b.x, m.b.z - 6);
    m.hp = 2;
    a.p.hp = a.p.maxHp;
    a.p.dead = false;
    a.cmd({ cast: 1, ay: 0, ap: 0 });
    until(() => !sim.gloam.elite, 2);
    expect(a.p.rec.lvl).toBeGreaterThan(1);
    expect(a.last('boss').hp).toBe(0);
    expect(a.of('toast').some((t) => /Asha drove the Wickeater off/.test(t.m))).toBe(true);
    expect(sim.social.guilds.get(a.p.rec.gid)!.score).toBe(score + 15);
  });
});

test('each land has its own mix of creatures, and every new kind grows somewhere', () => {
  const choose = (x: number, z: number): number => (sim.gloam as any).choose(x, z, [{ mob: GLOAMLING }], false);
  const seen = new Map<number, Set<number>>();
  for (let x = -2600; x <= 2600; x += 130)
    for (let z = -2600; z <= 2600; z += 130) {
      const biome = sim.gen.climate(x, z).biome;
      if (!seen.has(biome)) seen.set(biome, new Set());
      for (let i = 0; i < 6; i++) seen.get(biome)!.add(choose(x, z));
    }
  for (const biome of [MEADOW, COPPER, DUNES, FROST, MIRE]) expect(seen.get(biome)?.size ?? 0, `biome ${biome}`).toBeGreaterThanOrEqual(4);
  const all = new Set([...seen.values()].flatMap((s) => [...s]));
  for (const kind of [KNOT, GLASSHORN, UNDERLURK, MENDMOTH, RIMEBACK]) expect(all.has(kind), MOBS[kind].name).toBe(true);
  // Things that only come from somewhere else never just grow.
  for (const kind of [KNOTLING, WICKEATER]) expect(all.has(kind), MOBS[kind].name).toBe(false);
  // Each land's commonest newcomer is its own.
  const top = (biome: number, kind: number) => expect(seen.get(biome)!.has(kind), `${MOBS[kind].name} in ${biome}`).toBe(true);
  top(COPPER, UNDERLURK);
  top(DUNES, GLASSHORN);
  top(FROST, RIMEBACK);
  top(MIRE, KNOT);
});

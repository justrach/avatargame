import { beforeEach, expect, test } from 'vitest';
import { addTether } from '../server/arts.ts';
import { addShot, addZone, strike } from '../server/combat.ts';
import type { Sim } from '../server/sim.ts';
import { CAST_DODGE, DODGE, EMBER, FOCUS_REGEN, MAX_FOCUS, TIDE } from '../shared/moves.ts';
import { STEP } from '../shared/physics.ts';
import { Client, FIELD, noMobs, run, world } from './helpers.ts';

let sim: Sim;
let attacker: Client;
let wick: Client;

beforeEach(async () => {
  sim = world();
  noMobs(sim);
  attacker = await new Client(sim).join('Coal', EMBER);
  wick = await new Client(sim).join('Rain', TIDE);
  attacker.put(FIELD.x, FIELD.z);
  wick.put(FIELD.x, FIELD.z + 5);
});

function dodge() {
  wick.cmd({ cast: CAST_DODGE, yaw: Math.PI });
  sim.tick(STEP);
}

const hit = (damage = 10) => strike(sim, attacker.p, wick.p, EMBER, { burn: 2 }, damage, 0, 1);

test('a perfectly timed dodge refunds focus and builds glow only once, then resets on the next dodge', () => {
  wick.p.focus = 50;
  dodge();
  expect(wick.p.focus).toBeCloseTo(50 - DODGE.cost + STEP * FOCUS_REGEN);
  attacker.cmd({ cast: 2 }); // Bellows
  sim.tick(STEP);
  expect(wick.events('perfect')).toEqual([['perfect', wick.p.id, DODGE.perfectGlow]]);
  expect(hit()).toBe(false);
  sim.tick(STEP);
  expect(wick.p.focus).toBeCloseTo(50 + 3 * STEP * FOCUS_REGEN);
  expect(wick.p.glow).toBe(DODGE.perfectGlow);
  expect(wick.p.hp).toBe(wick.p.maxHp);
  expect(wick.p.st.burn).toBe(0);
  expect(wick.events('perfect')).toEqual([['perfect', wick.p.id, DODGE.perfectGlow]]);
  expect(attacker.events('perfect')).toEqual(wick.events('perfect'));

  run(sim, DODGE.cd);
  wick.p.glow = 97;
  wick.p.focus = MAX_FOCUS;
  dodge();
  expect(hit()).toBe(false);
  expect(wick.p.focus).toBe(MAX_FOCUS);
  expect(wick.p.glow).toBe(100);
  sim.tick(STEP);
  expect(wick.events('perfect').at(-1)).toEqual(['perfect', wick.p.id, 3]);
});

test('the rest of a dodge still protects without a bonus', () => {
  dodge();
  run(sim, DODGE.perfectWindow);
  expect(hit()).toBe(false);
  expect(wick.p.glow).toBe(0);
  run(sim, DODGE.iframes - DODGE.perfectWindow);
  expect(hit()).toBe(true);
  expect(wick.events('perfect')).toEqual([]);
});

test('attacking out of a dodge ends protection and the chance to earn a refund', () => {
  dodge();
  wick.cmd({ cast: 1 });
  sim.tick(STEP);
  expect(hit()).toBe(true);
  sim.tick(STEP);
  expect(wick.events('perfect')).toEqual([]);
});

test('respawn clears a pending perfect dodge and spawn protection cannot earn one', () => {
  dodge();
  sim.revive(wick.p, FIELD.x, FIELD.z + 5);
  expect(hit()).toBe(false);
  wick.p.cds.clear();
  dodge();
  expect(hit()).toBe(false);
  expect(wick.p.glow).toBe(0);
});

test('allies, harmless effects and ongoing ground and tether damage cannot cash in the dodge', () => {
  dodge();
  attacker.p.rec.gid = wick.p.rec.gid = 'friends';
  expect(hit()).toBe(false);
  attacker.p.rec.gid = wick.p.rec.gid = '';
  expect(hit(0)).toBe(false);
  const { x, z } = wick.p.b;
  addZone(sim, attacker.p, EMBER, 3, { dps: 10, burn: 1 }, 1, x, z, { r: 4, ttl: 2 });
  addTether(sim, attacker.p, wick.p, TIDE, 10, { dps: 4, leash: 10, snap: 20, ttl: 2 }).next = sim.now;
  sim.tick(STEP);
  expect(wick.p.glow).toBe(0);
  expect(hit()).toBe(false);
  expect(wick.p.glow).toBe(DODGE.perfectGlow);
});

// A fast enough shot to pass multiple bodies and a possible wall in one step.
function shoot() {
  const { x, y, z } = attacker.p.b;
  addShot(sim, attacker.p, EMBER, 0, { radius: 0.5 }, 9, x, y + 1, z, 0, 0, 9 / STEP);
  sim.tick(STEP);
}

test('a shot passes through the dodger and still hits the next player', async () => {
  const behind = await new Client(sim).join('Moth');
  behind.put(FIELD.x, FIELD.z + 7);
  dodge();
  shoot();
  expect(wick.events('perfect')).toEqual([['perfect', wick.p.id, DODGE.perfectGlow]]);
  expect(wick.p.hp).toBe(wick.p.maxHp);
  expect(behind.p.hp).toBe(behind.p.maxHp - 9);
});

test.each(['wall', 'player'])('a shot stopped by a nearer %s cannot reward the dodger', async (blocker) => {
  const { x, y, z } = attacker.p.b;
  if (blocker === 'wall') sim.walls.push({ id: sim.id(), x, z: z + 2, top: y + 3, r: 0.9, ends: sim.now + 5 });
  else (await new Client(sim).join('Moth')).put(x, z + 2);
  dodge();
  shoot();
  expect(sim.shots.size).toBe(0);
  expect(wick.events('perfect')).toEqual([]);
});

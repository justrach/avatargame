import { expect, test } from 'vitest';
import { newBody, stepBody, STEP } from '../shared/physics.ts';
import { rng } from '../shared/noise.ts';
import { CHUNK, HEARTH_Y, realmSeed, WorldGen } from '../shared/world.ts';

const seeds = ['main', 'test', 'a', 'friends', 'zz-9'];

test('two generators with the same seed agree exactly, whatever order they are asked in', () => {
  const a = new WorldGen(realmSeed('main'));
  const b = new WorldGen(realmSeed('main'));
  b.groundAt(900, -4000);
  b.propsIn(3, 3);
  const r = rng(1);
  for (let i = 0; i < 400; i++) {
    const x = (r() - 0.5) * 6000;
    const z = (r() - 0.5) * 6000;
    expect(b.groundAt(x, z)).toBe(a.groundAt(x, z));
  }
  expect(b.propsIn(-4, 7)).toEqual(a.propsIn(-4, 7));
  expect(new WorldGen(realmSeed('other')).groundAt(700, 700)).not.toBe(a.groundAt(700, 700));
});

test('terrain is continuous across chunk borders', () => {
  const g = new WorldGen(realmSeed('main'));
  for (let i = -40; i < 40; i++) {
    const z = i * 13.7;
    expect(Math.abs(g.groundAt(CHUNK * 2 - 1e-4, z) - g.groundAt(CHUNK * 2 + 1e-4, z))).toBeLessThan(0.01);
    expect(Math.abs(g.groundAt(z, -CHUNK * 3 - 1e-4) - g.groundAt(z, -CHUNK * 3 + 1e-4))).toBeLessThan(0.01);
  }
});

test.each(seeds)('realm %s: hearth is flat and all five shrines are close and dry', (realm) => {
  const g = new WorldGen(realmSeed(realm));
  for (let a = 0; a < 6.28; a += 0.4) expect(g.groundAt(Math.sin(a) * 40, Math.cos(a) * 40)).toBeCloseTo(HEARTH_Y, 1);
  const near = g.landmarksNear(0, 0, 520);
  const shrines = near.filter((m) => m.kind === 'shrine' && Math.abs(m.x) < 384 && Math.abs(m.z) < 384);
  expect(new Set(shrines.map((m) => m.el)).size).toBe(5);
  for (const m of near) {
    expect(g.groundAt(m.x, m.z)).toBeGreaterThan(1.5);
    expect(g.slopeAt(m.x + 5, m.z)).toBeLessThan(0.3);
  }
  expect(near.some((m) => m.kind === 'beacon')).toBe(true);
});

test('walking anywhere never drops you through the world', () => {
  const g = new WorldGen(realmSeed('main'));
  const r = rng(7);
  for (let run = 0; run < 12; run++) {
    const x = (r() - 0.5) * 3000;
    const z = (r() - 0.5) * 3000;
    const b = newBody(x, g.groundAt(x, z), z);
    let a = r() * 6.28;
    for (let i = 0; i < 500; i++) {
      if (i % 60 === 0) a += r() - 0.5;
      stepBody(b, { mx: Math.sin(a), mz: Math.cos(a), btn: r() < 0.1 ? 1 : 0 }, { speed: 1.3, locked: false, tide: false, gale: true }, g, [], STEP);
      expect(Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz)).toBe(true);
      expect(b.y).toBeGreaterThanOrEqual(g.groundAt(b.x, b.z) - 0.01);
    }
  }
});

test('every biome exists within a reasonable walk', () => {
  const g = new WorldGen(realmSeed('main'));
  const seen = new Set<number>();
  for (let x = -2500; x <= 2500; x += 60) for (let z = -2500; z <= 2500; z += 60) seen.add(g.climate(x, z).biome);
  expect(seen.size).toBe(5);
});

import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SparkPool } from '../client/src/sparks.ts';

const wasm = new WebAssembly.Module(readFileSync(new URL('../client/src/sparks.wasm', import.meta.url)));
const load = (imports: WebAssembly.Imports) => WebAssembly.instantiate(wasm, imports);

function seed(pool: SparkPool) {
  for (const i of [0, 1, pool.n - 1]) {
    pool.pos.set([3, 7, 11], 3 * i);
    pool.vel.set([4, 1, -2], 3 * i);
    pool.a.set([0.6, 0.6, 0.4, 12], 4 * i);
    pool.c0.set([1, 0.25, 0.4], 3 * i);
    pool.c1.set([0.1, 0.8, 0.2], 3 * i);
    pool.curl[i] = i === 0 ? -6 : i === 1 ? 6 : 0;
    pool.drag[i] = i === 0 ? 0 : 1.4;
  }
}

test('the shipped WASM updates the same Three.js views as the fallback, including the last spark', async () => {
  const pool = new SparkPool(3600, load);
  const js = new SparkPool(3600);
  const positions = pool.pos;
  seed(pool);
  seed(js);
  // The game may already be drawing a frame while the module loads.
  pool.step(0.01);
  js.step(0.01);
  expect(await pool.ready).toBe(true);
  expect(await js.ready).toBe(false);
  for (const dt of [0.1, 0.016, 0.033, 0.02, 0.05]) {
    pool.step(dt);
    js.step(dt);
    for (const key of ['vel', 'a', 'pos', 'col', 'size'] as const) {
      const width = pool[key].length / pool.n;
      for (const i of [0, 1, 2, pool.n - 1]) {
        for (let k = 0; k < width; k++) {
          expect(pool[key][i * width + k]).toBeCloseTo(js[key][i * width + k], 4);
        }
      }
    }
  }
  expect(pool.pos).toBe(positions);
  expect(pool.pos.at(-1)).toBeLessThan(11);
  expect(pool.vel[2]).toBeLessThan(0);
  expect(pool.vel[5]).toBeGreaterThan(0);
  expect(Math.hypot(pool.vel[0], pool.vel[2])).toBeCloseTo(Math.hypot(4, 2), 5);
  for (let i = 0; i < 5; i++) pool.step(0.1);
  expect(pool.size.every((x) => x === 0)).toBe(true);
  expect(pool.col[3]).toBe(0);
  const x = pool.pos[0];
  pool.step(0.1);
  expect(pool.pos[0]).toBe(x);
});

test('a blocked WebAssembly module leaves live particle motion and expiry intact', async () => {
  const pool = new SparkPool(3, async () => { throw new Error('Blocked by policy'); });
  seed(pool);
  expect(await pool.ready).toBe(false);
  pool.step(0.05);
  expect(pool.size[0]).toBeGreaterThan(0);
  expect(pool.pos[0]).toBeGreaterThan(3);
  for (let i = 0; i < 6; i++) pool.step(0.1);
  expect(pool.size[0]).toBe(0);
  expect(pool.col[3]).toBe(0);
});

import { InstancedMesh, Matrix4, Scene, Vector3 } from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import { LanternRun } from '../client/src/lantern-run.ts';
import { REPLAY_KEY } from '../client/src/lantern-echo.ts';
import { newBody, STEP, stepBody } from '../shared/physics.ts';
import { HEARTH_Y, realmSeed, WorldGen } from '../shared/world.ts';

afterEach(() => vi.unstubAllGlobals());

const point = (x: number, z: number, height = 0) => new Vector3(x, HEARTH_Y + height, z);

// Steer a level-one Wick at the displayed gold arch using actual game movement.
function lap(speed: number, splits: string[] = [], scene = new Scene(), run = new LanternRun(scene)) {
  const gen = new WorldGen(realmSeed('main'));
  const b = newBody(-5, HEARTH_Y, -9);
  const mods = { locked: false, speed, tide: false, gale: false };
  let hits = 0;
  for (let frame = 0; frame < 1500; frame++) {
    const now = frame * STEP;
    const result = run.update(point(b.x, b.z), now, true);
    if (result?.hit) {
      hits++;
      splits.push(result.label);
    }
    if (result?.finish) {
      expect(hits).toBe(12); // start, ten more arches, then home
      expect(run.update(point(b.x, b.z), now + STEP, true)).toEqual({ label: result.label, hit: false, finish: false });
      return result.label;
    }
    const { x, z } = scene.children[0].children[0].position;
    const d = Math.hypot(x - b.x, z - b.z) || 1;
    stepBody(b, { mx: (x - b.x) / d, mz: (z - b.z) / d, btn: 0 }, mods, gen, [], STEP);
  }
  throw new Error('Could not complete the course');
}

function store() {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key), setItem: (key: string, value: string) => items.set(key, value) });
  return items;
}

test('the visible course is runnable, and only faster laps replace the local record and splits', () => {
  const items = store();
  expect(lap(1)).toMatch(/^New best/);
  const first = Number(items.get('ww.lanternRun.v1'));
  const echo = items.get(REPLAY_KEY)!;
  expect(first).toBeGreaterThan(20);
  expect(JSON.parse(echo).path.length).toBe(3 * (Math.floor(first * 10) + 1));
  expect(JSON.parse(echo).splits.at(-1)).toBe(first);
  const slow: string[] = [];
  expect(lap(0.8, slow)).toContain(`Best ${first.toFixed(2)}s`);
  expect(slow.slice(1, 11).every(label => label.includes('behind'))).toBe(true);
  expect(Number(items.get('ww.lanternRun.v1'))).toBe(first);
  expect(items.get(REPLAY_KEY)).toBe(echo);
  const fast: string[] = [];
  expect(lap(1.2, fast)).toMatch(/^New best/);
  expect(fast.slice(1, 11).every(label => label.includes('ahead'))).toBe(true);
  expect(Number(items.get('ww.lanternRun.v1'))).toBeLessThan(first);
  expect(items.get(REPLAY_KEY)).not.toBe(echo);
});

test('a saved firefly replays on the clock, paints a trail, and disappears on reset', () => {
  const items = store();
  lap(1);
  const { path } = JSON.parse(items.get(REPLAY_KEY)!);
  const scene = new Scene();
  const run = new LanternRun(scene);
  const echo = scene.getObjectByName('Lantern Echo') as InstancedMesh;
  const head = new Matrix4();
  expect(echo.visible).toBe(false);
  run.update(point(-5, -17), 0, true);
  expect(run.update(point(-5, -19), 0.2, true)?.label).toContain('Race your best');
  expect(echo.visible).toBe(true);
  echo.getMatrixAt(0, head);
  expect(head.elements[14]).toBeCloseTo(path[5] / 100, 4); // 0.1 s after the gate
  run.update(point(-5, -19), 0.25, true);
  echo.getMatrixAt(0, head);
  expect(head.elements[14]).toBeCloseTo((path[5] + path[8]) / 200, 4);
  run.update(point(-5, -19), 0.6, true);
  echo.getMatrixAt(0, head);
  expect(head.elements[12]).toBeGreaterThan(-4);
  expect(echo.count).toBe(11);
  expect(echo.instanceMatrix.array.every(Number.isFinite)).toBe(true);
  run.update(point(0, -9), 0.7, true);
  expect(echo.visible).toBe(false);
});

test('old time-only records, stale replays and malformed paths never draw a ghost', () => {
  const items = store();
  lap(1);
  const record = JSON.parse(items.get(REPLAY_KEY)!);
  const best = Number(items.get('ww.lanternRun.v1'));
  for (const raw of ['', 'oops', JSON.stringify({ ...record, splits: record.splits.slice(1) }),
    JSON.stringify({ ...record, path: record.path.slice(1) }), JSON.stringify({ ...record, path: record.path.map(() => 1e9) })]) {
    items.set(REPLAY_KEY, raw);
    const splits: string[] = [];
    expect(lap(0.9, splits)).toContain(`Best ${best.toFixed(2)}s`);
    expect(splits[0]).toContain('Lantern Run');
  }
  items.set(REPLAY_KEY, JSON.stringify(record));
  items.set('ww.lanternRun.v1', '23.7');
  const splits: string[] = [];
  expect(lap(0.9, splits)).toContain('Best 23.70s');
  expect(splits[0]).toContain('Lantern Run');
});

test('a Wick can still finish if local storage is blocked', () => {
  const denied = () => { throw new Error('storage disabled'); };
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
  const scene = new Scene();
  const run = new LanternRun(scene);
  expect(lap(1, [], scene, run)).toMatch(/^New best/);
  const splits: string[] = [];
  expect(lap(1, splits, scene, run)).toContain('Best');
  expect(splits[1]).toContain('Neck and neck');
});

test('only a crossing inside the opening counts, even between frames', () => {
  const run = new LanternRun(new Scene());
  run.update(point(-9, -17), 0, true);
  expect(run.update(point(-9, -19), 0.1, true)?.hit).toBe(false);
  run.update(point(-5, -19, 5), 0.3, true);
  expect(run.update(point(-5, -17, 5), 0.4, true)?.hit).toBe(false);
  run.update(point(-5, -17), 0.6, true);
  expect(run.update(point(-5, -19), 0.8, true)?.label).toContain('1/11 · 0.1s');
  expect(run.update(point(-5, -17), 1, true)?.hit).toBe(false);
});

test('leaving, teleporting or waiting out a leg cancels the attempt', () => {
  const scene = new Scene();
  const run = new LanternRun(scene);
  const start = point(-5, -17);
  const through = point(-5, -19);
  run.update(start, 0, true);
  expect(run.update(through, 0.1, true)?.hit).toBe(true);
  expect(run.update(point(-5, -29), 0.2, true)?.label).toContain('Cross the gold ring');
  run.update(start, 0.3, true);
  expect(run.update(through, 0.4, true)?.hit).toBe(true);
  expect(run.update(through, 0.5, false)).toBeNull();
  expect(scene.children[0].visible).toBe(false);
  run.update(start, 0.6, true);
  expect(run.update(through, 0.7, true)?.hit).toBe(true);
  for (let i = 1; i <= 150; i++) run.update(through, 0.7 + i / 10, true);
  expect(run.update(through, 15.8, true)?.label).toContain('Cross the gold ring');
  expect(run.update(point(0, -50), 15.9, true)).toBeNull();
  expect(scene.children[0].visible).toBe(false);
});

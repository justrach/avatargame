import { afterEach, expect, test, vi } from 'vitest';
import { SURFACES } from '../client/src/surface/index.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

test('Safari batches uploads and sends the entire atlas again after context loss or a filter change', async () => {
  const { setDetail, restoreDetail, surfaceUniforms } = await import('../client/src/detail.ts');
  const workers: Worker[] = [];
  vi.stubGlobal('navigator', { hardwareConcurrency: 12 });
  vi.stubGlobal('Worker', class {
    constructor() { workers.push(this as unknown as Worker); }
    postMessage() {}
    terminate() {}
  });
  setDetail(1, 4, 512, 2);
  expect(workers).toHaveLength(2);
  const atlas = surfaceUniforms.uSurfA.value;
  const uploaded = () => {
    atlas.clearLayerUpdates();
    atlas.onUpdate!(atlas);
  };
  const reply = (layer: number) => workers[layer % 2].onmessage!(
    new MessageEvent('message', { data: { layer, a: new Uint8Array(4), b: new Uint8Array(1) } }));
  uploaded();
  const version = atlas.version;
  [0, 1, 2].forEach(reply);
  expect(atlas.version).toBe(version);
  reply(3);
  expect(atlas.version).toBe(version + 1);
  expect([...atlas.layerUpdates]).toEqual([0, 1, 2, 3]);
  restoreDetail();
  [4, 5, 6, 7].forEach(reply);
  expect(atlas.layerUpdates.size).toBe(0);
  uploaded();
  [8, 9, 10, 11].forEach(reply);
  expect(atlas.layerUpdates.size).toBe(4);
  setDetail(1, 2, 512, 2);
  expect(atlas.layerUpdates.size).toBe(0);
  uploaded();
  reply(12);
  for (const worker of workers) worker.onmessage!(new MessageEvent('message', { data: { done: true } }));
  expect([...atlas.layerUpdates]).toEqual([12]);
});

test('a slow device paints each layer once and keeps the atlas through preset changes', async () => {
  const { setDetail, surfaceUniforms } = await import('../client/src/detail.ts');
  const { uSurfA, uSurfB } = surfaceUniforms;
  const jobs: { size: number; first: number; step: number }[] = [];
  const workers: Worker[] = [];
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.stubGlobal('Worker', class {
    constructor() { workers.push(this as unknown as Worker); }
    postMessage(job: typeof jobs[number]) { jobs.push(job); }
    terminate = vi.fn();
  });
  expect(uSurfA.value.image.width).toBe(1);
  setDetail(.82, 1, 256);
  expect(jobs).toEqual([{ size: 256, first: 0, step: 2 }, { size: 256, first: 1, step: 2 }]);
  const { value: atlas } = uSurfA;
  expect(atlas.image.data).toHaveLength(256 * 256 * 4 * SURFACES.length);
  const a = new Uint8Array(4 * 256 * 256).fill(31);
  const b = new Uint8Array(256 * 256).fill(62);
  workers[1].onmessage!(new MessageEvent('message', { data: { layer: 1, a, b } }));
  expect(atlas.image.data![0]).toBe(128);
  expect(atlas.image.data![a.length]).toBe(31);
  expect(uSurfB.value.image.data![b.length]).toBe(62);
  setDetail(1, 4, 256);
  expect(jobs).toHaveLength(2);
  expect(uSurfA.value).toBe(atlas);
  expect(atlas.anisotropy).toBe(4);
  workers[1].onmessage!(new MessageEvent('message', { data: { done: true } }));
  expect(workers[1].terminate).toHaveBeenCalledOnce();
});

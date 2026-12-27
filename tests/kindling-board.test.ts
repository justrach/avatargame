import { afterEach, expect, test, vi } from 'vitest';
import { CELLS, G_FORD, G_MEADOW, N, at } from '../shared/kindling.ts';
import { Board } from '../client/src/kindling/board.ts';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const pixels = new Uint8ClampedArray(CELLS * 4);
  const tile = { createImageData: () => ({ data: pixels }), putImageData: vi.fn(), canvas: {} };
  const screen = { fillRect: vi.fn(), drawImage: vi.fn() };
  const cv = {
    width: 800, height: 600,
    getContext: (name: string) => name === '2d' ? screen : null,
  } as unknown as HTMLCanvasElement;
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => tile }) });
  const board = new Board(cv);
  const pixel = (c: number) => [...pixels.subarray(c * 4, c * 4 + 4)];
  return { board, tile, screen, pixel };
}

function draw(board: Board) {
  board.draw(1000, 1 / 60);
}

test('without WebGL the map follows the same camera and only rerasterizes changes', () => {
  const { board, tile, screen, pixel } = setup();
  expect(board.ok).toBe(true);
  const owner = new Uint8Array(CELLS);
  const c = at(10, 40);
  owner[c] = 1;
  board.you = 1;
  board.palette([0, 0xff0000, 0x00ff00]);
  board.reset(owner);
  board.x = 10;
  board.y = 40;
  board.scale = 0.25;
  draw(board);
  expect(pixel(c)).toEqual([255, 0, 0, 255]);
  expect(screen.drawImage).toHaveBeenCalledWith(tile.canvas, 360, 140, N * 4, N * 4);
  board.x = 20;
  board.scale = 0.5;
  draw(board);
  expect(tile.putImageData).toHaveBeenCalledTimes(1);
  expect(screen.drawImage).toHaveBeenLastCalledWith(tile.canvas, 360, 220, N * 2, N * 2);

  board.gutter(owner, new Uint8Array(CELLS));
  draw(board);
  expect(pixel(c)[0]).toBeLessThan(150);
  board.gutter(owner, owner);
  draw(board);
  expect(pixel(c)[0]).toBe(255);
  board.change(c, 2, 1050);
  draw(board);
  expect(pixel(c)).toEqual([0, 255, 0, 255]);
  board.palette([0, 0xff0000, 0x0000ff]);
  draw(board);
  expect(pixel(c)).toEqual([0, 0, 255, 255]);
});

test('the 2D board requests just the field, ignores stale rounds and shows blocked ground', () => {
  const { board, pixel } = setup();
  const job = { postMessage: vi.fn(), onmessage: (_e: unknown) => {} };
  vi.stubGlobal('Worker', class { constructor() { return job; } });
  board.paint('main', 7);
  expect(job.postMessage).toHaveBeenCalledExactlyOnceWith({ realm: 'main', round: 7, field: true, from: 0, to: 0 });
  const ground = new Uint8Array(CELLS);
  ground[1] = G_MEADOW;
  ground[2] = G_FORD;
  const field = { ground, marks: [], land: 2, cx: 0, cz: 0 };
  job.onmessage({ data: { round: 6, field } });
  expect(board.field).toBeNull();
  job.onmessage({ data: { round: 7, field } });
  job.onmessage({ data: { round: 7, from: 0, to: 0, picture: new Uint8ClampedArray() } });
  expect(board.field).toBe(field);
  draw(board);
  expect(pixel(0)[0]).toBeLessThan(pixel(1)[0]);
  expect(pixel(1)).not.toEqual(pixel(2));
});

test.each([() => null, () => { throw new Error('Canvas drawing disabled'); }])(
  'the board reports unavailable when neither canvas context opens', getContext => {
    const board = new Board({ getContext } as unknown as HTMLCanvasElement);
    expect(board.ok).toBe(false);
    expect(() => draw(board)).not.toThrow();
  },
);

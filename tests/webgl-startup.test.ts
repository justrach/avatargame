import { afterEach, expect, test, vi } from 'vitest';
import { requestWebGL2 } from '../client/src/webgl.ts';

const game = vi.hoisted(() => ({ start: vi.fn(), report: vi.fn() }));
vi.mock('../client/src/net.ts', () => ({ realmName: () => 'main' }));
vi.mock('../client/src/sentry.ts', () => ({ initSentry() {}, captureError: game.report }));

afterEach(() => {
  vi.doUnmock('../client/src/main.ts');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.resetModules();
});

const gl = { isContextLost: () => false };

async function boot(getContext: ReturnType<typeof vi.fn>) {
  // Each test represents a fresh navigation, including the lazy game module.
  vi.doMock('../client/src/main.ts', () => {
    game.start();
    return {};
  });
  const view = { getContext, hidden: false };
  const status = { textContent: 'Lighting the Hearth…' };
  const play = { hidden: true };
  const elements: Record<string, unknown> = { view, 'boot-status': status, 'boot-play': play };
  vi.stubGlobal('document', { getElementById: (id: string) => elements[id] });
  await import('../client/src/boot.ts');
  await vi.dynamicImportSettled();
  return { view, status, play };
}

test('an available context starts the world once on the game canvas', async () => {
  const get = vi.fn().mockReturnValue(gl);
  const { view, play } = await boot(get);
  expect(get).toHaveBeenCalledExactlyOnceWith('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  expect(game.start).toHaveBeenCalledOnce();
  expect(view.hidden).toBe(false);
  expect(play.hidden).toBe(true);
});

test('a refused GPU preference retries on the same canvas with browser defaults', async () => {
  const get = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce(gl);
  await boot(get);
  expect(get).toHaveBeenNthCalledWith(2, 'webgl2', expect.objectContaining({ powerPreference: 'default' }));
  expect(game.start).toHaveBeenCalledOnce();
  expect(game.report).not.toHaveBeenCalled();
});

test.each(['null', 'lost', 'throw'])('unavailable WebGL (%s) offers the map without loading the 3D world', async failure => {
  const get = vi.fn(() => {
    if (failure === 'throw') throw new DOMException('WebGL blocked', 'SecurityError');
    return failure === 'lost' ? { isContextLost: () => true } : null;
  });
  const { view, status, play } = await boot(get);
  expect(get).toHaveBeenCalledTimes(2);
  expect(game.start).not.toHaveBeenCalled();
  expect(game.report).not.toHaveBeenCalled();
  expect(status.textContent).toMatch(/WebGL 2/);
  expect(view.hidden).toBe(true);
  expect(play.hidden).toBe(false);
});

test('a thrown first request can still recover on the same canvas', () => {
  const getContext = vi.fn().mockImplementationOnce(() => { throw new Error('GPU unavailable'); }).mockReturnValue(gl);
  expect(requestWebGL2({ getContext } as unknown as HTMLCanvasElement)).toBe(gl);
});

test('an unrelated startup failure is still reported with a working recovery screen', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  game.start.mockImplementationOnce(() => { throw new Error('unexpected load failure'); });
  const { play } = await boot(vi.fn().mockReturnValue(gl));
  expect(game.report).toHaveBeenCalledWith(expect.any(Error), { area: 'world-startup' });
  expect(play.hidden).toBe(false);
});

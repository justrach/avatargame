import { afterEach, expect, test, vi } from 'vitest';
import { Group, PerspectiveCamera, Scene, Vector3 } from 'three';
import type { Fx } from '../client/src/fx.ts';
import type { Sky } from '../client/src/sky.ts';
import type { Wick } from '../client/src/wick.ts';

const { buttons, download, captureEffects } = vi.hoisted(() => ({
  buttons: new Map<string, () => void>(), download: vi.fn(), captureEffects: vi.fn(),
}));
vi.mock('../client/src/audio.ts', () => ({ captureEffects, sfx: vi.fn() }));
vi.mock('../client/src/lantern-run.ts', () => ({ arch: () => new Group() }));
vi.mock('../client/src/dom.ts', () => ({
  h(tag: string, props: Record<string, unknown>, label: string) {
    if (tag === 'button') buttons.set(label, props.onclick as () => void);
    return {
      ...props, style: {}, pause() {}, click: download, open: false, onclose: () => {},
      showModal() { this.open = true; }, close() { this.open = false; this.onclose(); }, focus() {},
    };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  buttons.clear();
});

test.each(['normal', 'muted', 'cancel', 'encoder failure'])('First Light recording · %s', async mode => {
  vi.useFakeTimers();
  const video = { stop: vi.fn() };
  const audio = { stop: vi.fn() };
  const stream = { getVideoTracks: () => [video], addTrack: vi.fn() };
  captureEffects.mockReturnValue(mode === 'muted' ? null : {
    stream: { getAudioTracks: () => [audio] }, release: audio.stop,
  });
  const drawImage = vi.fn();
  class Canvas {
    width = 0;
    height = 0;
    getContext() { return { canvas: this, drawImage }; }
    captureStream(fps: number) {
      expect([this.width, this.height, fps]).toEqual([1920, 1080, 30]);
      expect(drawImage).toHaveBeenCalledOnce();
      return stream;
    }
  }
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('document', { body: { append() {} }, createElement: () => new Canvas() });
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported() { return true; }
    stream = stream;
    ondataavailable?: (e: { data: Blob }) => void;
    onstop?: () => void;
    start() { if (mode === 'encoder failure') throw Error('encoder unavailable'); }
    stop() {
      this.ondataavailable?.({ data: new Blob(['test']) });
      this.onstop?.();
    }
  });
  const { FirstLight } = await import('../client/src/first-light.ts');
  const resize = vi.fn();
  const film = new FirstLight(new Scene(), resize);
  const sky = { phase: 0.5 } as Sky;
  const wick = { root: new Group(), update() {}, cast() {} } as unknown as Wick;
  const fx = { flourish() {} } as unknown as Fx;
  const frame = (dt: number) => {
    film.frame(dt, dt, wick, new Vector3(), new PerspectiveCamera(), sky, fx);
    film.afterRender({ width: 1920, height: 1080 } as HTMLCanvasElement);
  };
  film.open(sky);
  frame(4);
  buttons.get('Save film')!();
  frame(0.01);
  if (mode === 'cancel') buttons.get('Back to title')!();
  else frame(4);
  expect(resize.mock.calls).toEqual([[true], [false]]);
  expect(stream.addTrack.mock.calls).toEqual(mode === 'muted' ? [] : [[audio]]);
  expect(video.stop).toHaveBeenCalledOnce();
  expect(audio.stop).toHaveBeenCalledTimes(mode === 'muted' ? 0 : 1);
  expect(download).toHaveBeenCalledTimes(mode === 'normal' || mode === 'muted' ? 1 : 0);
});

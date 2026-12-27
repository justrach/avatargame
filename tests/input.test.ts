import { afterEach, expect, test, vi } from 'vitest';
import { Input } from '../client/src/input.ts';

function setup() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as EventTarget | null, hidden: false });
  const request = vi.fn<() => Promise<void> | void>();
  const canvas = Object.assign(new EventTarget(), { requestPointerLock: request });
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('HTMLInputElement', class {});
  vi.stubGlobal('HTMLTextAreaElement', class {});
  const act = { key: vi.fn(), busy: vi.fn(() => false), look: vi.fn(), zoom: vi.fn(), lock: vi.fn() };
  const input = new Input(canvas as unknown as HTMLCanvasElement, act);
  function send(target: EventTarget, type: string, data = {}) {
    target.dispatchEvent(Object.assign(new Event(type), data));
  }
  const down = (button = 0) => send(canvas, 'mousedown', { button, clientX: 10, clientY: 10 });
  const up = (button = 0) => send(win, 'mouseup', { button });
  const capture = (on: boolean) => {
    doc.pointerLockElement = on ? canvas : null;
    send(doc, 'pointerlockchange');
  };
  return { win, doc, canvas, request, act, input, send, down, up, capture };
}

afterEach(() => vi.unstubAllGlobals());

test('small trackpad deltas add up to a wheel step, with limits for larger gestures', () => {
  const { canvas, send, act } = setup();
  for (let i = 0; i < 10; i++) send(canvas, 'wheel', { deltaMode: 0, deltaY: 1 });
  expect(act.zoom.mock.calls.reduce((sum, [v]) => sum + v, 0)).toBeCloseTo(0.1);
  act.zoom.mockClear();
  send(canvas, 'wheel', { deltaMode: 0, deltaY: 100 });
  send(canvas, 'wheel', { deltaMode: 0, deltaY: -650 });
  send(canvas, 'wheel', { deltaMode: 1, deltaY: 3 });
  send(canvas, 'wheel', { deltaMode: 2, deltaY: -1 });
  send(canvas, 'wheel', { deltaMode: 0, deltaY: 10, ctrlKey: true });
  act.busy.mockReturnValue(true);
  send(canvas, 'wheel', { deltaMode: 0, deltaY: 100 });
  expect(act.zoom.mock.calls).toEqual([[1], [-1], [1], [-1]]);
});

test('a failed auto-lock can recover on click, with immediate held attacks and normal aiming once locked', () => {
  const { input, request, win, doc, act, send, capture, down, up } = setup();
  input.grab();
  send(doc, 'pointerlockerror');
  expect(act.lock).toHaveBeenLastCalledWith(false);
  down();
  expect(request).toHaveBeenCalledTimes(2);
  capture(true);
  up();
  expect(input.wants(0)).toBe(false);
  send(win, 'mousemove', { buttons: 0, movementX: 5, movementY: -3 });
  expect(act.look).toHaveBeenCalledWith(5 * .0024, -3 * .0021);
  for (const [slot, button] of [0, 2].entries()) {
    down(button);
    expect(input.tapped(slot)).toBe(true);
    input.done(slot);
    expect(input.wants(slot)).toBe(true);
    up(button);
    expect(input.wants(slot)).toBe(false);
  }
});

test('duplicate Promise and event reports after Escape count as a single denial', async () => {
  const { request, act, doc, send, down, up, capture } = setup();
  capture(true);
  capture(false);
  request.mockRejectedValueOnce(new DOMException('Too soon', 'SecurityError'));
  down();
  up();
  await Promise.resolve();
  send(doc, 'pointerlockerror');
  expect(act.lock).toHaveBeenLastCalledWith(false);
  down();
  expect(request).toHaveBeenCalledTimes(2);
  capture(true);
  expect(act.lock).toHaveBeenLastCalledWith(true);
});

test('repeated refusal allows drag aiming without attacks and clicks still cast', () => {
  const { input, win, doc, send, act, down, up, request } = setup();
  for (let i = 0; i < 2; i++) {
    down();
    send(doc, 'pointerlockerror');
    up();
  }
  expect(act.lock).toHaveBeenLastCalledWith(true);
  down();
  send(win, 'mousemove', { buttons: 1, clientX: 22, clientY: 8 });
  up();
  expect(act.look).toHaveBeenCalledWith(12 * .0024, -2 * .0021);
  expect(input.wants(0)).toBe(false);
  down();
  send(win, 'mousemove', { buttons: 1, clientX: 11, clientY: 11 });
  up();
  down(2);
  up(2);
  expect(input.tapped(0)).toBe(true);
  expect(input.tapped(1)).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  input.grab(); // Starting another session can retry.
  expect(request).toHaveBeenCalledTimes(3);
});

test('missing pointer lock immediately supports fallback and blur cancels an unfinished click', () => {
  const { canvas, win, act, input, send, down, up } = setup();
  Reflect.deleteProperty(canvas, 'requestPointerLock');
  input.grab();
  expect(act.lock).toHaveBeenCalledWith(true);
  down();
  send(win, 'blur');
  up();
  expect(input.tapped(0)).toBe(false);
  down();
  up();
  expect(input.tapped(0)).toBe(true);
});

test.each(['blur', 'visibilitychange'])('%s clears movement, held moves and buffered actions', type => {
  const { input, win, doc, send } = setup();
  send(win, 'keydown', { code: 'KeyW' });
  send(win, 'keydown', { code: 'KeyQ' });
  input.queue(12);
  expect(input.move()).toEqual([0, 1]);
  expect(input.wants(2)).toBe(true);
  expect(input.asked(12)).toBe(true);
  doc.hidden = true;
  send(type === 'blur' ? win : doc, type);
  expect(input.move()).toEqual([0, 0]);
  expect(input.wants(2)).toBe(false);
  expect(input.asked(12)).toBe(false);
});

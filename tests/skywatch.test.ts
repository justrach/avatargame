import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import type { Sky } from '../client/src/sky.ts';
import { Skywatch } from '../client/src/skywatch.ts';
import { Element } from './ui-element.ts';

function setup() {
  const downloads: Element[] = [];
  class Dialog extends Element {
    open = false;
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
    setPointerCapture() {}
  }
  const body = new Element();
  vi.stubGlobal('document', {
    body,
    createElement(tag: string) {
      const el = new Dialog();
      if (tag === 'a') el.addEventListener('click', () => downloads.push(el));
      return el;
    },
    createElementNS: () => new Element(),
  });
  const toBlob = vi.fn<(cb: BlobCallback, type: string) => void>();
  const watch = new Skywatch({ clientWidth: 390, clientHeight: 844, toBlob } as unknown as HTMLCanvasElement);
  const sky = { phase: .748 } as Sky;
  const pos = new Vector3();
  const camera = new PerspectiveCamera(76, 390 / 844, .15, 2600);
  const frame = () => {
    watch.frame(1 / 60, camera, sky, pos);
    watch.afterRender();
    return camera.getWorldDirection(new Vector3());
  };
  const dialog = body.findClass('skywatch') as Dialog;
  const pan = dialog.findClass('sky-pan')!;
  function pointer(type: string, clientX: number, clientY: number) {
    pan.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, button: 0, clientX, clientY }));
  }
  return { watch, sky, frame, dialog, pointer, pos, camera, toBlob, downloads };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

test('Skywatch frames the moon and the sunset on a phone, then restores the title phase', () => {
  const { watch, sky, dialog, frame, pos, camera } = setup();
  watch.open('moon');
  expect(watch.active).toBe(true);
  frame();
  expect(dialog.find('Moonrise')).toHaveProperty('aria-pressed', 'true');
  const lookout = pos.clone();
  for (const label of ['Moonrise', 'Sunset']) {
    dialog.find(label)!.click();
    frame();
    const angle = sky.phase * 2 * Math.PI;
    const height = -.85 * Math.cos(angle) + .24;
    const dir = new Vector3(-Math.sin(angle) * .9 * (height < -.05 ? -1 : 1), Math.max(.16, Math.abs(height)), .38);
    const ndc = camera.position.clone().addScaledVector(dir, 500).project(camera);
    expect(Math.abs(ndc.x)).toBeLessThan(.8);
    expect(Math.abs(ndc.y)).toBeLessThan(.6);
    expect(ndc.z).toBeLessThan(1);
    expect(pos).toEqual(lookout);
  }
  dialog.find('Daylight')!.click();
  frame();
  expect(sky.phase).toBeGreaterThan(.3);
  expect(sky.phase).toBeLessThan(.6);
  dialog.find('Back to title')!.click();
  expect(watch.active).toBe(false);
  expect(sky.phase).toBe(.748);
  watch.open('unrecognised');
  frame();
  expect(dialog.find('Aurora')).toHaveProperty('aria-pressed', 'true');
  dialog.close();
  expect(sky.phase).toBe(.748);
});

test('taps hide controls, drags pan with bounded pitch and keyboard arrows rotate the view', () => {
  const { watch, dialog, frame, pointer } = setup();
  watch.open();
  const controls = dialog.findClass('sky-controls')!;
  const before = frame();
  pointer('pointerdown', 90, 100);
  pointer('pointerup', 90, 100);
  expect(controls.hidden).toBe(true);
  pointer('pointerdown', 90, 100);
  pointer('pointermove', 260, 710);
  pointer('pointerup', 260, 710);
  expect(controls.hidden).toBe(true);
  const after = frame();
  expect(after.y).toBeGreaterThan(before.y);
  expect(after.y).toBeLessThan(1);
  dialog.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowDown' }));
  expect(frame().y).toBeLessThan(after.y);
  dialog.close();
  watch.open();
  expect(controls.hidden).toBe(false);
  expect(frame()).toEqual(before);
});

test('postcards use only the next canvas frame. A failed or cancelled export leaves the next session usable', () => {
  vi.useFakeTimers();
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const { watch, dialog, frame, toBlob, downloads } = setup();
  const save = dialog.find('Save postcard')!;
  watch.open('dusk');
  frame();
  save.click();
  expect(toBlob).not.toHaveBeenCalled();
  frame();
  frame();
  expect(toBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'image/png');
  toBlob.mock.calls[0][0](null);
  expect(save).toHaveProperty('disabled', false);
  save.click();
  frame();
  dialog.close();
  watch.open('moon');
  toBlob.mock.calls[1][0](new Blob());
  expect(downloads).toHaveLength(0);
  save.click();
  frame();
  toBlob.mock.calls[2][0](new Blob());
  expect(downloads).toHaveLength(1);
  expect(downloads[0]).toHaveProperty('download', 'wickwild-moon.png');
  vi.advanceTimersByTime(30_000);
  expect(revoke).toHaveBeenCalledOnce();
});

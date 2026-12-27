import type * as THREE from 'three';
import { HEARTH_Y } from '../../shared/world.ts';
import { clamp } from '../../shared/noise.ts';
import { h, icon } from './dom.ts';
import type { Sky } from './sky.ts';
import './skywatch.css';

// A lookout just south of the Hearth. Each preset frames a different part
// of the same moving sky. The rest of the world stays put while you pan.
const views = [
  { key: 'day', label: 'Daylight', phase: .41, yaw: -.8, pitch: .27 },
  { key: 'dusk', label: 'Sunset', phase: .78, yaw: 1.04, pitch: .21 },
  { key: 'moon', label: 'Moonrise', phase: .115, yaw: 1.12, pitch: .34 },
  { key: 'night', label: 'Aurora', phase: 0, yaw: -2.57, pitch: .32 },
];

export class Skywatch {
  private canvas: HTMLCanvasElement;
  private view = views[3];
  private yaw = this.view.yaw;
  private pitch = this.view.pitch;
  private original?: { sky: Sky; phase: number };
  private drag?: { id: number; x: number; y: number; yaw: number; pitch: number; moved: boolean };
  private pending = false;
  private session = 0;
  private surface = h('button', { type: 'button', class: 'sky-pan', 'aria-label': 'Drag or use arrow keys to look around. Tap to hide or show controls.' });
  private hint = h('span', { role: 'status' });
  private save = h('button', { class: 'btn small', type: 'button', onclick: () => {
    this.pending = true;
    this.save.disabled = true;
  } }, icon('M8 3h8l2 3h4v14H2V6h4zm4 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6z'), 'Save postcard');
  private close = h('button', { class: 'btn small', type: 'button', onclick: () => this.dialog.close() }, 'Back to title');
  private presets = views.map(view => h('button', {
    type: 'button', onclick: () => this.select(view),
  }, h('i', { class: 'sky-' + view.key, 'aria-hidden': true }), view.label));
  private controls = h('div', { class: 'sky-controls' },
    h('header', {}, h('div', {}, h('b', {}, 'Skywatch'), this.hint), this.save, this.close),
    h('div', { class: 'sky-views', role: 'group', 'aria-label': 'Time of day' }, ...this.presets));
  private dialog = h('dialog', { class: 'skywatch', 'aria-label': 'Skywatch' }, this.surface, this.controls);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    document.body.append(this.dialog);
    this.dialog.addEventListener('close', () => {
      if (this.active) return;
      this.session++;
      if (this.original) this.original.sky.phase = this.original.phase;
      this.original = this.drag = undefined;
      this.pending = false;
    });
    this.surface.addEventListener('pointerdown', e => {
      if (e.button !== 0 || this.drag) return;
      this.surface.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch, moved: false };
    });
    this.surface.addEventListener('pointermove', e => {
      const drag = this.drag;
      if (!drag || drag.id !== e.pointerId) return;
      const x = e.clientX - drag.x, y = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(x, y) < 5) return;
      drag.moved = true;
      const sensitivity = 2.2 / Math.max(300, Math.min(canvas.clientWidth, canvas.clientHeight));
      this.pan(drag.yaw + x * sensitivity, drag.pitch + y * sensitivity);
    });
    this.surface.addEventListener('pointerup', e => {
      if (this.drag?.id !== e.pointerId) return;
      if (!this.drag.moved) this.toggle();
      this.drag = undefined;
    });
    this.surface.addEventListener('lostpointercapture', e => {
      if (this.drag?.id === e.pointerId) this.drag = undefined;
    });
    // Keyboard and assistive-tech clicks don't pass through the pointer handler.
    this.surface.addEventListener('click', e => { if (e.detail === 0) this.toggle(); });
    this.dialog.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey || !e.key.startsWith('Arrow')) return;
      e.preventDefault();
      this.pan(this.yaw + (e.key === 'ArrowLeft' ? .08 : e.key === 'ArrowRight' ? -.08 : 0),
        this.pitch + (e.key === 'ArrowUp' ? .06 : e.key === 'ArrowDown' ? -.06 : 0));
    });
  }

  get active() { return this.dialog.open; }

  open(preset?: string | null) {
    if (this.active) return;
    this.select(views.find(v => v.key === preset) ?? views[3]);
    this.controls.hidden = this.save.disabled = false;
    this.dialog.showModal();
    this.close.focus();
  }

  private toggle() {
    this.controls.hidden = !this.controls.hidden;
  }

  private select(view: typeof views[number]) {
    this.view = view;
    this.pan(view.yaw, view.pitch);
    this.presets.forEach((button, i) => button.setAttribute('aria-pressed', String(views[i] === view)));
    this.hint.textContent = 'Drag to look around · Tap to hide controls';
  }

  private pan(yaw: number, pitch: number) {
    this.yaw = yaw;
    this.pitch = clamp(pitch, -.5, 1.52);
  }

  frame(_dt: number, camera: THREE.PerspectiveCamera, sky: Sky, pos: THREE.Vector3) {
    if (!this.active) return;
    this.original ??= { sky, phase: sky.phase };
    sky.phase = this.view.phase;
    pos.set(6.4, HEARTH_Y, 22.6);
    camera.position.set(pos.x, pos.y + 3.2, pos.z);
    // Frame the tree's lanterns inside a narrow phone, too.
    const yaw = this.yaw - (this.view.key === 'night' ? .34 * Math.max(0, 1 - camera.aspect) : 0);
    const cp = Math.cos(this.pitch);
    camera.lookAt(pos.x + Math.sin(yaw) * cp, camera.position.y + Math.sin(this.pitch), pos.z + Math.cos(yaw) * cp);
  }

  // Capture the freshly rendered frame before WebGL clears the drawing buffer.
  // The dialog never enters the image, even with its controls visible.
  afterRender() {
    if (!this.pending || !this.active) return;
    this.pending = false;
    const session = this.session;
    const file = 'wickwild-' + this.view.key + '.png';
    const finish = (blob: Blob | null) => {
      if (!this.active || session !== this.session) return;
      this.save.disabled = false;
      if (!blob) {
        this.hint.textContent = 'Couldn’t save the postcard. Try again.';
        return;
      }
      const url = URL.createObjectURL(blob);
      h('a', { href: url, download: file }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      this.hint.textContent = 'Postcard ready · Drag for another view';
    };
    try { this.canvas.toBlob(finish, 'image/png'); }
    catch { finish(null); }
  }
}

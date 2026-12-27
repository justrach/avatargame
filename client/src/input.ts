import { readLocal } from './storage.ts';
// Keyboard, mouse and touch, reduced to one small state the game loop reads.

export interface Actions {
  key(code: string, e: KeyboardEvent): void;
  /** true while a menu or text field should swallow game input */
  busy(): boolean;
  look(dx: number, dy: number): void;
  zoom(d: number): void;
  lock(on: boolean): void;
}

/** Keys for the move slots the mouse does not cover. */
const KEY_SLOTS: Record<string, number> = { KeyQ: 2, KeyE: 3, KeyC: 4, KeyV: 5 };

export class Input {
  yaw = Math.PI;
  pitch = 0.16;
  touch = matchMedia('(pointer: coarse)').matches;
  locked = false;
  private down = new Set<string>();
  private held = [false, false, false, false, false, false]; // one per move slot
  private pressed = new Map<number, number>(); // slot -> time, a short buffer so early presses still count
  private queued = new Map<number, number>(); // one-shot cast code -> time
  private stick = { x: 0, y: 0 };
  private touchJump = false;
  private deniedClicks = 0;
  private pendingFailure?: () => void;
  private drag?: { button: number; x: number; y: number; moved: boolean };
  private canvas: HTMLCanvasElement;
  private act: Actions;
  sens = Number(readLocal('ww.sens') ?? 1);

  constructor(canvas: HTMLCanvasElement, act: Actions) {
    this.canvas = canvas;
    this.act = act;
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!act.busy() && ['Tab', 'Space', 'Quote', 'Slash'].includes(e.code)) e.preventDefault();
      if (!e.repeat) act.key(e.code, e);
      if (act.busy() || e.metaKey || e.ctrlKey) return;
      if (!e.repeat) {
        const slot = KEY_SLOTS[e.code];
        if (slot !== undefined) this.press(slot);
      }
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => {
      this.down.delete(e.code);
      const slot = KEY_SLOTS[e.code];
      if (slot !== undefined) this.held[slot] = false;
    });
    addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clear();
    });

    canvas.addEventListener('mousedown', (e) => {
      if (this.touch || act.busy()) return;
      if (!this.locked) {
        if (!this.dragOnly) this.grab(true);
        else this.drag = { button: e.button, x: e.clientX, y: e.clientY, moved: false };
        return;
      }
      if (e.button === 0) this.press(0);
      if (e.button === 2) this.press(1);
    });
    addEventListener('mouseup', (e) => {
      if (this.drag?.button === e.button) {
        // In drag mode, wait until release to tell a click from aiming.
        if (!this.drag.moved && !act.busy() && (e.button === 0 || e.button === 2))
          this.press(e.button === 0 ? 0 : 1);
        this.drag = undefined;
      }
      if (e.button === 0) this.held[0] = false;
      if (e.button === 2) this.held[1] = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (this.touch || act.busy()) return;
      if (this.locked) return this.turn(e.movementX * 0.0024, e.movementY * 0.0021);
      const drag = this.drag;
      if (!drag || !e.buttons) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      this.turn(dx * 0.0024, dy * 0.0021);
    });
    canvas.addEventListener('wheel', (e) => {
      if (act.busy() || e.ctrlKey) return;
      // A trackpad splits one scroll across many small pixel deltas.
      const step = e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 1 : 100;
      if (e.deltaY) act.zoom(Math.max(-1, Math.min(1, e.deltaY / step)));
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.pendingFailure = undefined;
      this.deniedClicks = 0;
      this.drag = undefined;
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.clear();
      act.lock(this.locked);
    });
    document.addEventListener('pointerlockerror', () => this.pendingFailure?.());
    if (this.touch) this.bindTouch();
  }

  private get dragOnly() {
    return typeof this.canvas.requestPointerLock !== 'function' || this.deniedClicks >= 2;
  }
  grab(click = false) {
    if (this.touch || this.locked || this.pendingFailure) return;
    if (!click) this.deniedClicks = 0;
    if (this.dragOnly) return this.act.lock(true);
    // Joining may outlive the original gesture. Even a click can fail just
    // after Esc, so leave the capture hint up for one more try.
    const failed = () => {
      if (this.pendingFailure !== failed) return; // Promise and event can both fire.
      this.pendingFailure = undefined;
      if (click) this.deniedClicks++;
      this.act.lock(this.dragOnly);
    };
    this.pendingFailure = failed;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(failed);
    } catch {
      failed();
    }
  }
  release() {
    this.clear();
    if (this.locked) document.exitPointerLock();
  }
  clear() {
    this.down.clear();
    this.held.fill(false);
    this.pressed.clear();
    this.queued.clear();
    this.drag = undefined;
    this.stick.x = this.stick.y = 0;
    this.touchJump = false;
  }

  private turn(dx: number, dy: number) {
    this.yaw -= dx * this.sens;
    this.pitch = Math.max(-1.1, Math.min(1.25, this.pitch + dy * this.sens));
    this.act.look(dx, dy);
  }

  press(slot: number) {
    this.held[slot] = true;
    this.pressed.set(slot, performance.now());
  }
  unpress(slot: number) {
    this.held[slot] = false;
  }
  wants(slot: number) {
    return this.held[slot] || this.tapped(slot);
  }
  /** Pressed just now, as opposed to still being held from before. */
  tapped(slot: number) {
    return performance.now() - (this.pressed.get(slot) ?? -1e9) < 260;
  }
  done(slot: number) {
    this.pressed.delete(slot);
  }
  /** One-shot casts such as the dodge, kept apart from the move slots and held until the next step reads them. */
  queue(code: number) {
    this.queued.set(code, performance.now());
  }
  asked(code: number) {
    return performance.now() - (this.queued.get(code) ?? -1e9) < 260;
  }
  took(code: number) {
    this.queued.delete(code);
  }

  /** Movement in camera space: x right, y forward. */
  move(): [number, number] {
    const d = this.down;
    const k = (a: string, b: string) => (d.has(a) || d.has(b) ? 1 : 0);
    let x = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x;
    let y = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') + this.stick.y;
    const l = Math.hypot(x, y);
    if (l > 1) {
      x /= l;
      y /= l;
    }
    return [x, y];
  }
  jump() {
    return this.down.has('Space') || this.touchJump;
  }

  private bindTouch() {
    const pad = document.getElementById('stick')!;
    const nub = pad.firstElementChild as HTMLElement;
    let padId = -1;
    const set = (t: Touch) => {
      const r = pad.getBoundingClientRect();
      const m = r.width / 2;
      let x = (t.clientX - r.left - m) / m;
      let y = (t.clientY - r.top - m) / m;
      const l = Math.hypot(x, y);
      if (l > 1) {
        x /= l;
        y /= l;
      }
      this.stick = { x, y: -y };
      nub.style.transform = `translate(${x * m * 0.6}px, ${y * m * 0.6}px)`;
    };
    pad.addEventListener('touchstart', (e) => {
      e.preventDefault();
      padId = e.changedTouches[0].identifier;
      set(e.changedTouches[0]);
    });
    pad.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === padId) set(t);
    });
    const up = () => {
      this.stick = { x: 0, y: 0 };
      nub.style.transform = '';
    };
    pad.addEventListener('touchend', up);
    pad.addEventListener('touchcancel', up);

    let lookId = -1;
    let lx = 0;
    let ly = 0;
    this.canvas.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      lookId = t.identifier;
      lx = t.clientX;
      ly = t.clientY;
    }, { passive: true });
    this.canvas.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== lookId) continue;
        this.turn((t.clientX - lx) * 0.0062, (t.clientY - ly) * 0.005);
        lx = t.clientX;
        ly = t.clientY;
      }
    }, { passive: true });

    const jump = document.getElementById('tjump')!;
    jump.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.touchJump = true;
    });
    for (const ev of ['touchend', 'touchcancel']) jump.addEventListener(ev, () => (this.touchJump = false));
  }
}

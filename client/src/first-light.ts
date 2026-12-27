import type * as THREE from 'three';
import { HEARTH_Y } from '../../shared/world.ts';
import { F_GROUND } from '../../shared/protocol.ts';
import { captureEffects, sfx } from './audio.ts';
import { h } from './dom.ts';
import type { Fx } from './fx.ts';
import { arch } from './lantern-run.ts';
import type { Sky } from './sky.ts';
import type { Wick } from './wick.ts';

// The optional film is a local asset. Opening the game never calls Hedra.
const movie = import.meta.glob<string>('./hearth.mp4', { eager: true, query: '?url', import: 'default' })['./hearth.mp4'];
const LENGTH = 4;
const BREEZES = [0.12, 1.23, 2.45];
const format = typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype
  ? ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t))
  : undefined;

function download(blob: Blob, extension: string) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: 'wickwild-first-light.' + extension }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A player-requested short on the title screen. Without a film we use the
 * actual Wick, costume, light and terrain to stage the shot in real time. */
export class FirstLight {
  private film = h('video', { playsinline: true, muted: true, preload: 'none', hidden: true });
  private credit = h('span');
  private replay = h('button', { class: 'btn small', onclick: () => this.play(!this.film.hidden) }, 'Replay');
  private personal = h('button', { class: 'btn small', hidden: true, onclick: () => this.play(false) }, 'Watch my Wick');
  private save = h('button', { class: 'btn small', onclick: () => { this.snapshot = true; } }, 'Save postcard');
  private record = h('button', { class: 'btn small', hidden: true, onclick: () => this.capture() }, 'Save film');
  private close = h('button', { class: 'btn small', onclick: () => this.dialog.close() }, 'Back to title');
  private progress = h('i');
  private dialog = h('dialog', { class: 'first-light', 'aria-label': 'First Light' },
    this.film, h('div', { class: 'film-title' }, h('b', {}, 'First Light'), this.credit),
    h('div', { class: 'film-actions' }, this.replay, this.personal, this.record, this.save, this.close),
    h('div', { class: 'film-progress' }, this.progress));
  private gate = arch();
  private elapsed = 0;
  private phase = 0;
  private snapshot = false;
  private recording?: { recorder: MediaRecorder; ctx: CanvasRenderingContext2D; audio: ReturnType<typeof captureEffects> };
  private resizeForFilm: (active: boolean) => void;

  constructor(scene: THREE.Scene, resizeForFilm: (active: boolean) => void) {
    this.resizeForFilm = resizeForFilm;
    this.gate.position.set(-5, HEARTH_Y + 2.15, -18);
    this.gate.visible = false;
    scene.add(this.gate);
    document.body.append(this.dialog);
    this.film.muted = true;
    this.film.onended = () => { this.replay.hidden = false; };
    this.film.onerror = () => this.useScene();
  }

  get active() { return this.dialog.open; }
  get sceneVisible() { return this.active && this.film.hidden; }

  open(sky: Sky) {
    this.phase = sky.phase;
    this.dialog.showModal();
    this.dialog.onclose = () => {
      sky.phase = this.phase;
      this.film.pause();
      this.stopRecording();
      this.gate.visible = this.snapshot = false;
    };
    this.play();
    this.close.focus();
  }

  private play(clip = true) {
    this.replay.hidden = true;
    this.record.hidden = true;
    if (!movie || !clip) return this.useScene();
    this.gate.visible = false;
    this.personal.hidden = false;
    this.credit.textContent = 'Wickwild  /  Hedra';
    this.save.hidden = true;
    this.film.hidden = false;
    if (!this.film.src) this.film.src = movie;
    this.film.currentTime = 0;
    this.film.play().catch(() => { if (!this.film.hidden) this.useScene(); });
  }

  private useScene() {
    if (!this.active) return;
    this.film.pause();
    this.film.hidden = true;
    this.personal.hidden = true;
    this.credit.textContent = 'Wickwild  /  In-game preview';
    this.save.hidden = false;
    this.gate.visible = true;
    this.elapsed = 0;
  }

  // Only record our rendered pixels, never the desktop, microphone or title form.
  // Keep the output dimensions stable across resizes and bound the encoding cost.
  private capture() {
    if (!format || !this.sceneVisible || this.record.disabled) return;
    this.useScene();
    this.replay.hidden = true;
    this.record.disabled = true;
    this.record.textContent = 'Recording…';
    this.resizeForFilm(true);
  }

  private startRecording(source: HTMLCanvasElement, mimeType: string) {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    let stream: MediaStream | undefined;
    let audio: ReturnType<typeof captureEffects> = null;
    try {
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('No 2D canvas');
      // Safari encodes the initial canvas immediately, before the next frame.
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      stream = canvas.captureStream(30);
      audio = captureEffects();
      for (const track of audio?.stream.getAudioTracks() ?? []) stream.addTrack(track);
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 14_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        if (chunks.length) download(new Blob(chunks, { type: mimeType }), mimeType.startsWith('video/mp4') ? 'mp4' : 'webm');
      };
      recorder.onerror = () => {
        if (this.recording?.recorder === recorder) {
          this.stopRecording();
          this.credit.textContent = 'Recording unavailable · Try a postcard';
        }
      };
      recorder.start();
      this.recording = { recorder, ctx, audio };
    } catch {
      audio?.release();
      stream?.getVideoTracks().forEach(track => track.stop());
      this.stopRecording();
      this.credit.textContent = 'Recording unavailable · Try a postcard';
    }
  }

  private stopRecording(save = false) {
    if (this.record.disabled) this.resizeForFilm(false);
    this.record.disabled = false;
    this.record.textContent = 'Save film';
    if (!this.recording) return;
    const { recorder, audio } = this.recording;
    this.recording = undefined;
    if (!save) recorder.onstop = null;
    if (recorder.state !== 'inactive') recorder.stop();
    audio?.release();
    recorder.stream.getVideoTracks().forEach(track => track.stop());
  }

  frame(dt: number, time: number, wick: Wick, pos: THREE.Vector3, camera: THREE.PerspectiveCamera, sky: Sky, fx: Fx) {
    if (!this.film.hidden) {
      const f = this.film.duration ? this.film.currentTime / this.film.duration : 0;
      this.progress.style.transform = 'scaleX(' + f + ')';
      return;
    }
    const before = this.elapsed;
    const t = this.elapsed = Math.min(LENGTH, before + dt);
    if (t === LENGTH && before < LENGTH) {
      this.replay.hidden = false;
      this.record.hidden = !format;
    }
    this.progress.style.transform = 'scaleX(' + t / LENGTH + ')';
    // Track backwards past the north arch. Brake smoothly after crossing.
    const brake = Math.min(1, Math.max(0, (t - 2.25) / 0.9));
    const run = Math.min(t, 2.25) + 0.9 * brake * (1 - 0.5 * brake);
    const jump = Math.max(0, Math.min(0.8, t - 1.6));
    const lift = 12.5 * jump * (0.8 - jump);
    pos.set(-5, HEARTH_Y + lift, -5 - 6.5 * run);
    if (!before) wick.root.rotation.y = Math.PI;
    wick.root.visible = true;
    wick.root.position.copy(pos);
    wick.update(dt, { vx: 0, vy: lift ? 10 - jump * 25 : 0, vz: -6.5 * (1 - brake), yaw: Math.PI + 0.25 * brake, flags: lift ? 0 : F_GROUND }, time);
    if (BREEZES.some(at => before < at && t >= at)) sfx('breeze');
    if (t < 1.6 && Math.floor(before * 4) !== Math.floor(t * 4)) sfx('step');
    if (before < 1.6 && t >= 1.6) sfx('jump');
    if (before < 2 && t >= 2) {
      fx.flourish(pos, 0xffb544, true);
      sfx('filmGate');
    }
    if (before < 2.4 && t >= 2.4) sfx('land');
    if (before < 3.2 && t >= 3.2) {
      wick.cast('raise', undefined, 0.72);
      sfx('gate');
    }
    sky.phase = 0.765 + 0.033 * t / LENGTH;
    const wide = camera.aspect >= 1.15;
    const pull = Math.sin(Math.PI * t / LENGTH);
    camera.position.set(pos.x + 1.65 - 2.7 * t / LENGTH, HEARTH_Y + 1.38 + 1.2 * pull, pos.z - (wide ? 3.85 : 5) - 3 * pull);
    camera.lookAt(pos.x + (wide ? 0.75 : 0), HEARTH_Y + 1.55 + 0.61 * lift, pos.z);
  }

  // Take the shot on the frame it is drawn. The WebGL buffer isn't retained.
  afterRender(canvas: HTMLCanvasElement) {
    if (!this.sceneVisible) return;
    if (this.snapshot) {
      this.snapshot = false;
      canvas.toBlob((blob) => { if (blob) download(blob, 'jpg'); }, 'image/jpeg', 0.94);
    }
    if (this.recording) {
      const { ctx } = this.recording;
      ctx.drawImage(canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
      if (this.elapsed === LENGTH) this.stopRecording(true);
    } else if (this.record.disabled && format) this.startRecording(canvas, format);
  }
}

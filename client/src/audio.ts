import { EMBER, GALE, STONE, TIDE, VOLT } from '../../shared/moves.ts';

// All sound is synthesised here. No samples, no downloads.

let ctx: AudioContext | null = null;
let master: GainNode;
let music: GainNode;
let wet: DelayNode;
let noise: AudioBuffer;
let volume = Number(localStorage.getItem('ww.vol') ?? 0.7);

export const getVolume = () => volume;
export function setVolume(v: number) {
  volume = v;
  localStorage.setItem('ww.vol', String(v));
  if (ctx) master.gain.setTargetAtTime(v * 0.5, ctx.currentTime, 0.05);
}

/** Browsers only allow audio after a click or key press. */
export function unlock() {
  if (ctx) return void ctx.resume();
  ctx = new AudioContext();
  const comp = ctx.createDynamicsCompressor();
  master = ctx.createGain();
  master.gain.value = volume * 0.5;
  master.connect(comp).connect(ctx.destination);
  music = ctx.createGain();
  music.gain.value = 0.3;
  music.connect(master);
  wet = ctx.createDelay(1);
  wet.delayTime.value = 0.42;
  const fb = ctx.createGain();
  fb.gain.value = 0.46;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1500;
  wet.connect(lp).connect(fb).connect(wet);
  lp.connect(music);
  noise = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  wander();
}

function hiss(type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, q = 1, attack = 0.005) {
  const t = ctx!.currentTime;
  const s = ctx!.createBufferSource();
  s.buffer = noise;
  s.loop = true;
  const f = ctx!.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random());
  s.stop(t + dur + 0.05);
}

function tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0, out: AudioNode = master) {
  const t = ctx!.currentTime + delay;
  const o = ctx!.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** heavy: 0 for a basic shot, 1 for the big moves */
export function castSound(el: number, heavy: number, dist = 0) {
  const k = fade(dist) * (0.35 + heavy * 0.45);
  if (!ctx || k < 0.01) return;
  const d = 0.16 + heavy * 0.4;
  if (el === EMBER) {
    hiss('lowpass', 2600, 240, d * 1.3, k);
    tone('sawtooth', 160, 50, d, k * 0.3);
  } else if (el === TIDE) {
    hiss('bandpass', 500, 1800, d * 1.4, k * 1.1, 2);
    tone('sine', 380, 720, d, k * 0.4);
  } else if (el === STONE) {
    tone('triangle', 130, 42, d * 1.2, k * 1.2);
    hiss('lowpass', 700, 120, d, k);
  } else if (el === GALE) hiss('bandpass', 900, 3200, d * 1.2, k * 0.9, 3, 0.03);
  else if (el === VOLT) {
    tone('square', 1500, 160, d * 0.7, k * 0.28);
    hiss('highpass', 3000, 5200, d * 0.7, k * 0.6);
  }
}

const fade = (d: number) => Math.max(0, 1 - d / 70) ** 2;

export function sfx(name: 'hit' | 'hurt' | 'kill' | 'die' | 'level' | 'click' | 'swap' | 'thunder' | 'slam' | 'jump' | 'heal' | 'glow' | 'count' | 'nope' | 'growl', dist = 0) {
  if (!ctx) return;
  const k = fade(dist);
  if (k < 0.02) return;
  switch (name) {
    case 'hit':
      tone('triangle', 700, 260, 0.08, 0.35 * k);
      hiss('highpass', 1800, 900, 0.05, 0.25 * k);
      break;
    case 'hurt':
      tone('sawtooth', 190, 80, 0.16, 0.3 * k);
      hiss('lowpass', 900, 200, 0.14, 0.4 * k);
      break;
    case 'kill':
      [523, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.3, 0.28, i * 0.07));
      break;
    case 'die':
      tone('sine', 420, 60, 1.1, 0.5);
      hiss('lowpass', 1200, 80, 0.9, 0.3);
      break;
    case 'level':
      [392, 494, 587, 784, 988].forEach((f, i) => tone('triangle', f, f, 0.5, 0.25, i * 0.09));
      break;
    case 'click':
      tone('triangle', 620, 540, 0.05, 0.18);
      break;
    case 'swap':
      tone('sine', 520, 880, 0.12, 0.2);
      break;
    case 'thunder':
      hiss('lowpass', 3500, 60, 1.1, 1.1 * k);
      tone('sawtooth', 90, 30, 0.6, 0.5 * k);
      break;
    case 'slam':
      tone('sine', 110, 28, 0.5, 1 * k);
      hiss('lowpass', 600, 70, 0.4, 0.8 * k);
      break;
    case 'jump':
      hiss('bandpass', 500, 900, 0.1, 0.12, 2);
      break;
    case 'heal':
      tone('sine', 660, 990, 0.3, 0.12 * k);
      break;
    case 'glow':
      [262, 330, 392, 523, 659].forEach((f, i) => tone('sawtooth', f, f * 2, 0.9, 0.12, i * 0.04));
      hiss('bandpass', 300, 5000, 0.9, 0.5, 1.5);
      break;
    case 'count':
      tone('triangle', 440, 440, 0.16, 0.35);
      break;
    case 'nope':
      tone('square', 170, 140, 0.09, 0.08);
      break;
    case 'growl':
      tone('sawtooth', 70, 45, 0.9, 0.4 * k);
      hiss('lowpass', 300, 120, 0.8, 0.5 * k);
      break;
  }
}

// Sparse plucked notes that drift with the hour. Generated as it goes, never the same twice.
const DAY_SCALE = [0, 2, 4, 7, 9, 12, 14, 16];
const NIGHT_SCALE = [0, 3, 5, 7, 10, 12, 15];
let night = 0;
export const setNight = (n: number) => (night = n);

function wander() {
  let step = 3;
  let bar = 0;
  const play = () => {
    if (ctx!.state === 'running' && !document.hidden) {
      const scale = night > 0.5 ? NIGHT_SCALE : DAY_SCALE;
      const root = night > 0.5 ? 196 : 220;
      if (bar % 8 === 0) {
        const f = (root / 4) * 2 ** ([0, 5, 7, 3][(bar / 8) % 4] / 12);
        tone('triangle', f, f, 5, 0.16, 0, music);
        tone('sine', f * 1.5, f * 1.5, 5, 0.09, 0.05, music);
      }
      if (Math.random() < 0.62) {
        step = Math.max(0, Math.min(scale.length - 1, step + Math.round((Math.random() - 0.5) * 4)));
        const f = root * 2 ** (scale[step] / 12);
        tone('triangle', f, f, 1.4, 0.13, 0, music);
        tone('sine', f * 2, f * 2, 0.6, 0.04, 0, wet);
        tone('triangle', f, f, 0.8, 0.06, 0, wet);
      }
      bar++;
    }
    setTimeout(play, night > 0.5 ? 760 : 560);
  };
  play();
}

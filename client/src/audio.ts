import { EMBER, GALE, STONE, TIDE, VOLT } from '../../shared/moves.ts';

// All sound is synthesised here. No samples, no downloads.

let ctx: AudioContext | null = null;
let master: GainNode;
let effects: GainNode;
let effectsMix: GainNode;
const recordings = new Set<GainNode>();
let music: GainNode;
let wet: DelayNode;
let noise: AudioBuffer;
const clamp = (v: number, fallback: number) => Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
function readGain(key: string, fallback: number) {
  try { return clamp(Number(localStorage.getItem(key) ?? fallback), fallback); }
  catch { return fallback; }
}
let volume = readGain('ww.vol', 0.7);
let sfxVolume = readGain('ww.sfx', 0.85);

export const getVolume = () => volume;
export const getSfxVolume = () => sfxVolume;
export function setVolume(v: number) {
  volume = clamp(v, volume);
  if (ctx) {
    master.gain.setTargetAtTime(volume * 0.5, ctx.currentTime, 0.015);
    for (const tap of recordings) tap.gain.setTargetAtTime(volume * 0.5, ctx.currentTime, 0.015);
  }
  try { localStorage.setItem('ww.vol', String(volume)); } catch { /* Session only. */ }
}
export function setSfxVolume(v: number) {
  sfxVolume = clamp(v, sfxVolume);
  if (ctx) effects.gain.setTargetAtTime(sfxVolume, ctx.currentTime, 0.015);
  try { localStorage.setItem('ww.sfx', String(sfxVolume)); } catch { /* Session only. */ }
}

/** Browsers only allow audio after a click or key press. */
export function unlock() {
  if (ctx) {
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    return;
  }
  if (typeof AudioContext === 'undefined') return;
  // A refused or interrupted audio device must not prevent a join or key press.
  // Leave a fresh gesture free to retry after the device becomes available.
  try {
    ctx = new AudioContext();
    connectAudio(ctx);
    wander();
  } catch {
    const failed = ctx;
    ctx = null;
    if (failed) void failed.close().catch(() => {});
  }
}

function connectAudio(ctx: AudioContext) {
  master = ctx.createGain();
  master.gain.value = volume * 0.5;
  master.connect(ctx.destination);
  effects = ctx.createGain();
  effects.gain.value = sfxVolume;
  effectsMix = ctx.createGain();
  effectsMix.connect(master);
  // Catch overlapping impacts before mixing in the score. The master fader
  // stays downstream so a quieter setting doesn't change the compression.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 8;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.14;
  effects.connect(comp).connect(effectsMix);
  // A pair of quiet, filtered early reflections give short effects some width.
  // One shared return, no per-voice panners or feedback tails.
  const air = ctx.createBiquadFilter();
  air.type = 'lowpass';
  air.frequency.value = 3100;
  const room = ctx.createGain();
  room.gain.value = 0.14;
  const stereo = ctx.createChannelMerger(2);
  comp.connect(air).connect(room);
  for (const [channel, time] of [0.017, 0.029].entries()) {
    const delay = ctx.createDelay(0.04);
    delay.delayTime.value = time;
    room.connect(delay).connect(stereo, 0, channel);
  }
  stereo.connect(effectsMix);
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
}

/** Record only the game's own effects. The score joins at the master,
 * downstream of this tap. No microphone or desktop audio is accessed. */
export function captureEffects(): { stream: MediaStream; release(): void } | null {
  if (!ctx || !volume || !sfxVolume || !ctx.createMediaStreamDestination) return null;
  let destination: MediaStreamAudioDestinationNode;
  try { destination = ctx.createMediaStreamDestination(); }
  catch { return null; } // Keep silent video export available.
  const tap = ctx.createGain();
  tap.gain.value = volume * 0.5;
  effectsMix.connect(tap).connect(destination);
  recordings.add(tap);
  return {
    stream: destination.stream,
    release() {
      if (!recordings.delete(tap)) return;
      effectsMix.disconnect(tap);
      tap.disconnect();
      for (const track of destination.stream.getTracks()) track.stop();
    },
  };
}

// Keep the transient sharp, then let the body of the sound breathe before
// fading the tail. A single exponential ramp makes long sounds feel clipped.
function envelope(t: number, dur: number, gain: number, attack: number) {
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(gain * 0.32, t + attack + (dur - attack) * 0.3);
  g.gain.exponentialRampToValueAtTime(0.00001, t + dur);
  g.connect(effects);
  return g;
}

function hiss(type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, q = 1, attack = 0.005, delay = 0) {
  const t = ctx!.currentTime + delay;
  const s = ctx!.createBufferSource();
  s.buffer = noise;
  s.loop = true;
  const f = ctx!.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  s.connect(f).connect(envelope(t, dur, gain, attack));
  s.start(t, Math.random());
  s.stop(t + dur + 0.01);
}

function tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0, out: AudioNode = effects) {
  const t = ctx!.currentTime + delay;
  const o = ctx!.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  if (out === effects) {
    o.connect(envelope(t, dur, gain, 0.004));
  } else {
    // Preserve the plucked envelope for the ambient score and its delay send.
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
  }
  o.start(t);
  o.stop(t + dur + 0.01);
}

// One area attack can report dozens of hits in one snapshot. Coalesce like
// sounds, allowing a local action through even when the same spell is nearby.
const nextSound = new Map<string, number>();
function level(name: string, dist: number) {
  if (!ctx || !volume || !sfxVolume || !Number.isFinite(dist)) return 0;
  const gain = Math.max(0, 1 - Math.max(0, dist) / 70) ** 2;
  if (gain < 0.015) return 0;
  const key = dist > 0 ? 'remote:' + name : name;
  if (ctx.currentTime < (nextSound.get(key) ?? 0)) return 0;
  nextSound.set(key, ctx.currentTime + (dist > 0 ? 0.085 : 0.038));
  return gain;
}

// Ring of a struck lantern. A short, slightly inharmonic overtone separates
// its onset from the lower body even on small phone speakers.
function ring(f: number, gain: number, dur: number, delay = 0) {
  tone('sine', f * 1.015, f, dur, gain, delay);
  tone('sine', f * 2.79, f * 2.76, dur * 0.46, gain * 0.24, delay);
}

/** heavy: 0 for a basic shot, 1 for the big moves */
export function castSound(el: number, heavy: number, dist = 0) {
  const k = level('cast' + el, dist) * (heavy ? 0.9 : 0.53);
  if (!k) return;
  const d = heavy ? 0.54 : 0.27;
  const p = 0.92 + Math.random() * 0.16;
  if (el === EMBER) {
    // A small ignition snap followed by the body and a second, late crackle.
    hiss('highpass', 3200, 1700, 0.053, k * 0.19, 1, 0.002);
    tone('triangle', 185 * p, 47, d, k * 0.47);
    hiss('lowpass', 3600, 260, d * 1.32, k * 0.92, 1, 0.022);
    hiss('bandpass', 4700 * p, 1700, 0.075, k * 0.35, 2, 0.002, d * 0.26);
  } else if (el === TIDE) {
    // Foamy sweep and two bubbles breaking at different depths.
    hiss('bandpass', 700, 2900, d * 1.32, k * 1.12, 1.2, 0.038);
    tone('sine', 255 * p, 890 * p, d * 0.45, k * 0.32);
    tone('sine', 470 * p, 1420 * p, d * 0.33, k * 0.18, d * 0.26);
    hiss('highpass', 3800, 6100, d, k * 0.11, 1, 0.034, d * 0.23);
  } else if (el === STONE) {
    // Fracture, weight and loose debris.
    hiss('bandpass', 1850, 360, 0.12, k * 0.91, 1, 0.002);
    tone('triangle', 135 * p, 42, d * 1.18, k * 0.72);
    hiss('lowpass', 850, 100, d, k * 1.17, 2, 0.012);
    tone('triangle', 305 * p, 90, 0.115, k * 0.25, d * 0.19);
  } else if (el === GALE) {
    hiss('bandpass', 620 * p, 3600, d, k * 1.1, 2, 0.055);
    hiss('bandpass', 2900, 540 * p, d, k * 0.83, 1, 0.04, d * 0.23);
    tone('sine', 475 * p, 1110 * p, d, k * 0.085, 0.042);
  } else if (el === VOLT) {
    hiss('highpass', 2300, 6400, 0.07, k * 0.27, 1, 0.001);
    tone('square', 1640 * p, 105, d * 0.56, k * 0.13);
    tone('sawtooth', 730 * p, 138, d * 0.67, k * 0.18, 0.034);
    hiss('bandpass', 5700 * p, 960, d, k * 0.48, 1, 0.003, d * 0.2);
  }
}

type Cue =
  | 'hit' | 'hurt' | 'kill' | 'die' | 'level' | 'click' | 'swap' | 'thunder' | 'slam'
  | 'jump' | 'step' | 'land' | 'dodge' | 'glide' | 'heal' | 'glow' | 'count' | 'nope' | 'growl'
  | 'parry' | 'gate' | 'finish' | 'filmGate' | 'breeze' | 'enlist' | 'milestone';

export function sfx(name: Cue, dist = 0) {
  const k = level(name, dist);
  if (!k) return;
  const p = 0.94 + Math.random() * 0.12;
  switch (name) {
    case 'parry':
      hiss('bandpass', 4900, 550, 0.21, 0.42 * k, 2, 0.002);
      ring(1130, 0.22 * k, 0.47);
      tone('sine', 620, 1420, 0.19, 0.14 * k, 0.032);
      break;
    case 'gate':
      tone('sine', 720, 1180, 0.2, 0.22 * k);
      ring(1120 * p, 0.12 * k, 0.42, 0.032);
      break;
    case 'breeze':
      // Air in the branches, then two brief flutters of the Wick's cloak.
      hiss('bandpass', 260 * p, 870, 1.8, 0.21 * k, 0.85, 0.55);
      hiss('bandpass', 2900 * p, 1240, 0.62, 0.085 * k, 1.2, 0.14, 0.04);
      hiss('bandpass', 1340, 3600 * p, 0.58, 0.072 * k, 1.4, 0.18, 0.45);
      break;
    case 'filmGate':
    case 'finish':
      // Rush through the hoop followed by a spray of little sparks.
      tone('sine', 154, 44, 0.56, 0.39 * k);
      hiss('bandpass', 520, 5600, 0.74, 0.76 * k, 1.1, 0.085);
      ring(name === 'finish' ? 925 : 708, 0.26 * k, 1.1, 0.08);
      for (let i = 0; i < 4; i++) {
        const f = 1780 + Math.random() * 1500;
        tone('sine', f, f * 0.82, 0.19, 0.048 * k, 0.11 + i * 0.073 + Math.random() * 0.045);
      }
      break;
    case 'enlist':
      // Banner unfurling, followed by the click of a metal clasp.
      hiss('bandpass', 610, 3100, 0.43, 0.62 * k, 1.25, 0.055);
      tone('triangle', 245, 66, 0.36, 0.41 * k, 0.12);
      ring(726, 0.2 * k, 0.78, 0.14);
      break;
    case 'milestone':
      tone('sine', 132, 48, 0.49, 0.38 * k);
      hiss('bandpass', 1360, 260, 0.24, 0.85 * k);
      ring(615, 0.22 * k, 1.05, 0.08);
      ring(1230, 0.13 * k, 0.69, 0.14);
      break;
    case 'hit':
      tone('triangle', 735 * p, 205, 0.082, 0.33 * k);
      tone('sine', 175 * p, 55, 0.16, 0.32 * k);
      hiss('highpass', 1800, 900, 0.056, 0.18 * k, 1, 0.002);
      break;
    case 'hurt':
      tone('triangle', 215 * p, 72, 0.23, 0.48 * k);
      hiss('lowpass', 1500, 200, 0.23, 0.69 * k);
      break;
    case 'kill':
      [523, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.3, 0.22 * k, i * 0.07));
      break;
    case 'die':
      tone('sine', 420, 60, 1.1, 0.5 * k);
      hiss('lowpass', 1200, 80, 0.9, 0.3 * k);
      break;
    case 'level':
      [392, 494, 587, 784, 988].forEach((f, i) => tone('triangle', f, f, 0.5, 0.21 * k, i * 0.09));
      break;
    case 'click':
      tone('triangle', 760 * p, 465, 0.062, 0.16 * k);
      hiss('bandpass', 2400, 1150, 0.042, 0.16 * k, 2, 0.002);
      break;
    case 'swap':
      tone('sine', 520, 880, 0.14, 0.19 * k);
      hiss('bandpass', 1100, 4200, 0.14, 0.25 * k, 2, 0.019);
      break;
    case 'thunder':
      hiss('highpass', 2600, 4400, 0.095, 0.22 * k, 1, 0.002);
      hiss('lowpass', 3500, 85, 0.92, 0.93 * k);
      tone('triangle', 107 * p, 37, 0.68, 0.59 * k);
      hiss('lowpass', 490, 85, 0.92, 0.86 * k, 2, 0.11, 0.13);
      break;
    case 'slam':
      tone('sine', 139 * p, 38, 0.48, 0.67 * k);
      hiss('lowpass', 1120, 70, 0.42, 0.85 * k);
      hiss('bandpass', 2360, 640, 0.12, 0.37 * k, 2, 0.002);
      break;
    case 'jump':
      hiss('bandpass', 520, 1520, 0.17, 0.46 * k, 1.8, 0.012);
      tone('sine', 165 * p, 305, 0.14, 0.13 * k);
      break;
    case 'step':
      // Soft heel followed by a little gravel. Vary both weight and contact.
      tone('triangle', 166 * p, 61, 0.096, (0.085 + Math.random() * 0.028) * k);
      hiss('bandpass', 1440 * p, 630, 0.118, 0.19 * k, 1.35, 0.003, 0.009 + Math.random() * 0.014);
      break;
    case 'land':
      tone('triangle', 195 * p, 62, 0.17, 0.27 * k);
      hiss('lowpass', 1390, 210, 0.16, 0.48 * k);
      hiss('bandpass', 2200 * p, 1350, 0.15, 0.22 * k, 1.3, 0.004, 0.042);
      break;
    case 'dodge':
      hiss('bandpass', 2800 * p, 285, 0.29, 0.69 * k, 1, 0.024);
      tone('sine', 258, 64, 0.23, 0.24 * k);
      break;
    case 'glide':
      hiss('bandpass', 390, 1860, 0.68, 0.67 * k, 2, 0.08);
      hiss('bandpass', 1490, 350, 0.8, 0.49 * k, 1, 0.12, 0.11);
      break;
    case 'heal':
      tone('sine', 660, 990, 0.3, 0.12 * k);
      break;
    case 'glow':
      [262, 330, 392, 523, 659].forEach((f, i) => tone('triangle', f, f * 2, 0.88, 0.1 * k, i * 0.04));
      hiss('bandpass', 300, 5000, 0.9, 0.5 * k, 1.5);
      break;
    case 'count':
      tone('triangle', 440, 440, 0.17, 0.3 * k);
      break;
    case 'nope':
      tone('square', 170, 140, 0.09, 0.065 * k);
      break;
    case 'growl':
      tone('sawtooth', 70 * p, 45, 0.83, 0.27 * k);
      hiss('lowpass', 400, 120, 0.89, 0.7 * k);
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

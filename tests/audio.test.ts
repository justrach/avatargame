import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EMBER, GALE, STONE, TIDE, VOLT } from '../shared/moves.ts';

// Record the graph and automation schedules without needing an audio device.
class Param {
  value = 1;
  ramps: [number, number][] = [];
  setValueAtTime(v: number, t: number) { this.ramps.push([v, t]); }
  linearRampToValueAtTime(v: number, t: number) { this.ramps.push([v, t]); }
  exponentialRampToValueAtTime(v: number, t: number) {
    if (!(v > 0)) throw new Error('Invalid exponential ramp');
    this.ramps.push([v, t]);
  }
  setTargetAtTime(v: number) { this.value = v; }
}

class Node {
  outputs = new Set<Node>();
  gain = new Param();
  frequency = new Param();
  Q = new Param();
  delayTime = new Param();
  connect(next: Node) { this.outputs.add(next); return next; }
  disconnect(next?: Node) { if (next) this.outputs.delete(next); else this.outputs.clear(); }
  startAt = -1;
  stopAt = -1;
  start(t: number) { this.startAt = t; }
  stop(t: number) { this.stopAt = t; }
}

class SoundGraph {
  sampleRate = 44100;
  state = 'running';
  currentTime = 2;
  destination = new Node();
  gains: Node[] = [];
  voices: Node[] = [];
  track = { stop: vi.fn() };
  createGain() { const g = new Node(); this.gains.push(g); return g; }
  createDelay() { return new Node(); }
  createBiquadFilter() { return new Node(); }
  createChannelMerger() { return new Node(); }
  createDynamicsCompressor() {
    return Object.assign(new Node(), { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
  }
  createBuffer() { return { getChannelData: () => new Float32Array(512) }; }
  createOscillator() { const v = new Node(); this.voices.push(v); return v; }
  createBufferSource() { return this.createOscillator(); }
  createMediaStreamDestination() { return { stream: { getTracks: () => [this.track] } }; }
}

let graph: SoundGraph;
let settings: Map<string, string>;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  settings = new Map();
  graph = new SoundGraph();
  vi.stubGlobal('AudioContext', class { constructor() { return graph; } });
  vi.stubGlobal('localStorage', { getItem: (k: string) => settings.get(k), setItem: (k: string, v: string) => settings.set(k, v) });
  vi.stubGlobal('document', { hidden: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('a refused audio device leaves play available and a later gesture can retry', async () => {
  const a = await import('../client/src/audio.ts');
  vi.stubGlobal('AudioContext', class { constructor() { throw new Error('Device busy'); } });
  expect(() => a.unlock()).not.toThrow();
  expect(() => a.sfx('click')).not.toThrow();
  const close = vi.fn(async () => {});
  vi.stubGlobal('AudioContext', class { close = close; createGain() { throw new Error('Interrupted'); } });
  expect(() => a.unlock()).not.toThrow();
  expect(close).toHaveBeenCalledOnce();
  vi.stubGlobal('AudioContext', class { constructor() { return graph; } });
  a.unlock();
  a.sfx('click');
  expect(graph.voices.length).toBeGreaterThan(0);
});

test('effects volume persists independently and either fader can mute effects', async () => {
  settings.set('ww.vol', '0.4');
  settings.set('ww.sfx', 'bad data');
  const a = await import('../client/src/audio.ts');
  expect(a.getSfxVolume()).toBe(0.85);
  a.setSfxVolume(-1);
  a.unlock();
  a.sfx('click');
  expect(settings.get('ww.sfx')).toBe('0');
  expect(a.getVolume()).toBe(0.4);
  expect(a.captureEffects()).toBeNull();
  a.setSfxVolume(1.2);
  expect(a.getSfxVolume()).toBe(1);
  a.setVolume(0);
  a.castSound(TIDE, 1);
  expect(graph.voices).toHaveLength(0);
  a.setVolume(0.7);
  a.sfx('click');
  expect(graph.voices.length).toBeGreaterThan(0);
});

test('large bursts share one impact without suppressing the local player', async () => {
  const a = await import('../client/src/audio.ts');
  a.sfx('hit');
  a.unlock();
  a.castSound(STONE, 1, 70);
  a.sfx('slam', 100);
  expect(graph.voices).toHaveLength(0);
  a.sfx('hit', 35);
  const count = graph.voices.length;
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < 60; i++) a.sfx('hit', 33);
  expect(graph.voices).toHaveLength(count);
  a.sfx('hit');
  expect(graph.voices).toHaveLength(2 * count);
  graph.currentTime += 0.1;
  a.sfx('hit', 35);
  expect(graph.voices).toHaveLength(3 * count);
});

test('movement, cinematic, faction and elemental layers all stop and use the effects bus', async () => {
  const a = await import('../client/src/audio.ts');
  a.unlock();
  const effects = graph.gains.find(g => g.gain.value === a.getSfxVolume())!;
  for (const cue of ['step', 'dodge', 'jump', 'glide', 'land', 'parry', 'enlist', 'milestone', 'gate', 'breeze', 'filmGate', 'finish'] as const) {
    const before = graph.voices.length;
    a.sfx(cue);
    expect(graph.voices.length - before).toBeGreaterThanOrEqual(2);
  }
  for (const el of [EMBER, TIDE, STONE, GALE, VOLT]) {
    const before = graph.voices.length;
    a.castSound(el, 1);
    expect(graph.voices.length - before).toBeGreaterThanOrEqual(3);
  }
  for (const voice of graph.voices) {
    expect(voice.startAt).toBeGreaterThanOrEqual(graph.currentTime);
    expect(voice.stopAt).toBeGreaterThan(voice.startAt);
    expect(voice.stopAt).toBeLessThan(graph.currentTime + 2);
    const [first] = voice.outputs;
    const envelope = first.outputs.has(effects) ? first : [...first.outputs][0];
    expect(envelope.outputs.has(effects)).toBe(true);
    const times = envelope.gain.ramps.map(([, t]) => t);
    expect(times).toEqual(times.toSorted((a, b) => a - b));
    expect(times.at(-1)).toBeLessThan(voice.stopAt);
  }
});

test('capture taps only the mixed effects, tracks master changes and releases just once', async () => {
  const a = await import('../client/src/audio.ts');
  expect(a.captureEffects()).toBeNull();
  a.unlock();
  const mixer = graph.gains.find(g => g.outputs.has(graph.destination))!;
  const capture = a.captureEffects()!;
  const tap = graph.gains.at(-1)!;
  const sources = graph.gains.filter(g => g.outputs.has(tap));
  expect(sources).toHaveLength(1);
  expect(sources[0].outputs.has(mixer)).toBe(true);
  expect(tap.gain.value).toBe(mixer.gain.value);
  a.setVolume(0.3);
  expect(tap.gain.value).toBe(0.15);
  capture.release();
  capture.release();
  expect(sources[0].outputs).toEqual(new Set([mixer]));
  expect(tap.outputs.size).toBe(0);
  expect(graph.track.stop).toHaveBeenCalledTimes(1);
  graph.createMediaStreamDestination = () => { throw new Error('capture disabled'); };
  expect(a.captureEffects()).toBeNull();
});

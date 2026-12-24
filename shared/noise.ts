// Integer-hash based noise. No Math.sin tricks: results must be bit-identical in
// every browser and on the server, because both sides generate the same world.

export function hash2(seed: number, x: number, y: number): number {
  let h = seed | 0;
  h = Math.imul(h ^ Math.imul(x | 0, 0x27d4eb2d), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ Math.imul(y | 0, 0x165667b1), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x9e3779b1);
  h ^= h >>> 15;
  return h >>> 0;
}

export function rand2(seed: number, x: number, y: number): number {
  return hash2(seed, x, y) / 4294967296;
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Small seeded generator for sequences. */
export function rng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const D = 0.7071067811865476;
const GX = [1, -1, 0, 0, D, -D, D, -D];
const GZ = [0, 0, 1, -1, D, D, -D, -D];

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Gradient noise, roughly in [-1, 1]. */
export function noise2(seed: number, x: number, z: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const a = hash2(seed, x0, z0) & 7;
  const b = hash2(seed, x0 + 1, z0) & 7;
  const c = hash2(seed, x0, z0 + 1) & 7;
  const d = hash2(seed, x0 + 1, z0 + 1) & 7;
  const u = fade(fx);
  const v = fade(fz);
  const na = GX[a] * fx + GZ[a] * fz;
  const nb = GX[b] * (fx - 1) + GZ[b] * fz;
  const nc = GX[c] * fx + GZ[c] * (fz - 1);
  const nd = GX[d] * (fx - 1) + GZ[d] * (fz - 1);
  const top = na + (nb - na) * u;
  const bot = nc + (nd - nc) * u;
  return (top + (bot - top) * v) * 1.5;
}

export function fbm(seed: number, x: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.55;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(seed + i * 1013, x * f, z * f);
    amp *= 0.5;
    f *= 2.03;
  }
  return sum;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

// Tools for painting tiling surface textures in plain code. Nothing here knows
// about the browser or three.js: the game runs it in a worker, and the preview
// script runs it in Node.
//
// A surface is painted into three square layers that wrap at every edge:
//   h     height, 0 to 1. Becomes the relief the sun catches, and decides which
//         of two ground layers shows where they meet (tall things poke through).
//   tone  brightness. 0.5 leaves the colour underneath alone, 0 is black, 1 doubles it.
//   tint  how much of the accent colour shows, 0 to 1.
// Coordinates are u, v in 0..1. On walls, trunks and cloth v points up.

export interface Surface {
  name: string;
  /** metres of world covered before the pattern repeats */
  span: number;
  /** metres between the lowest and the highest point of the relief */
  depth: number;
  /** a typical colour the game puts underneath, used only by the preview */
  base: number;
  /** second colour, shown where tint is painted */
  accent: number;
  /** 'mix' paints the accent over the colour underneath, 'mul' multiplies that colour by it */
  blend: 'mix' | 'mul';
  /** how strongly hollows are darkened and ridges lifted for you, 0 to 1. Default 0.5. */
  cavity?: number;
  paint(f: Field): void;
}

export class Field {
  readonly size: number;
  readonly h: Float32Array;
  readonly tone: Float32Array;
  readonly tint: Float32Array;

  constructor(size: number) {
    this.size = size;
    this.h = new Float32Array(size * size);
    this.tone = new Float32Array(size * size).fill(0.5);
    this.tint = new Float32Array(size * size);
  }

  /** Call `fn` for every texel with its index and the u, v of its centre. */
  each(fn: (i: number, u: number, v: number) => void) {
    const n = this.size;
    for (let y = 0, i = 0; y < n; y++) {
      const v = (y + 0.5) / n;
      for (let x = 0; x < n; x++, i++) fn(i, (x + 0.5) / n, v);
    }
  }
}

// ---------------------------------------------------------------------- maths

export const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
/** 0 below a, 1 above b, smooth between. Works with a > b too. */
export function smooth(a: number, b: number, x: number): number {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
export const mod = (x: number, n: number) => ((x % n) + n) % n;
/** Shortest signed distance from a to b on a loop of length 1. Use it for offsets between points on a tiling texture. */
export const wrapDelta = (a: number, b: number) => {
  const d = b - a;
  return d - Math.round(d);
};

function hashInt(seed: number, x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
/** A fixed random number in 0..1 for a pair of whole numbers. */
export const hash = (seed: number, x: number, y: number) => hashInt(seed, x, y) / 4294967296;

/** A seeded sequence of random numbers in 0..1. */
export function rng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------- noise

const DIRS = 16;
const GX = Float64Array.from({ length: DIRS }, (_, i) => Math.cos((i / DIRS) * Math.PI * 2));
const GY = Float64Array.from({ length: DIRS }, (_, i) => Math.sin((i / DIRS) * Math.PI * 2));

/** Smooth noise, about -1..1, that repeats every `period` cells. x and y are in cells; period must be a whole number. */
export function pnoise(seed: number, x: number, y: number, period: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const p = period | 0;
  const xa = mod(x0, p);
  const ya = mod(y0, p);
  const xb = xa + 1 === p ? 0 : xa + 1;
  const yb = ya + 1 === p ? 0 : ya + 1;
  const a = hashInt(seed, xa, ya) & 15;
  const b = hashInt(seed, xb, ya) & 15;
  const c = hashInt(seed, xa, yb) & 15;
  const d = hashInt(seed, xb, yb) & 15;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const w = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const na = GX[a] * fx + GY[a] * fy;
  const nb = GX[b] * (fx - 1) + GY[b] * fy;
  const nc = GX[c] * fx + GY[c] * (fy - 1);
  const nd = GX[d] * (fx - 1) + GY[d] * (fy - 1);
  const top = na + (nb - na) * u;
  return (top + (nc + (nd - nc) * u - top) * w) * 1.6;
}

/** Tiling noise over the unit square with `freq` cells across, about -1..1. freq must be a whole number. */
export const noise = (seed: number, u: number, v: number, freq: number) => pnoise(seed, u * freq, v * freq, freq);

/** Layered tiling noise, about -1..1. Each octave doubles the detail and is `gain` times as strong. */
export function fbm(seed: number, u: number, v: number, freq: number, octaves: number, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let total = 0;
  let f = freq | 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * pnoise(seed + i * 131, u * f, v * f, f);
    total += amp;
    amp *= gain;
    f *= 2;
  }
  return sum / total;
}

/** Layered noise folded into sharp creases, 0..1 with 1 on the crease. */
export function ridged(seed: number, u: number, v: number, freq: number, octaves: number, gain = 0.5): number {
  let sum = 0;
  let amp = 1;
  let total = 0;
  let f = freq | 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(pnoise(seed + i * 131, u * f, v * f, f));
    sum += amp * n * n;
    total += amp;
    amp *= gain;
    f *= 2;
  }
  return sum / total;
}

export interface Cell {
  /** distance to the nearest point and to the second nearest, in cells */
  d1: number;
  d2: number;
  /** a random number 0..1 belonging to the nearest point */
  id: number;
  /** where the nearest point is, in u, v. It can lie just outside 0..1, on the far side of a seam. */
  x: number;
  y: number;
}
export const cell = (): Cell => ({ d1: 0, d2: 0, id: 0, x: 0, y: 0 });

/**
 * Scattered points on a tiling grid of n by n cells, one per cell (Worley
 * noise). Fills `out` for the point nearest to u, v. `d2 - d1` is near zero on
 * the borders between points, which draws cracks, scales and paving. jitter 0
 * gives a plain grid, 1 a loose scatter.
 */
export function cells(seed: number, u: number, v: number, n: number, jitter: number, out: Cell): Cell {
  const x = u * n;
  const y = v * n;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let d1 = 99;
  let d2 = 99;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = xi + i;
      const cy = yi + j;
      const wx = mod(cx, n);
      const wy = mod(cy, n);
      const px = cx + 0.5 + (hash(seed, wx, wy) - 0.5) * jitter;
      const py = cy + 0.5 + (hash(seed + 7, wx, wy) - 0.5) * jitter;
      // Compare squared cell distances. Only the closest two candidates need
      // a square root, and the offsets stay within two cells on each axis.
      const dx = px - x;
      const dy = py - y;
      const d = dx * dx + dy * dy;
      if (d < d1) {
        d2 = d1;
        d1 = d;
        out.id = hash(seed + 13, wx, wy);
        out.x = px / n;
        out.y = py / n;
      } else if (d < d2) d2 = d;
    }
  out.d1 = Math.sqrt(d1);
  out.d2 = Math.sqrt(d2);
  return out;
}

// ------------------------------------------------------------ discrete shapes

export interface Spot {
  u: number;
  v: number;
  /** two random numbers 0..1 that belong to this spot */
  a: number;
  b: number;
}

/** n by n spots, one in each cell of a grid and shaken by `jitter` (0 to 1), in a shuffled order. Evenly spread, so nothing clumps into a landmark. */
export function scatter(seed: number, n: number, jitter = 1): Spot[] {
  const out: Spot[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      out.push({ u: (i + 0.5 + (hash(seed, i, j) - 0.5) * jitter) / n, v: (j + 0.5 + (hash(seed + 1, i, j) - 0.5) * jitter) / n, a: hash(seed + 2, i, j), b: hash(seed + 3, i, j) });
  const r = rng(seed + 4);
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(r() * (i + 1));
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

/**
 * Visit every texel within `r` of the point (cu, cv), wrapping at the edges, so
 * a shape stamped across a seam comes out whole. dx and dy are the offsets from
 * the point, in the same 0..1 units as u and v. Use it to draw pebbles, leaves,
 * knots, nails: one call per shape.
 */
export function around(size: number, cu: number, cv: number, r: number, visit: (i: number, dx: number, dy: number) => void) {
  const x0 = Math.floor((cu - r) * size);
  const x1 = Math.ceil((cu + r) * size);
  const y0 = Math.floor((cv - r) * size);
  const y1 = Math.ceil((cv + r) * size);
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5) / size - cv;
    const row = mod(y, size) * size;
    for (let x = x0; x <= x1; x++) visit(row + mod(x, size), (x + 0.5) / size - cu, dy);
  }
}

// ------------------------------------------------------------- whole layers

/** A soft copy of a layer: box blur of `radius` texels run `passes` times, wrapping at the edges. */
export function blur(src: Float32Array, size: number, radius: number, passes = 2): Float32Array {
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  const r = Math.max(1, Math.round(radius));
  const w = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < size; y++) {
      const row = y * size;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += a[row + mod(k, size)];
      for (let x = 0; x < size; x++) {
        b[row + x] = sum / w;
        sum += a[row + mod(x + r + 1, size)] - a[row + mod(x - r, size)];
      }
    }
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += b[mod(k, size) * size + x];
      for (let y = 0; y < size; y++) {
        a[y * size + x] = sum / w;
        sum += b[mod(y + r + 1, size) * size + x] - b[mod(y - r, size) * size + x];
      }
    }
  }
  b = a;
  return b;
}

/** Stretch a layer so its lowest value is 0 and its highest is 1. */
export function stretch(a: Float32Array): Float32Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < lo) lo = a[i];
    if (a[i] > hi) hi = a[i];
  }
  const k = hi > lo ? 1 / (hi - lo) : 0;
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) * k;
  return a;
}

// -------------------------------------------------------------------- packing

export interface Packed {
  size: number;
  /** per texel: normal x, normal y, height, tone */
  a: Uint8Array;
  /** per texel: tint */
  b: Uint8Array;
  /** milliseconds spent in paint() */
  ms: number;
}

/** Paint a surface and pack it for the graphics card. The normal comes from the height, using the surface's real depth and span. */
export function pack(s: Surface, size: number): Packed {
  const f = new Field(size);
  const t0 = performance.now();
  s.paint(f);
  const ms = performance.now() - t0;
  const n = size * size;
  const a = new Uint8Array(n * 4);
  const b = new Uint8Array(n);
  const { h, tone, tint } = f;
  const soft = blur(h, size, size / 72, 2);
  const cav = (s.cavity ?? 0.5) * 0.9;
  const k = (s.depth * size) / s.span / 2;
  const byte = (x: number) => (x <= 0 ? 0 : x >= 1 ? 255 : Math.round(x * 255));
  for (let y = 0; y < size; y++) {
    const up = (y + 1 === size ? 0 : y + 1) * size;
    const dn = (y === 0 ? size - 1 : y - 1) * size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const r = x + 1 === size ? 0 : x + 1;
      const l = x === 0 ? size - 1 : x - 1;
      const sx = (h[y * size + r] - h[y * size + l]) * k;
      const sy = (h[up + x] - h[dn + x]) * k;
      const inv = 1 / Math.sqrt(sx * sx + sy * sy + 1);
      a[i * 4] = byte(-sx * inv * 0.5 + 0.5);
      a[i * 4 + 1] = byte(-sy * inv * 0.5 + 0.5);
      a[i * 4 + 2] = byte(h[i]);
      a[i * 4 + 3] = byte(tone[i] + (h[i] - soft[i]) * cav);
      b[i] = byte(tint[i]);
    }
  }
  return { size, a, b, ms };
}

/** Something plain to show until the real surface is painted: a faint grid with a little grain. */
export function placeholder(name: string, span: number, base: number): Surface {
  return {
    name,
    span,
    depth: 0.03,
    base,
    accent: 0xffffff,
    blend: 'mul',
    paint(f) {
      f.each((i, u, v) => {
        const g = Math.min(Math.abs(((u * 4) % 1) - 0.5), Math.abs(((v * 4) % 1) - 0.5));
        f.h[i] = smooth(0.42, 0.5, 0.5 - g) * -0.5 + 0.6 + fbm(1, u, v, 8, 3) * 0.2;
        f.tone[i] = 0.5 + fbm(2, u, v, 16, 3) * 0.12;
      });
    },
  };
}

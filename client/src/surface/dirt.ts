import { type Field, type Surface, around, clamp, fbm, hash, mix, mod, noise, rng, scatter, smooth, wrapDelta } from './kit.ts';

// Trodden earth: hard-packed plates split by drying cracks, with loose drifts
// of embedded stones. Seen from above, so nothing here has an "up".

const TAU = Math.PI * 2;
const len = (x: number, y: number) => Math.sqrt(x * x + y * y); // Math.hypot is several times slower

/** A smooth field kept on a coarse grid, read back for u, v in 0..1: low-frequency noise is too dear to run for every texel. */
function coarse(fn: (u: number, v: number) => number, n = 128) {
  const w = n + 2; // one spare sample all round, so reading it needs no wrapping
  const a = new Float32Array(w * w);
  for (let y = 0, i = 0; y < w; y++) for (let x = 0; x < w; x++, i++) a[i] = fn((mod(x - 1, n) + 0.5) / n, (mod(y - 1, n) + 0.5) / n);
  return (u: number, v: number) => {
    const x = u * n + 0.5;
    const y = v * n + 0.5;
    const i = (y | 0) * w + (x | 0);
    const fx = x - (x | 0);
    const top = a[i] + (a[i + 1] - a[i]) * fx;
    return top + (a[i + w] + (a[i + w + 1] - a[i + w]) * fx - top) * (y - (y | 0));
  };
}

// ---------------------------------------------------------------- crack net
// Plates of dried earth: one scattered point per cell, some neighbours fused in
// pairs so the net is not all neat convex polygons. Everything the per-texel
// search needs is worked out once, in padded tables that need no wrapping.
const N = 18; // 3 m / 18 = 17 cm plates
const PAD = 3;
const P = N + PAD * 2;
const QX = new Float64Array(P * P);
const QY = new Float64Array(P * P);
const OX = new Float64Array(P * P); // origin of the plate this cell belongs to
const OY = new Float64Array(P * P);
const QG = new Int32Array(P * P); // plate id
// for each cell and each neighbour across a crack: the crack line, as distance = EA - x * EX - y * EY
const EX = new Float64Array(P * P * 8);
const EY = new Float64Array(P * P * 8);
const EA = new Float64Array(P * P * 8).fill(99);
// every plate leans its own way and has its own shade, and its shade also sets how far its edges gape
const LX = Float32Array.from({ length: N * N }, (_, g) => Math.cos(hash(46, g, 0) * TAU) * 0.1);
const LY = Float32Array.from({ length: N * N }, (_, g) => Math.sin(hash(46, g, 0) * TAU) * 0.1);
const SH = Float32Array.from({ length: N * N }, (_, g) => (hash(47, g, 0) - 0.5) * 0.05);
{
  const at = (seed: number, c: number, x: number, y: number) => c + 0.5 + (hash(seed, mod(x, N), mod(y, N)) - 0.5) * 0.88;
  // 0 = its own plate, 1 = fused to the cell on its left, 2 = to the cell below
  const join = new Uint8Array(N * N);
  const used = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) {
    const x = k % N;
    const y = (k / N) | 0;
    const side = hash(43, x, y) < 0.5;
    const m = side ? y * N + ((x + 1) % N) : ((y + 1) % N) * N + x;
    if (used[k] || used[m] || hash(44, x, y) > 0.42) continue;
    used[k] = used[m] = 1;
    join[m] = side ? 1 : 2;
  }
  for (let k = 0; k < P * P; k++) {
    const x = (k % P) - PAD;
    const y = ((k / P) | 0) - PAD;
    const jn = join[mod(y, N) * N + mod(x, N)];
    const rx = jn === 1 ? x - 1 : x;
    const ry = jn === 2 ? y - 1 : y;
    QX[k] = at(31, x, x, y);
    QY[k] = at(32, y, x, y);
    OX[k] = at(31, rx, rx, ry);
    OY[k] = at(32, ry, rx, ry);
    QG[k] = mod(ry, N) * N + mod(rx, N);
  }
  for (let j = 1; j < P - 1; j++)
    for (let i = 1; i < P - 1; i++)
      [-P - 1, -P, 1 - P, -1, 1, P - 1, P, P + 1].forEach((o, m) => {
        const b = j * P + i;
        if (QG[b] === QG[b + o]) return;
        const ex = QX[b + o] - QX[b];
        const ey = QY[b + o] - QY[b];
        const l = len(ex, ey);
        EX[b * 8 + m] = ex / l;
        EY[b * 8 + m] = ey / l;
        EA[b * 8 + m] = (QX[b] * ex + QY[b] * ey) / l + l / 2;
      });
}

// -------------------------------------------------------------------- stones
/** z is the height of the earth the stone sits in */
type Stone = { u: number; v: number; r: number; z: number; seed: number };

/** One stone, standing proud: a faceted block or a rounded cobble. `seat` collects the thin shadow where it meets the earth. */
function stamp(f: Field, body: Float32Array, seat: Float32Array, s: Stone) {
  const px = 1 / f.size;
  const rnd = rng(s.seed);
  const rot = rnd() * TAU;
  const ca = Math.cos(rot);
  const sa = Math.sin(rot);
  const squash = mix(0.8, 0.62, smooth(0.005, 0.012, s.r)) + 0.2 * rnd(); // small ones stay plump: a thin sliver is only an edge
  const angular = rnd() < 0.5;
  // the outline is a polygon melted towards a circle: a little for a block, a lot for a cobble
  const sharp = angular ? 0.8 + 0.2 * rnd() : 0.2 + 0.25 * rnd();
  const sides = 4 + Math.floor(rnd() * 4);
  const fx: number[] = [];
  const fy: number[] = [];
  const ft: number[] = []; // each side face is painted its own shade, so a block keeps its facets under a high sun
  for (let k = 0; k < sides; k++) {
    const a = ((k + (rnd() - 0.5) * 0.7) / sides) * TAU;
    const rk = s.r * (0.74 + 0.26 * rnd());
    fx.push(Math.cos(a) / rk);
    fy.push(Math.sin(a) / rk);
    ft.push(rnd() * 0.07 - 0.065);
  }
  // two top faces leaning different ways meet in a ridge
  const lean = rnd() * TAU;
  const lx = (Math.cos(lean) * 0.3) / s.r;
  const ly = (Math.sin(lean) * 0.3) / s.r;
  const mx = (Math.cos(lean + 2.3) * 0.34) / s.r;
  const my = (Math.sin(lean + 2.3) * 0.34) / s.r;
  const bevel = 0.34 + 0.2 * rnd();
  const round = 0.42 + 0.25 * rnd();
  const rise = (0.2 + 0.28 * smooth(0.004, 0.018, s.r)) * (0.65 + 0.5 * rnd());
  const grey = 0.6 + 0.4 * rnd();
  const shade = rnd() < 0.14 ? 0.36 : 0.43 + 0.17 * rnd(); // now and then a dark one
  const scale = s.r * squash; // turns the outline measure into a rough distance in u
  const ring = Math.max(1.5 * px, Math.min(0.004, scale * 0.5) + scale * 0.12);
  const dark = 0.4 + 0.6 * smooth(0.003, 0.009, s.r); // grit sits lightly
  around(f.size, s.u, s.v, s.r + ring, (i, dx, dy) => {
    const x = dx * ca + dy * sa;
    const y = (dy * ca - dx * sa) / squash;
    let e = 0; // 0 at the middle, 1 on the outline
    let face = 0;
    for (let k = 0; k < sides; k++) {
      const t = x * fx[k] + y * fy[k];
      if (t > e) {
        e = t;
        face = k;
      }
    }
    e = mix((len(x, y) * 0.9) / s.r, e, sharp);
    const inside = (1 - e) * scale;
    if (inside < -ring) return;
    seat[i] = Math.max(seat[i], dark * smooth(ring, 0, -inside));
    if (inside <= -0.75 * px) return;
    let p = 0; // profile: 0 at the outline, about 1 on top
    let lit = 0;
    if (angular) {
      const side = (1 - e) / bevel;
      const t1 = 0.8 + x * lx + y * ly;
      const t2 = 0.88 + x * mx + y * my;
      const top = Math.min(t1, t2);
      p = Math.max(0, Math.min(side, top));
      lit = mix(ft[face], t1 < t2 ? 0.05 : 0.02, smooth(-0.1, 0.1, side - top));
    } else if (e < 1) {
      p = (1 - e * e) ** round;
      lit = (p - 0.6) * 0.18;
    }
    const cov = smooth(-0.75 * px, 0.75 * px, inside);
    f.h[i] = mix(f.h[i], s.z + rise * p, cov);
    f.tone[i] = mix(f.tone[i], shade + lit, cov);
    f.tint[i] = mix(f.tint[i], grey, cov);
    body[i] = Math.max(body[i], cov);
  });
}

const dirt: Surface = {
  name: 'dirt',
  span: 3,
  depth: 0.05,
  base: 0xbf9f6b,
  accent: 0x9c9894,
  blend: 'mix',
  cavity: 0.6,
  paint(f) {
    const n = f.size;
    const { h, tone, tint } = f;
    // where the stones gather: long loose heaps, evenly spread. Above zero is a drift, below is bare packed earth
    const heaps = scatter(11, 3, 0.9).map((s) => ({ u: s.u, v: s.v, r: 0.07 + 0.055 * s.a, x: Math.cos(s.b * TAU), y: Math.sin(s.b * TAU) }));
    const drift = coarse((u, v) => {
      let best = -1;
      for (const o of heaps) {
        const dx = wrapDelta(o.u, u);
        const dy = wrapDelta(o.v, v);
        best = Math.max(best, 1 - len((dx * o.x + dy * o.y) * 0.65, dy * o.x - dx * o.y) / o.r);
      }
      return best + 0.3 * noise(12, u, v, 7);
    });
    // cracks open in the bare stretches and close up under the stones
    const open = coarse((u, v) => smooth(0.2, -0.2, drift(u, v)) * smooth(-0.25, 0.2, noise(21, u, v, 5)));
    const lift = coarse((u, v) => fbm(13, u, v, 5, 2) * 0.08);
    const damp = coarse((u, v) => fbm(16, u, v, 6, 3, 0.6));
    const bendU = coarse((u, v) => noise(14, u, v, 12) * 0.006 + noise(17, u, v, 28) * 0.002);
    const bendV = coarse((u, v) => noise(15, u, v, 12) * 0.006 + noise(18, u, v, 28) * 0.002);
    const grain = coarse((u, v) => hash(20, u * 256, v * 256) - 0.5, 256);
    const aa = (0.75 / n) * N;

    f.each((i, u, v) => {
      // bend the net a little, then find the plate this texel is on and its nearest crack. x, y are in cells
      let x = u + bendU(u, v);
      let y = v + bendV(u, v);
      x = (x - Math.floor(x)) * N;
      y = (y - Math.floor(y)) * N;
      const c = ((y | 0) + PAD) * P + (x | 0) + PAD;
      let near = 99;
      let b = 0;
      for (let j = -P; j <= P; j += P)
        for (let k = c + j - 1; k <= c + j + 1; k++) {
          const d = (QX[k] - x) * (QX[k] - x) + (QY[k] - y) * (QY[k] - y);
          if (d < near) {
            near = d;
            b = k;
          }
        }
      let edge = 99;
      for (let m = b * 8; m < b * 8 + 8; m++) edge = Math.min(edge, EA[m] - x * EX[m] - y * EY[m]);
      const g = QG[b];
      const grit = grain(u, v);
      const cracked = open(u, v);
      // a plate keeps its own lean and shade only where a crack parts it from its neighbours
      const own = mix(smooth(0, 0.25, edge), 1, cracked);
      const tilt = ((x - OX[b]) * LX[g] + (y - OY[b]) * LY[g]) * own;
      const curl = 0.05 * smooth(0.22, 0, edge) * cracked;
      const patch = smooth(-0.05, 0.05, damp(u, v)) - 0.5;
      h[i] = 0.32 + lift(u, v) + tilt + curl + grit * 0.02;
      tone[i] = 0.5 + patch * 0.09 + SH[g] * own + grit * 0.035;
      const half = Math.max(0.75 / n, 0.0021 + 0.02 * SH[g]) * N; // 1 to 1.5 cm wide, and never under 1.5 texels
      if (edge < half + aa) {
        const crack = (1 - smooth(half - aa, half + aa, edge)) * cracked;
        h[i] = mix(h[i], 0.04, crack);
        tone[i] = mix(tone[i], 0.33, crack);
      }
    });

    // worn marks in the bare earth: a rounded head that digs in and a trail that fades out behind it.
    // Short and wide is a heel dent, long and tapering is a scuff with dust in it
    for (const s of scatter(61, 8)) {
      if (s.a < 0.6 || drift(s.u, s.v) > -0.15) continue;
      const scuff = s.b > 0.4;
      const w = (scuff ? 0.006 : 0.011) + (scuff ? 0.004 : 0.006) * hash(62, s.a * 1e6, 0);
      const trail = scuff ? 4 + 5 * hash(63, s.a * 1e6, 0) : 1.7; // in widths
      const a = hash(64, s.a * 1e6, 0) * TAU;
      const ca = Math.cos(a) / w;
      const sa = Math.sin(a) / w;
      around(n, s.u, s.v, w * (trail / 2 + 0.9), (i, dx, dy) => {
        const t = dx * ca + dy * sa + (trail - 1) / 2;
        const y = dy * ca - dx * sa;
        const d = t < 0 ? len(t, y) : Math.abs(y) / (scuff ? 1 - (0.6 * t) / trail : 1);
        const dig = smooth(1, 0.63, d) * smooth(trail, -0.25 * trail, t);
        const lip = smooth(0.85, 1.05, d) * smooth(1.35, 1.05, d) * smooth(0.5, -0.4, t);
        h[i] += lip * 0.05 - dig * (scuff ? 0.1 : 0.16);
        tone[i] += dig * (scuff ? 0.09 : -0.07);
      });
    }

    // Wind presses fallen leaves into damp earth. The lip on each side,
    // curled tip and ridged midrib follow the same bend. Scattered gravel
    // painted afterwards buries parts of the print.
    for (const s of scatter(71, 8)) {
      if (s.a < 0.57 || drift(s.u, s.v) > 0.22) continue;
      const a = TAU * s.b;
      const ct = Math.cos(a);
      const st = Math.sin(a);
      const radius = 0.018 + (s.a - 0.57) * 0.042;
      const px = 0.8 / (n * radius);
      const bend = (s.b - 0.5) * 0.5;
      around(n, s.u, s.v, 1.25 * radius + 1 / n, (i, dx, dy) => {
        const x = (dx * ct + dy * st) / radius;
        const y = (dy * ct - dx * st) / radius + bend * x * x;
        const edge = Math.abs(y) - (1 - x * x) * (0.32 - 0.11 * x);
        const d = Math.max(edge, Math.abs(x) - 1);
        if (d > 0.16 + px) return;
        const inside = smooth(px, -px, d);
        const lip = smooth(0.1 + px, 0, Math.abs(d - 0.065));
        const rib = smooth(0.05 + px, 0, Math.abs(y)) * inside;
        const strength = smooth(0.1, 0.29, h[i]);
        h[i] += (0.065 * lip + 0.08 * rib - 0.12 * inside) * strength;
        tone[i] += (0.05 * lip + 0.12 * rib - 0.14 * inside) * strength;
        tint[i] = 0.42 * (inside - rib) * strength;
      });
    }

    // stones, biggest first so the small ones fill the gaps between them
    const stones: Stone[] = [];
    const strew = (seed: number, grid: number, lo: number, hi: number, from: number, thick: number, lone: number) => {
      for (const s of scatter(seed, grid)) {
        if (s.a > mix(lone, thick, smooth(from, from + 0.5, drift(s.u, s.v)))) continue;
        const r = mix(lo, hi, s.b);
        if (stones.some((o) => len(wrapDelta(o.u, s.u), wrapDelta(o.v, s.v)) < (o.r + r) * 0.92)) continue;
        stones.push({ u: s.u, v: s.v, r, z: 0.42 + lift(s.u, s.v), seed: seed * 7919 + stones.length });
      }
    };
    strew(51, 15, 0.016, 0.0205, -0.1, 0.9, 0.012); // 10 to 12.5 cm long: the outline reaches a little past r
    strew(52, 24, 0.0105, 0.015, -0.1, 0.75, 0.025); // 6.5 to 9 cm
    strew(53, 28, 0.006, 0.009, -0.25, 0.45, 0.03); // 3.5 to 5.5 cm
    strew(54, 34, 0.003, 0.0042, -0.3, 0.3, 0.02); // 2 cm grit: seasoning only, it vanishes at play distance
    const body = new Float32Array(n * n);
    const seat = new Float32Array(n * n);
    for (const s of stones) stamp(f, body, seat, s);

    let sum = 0;
    for (let i = 0; i < n * n; i++) {
      const s = seat[i] * (1 - body[i]);
      h[i] = Math.max(s * 0.2, h[i] - s * 0.05); // earth packed against a stone: a crack runs shallow there
      tone[i] = clamp(tone[i] * (1 - s * 0.5), 0.3, 0.6); // the game's own hollow-and-ridge shading comes on top of this
      sum += tone[i];
    }
    const shift = 0.5 - sum / (n * n);
    for (let i = 0; i < n * n; i++) tone[i] += shift;
  },
};

export default dirt;

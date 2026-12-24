import { around, fbm, mod, noise, rng, scatter, smooth, type Field, type Surface } from './kit.ts';

// Copperwood forest floor seen from above: fallen leaves in three layers over
// dark soil, with a few twigs and acorns. Sizes are set in centimetres.
const SPAN = 3;
const cm = 0.01 / SPAN;

// Everything is painted from the top down: the newest leaf first, the soil
// last. A texel that is already covered is skipped, so the thousands of leaves
// buried in the pile cost almost nothing.
interface Pile {
  f: Field;
  /** how much of each texel is already hidden by something higher */
  cover: Float32Array;
  /** the shadow that higher shapes throw around their edges (1 is none), and the height of the lowest of them */
  shade: Float32Array;
  over: Float32Array;
  /** how far that shadow reaches, in texels */
  halo: number;
}

/** Paint one texel of a shape underneath everything painted so far. */
function put(p: Pile, i: number, al: number, h: number, tone: number, tint: number) {
  const w = (1 - p.cover[i]) * al;
  p.f.h[i] += w * h;
  // A shape lying just under another is barely shaded by it; soil far below gets the full shadow.
  p.f.tone[i] += w * tone * (1 - (1 - p.shade[i]) * smooth(0, 0.3, p.over[i] - h));
  p.f.tint[i] += w * tint;
  p.cover[i] += w;
}

/** Throw a shadow from a shape's edge onto whatever comes to lie under it. e is texels inside the edge. */
function cast(p: Pile, i: number, e: number, z: number, dark = 0.42) {
  p.shade[i] *= 1 - dark * smooth(-p.halo, 0.5, e);
  if (z < p.over[i]) p.over[i] = z;
}

/**
 * a, b: half length and half width in u, v. skew: how far the widest point sits
 * towards the stalk. bend: how much the midrib bows. cup: edges curl up
 * (positive) or the leaf lies domed over its midrib (negative). ink: how
 * strongly rim, midrib and the two halves are painted (less on old leaves, so they sit back).
 */
type Leaf = Record<'u' | 'v' | 'ang' | 'a' | 'b' | 'skew' | 'bend' | 'z' | 'cup' | 'tone' | 'tint' | 'ink', number>;

function stampLeaf(p: Pile, l: Leaf) {
  const n = p.f.size;
  const px = 1 / n;
  const cover = p.cover;
  const { a, b, z, ink } = l;
  const co = Math.cos(l.ang);
  const si = Math.sin(l.ang);
  const bow = l.bend * b;
  const stalk = 2 * cm;
  const thick = Math.max(0.8 * px, 0.65 * cm);
  const vein = Math.max(0.75, 0.45 * cm * n);
  const rim = 1.5 * cm * n;
  const edge = (p.halo + 1) * px;
  const wide = b * 1.1 + Math.abs(bow) + edge;
  const long = a + stalk / 2 + edge;
  const tMax = 1 + edge / a;
  const tMin = -1 - stalk / a;
  // The loop is written out (not `around`) so it can run over a box fitted to the leaf: most of a square would miss.
  const cu = l.u - (co * stalk) / 2;
  const cv = l.v - (si * stalk) / 2;
  const ru = Math.abs(co) * long + Math.abs(si) * wide;
  const rv = Math.abs(si) * long + Math.abs(co) * wide;
  const x0 = Math.floor((cu - ru) * n);
  const x1 = Math.ceil((cu + ru) * n);
  const y1 = Math.ceil((cv + rv) * n);
  for (let yy = Math.floor((cv - rv) * n); yy <= y1; yy++) {
    const dy = (yy + 0.5) * px - l.v;
    const row = mod(yy, n) * n;
    for (let xx = x0; xx <= x1; xx++) {
      const dx = (xx + 0.5) * px - l.u;
      const t = (dx * co + dy * si) / a;
      if (t < tMin || t > tMax) continue;
      const y = dy * co - dx * si - bow * (1 - t * t);
      const ay = y < 0 ? -y : y;
      if (ay > wide) continue;
      const i = row + mod(xx, n);
      if (cover[i] > 0.996) continue;
      const w = b * (1 - t * t) * (1 - l.skew * t);
      // e: texels inside the outline (positive) or outside it. The stalk carries on past the blunt end.
      let e = w - ay;
      if (t >= 1) e = -Math.sqrt((t - 1) * (t - 1) * a * a + y * y);
      else if (t <= -1) e = Math.min(thick - ay, (t - tMin) * a);
      else if (t < -0.8) e = Math.max(e, thick - ay);
      e *= n;
      if (e < -p.halo) continue;
      if (e > -0.75) {
        const q = w > 0 ? Math.min(1, ay / w) : 1;
        const rib = (1 - smooth(vein * 0.65, vein * 2, ay * n)) * smooth(1, 0.75, t);
        const side = y > 0 ? 1 : -1;
        const h = z + l.cup * (q * q - 0.4) - 0.05 * rib + 0.04 * side * q;
        const tone = l.tone + ink * (0.08 * smooth(rim, rim * 0.25, e) * (1 - rib) - 0.13 * rib + 0.06 * side) - 0.03 * t;
        put(p, i, smooth(-0.75, 0.75, e), h, tone, l.tint * (1 - 0.6 * rib));
      }
      if (e < 0.75) cast(p, i, e, z, 0.3 + 0.12 * ink);
    }
  }
}

/** A stick: a bowed capsule with a round back, thinner at one end. */
function stampTwig(p: Pile, u: number, v: number, ang: number, a: number, r: number, bend: number, z: number, shade: number) {
  const n = p.f.size;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  around(n, u, v, a + r + (p.halo + 1) / n, (i, dx, dy) => {
    const x = dx * c + dy * s;
    const t = x / a;
    const y = dy * c - dx * s - bend * (1 - t * t);
    const end = Math.abs(x) - a;
    const d = end > 0 ? Math.sqrt(end * end + y * y) : Math.abs(y);
    const rr = r * (1 - 0.2 * t);
    const e = (rr - d) * n;
    if (e < -p.halo || p.cover[i] > 0.996) return;
    if (e > -0.75) {
      const q = Math.min(1, d / rr);
      const ring = smooth(0.8, 1, Math.sin((x / cm) * 1.1 + ang * 9));
      put(p, i, smooth(-0.75, 0.75, e), z + 0.16 * Math.sqrt(1 - q * q * 0.9), shade + 0.2 * smooth(0.55, 0.15, q) - 0.04 * ring, 0);
    }
    if (e < 0.75) cast(p, i, e, z);
  });
}

/** An acorn: a dark glossy nut with a rough cap over one end, a little wider than the nut. */
function stampAcorn(p: Pile, u: number, v: number, ang: number, a: number, z: number) {
  const n = p.f.size;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const b = a * 0.72;
  around(n, u, v, a + (p.halo + 1) / n, (i, dx, dy) => {
    const x = (dx * c + dy * s) / a;
    const cap = x < -0.2 ? 1 : 0;
    const y = (dy * c - dx * s) / (b * (1 + 0.14 * cap));
    const r = Math.sqrt(x * x + y * y);
    const e = (1 - r) * b * n;
    if (e < -p.halo || p.cover[i] > 0.996) return;
    if (e > -0.75) {
      const gloss = smooth(0.5, 0.15, Math.sqrt((x - 0.2) * (x - 0.2) + y * y));
      put(p, i, smooth(-0.75, 0.75, e), z + 0.2 * Math.sqrt(Math.max(0, 1 - r * r * 0.9)), cap ? 0.3 : 0.4 + 0.34 * gloss - 0.1 * r, cap ? 0 : 0.45);
    }
    if (e < 0.75) cast(p, i, e, z);
  });
}

function paint(f: Field) {
  const { h, tone } = f;
  const n = f.size;
  const px = 1 / n;
  tone.fill(0); // the layers are summed into it, weighted by how much of each texel they cover
  const p: Pile = { f, cover: new Float32Array(n * n), shade: new Float32Array(n * n).fill(1), over: new Float32Array(n * n).fill(9), halo: Math.max(1.5, 1.8 * cm * n) };

  // Where the leaves lie thick and where the ground shows through,
  // and where the newest leaves have blown into loose heaps with the darker mat showing between.
  const drift = (u: number, v: number) => fbm(31, u, v, 9, 2, 0.4);
  const heap = (u: number, v: number) => fbm(33, u, v, 5, 2, 0.5);
  // Oldest first: each layer is higher, brighter, more sharply drawn and more often orange. len and max are centimetres.
  const layers = [
    { grid: 45, z0: 0.22, z1: 0.38, tone: 0.42, ink: 0.42, len: 7, max: 13, bare: -0.36, bright: 0.12, tint: 0.35 },
    { grid: 31, z0: 0.4, z1: 0.6, tone: 0.54, ink: 0.6, len: 8, max: 14, bare: -0.28, bright: 0.3, tint: 0.55 },
    { grid: 25, z0: 0.62, z1: 0.8, tone: 0.75, ink: 1, len: 9.5, max: 15, bare: -0.2, bright: 0.55, tint: 1 },
  ];
  const leaves: Leaf[] = [];
  layers.forEach((L, k) => {
    const top = k === 2;
    const spots = scatter(41 + k * 10, L.grid, 1);
    const r = rng(77 + k);
    spots.forEach((s, j) => {
      const d = drift(s.u, s.v);
      const len = (L.len + (L.max - L.len) * Math.sqrt(r())) * cm;
      const pick = r();
      let tone = L.tone + (r() - 0.5) * 0.07 * L.ink + 0.03 * d;
      let tint = 0;
      if (pick < L.bright) {
        tint = top && pick < 0.1 ? 0.6 : L.tint;
        if (top) tone -= 0.09;
      } else if (pick > 0.7) tone += top ? 0.06 : 0.04;
      else if (pick > 0.62) tone -= top ? 0.16 : 0.05;
      const b = (len / 2) * (0.44 + 0.22 * r());
      const skew = 0.15 + 0.35 * r();
      const bend = (r() - 0.5) * 0.9;
      const cup = (r() < 0.65 ? 1 : -1) * (0.05 + 0.07 * r());
      // later spots of a layer lie higher, so every overlap has a clear upper and lower leaf
      const z = L.z0 + (L.z1 - L.z0) * (j / spots.length) + 0.06 * d;
      const stray = r() < 0.06;
      const thin = top && heap(s.u, s.v) < -0.22 + (r() - 0.5) * 0.4;
      if ((d > L.bare + (s.b - 0.5) * 0.16 && !thin) || stray) leaves.push({ u: s.u, v: s.v, ang: s.a * Math.PI * 2, a: len / 2, b, skew, bend, z, cup, tone, tint, ink: L.ink });
    });
  });
  leaves.sort((s, t) => t.z - s.z);

  for (const s of scatter(71, 5, 1)) stampAcorn(p, s.u, s.v, s.a * 6.283, (2 + 0.5 * s.b) * cm, 0.78);

  // Twigs: half of them lie on top of everything, half under the newest leaves.
  const twigs = scatter(61, 4, 0.9).map((s, j) => ({ s, r: rng(900 + j), z: j % 2 ? 0.61 : 0.82, done: false }));
  const drawTwigs = (above: number) => {
    for (const t of twigs) {
      if (t.done || t.z < above) continue;
      t.done = true;
      const r = t.r;
      const ang = r() * Math.PI * 2;
      const a = (7.5 + 7.5 * r()) * cm;
      const rad = (1.3 + 0.4 * r()) * cm;
      const shade = 0.17 + 0.05 * r();
      stampTwig(p, t.s.u, t.s.v, ang, a, rad, (r() - 0.5) * 3 * cm, t.z, shade);
      // a side shoot, tucked under the main stick
      const at = (r() - 0.5) * a;
      const fork = ang + (r() < 0.5 ? 0.75 : -0.75);
      const la = (2.5 + 2 * r()) * cm;
      stampTwig(p, t.s.u + Math.cos(ang) * at + Math.cos(fork) * la, t.s.v + Math.sin(ang) * at + Math.sin(fork) * la, fork, la, rad * 0.85, 0, t.z - 0.02, shade);
    }
  };
  for (const l of leaves) {
    drawTwigs(l.z);
    stampLeaf(p, l);
  }
  drawTwigs(0);

  // Soil shows wherever nothing has landed: low, dark, with crumbs and grit so it has grain of its own.
  const { cover, shade } = p;
  for (const s of scatter(21, 52, 1)) {
    const r = (0.8 + 1.1 * s.a) * cm;
    const lift = 0.06 + 0.1 * s.b;
    const pale = s.b > 0.8 ? 0.14 : 0.05;
    around(n, s.u, s.v, r + px, (i, dx, dy) => {
      const k = (1 - cover[i]) * smooth(r + 0.75 * px, r - 0.75 * px, Math.sqrt(dx * dx + dy * dy * 1.7));
      h[i] += lift * k;
      tone[i] += pale * k * shade[i];
    });
  }
  f.each((i, u, v) => {
    const w = 1 - cover[i];
    if (w < 0.004) return;
    const g = noise(11, u, v, 40);
    h[i] += w * (0.08 + 0.05 * g);
    tone[i] += w * (0.2 + 0.025 * g) * shade[i];
  });

  // Hold the mean brightness at one half, and every texel inside the tone limits.
  for (let pass = 0; pass < 3; pass++) {
    let sum = 0;
    for (let i = 0; i < tone.length; i++) sum += tone[i];
    const shift = 0.5 - sum / tone.length;
    for (let i = 0; i < tone.length; i++) tone[i] = Math.min(0.85, Math.max(0.12, tone[i] + shift));
  }
}

// cavity is 0 because the layers are already toned by height: old leaves dark, new ones bright.
const litter: Surface = { name: 'litter', span: SPAN, depth: 0.05, base: 0xb0803c, accent: 0xee7722, blend: 'mix', cavity: 0, paint };
export default litter;

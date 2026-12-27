import { type Field, type Surface, around, blur, clamp, mix, mod, noise, rng, sat, scatter, smooth, wrapDelta } from './kit.ts';

// Meadow turf seen from straight above: fans of blades leaning out of clumps,
// layered like shingles, with a dark mat in the cracks between them and small
// gaps of bare soil. The accent is the colour of straw and starflowers; soil
// is the same hue painted dark.

const TAU = Math.PI * 2;
const SPAN = 4;
const CM = 0.01 / SPAN; // one centimetre in u, v
const HALO = 1.2 * CM;
const RIM = 0.36; // how much a shape darkens what it lies on, along its edge
const CAVITY = 0.5;

/**
 * The pile of shapes is painted from the top down, so that a texel already hidden costs next to nothing. `see` is how
 * much of each texel still shows between the shapes above it, and `lit` the same after their rims have shaded it.
 * Meanwhile f.tint holds tone * tint, so that a soft edge between dark soil and bright grass gets no pale fringe.
 */
type Pile = { f: Field; see: Float32Array; lit: Float32Array };

/** A tapered, folded blade lying from its root at (u, v) towards `ang`, bent sideways by `bend` at the tip. */
function blade(p: Pile, u: number, v: number, ang: number, len: number, wid: number, bend: number, h0: number, h1: number, t0: number, t1: number, dry: number, fold: number) {
  const { h: H, tone: T, tint: P, size: n } = p.f;
  const { see: SEE, lit: LIT } = p;
  const px = 1 / n;
  const aa = 0.75 * px;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const pad = wid + HALO;
  // most of paint()'s time goes in the loop below, so it visits as few texels as it can and divides by nothing
  const perLen = 1 / len;
  const perSa = Math.abs(sa) > 0.2 ? 1 / sa : 0;
  const lo = Math.min(0, bend * 1.13) - pad;
  const hi = Math.max(0, bend * 1.13) + pad;
  const ex = len * ca;
  const ey = len * sa;
  const x0 = Math.floor((u + Math.min(0, ex, ex - bend * sa) - pad) * n);
  const x1 = Math.ceil((u + Math.max(0, ex, ex - bend * sa) + pad) * n);
  const y0 = Math.floor((v + Math.min(0, ey, ey + bend * ca) - pad) * n);
  const y1 = Math.ceil((v + Math.max(0, ey, ey + bend * ca) + pad) * n);
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5) * px - v;
    const row = mod(y, n) * n;
    // a slanting blade crosses only a short stretch of each row
    const xa = perSa ? Math.max(x0, Math.floor((u + Math.min((dy * ca - lo) * perSa, (dy * ca - hi) * perSa)) * n)) : x0;
    const xb = perSa ? Math.min(x1, Math.ceil((u + Math.max((dy * ca - lo) * perSa, (dy * ca - hi) * perSa)) * n)) : x1;
    for (let x = xa, xi = mod(xa, n); x <= xb; x++, xi = xi + 1 === n ? 0 : xi + 1) {
      const i = row + xi;
      const see = SEE[i];
      if (see < 0.004) continue;
      const dx = (x + 0.5) * px - u;
      const s = (dx * ca + dy * sa) * perLen;
      if (s < -0.08 || s > 1.06) continue;
      const d = dy * ca - dx * sa - bend * s * s;
      const e = d < 0 ? -d : d;
      if (e >= pad) continue;
      // lance shape: a narrow root, widest a third of the way up, then a long taper to a point
      const k = (s - 0.3) * 1.43;
      const hw = wid * (k < 0 ? 1 - 5 * (0.3 - s) * (0.3 - s) : k >= 1 ? 0 : (1 - k) * (1 + 0.8 * k));
      const over = e - hw;
      if (over >= HALO) continue;
      let c = s < 0 ? smooth(-0.06, 0, s) : 1;
      let rim = 1;
      if (over > -aa) {
        // a dark rim on whatever lies underneath keeps neighbouring blades apart
        rim -= RIM * c * smooth(HALO, 0, over) * (s > 0.9 ? smooth(1.06, 0.9, s) : 1);
        c *= smooth(aa, -aa, over);
      }
      const lit = LIT[i] * c;
      LIT[i] *= rim * (1 - c);
      if (c <= 0) continue;
      SEE[i] = see * (1 - c);
      // one half of the fold is a shade paler than the other
      const tone = t0 + (t1 - t0) * s + fold * (smooth(-aa, aa, d) - 0.5);
      H[i] += (h0 + (h1 - h0) * s + 0.1 * (1 - sat(e / Math.max(hw, px)))) * c * see;
      T[i] += tone * lit;
      if (dry > 0) P[i] += tone * dry * smooth(-0.2, 0.9, s) * lit;
    }
  }
}

/** Stamp one small shape. `shape` says how far a point lies outside the outline and fills `ink` with height, tone and tint. */
function stamp(p: Pile, u: number, v: number, r: number, shape: (dx: number, dy: number, ink: number[]) => number) {
  const { f, see, lit } = p;
  const aa = 0.75 / f.size;
  const ink = [0, 0, 0];
  around(f.size, u, v, r + HALO, (i, dx, dy) => {
    if (see[i] < 0.004) return;
    const d = shape(dx, dy, ink);
    if (d > HALO) return;
    const c = smooth(aa, -aa, d);
    f.h[i] += ink[0] * c * see[i];
    f.tone[i] += ink[1] * c * lit[i];
    f.tint[i] += ink[1] * ink[2] * c * lit[i];
    see[i] *= 1 - c;
    lit[i] *= (1 - RIM * smooth(HALO, 0, d)) * (1 - c);
  });
}

const surface: Surface = {
  name: 'turf',
  span: SPAN,
  depth: 0.06,
  base: 0x6b9343,
  accent: 0xdead63,
  blend: 'mix',
  cavity: CAVITY,
  paint(f) {
    const n = f.size;
    const aa = 0.75 / n;
    const { h, tone, tint } = f;
    const pile: Pile = { f, see: new Float32Array(n * n).fill(1), lit: new Float32Array(n * n).fill(1) };
    tone.fill(0);

    // bare gaps, each two round lobes with a ragged edge, spread evenly so that none becomes a landmark
    const gaps: number[][] = [];
    for (const s of scatter(21, 9, 1.8)) {
      const r = (7.5 + 7.5 * s.b) * CM;
      if (s.a > 0.32) gaps.push([s.u, s.v, r, s.u + Math.cos(s.a * 40) * r * 0.8, s.v + Math.sin(s.a * 40) * r * 0.8, r * (0.45 + 0.3 * s.a)]);
    }
    const lobes = (x: number, y: number, x2: number, y2: number, g: number[]) => Math.min(Math.sqrt(x * x + y * y) - g[2], Math.sqrt(x2 * x2 + y2 * y2) - g[5]);
    /** distance to the edge of the nearest gap, negative inside it */
    const gapEdge = (u: number, v: number) => {
      let best = 1;
      for (const g of gaps) best = Math.min(best, lobes(wrapDelta(g[0], u), wrapDelta(g[1], v), wrapDelta(g[3], u), wrapDelta(g[4], v), g));
      return best;
    };

    /** the soil in a gap, lumpy with clods and shaded by the turf round its edge */
    const soil = (g: number[]) =>
      stamp(pile, g[0], g[1], g[2] * 1.55 + 2 * CM, (dx, dy, ink) => {
        const u = g[0] + dx;
        const v = g[1] + dy;
        let d = lobes(dx, dy, u - g[3], v - g[4], g);
        if (d > 3.8 * CM) return d;
        d += (1.6 * noise(22, u, v, 20) + noise(23, u, v, 44)) * CM;
        const clod = d < HALO ? smooth(0.25, 0.4, noise(43, u, v, 56)) : 0;
        ink[0] = 0.05 + 0.13 * clod;
        ink[1] = (0.19 + 0.08 * clod) * (0.62 + 0.38 * smooth(0, -3.5 * CM, d));
        ink[2] = 1;
        return d;
      });

    // every shape has a place in the pile: collect them all, then paint from the top down
    const jobs: { z: number; draw: () => void }[] = [];
    // which squares of a coarse grid a blade already crosses, so that the last, low fans go only where the mat still shows
    const G = 128;
    const taken = new Uint8Array(G * G);
    const square = (u: number, v: number) => mod(Math.floor(v * G), G) * G + mod(Math.floor(u * G), G);
    /** `count` blades from a short line of roots, spread like a hand; 0 picks a number */
    const fan = (r: () => number, count: number, u: number, v: number, lean: number, z: number, len: number, wid: number, h0: number, rise: number, shade: number, warm: number) => {
      const rosette = r() < 0.1;
      const spread = rosette ? 3.6 + r() * 2.4 : 0.8 + r() * 1.1;
      count ||= Math.round(rosette ? 7 + r() * 3 : 5 + r() * 3);
      const base = (rosette ? 0.8 : 1.5 + 2 * r()) * CM;
      const sweep = (r() - 0.5) * 0.5; // the whole fan is combed a little to one side
      for (let b = 0; b < count; b++) {
        const o = (b + 0.5 + (r() - 0.5) * 0.6) / count - 0.5;
        const ang = lean + o * spread + (r() - 0.5) * 0.2;
        const l = len * (rosette ? 0.75 : 1 - 1.2 * o * o) * (0.8 + 0.4 * r());
        const bend = (rosette ? r() - 0.5 : sweep + o * (0.3 + 0.7 * r())) * 0.6 * l; // the sides of a fan curl outwards
        const top = h0 + rise * (0.75 + 0.25 * r());
        const t0 = shade - 0.09 + (r() - 0.5) * 0.07;
        const dry = r() < 0.05 ? 0.85 : warm;
        const w = wid * (0.8 + 0.4 * r());
        const fold = (r() < 0.5 ? -1 : 1) * 0.07;
        const bu = u - Math.sin(lean) * o * 2 * base + (r() - 0.5) * CM;
        const bv = v + Math.cos(lean) * o * 2 * base + (r() - 0.5) * CM;
        for (let t = 0.15; t < 1; t += 0.2) taken[square(bu + Math.cos(ang) * l * t, bv + Math.sin(ang) * l * t)] = 1;
        // blades at the middle of a fan lie over those at its sides
        jobs.push({ z: z + 0.004 * (0.5 - Math.abs(o)) + 0.001 * r(), draw: () => blade(pile, bu, bv, ang, l, w, bend, h0, top, t0, t0 + 0.18, dry, fold) });
      }
    };
    const layer = (seed: number, count: number, z: number, fans: number, drop: number, inset: number, len: number, wid: number, h0: number, rise: number, shade: number) => {
      scatter(seed, count, 1).forEach((s, index) => {
        // lush and thin patches about a metre across mottle the field from far off
        const lush = noise(9, s.u, s.v, 3) + 0.5 * noise(10, s.u, s.v, 7);
        if (s.a + 0.5 * lush < drop || gapEdge(s.u, s.v) < -inset * CM) return;
        const r = rng(seed * 1000 + index);
        const lean = noise(7, s.u, s.v, 3) * 5 + r() * 2.6; // neighbours lean roughly together
        const own = shade + 0.1 * lush + 0.1 * (r() - 0.5);
        // some clumps, and most of the thin patches, are turning yellow
        const warm = (r() < 0.3 ? 0.1 + 0.22 * r() : 0) + 0.22 * sat(-lush);
        // where the tall clumps thin out, the middle layer thickens
        for (let m = 0; m < (drop || lush > -0.1 ? fans : fans + 1); m++) {
          const a = r() * TAU;
          const d = m ? (3 + 4 * r()) * CM : 0;
          fan(r, 0, s.u + Math.cos(a) * d, s.v + Math.sin(a) * d, lean + (m ? (r() - 0.5) * 1.6 : 0), z + s.b + m * 0.01, (len + 5 * s.a) * (1 + 0.12 * lush) * CM, wid * CM, h0 + 0.1 * s.b, rise, own + 0.04 * (r() - 0.5), warm);
        }
      });
    };
    layer(71, 12, 2, 3, 0.35, 3, 17, 1.6, 0.46, 0.38, 0.55); // tall clumps of three pale fans, in the lush patches
    layer(61, 16, 1, 2, 0, 1, 12, 1.7, 0.34, 0.3, 0.46); // the middle of the sward, everywhere
    gaps.forEach((g, index) => {
      // a fringe of short fans round every gap, so that its outline is made of blades
      const r = rng(31000 + index);
      for (let lobe = 0; lobe < 6; lobe += 3) {
        const steps = Math.ceil((TAU * g[lobe + 2]) / (5.5 * CM));
        for (let j = 0; j < steps; j++) {
          const a = ((j + r()) / steps) * TAU;
          const u = g[lobe] + Math.cos(a) * (g[lobe + 2] + 0.8 * CM);
          const v = g[lobe + 1] + Math.sin(a) * (g[lobe + 2] + 0.8 * CM);
          if (gapEdge(u, v) > -0.5 * CM) fan(r, 3, u, v, a + Math.PI + (r() - 0.5) * 2.4, 0.5 + r(), (5 + 3 * r()) * CM, 1.3 * CM, 0.26, 0.24, 0.42 + 0.08 * (r() - 0.5), 0.1);
        }
      }
      jobs.push({ z: -1, draw: () => soil(g) });
    });
    // short dark fans low down, wherever the mat would still show through
    scatter(51, 56, 1).forEach((s, index) => {
      if (taken[square(s.u, s.v)] || gapEdge(s.u, s.v) < 1.5 * CM) return;
      const r = rng(51000 + index);
      const lean = r() * TAU;
      const len = (7 + 4 * r()) * CM;
      fan(r, 4, s.u - Math.cos(lean) * len * 0.45, s.v - Math.sin(lean) * len * 0.45, lean, s.b, len, 1.6 * CM, 0.24, 0.22, 0.37 + 0.08 * (r() - 0.5), 0);
    });

    /** Three leaflets with a pale chevron across the crease, like white clover. */
    const clover = (u: number, v: number, turn: number, r: number, top: number, shade: number) => {
      for (let p = 0; p < 3; p++) {
        const ca = Math.cos(turn + (p * TAU) / 3);
        const sa = Math.sin(turn + (p * TAU) / 3);
        stamp(pile, u + ca * r, v + sa * r, r * 1.15, (dx, dy, ink) => {
          const along = (dx * ca + dy * sa) / r;
          const across = dy * ca - dx * sa;
          const q = Math.sqrt(along * along + (across * across) / (r * r * (0.62 + 0.2 * along) ** 2));
          ink[0] = top - 0.05 * q * q;
          const stripe = smooth(0.16 * r + aa, 0, Math.abs((along - 0.4) * r + Math.abs(across) * 0.6));
          ink[1] = shade + 0.07 * along + 0.1 * (smooth(-aa, aa, across) - 0.5) + 0.15 * stripe;
          ink[2] = 0.28 * stripe;
          return (q - 1) * r * 0.85;
        });
      }
    };
    /** Four broad petals echo the spark on the Wicks' cloaks, with a
     *  shorter petal between each pair and a dark button in the middle. */
    const starflower = (u: number, v: number, r: number, turn: number) =>
      stamp(pile, u, v, r, (dx, dy, ink) => {
        const d = Math.sqrt(dx * dx + dy * dy);
        const lobe = Math.cos(Math.atan2(dy, dx) * 4 + turn);
        const eye = smooth(0.26 * r + aa, 0.26 * r - aa, d);
        ink[0] = 0.84 + 0.07 * lobe + 0.13 * eye;
        ink[1] = mix(0.65 + 0.19 * lobe, 0.21, eye);
        ink[2] = 1;
        return d - r * (0.46 + 0.19 * lobe + 0.35 * lobe * lobe);
      });
    // Clover and starflowers grow together. The larger flower leads the
    // cluster, smaller buds trail away along the edge of the leaves.
    scatter(81, 5, 1).forEach((s, index) => {
      for (let m = s.a < 0.35 ? 0 : 2 + Math.floor(s.b * 4); m > 0; m--) {
        const r = rng(81000 + index * 8 + m);
        jobs.push({ z: 2.3 + 1.2 * r(), draw: () => clover(s.u + (r() - 0.5) * 32 * CM, s.v + (r() - 0.5) * 32 * CM, r() * TAU, (3.5 + 1.5 * r()) * CM, 0.55 + 0.25 * r(), 0.43 + 0.06 * r()) });
      }
      if (s.a < 0.45) return;
      const rand = rng(91000 + index);
      const radius = (4 + 2.5 * rand()) * CM;
      for (let k = 0; k < 1 + Math.floor(s.b * 3); k++) {
        const a = (s.a * TAU + k) * 2;
        const len = k * radius * 1.85;
        const x = s.u + Math.cos(a) * len;
        const y = s.v + Math.sin(a) * len;
        jobs.push({ z: 5, draw: () => starflower(x, y, radius * (1 - k * 0.23), rand() * TAU) });
      }
    });
    for (const s of scatter(95, 5, 1)) {
      const len = (14 + 9 * s.a) * CM;
      if (s.b > 0.35) jobs.push({ z: 3 + s.a, draw: () => blade(pile, s.u, s.v, s.a * 50, len, 1 * CM, (s.b - 0.6) * 0.5 * len, 0.8, 0.92, 0.5, 0.66, 1.25, 0) });
    }

    jobs.sort((a, b) => b.z - a.z);
    for (const j of jobs) j.draw();

    // Under it all lies the dark mat of old growth that shows in the cracks.
    // The game darkens hollows and lifts ridges by itself: take that back out
    // where the accent shows, so soil and petals keep the tone they were given.
    for (let i = 0; i < n * n; i++) h[i] += 0.14 * pile.see[i];
    const soft = blur(h, n, n / 72, 2);
    let sum = 0;
    let green = 0;
    for (let i = 0; i < n * n; i++) {
      tone[i] += 0.24 * pile.lit[i];
      const t = sat(tint[i] / tone[i]);
      tint[i] = t;
      soft[i] = (h[i] - soft[i]) * CAVITY * 0.9;
      tone[i] -= soft[i] * t;
      sum += tone[i];
      green += 1 - t;
    }
    // hold the mean tone at one half, moving only the grass
    const lift = (0.5 * n * n - sum) / green;
    for (let i = 0; i < n * n; i++) tone[i] = clamp(tone[i] + lift * (1 - tint[i]) + soft[i], 0.12, 0.85) - soft[i];
  },
};

export default surface;

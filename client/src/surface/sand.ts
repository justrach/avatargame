import { type Field, type Surface, around, clamp, fbm, hash, mix, mod, noise, rng, sat, scatter, smooth, stretch } from './kit.ts';

// Wind-rippled sand, seen from above: u, v are world x, z. On the whole the
// wind blows towards -v and a little towards +u, so the long windward slopes
// face +v and the short steep lee slopes -v. The game's sun and moon always
// stand on the +v side, so the lee slopes never face them and are painted dark.

const TAU = Math.PI * 2;

// The ripples are the phase of a sum of plane waves. Each wave has its own
// heading, and a slow field picks which headings are heard at each place, so
// the ripples turn from patch to patch. Where waves cancel, the phase winds
// round a point: that is a fork, and they turn up as irregularly as real ones.
// Whole-number wave vectors make it tile. The wind's own wave, KU by KV, is
// taken out of each, which leaves a sum slow enough to work out on a coarse grid.
const WAVES = 28;
const SWING = 0.42; // radians either side of the wind
const HEAR = 0.3; // how far from the heading of a place a wave is still heard there, as a share of SWING
const KU = 7; // 11 cm from crest to crest
const KV = -26;
const WIND = Math.atan2(KV, KU);
const waves = (() => {
  const r = rng(71);
  return Array.from({ length: WAVES }, (_, j) => {
    const at = ((j + r()) / WAVES) * 2 - 1;
    const len = 24 + r() * 5.5;
    return { at, kx: (Math.round(Math.cos(at * SWING + WIND) * len) - KU) * TAU, ky: (Math.round(Math.sin(at * SWING + WIND) * len) - KV) * TAU, phase: r() * TAU };
  });
})();

/** The windward slope is this part of a ripple, the lee slope the rest. */
const CREST = 0.66;

const at = (n: number, u: number, v: number) => mod(Math.floor(v * n), n) * n + mod(Math.floor(u * n), n);

/** Stretch a coarse grid, m across, over the texture. */
function spread(n: number, g: Float32Array, m: number): Float32Array {
  const out = new Float32Array(n * n);
  for (let y = 0, i = 0; y < n; y++) {
    const gy = ((y + 0.5) / n) * m;
    const y0 = Math.floor(gy);
    const r0 = (y0 % m) * m;
    const r1 = ((y0 + 1) % m) * m;
    for (let x = 0; x < n; x++, i++) {
      const gx = ((x + 0.5) / n) * m;
      const x0 = Math.floor(gx);
      const a = x0 % m;
      const b = (x0 + 1) % m;
      out[i] = mix(mix(g[r0 + a], g[r0 + b], gx - x0), mix(g[r1 + a], g[r1 + b], gx - x0), gy - y0);
    }
  }
  return out;
}

/** A field that changes too slowly to be worth working out at every texel. */
const slow = (n: number, fn: (u: number, v: number) => number) => spread(n, Float32Array.from({ length: 4096 }, (_, k) => fn((k & 63) / 64, (k >> 6) / 64)), 64);

/**
 * Stamp one stone or shell. `shape` is 0 at its middle and 1 on its edge, in
 * units of r. It sits in the sand at the level of its middle and leans by
 * lx, ly, so sand that stands higher buries part of it. `face` adds to the
 * tone across its top.
 */
function stamp(f: Field, cu: number, cv: number, r: number, rise: number, flat: number, tone: number, tint: number, lx: number, ly: number, shape: (x: number, y: number) => number, face?: (x: number, y: number) => number) {
  const n = f.size;
  const e = 0.8 / (r * n);
  const base = f.h[at(n, cu, cv)] - rise * 0.3;
  around(n, cu, cv, r * 1.6, (i, dx, dy) => {
    const x = dx / r;
    const y = dy / r;
    const d = shape(x, y);
    const cover = smooth(1 + e, 1 - e, d);
    // a small shadow on the sand, on the side away from the sun
    const cast = smooth(1.1, 0.85, shape(x - 0.12, y + 0.42)) * (1 - cover);
    if (cast > 0) f.tone[i] *= 1 - 0.5 * cast;
    if (cover <= 0) return;
    const hp = base + rise * (0.3 + 0.7 * Math.sqrt(sat(1 - d ** flat)) + x * lx + y * ly);
    const up = cover * smooth(-0.02, 0.02, hp - f.h[i]);
    f.h[i] = mix(f.h[i], hp, up);
    f.tint[i] = Math.max(f.tint[i], up * tint);
    // lighter on the shoulder that faces the light, darker under the far rim
    f.tone[i] = mix(f.tone[i], tone + y * 0.08 - smooth(0.5, 1, d) * 0.06 + (face ? face(x, y) * smooth(0.95, 0.75, d) : 0), up);
  });
}

const sand: Surface = {
  name: 'sand',
  span: 3,
  depth: 0.05,
  base: 0xe2cd98,
  accent: 0x87cdd3, // weathered blue-green glass from the spires
  blend: 'mix',
  cavity: 0.4,
  paint(f) {
    const n = f.size;
    const { h, tone } = f;
    const heading = (u: number, v: number) => clamp(fbm(1, u, v, 2, 2) * 1.8, -1, 1);
    const shift = slow(n, (u, v) => fbm(2, u, v, 3, 2) * 0.7);
    const bare = slow(n, (u, v) => smooth(0.08, 0.3, fbm(5, u, v, 4, 2)));
    const swell = slow(n, (u, v) => fbm(6, u, v, 3, 2));
    const M = 128;
    const gr = new Float32Array(M * M);
    const gi = new Float32Array(M * M);
    for (let k = 0; k < M * M; k++) {
      const u = (k % M) / M;
      const v = Math.floor(k / M) / M;
      const here = heading(u, v);
      let heard = 0;
      for (const w of waves) {
        const off = (here - w.at) / HEAR;
        if (off <= -1 || off >= 1) continue;
        const loud = (1 - off * off) * (1 - off * off);
        const p = w.kx * u + w.ky * v + w.phase;
        gr[k] += loud * Math.cos(p);
        gi[k] += loud * Math.sin(p);
        heard += loud * loud;
      }
      gr[k] /= Math.sqrt(heard);
      gi[k] /= Math.sqrt(heard);
    }
    const re = spread(n, gr, M);
    const im = spread(n, gi, M);

    // Flat stones first: the wind is stilled round each one and leaves a tail of sand in its lee.
    const slabs = scatter(21, 4, 0.9).filter((s) => s.a > 0.35);
    const drift = new Float32Array(n * n);
    for (const s of slabs) {
      const r = 0.016 + s.b * 0.016;
      const turn = heading(s.u, s.v) * SWING + WIND;
      const wx = Math.cos(turn) / r;
      const wy = Math.sin(turn) / r;
      around(n, s.u, s.v, r * 3.9, (i, dx, dy) => {
        const a = dx * wx + dy * wy;
        const b = dy * wx - dx * wy;
        const q = sat((a + 0.5) / 4.2);
        const across = b / (1.15 * (1 - q) + 0.02);
        const tail = Math.max(0, 1 - across * across) * (1 - q) * smooth(-1.4, -0.2, a);
        bare[i] = Math.max(bare[i], smooth(1.5, 0.9, Math.sqrt(a * a + b * b)), sat(tail * 3));
        drift[i] += tail * 0.15;
      });
    }

    const trough = new Float32Array(n * n);
    f.each((i, u, v) => {
      const p = Math.atan2(im[i], re[i]) / TAU + KU * u + KV * v + shift[i];
      const t = p - Math.floor(p);
      const lee = (t - CREST) / (1 - CREST);
      const prof = lee < 0 ? (t / CREST) ** 1.1 : (1 - lee) * (1 - lee);
      // ripples flatten out where the waves cancel, and on the bare patches
      const strength = smooth(0.1, 0.5, Math.sqrt(re[i] * re[i] + im[i] * im[i])) * (1 - bare[i]) * clamp(0.9 + swell[i] * 0.6, 0.7, 1);
      trough[i] = strength * smooth(0.4, 0.05, prof);
      h[i] = 0.3 + swell[i] * 0.12 + drift[i] + 0.4 * mix(0.3, prof, strength);
      // the lee face is painted a shade darker whatever the sun does
      const face = smooth(-0.09, 0.09, lee) * (1 - sat(lee)) * 0.15;
      // A narrow pale lip follows the top of the longer, unbroken ripples.
      const lip = smooth(0.85, 1, prof) * smooth(0.55, 0.95, strength);
      tone[i] = 0.5 + lip * 0.09 - strength * face - trough[i] * 0.03 + (hash(7, u * 256, v * 256) - 0.5) * 0.05 + swell[i] * 0.06;
    });

    for (const s of slabs) {
      const rnd = rng(s.a * 1e6);
      const r = 0.016 + s.b * 0.016;
      const sides: number[] = [];
      const turn = rnd() * TAU;
      const count = 5 + Math.floor(rnd() * 3);
      for (let k = 0; k < count; k++) {
        const a = turn + ((k + (rnd() - 0.5) * 0.7) / count) * TAU;
        const reach = 0.72 + rnd() * 0.28;
        sides.push(Math.cos(a) / reach, Math.sin(a) / reach);
      }
      // a crack across it, and the two halves a shade apart
      const ca = rnd() * TAU;
      const cx = Math.cos(ca);
      const cy = Math.sin(ca);
      const co = (rnd() - 0.5) * 0.5;
      const step = (rnd() - 0.5) * 0.1;
      const line = 1.1 / (r * n);
      const outline = (x: number, y: number) => {
        // the round term clips the corners where two sides meet far out
        let d = ((x * x + y * y) / 1.3) ** 4;
        for (let k = 0; k < sides.length; k += 2) {
          const q = Math.max(0, x * sides[k] + y * sides[k + 1]) ** 2;
          d += q * q * q * q;
        }
        return Math.sqrt(Math.sqrt(Math.sqrt(d)));
      };
      stamp(f, s.u, s.v, r, 0.26, 10, 0.25 + rnd() * 0.11, 0.32, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3, outline, (x, y) => {
        const side = x * cx + y * cy - co;
        return (side > 0 ? step : -step) - smooth(line * 1.6, line * 0.4, Math.abs(side)) * 0.18;
      });
    }

    // The sheltered tail of a stone collects broken spire glass. Long shards
    // settle nearest the stone, small splinters fan out farther downwind.
    for (const s of slabs) {
      const rnd = rng(s.b * 1e6);
      const wind = heading(s.u, s.v) * SWING + WIND;
      const wx = Math.cos(wind);
      const wy = Math.sin(wind);
      const scale = 0.016 + s.b * 0.016;
      const count = 1 + Math.floor(rnd() * 5);
      const start = 1.75 + rnd() * 1.7;
      for (let k = 0; k < count; k++) {
        const along = scale * (start + k * 0.67);
        const across = scale * (rnd() - 0.5) * (2 + k * 0.6);
        const u = s.u + along * wx - across * wy;
        const v = s.v + along * wy + across * wx;
        if (f.tint[at(n, u, v)] > 0) continue;
        const r = scale * (0.8 + rnd() * 0.37) / (1 + k * 0.45);
        const angle = wind + (rnd() - 0.5) * 2.8;
        const c = Math.cos(angle);
        const sn = Math.sin(angle);
        const width = 0.33 + 0.22 * rnd();
        const cut = (x: number, y: number) => {
          const a = x * c + y * sn;
          const b = (y * c - x * sn) / width;
          // A long point and an oblique broken end.
          return Math.max(Math.abs(b), a + Math.abs(b) * 0.55, -a + 0.18 * b);
        };
        const facet = (x: number, y: number) => {
          const a = x * c + y * sn;
          const b = (y * c - x * sn) / width;
          const ridge = 0.9 / (n * r * width);
          if (a > 0.48 - Math.abs(b) * 0.25) return 0.31;
          return (b > 0 ? 0.08 : -0.2) + 0.3 * smooth(ridge, 0, Math.abs(b));
        };
        stamp(f, u, v, r, 0.11 + r * 5, 1.4, 0.5, 0.7 + rnd() * 0.3, 0, 0, cut, facet);
      }
    }

    // pebbles, more of them on the bare patches, and none on top of a stone
    for (const s of scatter(31, 12)) {
      if (f.tint[at(n, s.u, s.v)] > 0 || s.a > 0.5 + bare[at(n, s.u, s.v)] * 0.4) continue;
      const rnd = rng(s.b * 1e6);
      const r = 0.005 + rnd() ** 1.5 * 0.006;
      const turn = rnd() * TAU;
      const c = Math.cos(turn);
      const sn = Math.sin(turn);
      const squash = 0.6 + rnd() * 0.4;
      const p = 2 + rnd() * 2;
      const kind = rnd();
      // slate, grey, sand-brown, pale
      const shade = kind < 0.38 ? 0.16 + rnd() * 0.08 : kind < 0.64 ? 0.3 + rnd() * 0.1 : kind < 0.9 ? 0.25 + rnd() * 0.08 : 0.54 + rnd() * 0.08;
      stamp(f, s.u, s.v, r, 0.14 + r * 20, 2.5, shade, kind >= 0.64 && kind < 0.9 ? 0.1 : 0.42, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3, (x, y) => (Math.abs(x * c + y * sn) ** p + Math.abs((y * c - x * sn) / squash) ** p) ** (1 / p));
    }

    // broken shell: pale crescents and wedges
    for (const s of scatter(41, 9)) {
      if (f.tint[at(n, s.u, s.v)] > 0 || s.a > 0.6) continue;
      const rnd = rng(s.b * 1e6);
      const r = 0.006 + rnd() * 0.004;
      const turn = rnd() * TAU;
      const c = Math.cos(turn);
      const sn = Math.sin(turn);
      const bite = 0.35 + rnd() * 0.3;
      const wedge = rnd() < 0.5;
      stamp(f, s.u, s.v, r, 0.12, 3, 0.76 + rnd() * 0.06, 0.36, 0, 0, (x, y) => {
        const a = x * c + y * sn;
        const b = y * c - x * sn;
        const disc = Math.hypot(a, b);
        // a wedge is a disc cut by two straight breaks; a crescent is a disc with a bite out of it
        return wedge ? Math.max(disc, 1 + (Math.abs(b) * 0.9 - a - 0.55) * 1.2) : Math.max(disc, 1 + (bite + 0.75 - Math.hypot(a - bite - 0.25, b)) * 1.3);
      });
    }

    // dark grains lie where the wind drops them, at the foot of each lee slope
    const e = 0.8 / n;
    for (let k = 0; k < 128 * 128; k++) {
      const gu = ((k & 127) + hash(51, k, 0)) / 128;
      const gv = ((k >> 7) + hash(51, k, 1)) / 128;
      const i = at(n, gu, gv);
      if (f.tint[i] > 0 || hash(51, k, 2) > trough[i] * (0.35 + 0.65 * smooth(-0.3, 0.3, noise(9, gu, gv, 12))) + 0.012) continue;
      const r = 0.0015 + hash(51, k, 3) * 0.001;
      around(n, gu, gv, r + e, (j, dx, dy) => {
        tone[j] -= smooth(r + e, r - e, Math.hypot(dx, dy)) * (1 - f.tint[j]) * smooth(0.26, 0.4, tone[j]) * 0.2;
      });
    }

    // settle a touch under 0.5: the sun lifts the windward slopes, and pale beach sand has little room above
    let sum = 0;
    for (let i = 0; i < tone.length; i++) sum += tone[i];
    const lift = 0.487 - sum / tone.length;
    for (let i = 0; i < tone.length; i++) tone[i] = clamp(tone[i] + lift, 0.14, 0.86);
    stretch(h);
  },
};

export default sand;

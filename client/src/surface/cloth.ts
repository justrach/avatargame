import { type Surface, around, blur, clamp, hash, mix, mod, noise, sat, smooth, stretch, wrapDelta } from './kit.ts';
import { spark } from './spark.ts';

// Coarse hand-woven travelling cloth: a two-over-two basket weave of thick
// yarns, woven stripes, lapped seams with running stitches, darned patches.
// u runs across the cloth and v up it; seams and folds run up, stripes across.
// tint is how much gold thread shows, faint in the weave and strong in the trim.

const SPAN = 0.9;
const N = 32; // yarns across one repeat, 2.8 cm apart
const CM = 1 / (SPAN * 100); // one centimetre in u, v
const PITCH = (SPAN * 100) / N; // centimetres between yarns
const GAP = 0.36; // tone of the shadow between yarns
const HEM = 3; // centimetres of doubled cloth along a seam
const TOP = 0.62; // height of the yarn tops a stitch lies across
const CAVITY = 0.36;

// Woven stripes: how much lighter or darker each weft yarn is, up the repeat. Bands lie 20 to 25 cm apart.
const BAND = new Float32Array(N);
for (const j of [1, 6, 12, 13]) BAND[j] = 0.1;
for (const j of [18, 19, 20, 21]) BAND[j] = 0.08;
for (const j of [2, 3, 4, 5, 17, 22, 28, 29]) BAND[j] = -0.12;

// Darned patches: u, v, half width and half height in cm, how far it is turned, the angle of its weave, how much lighter it is, how faded.
const PATCHES = [
  [0.93, 0.16, 7.4, 5.5, -0.16, 0.75, 0.12, 0.06],
  [0.45, 0.34, 5.5, 7.2, 0.12, 1.1, -0.2, 0],
  [0.12, 0.34, 6.4, 6, 0.2, 0.5, 0.08, 0.03],
];

interface Thread {
  h: number;
  on: number;
  tone: number;
  tint: number;
  weft: boolean;
  id: number;
}
const th: Thread = { h: 0, on: 0, tone: 0, tint: 0, weft: false, id: 0 };

/** One point of the weave. x and y count yarns; `wrap` yarns make a repeat; `px` is a texel in yarns. */
function weave(seed: number, x: number, y: number, wrap: number, px: number, out: Thread) {
  const bx = Math.floor(x / 2);
  const by = Math.floor(y / 2);
  const weft = ((bx + by) & 1) === 0;
  const p = weft ? y : x;
  const k = Math.floor(p);
  const q = weft ? x / 2 - bx : y / 2 - by; // 0..1 along the float, which dives under its neighbours at both ends
  const id = mod(k, wrap);
  const r1 = hash(seed + (weft ? 0 : 1), id, 0);
  const r2 = hash(seed + (weft ? 2 : 3), id, mod(weft ? bx : by, wrap / 2));
  const bow = Math.sqrt(Math.sin(Math.PI * q));
  const w = (0.4 + 0.08 * r1 + 0.03 * r2) * (0.86 + 0.14 * bow);
  const a = (p - k - 0.5) / w;
  const e = Math.max(Math.abs(q - 0.5) * 2 - 0.68, 0) / 0.42; // rounds the two ends of the float
  const c = 1 - a * a - e * e;
  out.on = smooth(0, Math.min(1, (3 * px) / w), c);
  // Each float is spun from two strands. Broaden the groove at mobile
  // resolution so the slant of the twist survives downsampling.
  const twist = Math.sin((q * 3.2 + a * 0.65 + r2) * 6.2832);
  const groove = smooth(0.98, 0.54 - px * 2, twist) - 0.75;
  // A sheen along each ply. Fold it into the cloth's average colour at
  // lower resolutions, where individual filaments would shimmer.
  const ply = px < 0.1 ? smooth(0.1, 0.04, px) * Math.cos((a * 2 - twist * 0.28) * Math.PI * 2) : 0;
  out.h = out.on * Math.sqrt(Math.max(c, 0)) * (0.5 + 0.5 * bow + 0.1 * groove + 0.028 * ply);
  // Warp a shade darker than weft so the checks read from afar.
  out.tone = 0.5 + (r1 - 0.5) * 0.1 + (r2 - 0.5) * 0.07 + (weft ? 0.045 : -0.045) - 0.07 * e * e + 0.09 * groove + 0.034 * ply;
  out.tint = r1 > 0.8 ? 0.03 : 0;
  out.weft = weft;
  out.id = id;
}

/** Distance to a stitch lying along y: a rod of half-length `half` and radius r. */
const rod = (x: number, y: number, half: number, r: number) => Math.hypot(x, Math.max(Math.abs(y) - half, 0)) - r;

/** The turned-under edge of cloth that lies on top: the profile of a roll 1.1 cm wide that ends at d = 0 cm. */
const roll = (d: number) => Math.sqrt(sat(1 - ((d + 0.55) / 0.6) ** 2));

const cloth: Surface = {
  name: 'cloth',
  span: SPAN,
  depth: 0.012,
  base: 0x35406b,
  accent: 0xffd58d,
  blend: 'mix',
  cavity: CAVITY,
  paint(f) {
    const n = f.size;
    const { h, tone, tint } = f;
    const px = N / n;
    const aa = 0.75 / n / CM; // three quarters of a texel, in centimetres

    /** Lay one stitch over texel i. x, y are centimetres from its middle, y along the thread; its shadow falls sx, sy away. */
    const stitch = (i: number, x: number, y: number, sx: number, sy: number, half: number, r: number) => {
      const d = rod(x, y, half, r);
      if (d > 1.2) return;
      const a = smooth(aa, -aa, d);
      const hole = smooth(0.2, -0.2, Math.hypot(x, Math.abs(y) - half - 0.35) - 0.5) * (1 - a);
      const shade = Math.max(smooth(0.3, -0.3, rod(x - sx, y - sy, half, r)), 0.75 * smooth(1, 0, d)) * (1 - a);
      const dome = Math.sqrt(sat(-d / r));
      const cord = Math.sin((y + x * 0.55) * 5) * dome * smooth(0.45, 0.14, aa);
      h[i] = mix(h[i] - 0.14 * hole, TOP + 0.3 * dome, a);
      tone[i] = mix(tone[i] * (1 - 0.4 * shade) - 0.1 * hole, 0.52 + 0.08 * dome + 0.08 * cord, a);
      tint[i] = mix(tint[i], 0.7, a);
    };

    // two panels, each lapped over the next along a seam that wanders a little
    const seam = Float32Array.from({ length: 2 * n }, (_, k) => 0.25 + (k < n ? 0 : 0.5) + 0.005 * noise(k < n ? 31 : 32, 0.5, ((k % n) + 0.5) / n, 3));
    const fold = new Float32Array(n * n);
    f.each((i, u, v) => {
      const row = (i / n) | 0;
      const d0 = wrapDelta(seam[row], u) / CM;
      const d1 = wrapDelta(seam[n + row], u) / CM;
      const first = d0 >= 0 && d1 < 0;
      const ds = Math.abs(d0) < Math.abs(d1) ? d0 : d1; // centimetres past the nearest lapped edge
      // the loom was worked by hand, so the yarns wander; half a yarn off the grid puts the edge of the texture on a yarn, not in a gap
      const drift = noise(21, u, v, 4);
      weave(first ? 100 : 200, u * N + 0.5 + drift * 0.2, v * N + noise(22, u, v, 4) * 0.25 + (first ? 0.5 : 1.5), N, px, th);
      const band = th.weft ? BAND[th.id] : 0;
      const lip = smooth(0.25, -0.15, ds);
      const hem = lip * smooth(-HEM - 0.5, -HEM + 0.4, ds);
      const edge = lip * smooth(-1.25, -0.95, ds);
      const gutter = (1 - lip) * smooth(1.6, 0, ds);
      const round = roll(ds);
      h[i] = mix(th.h * 0.55 + hem * 0.2, 0.3 + 0.4 * round, edge);
      tone[i] = mix(mix(GAP, th.tone + band, th.on), 0.47 + 0.06 * round, edge) * (1 - 0.42 * gutter);
      tint[i] = (1 - edge) * th.on * Math.max(band * 0.5, th.tint);
      // A woven border above the hem. The small lozenges sit on a darker
      // strip of dyed cloth, with a cord of gold thread along either edge.
      const y = Math.abs(v - 0.554 + 0.004 * drift);
      if (y < 0.08) {
        const x = Math.abs(wrapDelta(0.5, u * 8)) / 8;
        const dye = smooth(0.076, 0.069, y);
        const line = Math.min(Math.abs(y - 0.061) - 0.006, Math.abs(x + y - 0.042) * 0.707 - 0.006, (x + y - 0.014) * 0.707);
        const thread = smooth(0.8 / n, -0.8 / n, line) * (0.6 + 0.4 * th.on);
        tone[i] *= 1 - 0.44 * dye;
        tone[i] = mix(tone[i], 0.6, thread);
        tint[i] = mix(tint[i], 0.94, thread);
        h[i] += thread * 0.17;
      }
      // soft folds running up the cloth, bent and faded by slow noise
      const bend = noise(71, u, v, 2);
      fold[i] = (0.6 * Math.sin((u * 3 + 0.5 * bend) * 6.2832) + 0.4 * Math.sin((u * 5 - 0.6 * bend + 0.2) * 6.2832)) * (0.65 + 0.35 * drift);
      // running stitches along the hem, 5 cm apart
      const sx = ds + 2.05;
      if (sx > 2.5 || sx < -2.5) return;
      const t = v * 18 + (first ? 0.5 : 0);
      const k = Math.floor(t);
      const r = hash(first ? 41 : 42, k % 18, 0);
      const sy = (t - k - 0.5) * 5;
      const lean = (hash(43, k % 18, first ? 0 : 1) - 0.5) * 0.3;
      stitch(i, sx + (r - 0.5) * 0.3 - lean * sy, sy + lean * sx, 0.35, -0.35, 1.15 + r * 0.2, 0.6);
    });

    // Embroider a spark at the centre of each panel. Thread laid diagonally
    // over the basket weave catches the light in short strands of satin.
    for (const u of [0, 0.5]) {
      around(n, u, 0.842, 0.16, (i, dx, dy) => {
        // Short diagonal backstitches frame the centre, with a knot at
        // the end of each ray. Mirror the thread angle across the needlework.
        const x = Math.abs(dx) / 0.118;
        const y = Math.abs(dy) / 0.143;
        const ray = Math.max(Math.abs(x - y) * 0.707 - 0.045, Math.abs(x + y - 1.25) * 0.707 - 0.15);
        const knot = Math.abs(x - 0.88) + Math.abs(y - 0.88) - 0.092;
        const d = Math.min(spark(x, y), ray, knot);
        if (d > 0.1) return;
        const thread = smooth(6 / n, -6 / n, d);
        const twist = Math.sin((x * 6.5 + y * 5.2) * 2 * Math.PI);
        h[i] = mix(h[i], 0.64 + twist * 0.065 + 0.12 * smooth(0, -0.08, d), thread);
        tone[i] = mix(tone[i] * (1 - 0.45 * smooth(0.095, 0, d)), 0.6 + twist * 0.08, thread);
        tint[i] = mix(tint[i], 0.98, thread);
      });
    }

    // darned patches: a rectangle of other cloth, its weave turned, whipped on all round
    for (let s = 0; s < PATCHES.length; s++) {
      const [cu, cv, hw, hh, turn, grain, shift, dye] = PATCHES[s];
      const ct = Math.cos(turn);
      const st = Math.sin(turn);
      const cg = Math.cos(grain) / PITCH;
      const sg = Math.sin(grain) / PITCH;
      // light comes from the upper left, so shadows fall to the lower right: this is that offset in the patch's own frame
      const ox = 0.35 * (ct - st);
      const oy = -0.35 * (ct + st);
      const sd = (x: number, y: number) => {
        const qx = Math.abs(x) - hw + 0.8;
        const qy = Math.abs(y) - hh + 0.8;
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.8;
      };
      around(n, cu, cv, (Math.hypot(hw, hh) + 2.5) * CM, (i, dx, dy) => {
        const x = (dx * ct + dy * st) / CM;
        const y = (dy * ct - dx * st) / CM;
        const d = sd(x, y) + 0.2 * noise(50 + s, cu + dx, cv + dy, 14);
        if (d > 2.5) return;
        const a = smooth(aa, -aa, d);
        const shade = Math.max(smooth(0.5, -0.5, sd(x - 1.6 * ox, y - 1.6 * oy)), 0.5 * smooth(0.7, 0, d)) * (1 - a);
        weave(300 + s * 10, x * cg + y * sg + 3.3, y * cg - x * sg + 1.7, 1024, px, th);
        const edge = smooth(-1.25, -0.95, d);
        const round = roll(d);
        h[i] = mix(h[i], mix(0.2 + th.h * 0.5, 0.3 + 0.4 * round, edge), a);
        tone[i] = mix(tone[i] * (1 - 0.4 * shade), mix(mix(GAP, th.tone + shift, th.on), 0.47 + shift + 0.06 * round, edge), a);
        tint[i] = mix(tint[i], mix((dye + th.tint) * th.on, dye, edge), a);
        // A gold crescent and its companion spark on the two largest
        // moon patches. The satin stitches change direction at the tips.
        if (s !== 2 && d < -1.5) {
          const mx = x + 0.85;
          const my = y + 0.2;
          const moon = Math.max(Math.hypot(mx, my) - 3.55, 3.28 - Math.hypot(mx - 1.88, my - 0.95));
          const mark = Math.min(moon, spark((x - 1.9) / 1.7, (y - 0.95) / 2.1) * 1.7);
          const thread = smooth(aa, -aa, mark);
          const sheen = Math.sin(7 * (mx + 0.1 * my * my)) * smooth(0.33, 0.12, aa);
          h[i] = mix(h[i], 0.77 + 0.034 * sheen, thread);
          tone[i] = mix(tone[i] * (1 - 0.42 * smooth(0.68, 0, mark)), 0.58 + 0.09 * sheen, thread);
          tint[i] = mix(tint[i], 0.96, thread);
        }
        // whip stitches across the edge, evenly spaced along each side
        const side = Math.abs(x) - hw > Math.abs(y) - hh;
        const along = side ? y : x;
        const half = side ? hh : hw;
        const out = (side ? x : y) > 0 ? 1 : -1;
        const across = (side ? Math.abs(x) - hw : Math.abs(y) - hh) + 0.3;
        const count = Math.round((2 * half) / 3.2);
        const k = Math.floor(((along + half) / (2 * half)) * count);
        if (k < 0 || k >= count) return;
        const r = hash(60 + s, k, (side ? 0 : 2) + (out > 0 ? 0 : 1));
        const sa = along + half - ((k + 0.5) * 2 * half) / count + (r - 0.5) * 0.4;
        const lean = (side ? out : -out) * 0.4;
        stitch(i, sa - lean * across, across + lean * sa, side ? oy : ox, out * (side ? ox : oy), 0.75 + r * 0.2, 0.5);
      });
    }

    // shade the folds, then bring the mean tone back to one half
    let sum = 0;
    for (let i = 0; i < n * n; i++) {
      h[i] += 0.05 * fold[i];
      sum += tone[i] *= 1 + 0.19 * fold[i];
    }
    const lift = 0.5 - sum / (n * n);
    stretch(h);
    // the game deepens hollows and lifts ridges by this much on top of tone: keep the sum between 0.12 and 0.85
    const soft = blur(h, n, n / 72, 2);
    for (let i = 0; i < n * n; i++) {
      const cavity = (h[i] - soft[i]) * CAVITY * 0.9;
      tone[i] = clamp(tone[i] + lift, 0.12 - cavity, 0.85 - cavity);
    }
  },
};

export default cloth;

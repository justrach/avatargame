import { type Surface, around, blur, hash, mod, noise, pnoise, rng, sat, scatter, smooth, stretch } from './kit.ts';

// Wind-carved snow, seen from above. The wind blows towards (-1, 2): every
// ledge has its crisp scarp facing (1, -2) and a long soft tail behind it.
// The game's sun always stands on the +v side, so the scarps keep their shadow.
const CM = 1 / 500;
const WX = -1 / Math.sqrt(5);
const WY = 2 / Math.sqrt(5);

/** The texel of an m by m layer that holds u, v. */
const at = (a: Float32Array, m: number, u: number, v: number) => a[mod(Math.floor(v * m), m) * m + mod(Math.floor(u * m), m)];

/**
 * Paint a broad soft layer at a quarter of the size and draw it large through a
 * quadratic spline: far cheaper than noise at every texel, and the slopes stay
 * smooth, so the sun finds no facets in it.
 */
function broad(n: number, fn: (u: number, v: number) => number): Float32Array {
  const m = n >> 2;
  const src = new Float32Array(m * m);
  for (let i = 0; i < m * m; i++) src[i] = fn(((i % m) + 0.5) / m, (Math.floor(i / m) + 0.5) / m);
  const from = new Int32Array(n);
  const w = new Float32Array(n * 3);
  for (let x = 0; x < n; x++) {
    const fx = ((x + 0.5) * m) / n - 0.5;
    const t = fx - Math.round(fx) + 0.5;
    from[x] = Math.round(fx) - 1 + m;
    w[x * 3] = ((1 - t) * (1 - t)) / 2;
    w[x * 3 + 1] = 0.5 + t * (1 - t);
    w[x * 3 + 2] = (t * t) / 2;
  }
  const mid = new Float32Array(m * n);
  for (let y = 0, i = 0; y < m; y++) for (let x = 0; x < n; x++, i++) for (let j = 0; j < 3; j++) mid[i] += w[x * 3 + j] * src[y * m + ((from[x] + j) % m)];
  const out = new Float32Array(n * n);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) for (let j = 0; j < 3; j++) out[i] += w[y * 3 + j] * mid[((from[y] + j) % m) * n + x];
  return out;
}

interface Run {
  seed: number;
  /** spots per side before thinning, the share that survives, and the most ledges stacked at one spot */
  n: number;
  keep: number;
  chain: number;
  /** half the length of the lip, in cm, and the length of the tail in half-lips */
  lo: number;
  hi: number;
  tail: number;
  amp: number;
  /** the hollow scoured in front of the lip: how far it reaches, in half-lips, and how deep it goes */
  scour: number;
  dig: number;
  /** the share of ledges whose lip runs on down one flank, as sastrugi do */
  hooks: number;
}

/**
 * Stamp crescent ledges into `s`, keeping the tallest: a crisp lip bowed into
 * the wind, a flat top, a tail that slopes away behind. The hollow the wind
 * scours in front of each lip goes into `cut`.
 */
function ledges(size: number, s: Float32Array, cut: Float32Array, wob: Float32Array, where: (u: number, v: number) => number, r: Run) {
  const aa = 0.9 / size;
  for (const p of scatter(r.seed, r.n, 1)) {
    if (where(p.u, p.v) + (p.a - 0.5) * 0.5 < 1 - r.keep) continue;
    const rnd = rng(r.seed + Math.floor(p.a * 1e6));
    let ang = Math.atan2(WY, WX) + (rnd() - 0.5) * 0.5 + noise(r.seed + 7, p.u, p.v, 2) * 0.25;
    let w = (r.lo + (r.hi - r.lo) * p.b) * CM;
    let cu = p.u;
    let cv = p.v;
    for (let k = 1 + Math.floor(rnd() * r.chain); k > 0; k--) {
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      const tail = w * r.tail * (0.75 + 0.5 * rnd());
      const b0 = 0.2 + 0.3 * rnd();
      const b1 = rnd() < r.hooks ? 0.7 + 0.7 * rnd() : b0 * (0.7 + 0.6 * rnd());
      const flip = rnd() < 0.5 ? -1 : 1;
      // a ledge that lands on another's tail rides up on it
      const amp = Math.min(0.78, r.amp * (0.7 + 0.5 * rnd()) + 0.5 * at(s, size, cu, cv));
      // some lips are cut in two steps, like layers of old snow showing
      const step = rnd() < 0.45 ? (2.5 + 4 * rnd()) * CM : 0;
      const scour = w * r.scour;
      const half = (tail + b1 * w * 0.7 + scour) / 2;
      const off = half - scour;
      const reach = Math.max(Math.abs(c) * half + Math.abs(sn) * w * 1.5, Math.abs(sn) * half + Math.abs(c) * w * 1.5);
      around(size, cu + c * off, cv + sn * off, reach, (i, ox, oy) => {
        const dx = ox + c * off;
        const dy = oy + sn * off;
        const y0 = ((dy * c - dx * sn) / w) * flip;
        if (y0 <= -1.5 || y0 >= 1.5) return;
        const b = y0 > 0 ? b1 : b0;
        // distance behind the lip, a parabola through the nose; `wob` keeps the cut from looking ruled
        const d = (dx * c + dy * sn - b * w * y0 * y0 + wob[i]) / Math.sqrt(1 + 4 * b * b * y0 * y0);
        if (d < -scour || d > tail) return;
        const far = sat(d / tail);
        const y = y0 / (1 + 0.5 * far);
        if (y <= -1 || y >= 1) return;
        // square shoulders at the lip, rounding off down the tail
        const q = 1 - y * y * (y * y + (1 - y * y) * sat(far * 1.6));
        const lip = q * Math.sqrt(q);
        if (d < aa) {
          const e = 1 + d / scour;
          const dig = -r.dig * lip * e * e * smooth(aa, -aa, d);
          if (dig < cut[i]) cut[i] = dig;
          if (d < -aa) return;
        }
        const rise = step ? 0.66 * smooth(-aa, aa, d) + 0.34 * smooth(-aa, aa, d - step) : smooth(-aa, aa, d);
        const v = amp * lip * (1 - d / tail) * rise;
        if (v > s[i]) s[i] = v;
      });
      // the next one rides on this one's tail, a little to one side
      const side = (rnd() - 0.5) * 2 * w;
      const back = tail * (0.35 + 0.4 * rnd());
      cu += c * back - sn * side;
      cv += sn * back + c * side;
      ang += (rnd() - 0.5) * 0.5;
      w *= 0.7 + 0.4 * rnd();
    }
  }
}

const G = 18; // crust plates per side
const NX = [-1, 0, 1, -1, 0, 1, -1, 0, 1];
const NY = [-1, -1, -1, 0, 0, 0, 1, 1, 1];

const snow: Surface = {
  name: 'snow',
  span: 5,
  depth: 0.12,
  base: 0xdce8f5,
  accent: 0x8fb0de,
  blend: 'mix',
  cavity: 0.4,
  paint(f) {
    const n = f.size;
    const { h, tone, tint } = f;
    // three kinds of ground in patches about a metre across: drifted into ledges, crusted over, or left calm
    const calm = (u: number, v: number) => smooth(0.15, 0.5, noise(24, u, v, 4));
    const drifted = (u: number, v: number) => noise(23, u, v, 5) * 0.9 + 0.5 - calm(u, v);
    const crusted = (u: number, v: number) => 0.5 - noise(23, u, v, 5) * 0.9 - calm(u, v);
    const wob = broad(n, (u, v) => noise(22, u, v, 26) * 2 * CM);
    const pillow = broad(n, (u, v) => smooth(-0.7, 0.8, noise(71, u, v, 5) + noise(72, u, v, 11) * 0.5));

    const s = new Float32Array(n * n);
    const cut = new Float32Array(n * n);
    ledges(n, s, cut, wob, drifted, { seed: 31, n: 8, keep: 0.75, chain: 3, lo: 13, hi: 26, tail: 2.6, amp: 0.42, scour: 0.45, dig: 0.13, hooks: 0.5 });
    // scallops: hardly a ledge at all, mostly the scooped hollow in front of it
    ledges(n, s, cut, wob, () => 1, { seed: 57, n: 9, keep: 1, chain: 1, lo: 11, hi: 20, tail: 1, amp: 0.1, scour: 1.4, dig: 0.17, hooks: 0 });

    // plates of wind crust: a jittered grid of points, each owning a flat polygon, a few tilted.
    // No plate where a ledge has drifted over the point or the ground is left bare.
    const [px, py, lift, tx, ty, pale] = Array.from({ length: 6 }, () => new Float32Array(G * G));
    const near = new Uint8Array(G * G);
    const wrap = Int32Array.from({ length: G * 3 }, (_, q) => q % G); // look up with G added: no slow modulo per texel
    for (let k = 0; k < G * G; k++) {
      const i = k % G;
      const j = Math.floor(k / G);
      px[k] = hash(41, i, j);
      py[k] = hash(42, i, j);
      const cu = (i + px[k]) / G;
      const cv = (j + py[k]) / G;
      const id = hash(43, i, j);
      pale[k] = hash(44, i, j);
      if (crusted(cu, cv) + id * 0.3 < 0.78 || at(s, n, cu, cv) > 0.08) continue;
      lift[k] = 0.13 + id * 0.04;
      if (pale[k] < 0.3) {
        tx[k] = Math.cos(id * 900) * -0.12;
        ty[k] = Math.sin(id * 900) * -0.12;
      }
      for (let c = 0; c < 9; c++) near[mod(j + NY[c], G) * G + mod(i + NX[c], G)] = 1;
    }
    f.each((i, u, v) => {
      const x = (u + wob[i] * 0.5) * G;
      const y = (v - wob[i] * 0.4) * G;
      const xi = Math.floor(x) + G;
      const yi = Math.floor(y) + G;
      let top = 0;
      if (s[i] < 0.27 && near[wrap[yi] * G + wrap[xi]]) {
        // the nearest two points among the nine cells around
        let d1 = 99;
        let d2 = 99;
        let c1 = 0;
        let c2 = 0;
        for (let c = 0; c < 9; c++) {
          const k = wrap[yi + NY[c]] * G + wrap[xi + NX[c]];
          const qx = xi + NX[c] - G + px[k] - x;
          const qy = yi + NY[c] - G + py[k] - y;
          const d = qx * qx + qy * qy;
          if (d < d1) {
            d2 = d1;
            c2 = c1;
            d1 = d;
            c1 = c;
          } else if (d < d2) {
            d2 = d;
            c2 = c;
          }
        }
        const k1 = wrap[yi + NY[c1]] * G + wrap[xi + NX[c1]];
        const k2 = wrap[yi + NY[c2]] * G + wrap[xi + NX[c2]];
        if (lift[k1] > 0) {
          const ax = xi + NX[c1] - G + px[k1] - x;
          const ay = yi + NY[c1] - G + py[k1] - y;
          const bx = NX[c2] - NX[c1] + px[k2] - px[k1];
          const by = NY[c2] - NY[c1] + py[k2] - py[k1];
          // distance to the border with the neighbour, in texels; some borders gape and some are hairlines
          const e = (((d2 - d1) / (2 * Math.sqrt(bx * bx + by * by))) * n) / G;
          const gap = lift[k2] > 0 ? ((pale[k1] + pale[k2]) % 0.5 < 0.22 ? 1.3 : 0.5) * CM * n : 0.2;
          const up = smooth(gap, gap + 1.7, e);
          top = up * (lift[k1] + ax * tx[k1] + ay * ty[k1]);
          tone[i] = 0.485 + pale[k1] * 0.03;
          if (lift[k2] > 0) tint[i] = 1 - up;
        }
      }
      // wind grain: fine streaks that run with the wind
      const grain = pnoise(45, (2 * u + v) * 64, (2 * v - u) * 8, 8);
      const cover = Math.max(s[i], top);
      cut[i] *= 1 - sat(top * 12);
      h[i] = pillow[i] * 0.42 + cover + cut[i] + grain * 0.005;
      tone[i] += grain * 0.006 + sat(cover * 5) * 0.02;
      s[i] = cover;
    });

    // pocks, and two short lines of paw prints: a pad and a toe, left and right in turn
    const dimple = (cu: number, cv: number, r: number, deep: number) =>
      around(n, cu, cv, r, (i, dx, dy) => {
        const q = (dx * dx + dy * dy) / (r * r);
        if (q < 1) h[i] -= deep * (1 - q) ** 0.6;
      });
    for (const p of scatter(81, 6, 1)) if (p.a > 0.62) dimple(p.u, p.v, (2.4 + 2.2 * p.b) * CM, 0.1 + 0.08 * p.b);
    const r = rng(83);
    for (let t = 0; t < 2; t++) {
      const ang = r() * 6.283;
      const c = Math.cos(ang) * CM;
      const sn = Math.sin(ang) * CM;
      const u = r();
      const v = r();
      for (let k = 0; k < 8; k++) {
        const side = k & 1 ? 3.5 : -3.5;
        const pu = u + c * 26 * k - sn * side;
        const pv = v + sn * 26 * k + c * side;
        dimple(pu, pv, 4 * CM, 0.16);
        dimple(pu + c * 4.2, pv + sn * 4.2, 2.5 * CM, 0.13);
      }
    }
    stretch(h);

    // Blue for flat light: in the hollows, in the cracks and scoops, and a crisp
    // shadow tucked under every scarp, found by looking a few cm back along the wind.
    const m = n >> 2;
    const low = new Float32Array(m * m);
    for (let i = 0; i < n * n; i++) low[((i / n) >> 2) * m + ((i % n) >> 2)] += h[i] / 16;
    const dim = blur(low, m, n / 144, 2);
    const soft = broad(n, (u, v) => at(dim, m, u, v));
    const ox = Int32Array.from({ length: 6 }, (_, k) => n + Math.round(WX * (k + 1) * 1.25 * CM * n));
    const oy = Int32Array.from({ length: 6 }, (_, k) => n + Math.round(WY * (k + 1) * 1.25 * CM * n));
    let sum = 0;
    for (let y = 0, i = 0; y < n; y++)
      for (let x = 0; x < n; x++, i++) {
        let occ = 0;
        for (let k = 0; k < 6; k++) {
          const o = h[((y + oy[k]) % n) * n + ((x + ox[k]) % n)] - h[i] - (k + 1) * 0.015;
          if (o > occ) occ = o;
        }
        const under = smooth(0.03, 0.22, occ);
        const hollow = smooth(0.02, 0.2, soft[i] - h[i]);
        const basin = smooth(0.6, 0.1, pillow[i]) * (1 - sat(s[i] * 8));
        tint[i] = sat(Math.max(under * 0.95, hollow * 0.7, tint[i] * 0.55, cut[i] * -2.6) + basin * 0.24);
        // snow is too near white to brighten, so the tone only ever darkens the hollows
        tone[i] -= under * 0.08 + hollow * 0.07;
        sum += tone[i];
      }
    const fix = 0.5 - sum / (n * n);
    for (let i = 0; i < n * n; i++) tone[i] += fix;
  },
};

export default snow;

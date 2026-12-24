import { around, blur, clamp, hash, mix, noise, sat, scatter, smooth, wrapDelta, type Field, type Surface } from './kit.ts';

/** Smooth minimum: rounds the corner where two edges of a cushion meet. */
const smin = (a: number, b: number, k: number) => {
  const t = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - t * t * k * 0.25;
};

/** Mirefen ground, seen from above (no up): moss cushions packed like cobbles, dark peat joints and standing water between. */
const mire: Surface = {
  name: 'mire',
  span: 4,
  depth: 0.08,
  base: 0x4c7d63,
  accent: 0x26342f,
  blend: 'mix',
  paint(f: Field) {
    const n = f.size;
    const N = n * n;
    const px = 1 / n;
    const { h, tone, tint } = f;
    const at = (u: number, v: number) => (Math.floor((v - Math.floor(v)) * n) % n) * n + (Math.floor((u - Math.floor(u)) * n) % n);

    // Cushions are lobed ovals of different sizes competing for room: where two overlap the border falls
    // between them (packed cobbles), where they do not each stays round. s1..s3 hold, per texel, the
    // distance to the three nearest ovals, counted from their outlines and no further out than REACH.
    const REACH = 0.02;
    const s1 = new Float32Array(N).fill(REACH);
    const s2 = new Float32Array(N).fill(REACH);
    const s3 = new Float32Array(N).fill(REACH);
    const own = new Int16Array(N).fill(-1);
    const G = 13;
    const gap: number[] = [];
    const shade: number[] = [];
    // Channels: many short bent runs, evenly spread, so that no stretch of water grows into a landmark. They lie
    // along the diagonals, because a run along u or v would join up with its own repeats into a ruled line.
    // Cushions near a run draw in, and the joints between them open into water.
    const runs = scatter(333, 6, 0.8);
    const channel = (u: number, v: number) => {
      let best = 1;
      runs.forEach((q, k) => {
        const dx = wrapDelta(q.u, u);
        const dy = wrapDelta(q.v, v);
        for (let arm = 0; arm < 2; arm++) {
          const ang = (Math.floor(q.b * 4) + 0.5 + (hash(23, k, arm) - 0.5) * 0.6) * 1.571 + arm * 3.14;
          const along = clamp(dx * Math.cos(ang) + dy * Math.sin(ang), 0, 0.015 + 0.035 * (arm ? q.a : hash(23, k, 2)));
          best = Math.min(best, Math.hypot(dx - along * Math.cos(ang), dy - along * Math.sin(ang)));
        }
      });
      return best;
    };
    const seeds = scatter(168, G, 1)
      .map((p) => ({ ...p, r: mix(0.5, 1.05, p.a ** 1.5) / G, open: smooth(0.048, 0.01, channel(p.u, p.v)) }))
      .filter((p) => p.open < 0.7 || p.b > 0.5);
    for (const p of seeds) {
      // one that would only peep out as a sliver from under a bigger neighbour is left out
      if (seeds.some((q) => q.r > p.r && Math.hypot(wrapDelta(p.u, q.u), wrapDelta(p.v, q.v)) - q.r < -0.4 * p.r)) continue;
      const { r, open } = p;
      const k = gap.length;
      const e = 1 + 0.3 * hash(24, k, 0);
      const c = Math.cos(p.b * Math.PI);
      const s = Math.sin(p.b * Math.PI);
      const lc = Math.cos(hash(28, k, 0) * 6.283);
      const ls = Math.sin(hash(28, k, 0) * 6.283);
      gap.push(0.0024 + 0.002 * hash(27, k, 0) + 0.017 * open ** 1.5);
      shade.push(sat(0.5 + 0.3 * noise(26, p.u, p.v, 4) + (hash(25, k, 0) - 0.5) * 0.8));
      around(n, p.u, p.v, r * e * 1.08 + REACH, (i, dx, dy) => {
        const ex = (dx * c + dy * s) / e;
        const ey = (dy * c - dx * s) * e;
        const len = Math.sqrt(ex * ex + ey * ey) + 1e-9;
        const t = (ex * lc + ey * ls) / len;
        // three soft lobes: cos of three times the angle, without asking for the angle
        const d = len * (1 - 0.07 * t * (4 * t * t - 3)) - r;
        if (d < s1[i]) {
          s3[i] = s2[i];
          s2[i] = s1[i];
          s1[i] = d;
          own[i] = k;
        } else if (d < s2[i]) {
          s3[i] = s2[i];
          s2[i] = d;
        } else if (d < s3[i]) s3[i] = d;
      });
    }

    // edge: distance inside a cushion's rim, negative out in the channel. room: how far in each cushion goes.
    // The three distance layers are spent once edge is known, so their memory is used again.
    const edge = s1;
    const moss = s2;
    const pool = s3;
    const room = new Float32Array(gap.length);
    for (let i = 0; i < N; i++) {
      const a = s1[i];
      const k = own[i];
      edge[i] = smin(smin(-a, (s2[i] - a) / 2, 0.01), (s3[i] - a) / 2, 0.01) - (k < 0 ? 0.004 : gap[k]);
      if (k >= 0 && edge[i] > room[k]) room[k] = edge[i];
    }
    for (let i = 0; i < N; i++) {
      // a cushion squeezed to a sliver by its neighbours is left as bare peat
      if (own[i] >= 0 && room[own[i]] < 0.014) edge[i] = -Math.abs(edge[i]) - px;
      moss[i] = smooth(-0.75 * px, 0.75 * px, edge[i]);
    }
    // Water stands where little moss is near, so pools come out rounded and peat fills the nooks. Here and
    // there the level drops and a channel is left as a flat of bare peat. sunk: depth below the waterline.
    const sunk = blur(moss, n, n * 0.012, 2);
    f.each((i, u, v) => {
      const nz = noise(31, u, v, 8);
      sunk[i] = 0.24 + 0.1 * nz - 0.3 * smooth(-0.15, -0.55, nz) - sunk[i];
    });
    const WATER = 0.05;
    for (let i = 0; i < N; i++) {
      const m = moss[i];
      let hh = 0;
      let tt = 0;
      let ti = 0;
      if (m < 1) {
        const x = i % n;
        const y = (i - x) / n;
        const gx = sunk[y * n + ((x + 1) % n)] - sunk[y * n + ((x + n - 1) % n)];
        const gy = sunk[((y + 1) % n) * n + x] - sunk[((y + n - 1) % n) * n + x];
        // distance past the waterline, positive in the water
        const w = sunk[i] / Math.max(Math.sqrt(gx * gx + gy * gy) / (2 * px), 1);
        pool[i] = w;
        const wet = smooth(-0.75 * px, 0.75 * px, w);
        const line = smooth(-0.001, 0.0008, w) * smooth(0.004, 0.0022, w);
        const shelf = smooth(0.013, 0.01, w);
        hh = mix(WATER + 0.02 + 0.12 * sat(-w / 0.03), WATER, wet);
        tt = mix(0.38, mix(0.38, 0.5, shelf), wet) + line * 0.22;
        ti = mix(1, mix(0.85, 0.55, shelf), wet) - line * 0.35;
      } else pool[i] = -1;
      if (m > 0) {
        const k = own[i];
        const out = 1 - sat(edge[i] / room[k]);
        const dome = 1 - out * out * Math.sqrt(out);
        hh = mix(hh, 0.34 + (0.2 + 0.36 * sat(room[k] / 0.04)) * dome, m);
        tt = mix(tt, 0.32 + shade[k] * 0.2 + dome * 0.03, m);
        ti = mix(ti, 0.18, m);
      }
      h[i] = hh;
      tone[i] = tt;
      tint[i] = ti;
    }
    // Peat clods: rounded lumps wherever the bare peat is wide enough to hold a whole one, dark cracks between.
    for (const p of scatter(43, 46, 0.9)) {
      const c = at(p.u, p.v);
      const r = 0.0062 + 0.0036 * p.a;
      if (edge[c] > -r * 0.7 || pool[c] > -r * 0.7) continue;
      around(n, p.u, p.v, r + px, (i, dx, dy) => {
        const d = Math.sqrt(dx * dx + dy * dy) / r;
        const m = smooth(1 + (0.7 * px) / r, 1 - (0.7 * px) / r, d) * (1 - moss[i]) * smooth(-0.003, -0.006, pool[i]);
        h[i] += m * (0.07 + 0.05 * p.b) * (1 - 0.6 * d * d);
        tone[i] += m * (0.2 + 0.1 * p.b);
        tint[i] -= m * (0.26 + 0.1 * p.b);
      });
    }
    // Moss tips stippled over every cushion, bigger on the crown than at the shoulder: stars on most, round dots on some.
    for (const p of scatter(51, 96, 0.9)) {
      const c0 = at(p.u, p.v);
      const ed = edge[c0];
      const r = (0.0045 + 0.002 * p.a) * (0.75 + 0.25 * sat(ed / 0.02));
      if (ed < r * 0.8) continue;
      const points = hash(53, own[c0], 0) < 0.7 ? 0.24 : 0;
      const cs = Math.cos(p.b * 40);
      const sn = Math.sin(p.b * 40);
      const lift = 0.13 + 0.11 * hash(52, Math.floor(p.a * 9999), 0);
      around(n, p.u, p.v, r * 1.22 + px, (i, dx, dy) => {
        const d = Math.sqrt(dx * dx + dy * dy) + 1e-9;
        const c = (dx * cs + dy * sn) / d;
        // five points, by the same trick as the lobes
        const rr = r * (1 - 0.1 * points + points * c * (16 * c * c * c * c - 20 * c * c + 5));
        const m = smooth(rr + 0.7 * px, rr - 0.7 * px, d);
        if (m <= 0) return;
        const bump = m * (1 - 0.6 * (d / rr) ** 2);
        h[i] = Math.min(1, h[i] + bump * 0.08);
        tone[i] += lift * bump;
        tint[i] *= 1 - m;
      });
    }

    // A round thing standing on whatever is under its centre, `lip` high at its edge and `mid` at its
    // centre, toned `tc` to `te` likewise, and inked round with a dark line so it shows against the moss.
    const dot = (cu: number, cv: number, r: number, lip: number, mid: number, tc: number, te: number, ti: number, ink: number) => {
      const h0 = h[at(cu, cv)];
      around(n, cu, cv, r + 0.004 + px, (i, dx, dy) => {
        const d = Math.sqrt(dx * dx + dy * dy) / r;
        const m = smooth(1 + (0.7 * px) / r, 1 - (0.7 * px) / r, d);
        const o = ink * smooth(1 + (0.0032 + 0.7 * px) / r, 1 + (0.0032 - 0.7 * px) / r, d);
        tone[i] = mix(mix(tone[i], 0.3, o), mix(tc, te, d * d), m);
        tint[i] = mix(mix(tint[i], 1, o), ti, m);
        h[i] = mix(h[i], Math.min(1, h0 + mix(mid, lip, d * d)), m);
      });
    };
    // Duckweed specks drift against the waterline.
    for (const p of scatter(91, 44, 1)) {
      const w = pool[at(p.u, p.v)];
      if (w > 0.004 && w < 0.025 && noise(92, p.u, p.v, 9) > 0.25) dot(p.u, p.v, 0.0026 + 0.0014 * p.a, 0.03, 0.05, 0.68, 0.58, 0, 0);
    }
    // Floating leaves: round pads with a notch, only where the pool is wide enough to hold one.
    let pads = 0;
    for (const p of scatter(81, 14, 1)) {
      const r = 0.011 + 0.005 * p.a;
      const turn = p.b * 6.283;
      let afloat = pads < 12 && pool[at(p.u, p.v)] > r * 0.8;
      for (let k = 0; k < 6 && afloat; k++) afloat = pool[at(p.u + Math.cos(turn + k) * r, p.v + Math.sin(turn + k) * r)] > 0.001;
      if (!afloat) continue;
      pads++;
      const light = 0.58 + 0.08 * hash(82, pads, 0);
      around(n, p.u, p.v, r + px, (i, dx, dy) => {
        const d = Math.sqrt(dx * dx + dy * dy);
        let ang = Math.atan2(dy, dx) - turn;
        ang = Math.abs(ang - Math.round(ang / 6.283) * 6.283);
        const m = smooth(r + 0.7 * px, r - 0.7 * px, d) * smooth(-0.7 * px, 0.7 * px, d * Math.sin(ang - 0.3));
        const q = d / r;
        const vein = smooth(0.0022, 0.0008, (Math.abs(Math.sin(ang * 2)) * d) / 2) * smooth(0.2, 0.45, q);
        tone[i] = mix(tone[i], light + 0.08 * q * q - 0.1 * vein, m);
        tint[i] = mix(tint[i], 0.05, m);
        h[i] = mix(h[i], WATER + 0.09 + 0.05 * q * q, m);
      });
    }
    // Pale mushrooms in twos and threes on the cushions' shoulders.
    for (const p of scatter(61, 7, 1)) {
      const ed = edge[at(p.u, p.v)];
      if (ed < 0.01) continue;
      for (let k = 0; k < (p.a < 0.5 ? 2 : 3); k++) {
        const ang = p.b * 6.283 + k * 2.2;
        const far = 0.004 + k * 0.0045;
        dot(p.u + Math.cos(ang) * far, p.v + Math.sin(ang) * far, 0.0068 - k * 0.0012, 0.08, 0.3, 0.98, 0.8, 0, 0.85);
      }
    }
    // Reed stubs, cut off short and hollow, in clumps at the foot of the cushions.
    let reeds = 0;
    for (const p of scatter(71, 9, 1)) {
      const ed = edge[at(p.u, p.v)];
      if (reeds >= 16 || ed > -0.005 || ed < -0.02) continue;
      reeds++;
      for (let k = 0; k < 3 + Math.floor(p.a * 3); k++) {
        const ang = p.b * 6.283 + k * 2.4;
        const far = 0.003 + 0.003 * k;
        dot(p.u + Math.cos(ang) * far, p.v + Math.sin(ang) * far, 0.0046, 0.24, 0.1, 0.36, 0.9, 0.25, 0.7);
      }
    }
    // Settle the mean tone on 0.5 exactly, so the palette underneath keeps its brightness.
    let sum = 0;
    for (let i = 0; i < N; i++) sum += tone[i];
    for (let i = 0; i < N; i++) tone[i] = sat(tone[i] + 0.5 - sum / N);
  },
};

export default mire;

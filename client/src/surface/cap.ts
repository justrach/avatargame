import { around, hash, mix, noise, sat, scatter, smooth, wrapDelta, type Field, type Surface } from './kit.ts';

// Mushroom cap skin, seen face on with no up: it is laid on each flat face of a cap in that face's own plane, so
// nothing here has a direction. Fleshy skin, dimpled and bruised, carrying pale warts of three sizes that have
// cracked into pillows as the cap grew.

const SPAN = 1.4;
const CM = 0.01 / SPAN; // one centimetre, in u, v
const GAP = [1.5, 1, 0.6]; // bare skin kept round a big, a middling and a small wart, in centimetres
const BARE = [1, 3, 0, 2]; // the plot in each row that gets no big wart: one in every column too, so the barer patches never line up
const LAYOUT = 110; // picked by trying many: the one whose warts lie most evenly over the whole tile, so the repeat has no stripe to show
const M = 128;

type Wart = { u: number; v: number; r: number; kind: number }; // kind: 0 big, 1 middling, 2 small

/** Tiling noise worked out on a coarse grid and eased up to full size: the slow layers need no more, and it is a tenth of the work. */
function slow(n: number, seed: number, freq: number): Float32Array {
  const g = Float32Array.from({ length: M * M }, (_, k) => noise(seed, (k % M) / M, Math.floor(k / M) / M, freq));
  const out = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const gx = (((i % n) + 0.5) / n) * M;
    const gy = ((Math.floor(i / n) + 0.5) / n) * M;
    const xa = Math.floor(gx);
    const ya = Math.floor(gy) * M;
    const xb = (xa + 1) % M;
    const yb = (ya + M) % (M * M);
    const top = g[ya + xa] + (g[ya + xb] - g[ya + xa]) * (gx - xa);
    out[i] = top + (g[yb + xa] + (g[yb + xb] - g[yb + xa]) * (gx - xa) - top) * (gy - Math.floor(gy));
  }
  return out;
}

function paint(f: Field) {
  const n = f.size;
  const N = n * n;
  const px = 1 / n;
  const { h, tone, tint } = f;

  // Warts first, biggest to smallest, each kept only where it stands clear of those already down. The big
  // ones are spread evenly; the smaller ones crowd round them like crumbs and leave the skin between bare.
  const warts: Wart[] = [];
  const clear = (u: number, v: number, r: number) => warts.every((w) => Math.hypot(wrapDelta(w.u, u), wrapDelta(w.v, v)) > w.r + r);
  const put = (u: number, v: number, r: number, kind: number) => clear(u, v, r + GAP[kind] * CM) && warts.push({ u, v, r, kind });
  const crumbs = (from: number, to: number, seed: number) => {
    for (let k = from; k < to; k++) {
      const w = warts[k];
      for (let j = Math.floor(hash(seed, k, 0) * (w.kind ? 3.2 : 4) + (w.kind ? 0 : 3)); j > 0; j--) {
        const ang = hash(seed + 1, k, j) * 6.283;
        const kind = w.kind || hash(seed + 2, k, j) > 0.3 ? 2 : 1;
        const r = (kind === 1 ? mix(2.5, 4, hash(seed + 3, k, j)) : mix(1, 2, hash(seed + 3, k, j))) * CM;
        const far = w.r * 1.15 + r + mix(0.8, w.kind ? 4 : 7, hash(seed + 4, k, j) ** 1.5) * CM;
        put(w.u + Math.cos(ang) * far, w.v + Math.sin(ang) * far, r, kind);
      }
    }
  };
  // Sixteen plots, four by four, placed so that each sixteenth of the tile's width holds exactly one and each
  // sixteenth of its height too: no bare lane can run between them and join up with its own repeats.
  const order = (seed: number, k: number) => [0, 1, 2, 3].sort((a, b) => hash(seed, k, a) - hash(seed, k, b));
  for (let k = 0; k < 16; k++) {
    const i = k % 4;
    const j = k >> 2;
    const u = (i + (order(LAYOUT, i)[j] + hash(LAYOUT + 2, i, j)) / 4) / 4;
    const v = (j + (order(LAYOUT + 1, j)[i] + hash(LAYOUT + 3, i, j)) / 4) / 4;
    put(u, v, (i === BARE[j] ? mix(2.6, 4, hash(LAYOUT + 4, i, j)) : mix(6, 9.6, hash(LAYOUT + 4, i, j))) * CM, i === BARE[j] ? 1 : 0);
  }
  const plots = warts.length;
  crumbs(0, plots, LAYOUT + 100);
  for (const p of scatter(LAYOUT + 200, 8, 1)) if (p.a < 0.25) put(p.u, p.v, mix(2.5, 4.5, p.b) * CM, 1);
  crumbs(plots, warts.length, LAYOUT + 300);
  for (const p of scatter(LAYOUT + 400, 22, 1)) if (p.a < 0.12) put(p.u, p.v, mix(1, 2, p.b) * CM, 2);

  // Skin: slow fleshy swells and nothing more; everything else is stamped on. flat keeps the swells alone, for the warts to stand on.
  const swell = slow(n, 1, 4);
  const wob = slow(n, 2, 10);
  const flat = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    h[i] = flat[i] = 0.3 + 0.07 * swell[i] + 0.025 * wob[i];
    tone[i] = 0.5 + 0.025 * swell[i];
  }

  // Bruises: a dented, darker stain with a darker tide line at its edge.
  for (const p of scatter(21, 3, 0.9)) {
    if (p.a > 0.7) continue;
    const R = mix(7, 14, p.b) * CM;
    const e = (0.75 * px) / R;
    around(n, p.u, p.v, R * 1.4, (i, dx, dy) => {
      const q = Math.hypot(dx, dy) / (R * (1 + 0.3 * wob[i]));
      if (q > 1 + e) return;
      const m = smooth(1 + e, 1 - e, q);
      tone[i] -= m * (0.07 + 0.05 * smooth(0.78, 0.94, q));
      h[i] -= m * 0.03 * smooth(1, 0.7, q);
    });
  }

  // Dimples at two sizes: pores packed like orange peel in places and absent in others, and thumb-wide dents
  // big enough to catch the light from across a clearing.
  for (const dent of [0, 1])
    for (const p of scatter(31 + dent * 4, dent ? 12 : 40, dent ? 0.95 : 0.6)) {
      if (p.a > (dent ? 0.42 : 0.2 + 1.4 * noise(32, p.u, p.v, 5))) continue;
      const r = (dent ? mix(1.6, 3, p.b) : mix(0.7, 1.2, p.b)) * CM;
      around(n, p.u, p.v, r + px, (i, dx, dy) => {
        const dish = sat(1 - (dx * dx + dy * dy) / (r * r)) ** 0.7;
        h[i] -= (dent ? 0.1 : 0.09) * dish;
        tone[i] -= (dent ? 0.035 : 0.06) * dish;
      });
    }

  // Slug trails: a wandering glazed ribbon a finger wide, stamped as a string of discs. trail holds how far
  // inside the ribbon's edge each texel lies.
  const trail = new Float32Array(N).fill(-1);
  for (const p of scatter(76, 3, 0.9)) {
    if (p.a > 0.6) continue;
    let x = p.u;
    let y = p.v;
    const steps = Math.floor(mix(35, 55, p.a / 0.6) * CM * n * 1.4);
    const f1 = 5 + hash(77, Math.floor(p.b * 9999), 0) * 5;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const w = 1.1 * CM * Math.min(1, t * 7, (1 - t) * 4) * (0.8 + 0.2 * Math.sin(t * 23 + p.b * 70));
      const ang = p.b * 6.283 + 0.9 * Math.sin(t * f1 + p.b * 50) + 0.4 * Math.sin(t * f1 * 2.3 + p.a * 90);
      x += (Math.cos(ang) * px) / 1.4;
      y += (Math.sin(ang) * px) / 1.4;
      if (w < px) continue;
      around(n, x, y, w + px, (i, dx, dy) => {
        const m = w - Math.hypot(dx, dy);
        if (m > trail[i]) trail[i] = m;
      });
    }
  }
  const glaze = trail; // the distances are spent as they are read, so their memory is used again
  for (let i = 0; i < N; i++) {
    const d = trail[i] / px; // texels in from the ribbon's edge
    const m = sat(d / 1.5 + 0.5);
    glaze[i] = m;
    tone[i] += m * 0.04 - m * sat(1.6 - d / 1.5) * 0.07;
    h[i] -= m * 0.04;
  }

  // Tears: jagged splits where the skin has parted over pale flesh, each running on as a dark crack past both ends.
  const rip = new Float32Array(N);
  for (const p of scatter(51, 3, 0.8)) {
    const L = mix(3.5, 6, p.b) * CM;
    if (p.a > 0.67 || !clear(p.u, p.v, L * 0.7)) continue;
    const k = Math.floor(p.b * 9999);
    const W = mix(1.3, 2, hash(52, k, 0)) * CM;
    const c = Math.cos(p.a * 31);
    const s = Math.sin(p.a * 31);
    const bow = (hash(53, k, 0) - 0.5) * 0.9;
    around(n, p.u, p.v, L * 1.5 + 2 * px, (i, dx, dy) => {
      const x = (dx * c + dy * s) / L;
      const ax = Math.abs(x);
      if (ax >= 1.45) return;
      const y = (dy * c - dx * s) / W - bow * (1 - x * x) - 0.16 * Math.sin(x * 3.5 + k);
      const ay = (Math.abs(y) * W) / px; // texels off the crack
      const saw = Math.abs(((x * 2.6 + (y > 0 ? k * 0.37 : k * 0.71)) % 1) * 2 - 1); // each lip torn in its own teeth
      const d = ax < 1 ? ((1 - x * x) ** 1.2 * (0.78 + 0.44 * saw) * W) / px - ay : -ay; // texels inside the opening
      const m = sat(d / 1.5 + 0.5);
      const line = sat(1.6 - ay) * smooth(1.45, 1.15, ax) * smooth(0.55, 0.9, ax);
      const lip = sat(1 - Math.abs(d + 2.2) / 2.2) * smooth(1.1, 0.8, ax);
      if (m > rip[i]) rip[i] = m * (1 - 0.7 * line);
      h[i] = mix(h[i] + lip * 0.08, 0.16 + 0.06 * sat(d / 4), m) - line * 0.14;
      tone[i] = mix(tone[i] - lip * 0.04, 0.38 + 0.14 * sat(d / 3), m) - line * 0.24;
    });
  }

  // The warts. cover: how much of a texel is wart. rise: its height above the skin. rim: the shadow at its
  // foot. wt, wi: its own tone and tint. The big ones are cracked into three to five pillows.
  const [cover, rise, rim, wt, wi] = Array.from({ length: 5 }, () => new Float32Array(N));
  const [sx, sy] = [new Float32Array(5), new Float32Array(5)];
  warts.forEach((w, k) => {
    const { u, v, r, kind } = w;
    const squash = 1 + (kind < 2 ? 0.25 : 0.15) * hash(61, k, 0);
    // three random turns: for the squash, and for the three lobes and the five lobes of the outline
    const [c, s, c3, s3, c5, s5] = [62, 63, 64].flatMap((seed) => [Math.cos(hash(seed, k, 0) * 6.283), Math.sin(hash(seed, k, 0) * 6.283)]);
    const a3 = [0.1, 0.09, 0.05][kind];
    const a5 = [0.06, 0.04, 0][kind];
    const tall = [0.5, 0.36, 0.2][kind] + 0.14 * hash(65, k, 0);
    const foot = [1.3, 0.9, 0.6][kind] * CM;
    const power = [3, 2.4, 2][kind];
    const fade = 1 - 0.16 * hash(74, k, 0); // some are older and stained with the cap's own colour
    const parts = kind === 0 ? 3 + Math.floor(hash(66, k, 0) * 2.6) : kind === 1 && hash(66, k, 0) < 0.45 ? 2 : 1;
    // the pieces' centres: a ring of them, pushed off to one side so the cracks do not meet dead centre
    for (let j = 0; j < parts; j++) {
      const a = ((j + 0.7 * hash(67, k, j)) / Math.min(parts, 4) + hash(63, k, 0)) * 6.283;
      const far = j === 4 ? 0 : parts === 2 ? r * (j ? 0.8 : 0.1) : r * (0.32 + 0.3 * hash(68, k, j));
      sx[j] = (hash(72, k, 0) - 0.5) * 0.5 * r + Math.cos(a) * far;
      sy[j] = (hash(73, k, 0) - 0.5) * 0.5 * r + Math.sin(a) * far;
    }
    const groove = Math.max(0.28 * CM, 1.1 * px);
    const reach = r * (1 + a3 + a5) + foot + px;
    around(n, u, v, reach * squash, (i, dx, dy) => {
      const ex = (dx * c + dy * s) * squash;
      const ey = (dy * c - dx * s) / squash;
      const d = Math.sqrt(ex * ex + ey * ey) + 1e-9;
      if (d > reach) return;
      // three and five lobes round the outline: cos of three and five times the angle, without asking for the angle
      const t = (ex * c3 + ey * s3) / d;
      const o = (ex * c5 + ey * s5) / d;
      const rr = r * (1 + a3 * t * (4 * t * t - 3) + a5 * o * (o * o * (16 * o * o - 20) + 5));
      const q = d / rr;
      const e = (0.75 * px) / rr;
      const m = smooth(1 + e, 1 - e, q);
      const ring = smooth(1 + foot / rr, 1, q);
      if (ring * ring > rim[i]) rim[i] = ring * ring;
      if (m <= 0) return;
      let dome = 1 - Math.min(1, q) ** power;
      let crack = 0;
      let bit = 0;
      if (parts > 1) {
        let d1 = 9;
        let d2 = 9;
        for (let j = 0; j < parts; j++) {
          const dd = Math.hypot(ex - sx[j], ey - sy[j]);
          if (dd < d1) {
            d2 = d1;
            d1 = dd;
            bit = j;
          } else if (dd < d2) d2 = dd;
        }
        const edge = (d2 - d1) / 2;
        crack = smooth(groove + 0.75 * px, groove - 0.75 * px, edge);
        dome *= mix(0.5, 1, smooth(0, 1.8 * CM, edge)) * (0.84 + 0.16 * hash(69, k, bit));
      }
      if (m > cover[i]) cover[i] = m;
      const up = m * (0.07 + tall * dome * (1 - 0.35 * crack));
      if (up < rise[i]) return;
      rise[i] = up;
      // painted in two flat tones, the lower one a skirt round each pillow
      const top = smooth(0.34 - 1.6 * power * e, 0.34 + 1.6 * power * e, dome);
      wt[i] = 0.4 + 0.07 * top + 0.05 * dome + (hash(71, k, bit) - 0.5) * 0.05 - 0.14 * crack;
      wi[i] = mix(0.7, 1, top) * fade * (1 - 0.4 * crack);
    });
  });

  let sum = 0;
  for (let i = 0; i < N; i++) {
    const m = cover[i];
    h[i] = sat(mix(h[i], flat[i], m) + rise[i]);
    tone[i] = mix(tone[i] - rim[i] * (1 - m) * 0.32, wt[i], m);
    tint[i] = Math.max(Math.max(rip[i] * 0.8, glaze[i] * 0.13) * (1 - m), m * wi[i]);
    sum += tone[i];
  }
  // Hold the mean tone at one half for the palette's sake. The floor is for the cracks: the cavity shading takes them down further.
  for (let i = 0; i < N; i++) tone[i] = Math.max(0.26, tone[i] + 0.5 - sum / N);
}

const cap: Surface = { name: 'cap', span: SPAN, depth: 0.04, base: 0x7d3f73, accent: 0xf2e3bd, blend: 'mix', paint };
export default cap;

import { type Field, type Surface, around, blur, clamp, hash, mod, noise, rng, sat, scatter, smooth } from './kit.ts';

// Cut, weathered glass for the spires of the Glass Dunes. It is laid on each flat face of a shard in that face's own
// plane, so u runs across the face and v points up the shard.
const SPAN = 1.6;
const DEPTH = 0.05;
const CM = 0.01 / SPAN; // one centimetre in u, v
const NX = 7; // corners of the facet mesh, across and up
const NY = 5;

/** Visit every texel within `pad` of the line from a to b, wrapping at the edges, with how far along the line it lies (0 at a, 1 at b) and how far to the left of it. */
function beside(n: number, ax: number, ay: number, bx: number, by: number, pad: number, visit: (i: number, t: number, s: number) => void) {
  const ex = bx - ax;
  const ey = by - ay;
  const len = Math.hypot(ex, ey);
  const x0 = Math.floor((Math.min(ax, bx) - pad) * n);
  const x1 = Math.ceil((Math.max(ax, bx) + pad) * n);
  const y1 = Math.ceil((Math.max(ay, by) + pad) * n);
  for (let y = Math.floor((Math.min(ay, by) - pad) * n); y <= y1; y++) {
    const py = (y + 0.5) / n - ay;
    const row = mod(y, n) * n;
    for (let x = x0; x <= x1; x++) {
      const px = (x + 0.5) / n - ax;
      const s = (ex * py - ey * px) / len;
      if (s < pad && s > -pad) visit(row + mod(x, n), (px * ex + py * ey) / (len * len), s);
    }
  }
}

/**
 * A sheet of glass folded into flat triangles: corners shaken off an nx by ny grid, each at the height `z` gives it,
 * joined edge to edge so the sheet creases but never steps. Fills h, the number of the facet under each texel and that
 * facet's tone, and returns each facet's slope across, slope up and doubled area, with every edge of the mesh. The
 * mesh is slid a sixteenth across, so the edge where the pattern wraps crosses open facets and not the length of a ridge.
 */
function sheet(n: number, nx: number, ny: number, seed: number, z: (i: number, j: number) => number, h: Float32Array, fid: Uint8Array, flat: Float32Array) {
  const P: number[][] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) P.push([(i + 0.5 + (hash(seed, i, j) - 0.5) * 0.7) / nx + 0.0625, (j + 0.5 + (hash(seed + 1, i, j) - 0.5) * 0.7) / ny, z(i, j)]);
  const corner = (i: number, j: number) => {
    const p = P[mod(j, ny) * nx + mod(i, nx)];
    return [p[0] + Math.floor(i / nx), p[1] + Math.floor(j / ny), p[2]];
  };
  const G: number[] = [];
  const edges: number[][][] = [];
  const tri = (id: number, a: number[], b: number[], c: number[]) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const det = ux * vy - vx * uy;
    const gx = ((b[2] - a[2]) * vy - (c[2] - a[2]) * uy) / det;
    const gy = ((c[2] - a[2]) * ux - (b[2] - a[2]) * vx) / det;
    G.push(gx, gy, det);
    // each facet has a flat tone of its own, lighter if it leans back to the sky, and a faint slope of tone across it
    const own = 0.5 + (hash(seed + 4, id, 0) - 0.5) * 0.22 - clamp(gy * 0.008, -0.05, 0.05);
    const ang = hash(seed + 5, id, 0) * 6.283;
    const kx = Math.cos(ang) * 0.25;
    const ky = Math.sin(ang) * 0.25;
    const mx = (b[0] + c[0] - 2 * a[0]) / 3;
    const my = (b[1] + c[1] - 2 * a[1]) / 3;
    const x0 = Math.floor(Math.min(a[0], b[0], c[0]) * n);
    const x1 = Math.ceil(Math.max(a[0], b[0], c[0]) * n);
    const y1 = Math.ceil(Math.max(a[1], b[1], c[1]) * n);
    for (let y = Math.floor(Math.min(a[1], b[1], c[1]) * n); y <= y1; y++) {
      const pv = (y + 0.5) / n - a[1];
      const row = mod(y, n) * n;
      for (let x = x0; x <= x1; x++) {
        const pu = (x + 0.5) / n - a[0];
        const s = (pu * vy - pv * vx) / det;
        const t = (pv * ux - pu * uy) / det;
        if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
        const i = row + mod(x, n);
        fid[i] = id;
        h[i] = a[2] + gx * pu + gy * pv;
        flat[i] = own + (pu - mx) * kx + (pv - my) * ky;
      }
    }
  };
  const twice = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const [a, b, c, d] = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
      const q = (j * nx + i) * 2;
      // split the four-sided gap along either diagonal, unless one of them would leave a sliver
      const ac = Math.min(twice(a, b, c), twice(a, c, d));
      const bd = Math.min(twice(a, b, d), twice(b, c, d));
      if (Math.min(ac, bd) > 0.4 / (nx * ny) ? hash(seed + 3, i, j) < 0.5 : ac > bd) {
        tri(q, a, b, c);
        tri(q + 1, a, c, d);
        edges.push([a, c]);
      } else {
        tri(q, a, b, d);
        tri(q + 1, b, c, d);
        edges.push([b, d]);
      }
      edges.push([a, b], [a, d]);
    }
  return { G, edges };
}

function paint(f: Field) {
  const n = f.size;
  const px = 1 / n;
  const aa = 1.5 * px;
  const r = rng(23);
  const { h, tone, tint } = f;
  const at = (u: number, v: number) => mod(Math.floor(v * n), n) * n + mod(Math.floor(u * n), n);
  const layer = () => new Float32Array(n * n);

  // The face is a sheet of steep facets with its points ground off. About one corner in five stands up as a peak,
  // none next to another; a second, flatter sheet lies across them and the glass is whichever sheet is lower, so
  // every peak becomes a flat table with a crisp many-sided rim.
  const peak = new Uint8Array(NX * NY);
  for (const k of [...peak.keys()].sort((a, b) => hash(17, a, 0) - hash(17, b, 0))) {
    let free = 1;
    for (let q = 0; q < 9; q++) free &= 1 - peak[mod(Math.floor(k / NX) + Math.floor(q / 3) - 1, NY) * NX + mod((k % NX) + (q % 3) - 1, NX)];
    peak[k] = free;
  }
  const fid = new Uint8Array(n * n);
  const flat = layer();
  const { G, edges } = sheet(n, NX, NY, 11, (i, j) => (peak[j * NX + i] ? 1.25 + 0.2 * hash(13, i, j) : 0.07 + 0.72 * hash(13, i, j)), h, fid, flat);
  const top = layer();
  const tid = new Uint8Array(n * n);
  const tflat = layer();
  const T = sheet(n, 4, 3, 41, (i, j) => 0.67 + 0.33 * hash(43, i, j), top, tid, tflat).G;

  // Some sharp ridges are ground too, each to a narrow flat sliver that tapers to a point at both ends. Others are kept to be chipped.
  const bev = layer();
  const chips: number[][] = [];
  for (const [a, b] of edges) {
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const len = Math.hypot(ex, ey);
    const nx = -ey / len;
    const ny = ex / len;
    const mu = (a[0] + b[0]) / 2;
    const mv = (a[1] + b[1]) / 2;
    const L = fid[at(mu + nx * 3 * px, mv + ny * 3 * px)];
    const R = fid[at(mu - nx * 3 * px, mv - ny * 3 * px)];
    const sl = G[L * 3] * nx + G[L * 3 + 1] * ny;
    const sr = G[R * 3] * nx + G[R * 3 + 1] * ny;
    const k = sr - sl; // how sharply the glass folds here: above 0 a ridge, below 0 a valley
    const mean = (sl + sr) / 2;
    const room = Math.min(G[L * 3 + 2], G[R * 3 + 2]) / len; // how far the smaller facet reaches from this edge
    const [pick, lit, ta, tb, wide] = [r(), 0.6 + 0.4 * r(), 0.2 + 0.3 * r(), 0.2 + 0.3 * r(), (1.1 + 1.4 * r()) * CM];
    if (k < 1.7 || len < 15 * CM || h[at(mu, mv)] > top[at(mu, mv)] - 0.07) continue; // not a sharp ridge, or one a table will cut away
    if (pick > 0.45) {
      // where the ridge is, which way it runs, its height and slopes there, the facets either side, three numbers of its own, its length and its room
      chips.push([mu, mv, ex / len, ey / len, (a[2] + b[2]) / 2, (b[2] - a[2]) / len, mean, L, R, r(), r(), r(), len, room]);
      continue;
    }
    const W = Math.min(wide, room * 0.28);
    beside(n, a[0], a[1], b[0], b[1], W + aa, (i, t, s) => {
      if (t < 0 || t > 1 || (fid[i] !== L && fid[i] !== R)) return;
      const d = Math.abs(s);
      const w = W * Math.min(1, t / ta, (1 - t) / tb);
      if (d < w) h[i] = a[2] + (b[2] - a[2]) * t + mean * s - (w * k) / 2;
      bev[i] = Math.max(bev[i], sat((w - d) / aa + 0.5) * lit);
    });
  }

  // Frost: where blown sand has scoured the glass, in bands of long streaks, each blunt at one end and drawn out to a point at the other.
  const frost = layer();
  for (const s of scatter(61, 3, 0.8)) {
    if (s.a < 0.25) continue;
    const lean = 0.1 + (s.b - 0.5) * 0.3;
    const long = (32 + 28 * r()) * CM;
    const thick = (4 + 4 * r()) * CM;
    for (let q = 11 + Math.floor(r() * 5); q >= 0; q--) {
      // the first streak is the body of the band; the rest fray its edges and ends
      const l = q ? long * (0.3 + 0.5 * r()) : long * 0.7;
      const w = q ? (0.7 + 1.1 * r()) * CM : thick * 0.5;
      const cu = s.u + (q ? (r() - 0.5) * long * 0.7 : 0);
      const cv = s.v + (q ? (r() + r() - 1) * thick + (cu - s.u) * Math.sin(lean) : 0);
      const k = q ? 0.55 + 0.45 * r() : 0.75;
      beside(n, cu - (Math.cos(lean) * l) / 2, cv - (Math.sin(lean) * l) / 2, cu + (Math.cos(lean) * l) / 2, cv + (Math.sin(lean) * l) / 2, w + aa, (i, t, d) => {
        if (t <= 0 || t >= 1) return;
        const m = k * sat((w * Math.min(1, t / 0.12) * (1 - t) ** 0.7 - Math.abs(d)) / aa + 0.5);
        if (m > frost[i]) frost[i] = m;
      });
    }
  }

  // Now cut the tables. Two things then go facet by facet, numbering the tables from 128. Each facet mirrors a
  // different part of the sky, so a bright bar of it, a broad band with a thin one beside it, crosses some facets
  // and jumps or vanishes at every ridge: the further a facet tilts, the further its bar slides. And the sand comes
  // on the wind, along u: it frosts the tables and the facets that face it and leaves the ones in their lee clear.
  const slide = new Float32Array(256);
  const scour = new Float32Array(256).fill(1);
  for (let k = 0; k < G.length / 3; k++) {
    slide[k] = (4 * G[k * 3] + 2 * G[k * 3 + 1]) * 0.083;
    scour[k] = smooth(-1.7, 0.9, G[k * 3]);
  }
  for (let k = 0; k < T.length / 3; k++) slide[128 + k] = (4 * T[k * 3] + 2 * T[k * 3 + 1]) * 0.083;
  f.each((i, u, v) => {
    let id = fid[i];
    if (top[i] < h[i]) {
      h[i] = top[i];
      flat[i] = tflat[i] * 0.6 + 0.24;
      bev[i] = 0;
      id = 128 + tid[i];
    }
    const ph = 4 * u + 2 * v + slide[id];
    const bar = ph - Math.floor(ph);
    flat[i] += 0.045 * Math.max(smooth(0, 0.01, bar) * smooth(0.13, 0.12, bar), smooth(0.18, 0.19, bar) * smooth(0.22, 0.21, bar));
    frost[i] *= scour[id];
  });
  // Every crease gets a hairline, pale along a ridge and dark along a valley, as strong as the fold is sharp.
  const fold = layer();
  const gap = Math.max(1, Math.round(n / 256));
  for (let y = 0, i = 0; y < n; y++) {
    const up = mod(y + gap, n) * n;
    const dn = mod(y - gap, n) * n;
    for (let x = 0; x < n; x++, i++) fold[i] = clamp(((4 * h[i] - h[i - x + mod(x - gap, n)] - h[i - x + mod(x + gap, n)] - h[dn + x] - h[up + x]) * n) / gap / 5.8, -1, 1);
  }

  // Conchoidal chips: a flake struck off a ridge leaves a shallow scoop in one facet, a clean arc from one point on
  // the ridge to another, with a low wall where the blow landed just behind the ridge and a couple of ribs inside the arc.
  const chip = layer();
  const rib = layer();
  const done: number[][] = [];
  for (const c of chips) {
    const [cu, cv, ex, ey, zc, run, mean, L, R] = c;
    if (done.some((o) => Math.hypot(o[0] - cu - Math.round(o[0] - cu), o[1] - cv - Math.round(o[1] - cv)) < 28 * CM)) continue;
    done.push(c);
    const side = c[9] < 0.5 ? 1 : -1;
    const rad = Math.min((7.5 + 4.5 * c[10]) * CM, c[12] * 0.45, c[13] * 0.9); // the arc is part of a circle this big, centred behind the ridge
    const back = rad * (0.25 + 0.15 * c[11]);
    const half = Math.sqrt(rad * rad - back * back);
    const ring = rad * 0.2;
    around(n, cu, cv, rad, (i, dx, dy) => {
      if (fid[i] !== L && fid[i] !== R) return;
      const al = dx * ex + dy * ey;
      const s = dy * ex - dx * ey;
      const out = rad - Math.hypot(al, s * side + back); // how far inside the arc
      const wall = s * side + 1.2 * CM * (1 - (al / half) ** 2);
      if (out <= 0 || wall <= 0) return;
      const t = out / ring;
      const tooth = t - Math.floor(t);
      const saw = tooth * smooth(1, 1 - aa / ring, tooth) * (1 - smooth(1.7, 2.3, t));
      const bowl = zc + run * al + mean * s - 0.34 * (1 - (1 - out / rad) ** 2) ** 0.7 * sat(wall / CM) * (1 + 0.45 * saw);
      if (bowl >= h[i]) return;
      chip[i] = sat((h[i] - bowl) / 0.04);
      rib[i] = Math.max(smooth(0.5, 0.95, saw), 1 - smooth(0, aa, out - 0.5 * px)) * chip[i];
      h[i] = bowl;
    });
  }

  // Fractures: straight runs that climb the shard, kink a little and fork, thinning to nothing at their tips. Each
  // is a pale line with hackles on one side of it: thin wedges of light where the break inside the glass steps.
  const crack = layer();
  const veil = layer();
  const run = (u: number, v: number, dir: number, steps: number, step: number, wide: number, side: number, fork: boolean) => {
    let zig = r() < 0.5 ? 1 : -1;
    for (let s = 0; s < steps; s++) {
      const ang = dir + zig * (0.04 + 0.14 * r());
      const l = step * (0.6 + 0.8 * r());
      const u1 = u + Math.sin(ang) * l;
      const v1 = v + Math.cos(ang) * l;
      const k0 = Math.sin((Math.PI * (s + 0.15)) / (steps + 0.3)) ** 0.6;
      const k1 = Math.sin((Math.PI * (s + 1.15)) / (steps + 0.3)) ** 0.6;
      const w = wide * (0.5 + 0.5 * r()) * Math.min(k0, k1);
      beside(n, u, v, u1, v1, w + aa, (i, t, d) => {
        const off = t < 0 ? Math.hypot(d, t * l) : t > 1 ? Math.hypot(d, (t - 1) * l) : Math.abs(d);
        crack[i] = Math.max(crack[i], (k0 + (k1 - k0) * sat(t)) * (1 - smooth(0.5 * px, 0.5 * px + aa, off)));
        if (t > 0 && t < 1 && d * side > 0) veil[i] = Math.max(veil[i], sat((w * (1 - t) - d * side) / aa + 0.5));
      });
      if (fork && s < steps - 1 && r() < 0.28) run(u1, v1, ang + zig * (0.3 + 0.3 * r()), 2 + Math.floor(r() * 2), step * 0.7, wide * 0.6, zig, false);
      u = u1;
      v = v1;
      zig = -zig;
    }
  };
  for (let k = 0; k < 3; k++) run((k + 0.5 + (r() - 0.5) * 0.5) / 3, r(), (r() - 0.5) * 0.4, 4 + Math.floor(r() * 3), 18 * CM, (2.5 + 2.5 * r()) * CM, r() < 0.5 ? 1 : -1, true);

  const base = blur(flat, n, 1, 1); // softens the step from one facet to the next by a texel
  const rime = blur(frost, n, 1, 1);
  f.each((i, u, v) => {
    const fr = rime[i] * (1 - Math.max(bev[i], chip[i])); // newly broken glass carries no frost
    const pit = fr > 0 ? smooth(0.1, 0.45, noise(31, u, v, 64)) : 0;
    const glint = fold[i] > 0.02 ? fold[i] * (0.15 + 0.85 * smooth(0, 0.4, noise(33, u, v, 5))) : 0; // edges catch the light here and there, not all the way round
    h[i] -= fr * (0.036 + pit * 0.058) + crack[i] * 0.12;
    tone[i] = base[i] + Math.min(fold[i], 0) * 0.08 + glint * 0.08 + bev[i] * 0.1 - chip[i] * 0.03 + rib[i] * 0.08 + fr * (0.05 - 0.09 * pit) + veil[i] * 0.05 + crack[i] * 0.12;
    tint[i] = sat(Math.max(bev[i] * 0.5, glint * 0.55, rib[i] * 0.35, fr * 0.55, veil[i] * 0.28, crack[i] * 0.75));
  });

  // Bubbles trapped in the glass, in loose strings that climb with the shard.
  for (const s of scatter(71, 3, 0.9)) {
    if (s.a > 0.7) continue;
    let u = s.u;
    let v = s.v;
    const dir = (s.b - 0.5) * 1.2;
    for (let q = 4 + Math.floor(r() * 5); q > 0; q--) {
      const rad = (0.6 + 1.6 * r() ** 3) * CM;
      around(n, u, v, rad + aa, (i, dx, dy) => {
        const d = Math.hypot(dx, dy);
        const disc = 1 - smooth(rad - 0.75 * px, rad + 0.75 * px, d);
        if (disc <= 0) return;
        const spot = 1 - smooth(0.22 * rad, 0.22 * rad + aa, Math.hypot(dx + rad * 0.3, dy - rad * 0.3));
        tone[i] += disc * (0.05 - 0.2 * smooth(0.45, 1, d / rad)) + spot * 0.2;
        tint[i] = Math.max(tint[i], spot * 0.9 * disc);
        h[i] += disc * 0.09 * (1 - (d / rad) ** 2);
      });
      const a = dir + (r() - 0.5) * 1.8;
      const far = (3 + 7 * r() * r()) * CM;
      u += Math.sin(a) * far;
      v += Math.cos(a) * far;
    }
  }

  let mean = 0;
  for (let i = 0; i < n * n; i++) mean += tone[i];
  mean = 0.5 - mean / (n * n);
  for (let i = 0; i < n * n; i++) {
    tone[i] = clamp(tone[i] + mean, 0.14, 0.88);
    h[i] = sat(h[i]);
  }
}

const crystal: Surface = { name: 'crystal', span: SPAN, depth: DEPTH, base: 0x6fc7bd, accent: 0xeafbf6, blend: 'mix', paint };
export default crystal;

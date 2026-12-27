import { type Field, type Surface, around, hash, mix, mod, noise, rng, sat, scatter, smooth, wrapDelta } from './kit.ts';

// Deeply furrowed bark. u runs round the trunk, v up it. The plates are the
// cells of a stretched, staggered scatter of points, so the furrows between
// them fork and rejoin as they climb instead of running as ruled stripes.

const SPAN = 1.6;
const NX = 15; // plate columns: 10.7 cm pitch
const NY = 6; // staggered rows (even, so the stagger tiles); a plate reaches across about two
const S = 0.66; // row spacing next to column spacing once stretched: lower gives sharper diamonds
const PAD = 3; // the plate table carries its wrapped neighbours, so the inner loop needs no modulo
const PC = NX + 2 * PAD;

/** Read a wrapped table of mu by mv values at u, v, eased between its points: cheap smooth noise at any stretch. */
function tap(t: Float32Array, mu: number, mv: number, u: number, v: number): number {
  const x = u * mu;
  const y = v * mv;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const xa = x0 < 0 ? x0 + mu : x0 >= mu ? x0 - mu : x0; // u, v never stray a whole turn
  const ya = (y0 < 0 ? y0 + mv : y0 >= mv ? y0 - mv : y0) * mu;
  const xb = xa + 1 === mu ? 0 : xa + 1;
  const yb = ya + mu === mu * mv ? 0 : ya + mu;
  const sx = fx * fx * (3 - 2 * fx);
  const top = t[ya + xa] + (t[ya + xb] - t[ya + xa]) * sx;
  return top + (t[yb + xa] + (t[yb + xb] - t[yb + xa]) * sx - top) * fy * fy * (3 - 2 * fy);
}
const table = (mu: number, mv: number, fn: (i: number, j: number) => number) => Float32Array.from({ length: mu * mv }, (_, k) => fn(k % mu, Math.floor(k / mu)));
const GRAIN = table(72, 9, (i, j) => hash(8, i, j)); // fibres: far finer round the trunk than along it
const STRANDS = table(168, 23, (i, j) => hash(9, i, j) - 0.5);
const BIG = table(48, 48, (i, j) => noise(3, i / 48, j / 48, 3)); // the slow lean of the whole trunk
const WOB = table(128, 128, (i, j) => noise(4, i / 128, j / 128, 10)); // a wobble for edges

function paint(f: Field) {
  const n = f.size;
  const px = 1 / n;
  const { h, tone, tint } = f;
  // one plate per grid cell: where its centre sits, and what the plate is like
  const [crest, split, len, off, slant, lift, shade, gap, rift, inset] = Array.from({ length: 10 }, () => new Float32Array(NX * NY));
  const ax = new Float32Array(PC * (NY + 2 * PAD));
  const ay = new Float32Array(ax.length);
  const id = new Int32Array(ax.length);
  for (let j = -PAD; j < NY + PAD; j++)
    for (let i = -PAD; i < NX + PAD; i++) {
      const wi = mod(i, NX);
      const wj = mod(j, NY);
      const p = (j + PAD) * PC + i + PAD;
      ax[p] = i + 0.5 * (wj & 1) + 0.5 + (hash(11, wi, wj) - 0.5) * 0.66;
      ay[p] = (j + 0.5 + (hash(12, wi, wj) - 0.5) * 0.55) * S;
      id[p] = wj * NX + wi;
    }
  for (let k = 0; k < NX * NY; k++) {
    crest[k] = (hash(21, k, 0) - 0.5) * 0.3;
    // a lengthwise split on the far side of the crest, in six plates of ten
    split[k] = hash(28, k, 0) < 0.6 ? -Math.sign(crest[k]) * (0.1 + 0.12 * hash(29, k, 0)) : 9;
    len[k] = 0.1 + 0.14 * hash(22, k, 0);
    off[k] = hash(23, k, 0);
    slant[k] = (hash(24, k, 0) - 0.5) * 0.08;
    lift[k] = hash(27, k, 0);
    shade[k] = hash(31, k, 0) + (hash(34, k, 0) < 0.14 ? 0.45 : 0); // one plate in seven is weathered pale
    gap[k] = 0.004 + 0.012 * hash(33, k, 0) ** 2; // how far the plate stands back from its border, metres
    // three great fissures wander up the trunk: a plate beside one stands further back on that side
    const c = (Math.floor(k / NX) + PAD) * PC + (k % NX) + PAD; // its own centre
    for (let m = 0; m < 3; m++) {
      const d = wrapDelta(ax[c] / NX, (m + hash(37, m, 0) * 0.5) / 3 + 0.03 * Math.sin(6.283 * (ay[c] / (NY * S) + hash(38, m, 0)))) * NX;
      if (Math.abs(d) < 0.8) rift[k] = Math.sign(d) * 0.016 * sat(1.6 - Math.abs(d) * 2);
    }
    inset[k] = hash(35, k, 0) < 0.6 ? 0.022 + 0.012 * hash(36, k, 0) : 9; // where a second layer of bark starts
  }

  // Knots. The bark is bent round each one the way a stream bends round a stone:
  // u' = u - x R^2 / r^2 is the stream function of flow past a circle.
  const [wu, wv, kh, kt, km, mp, mh, lt] = Array.from({ length: 8 }, () => new Float32Array(n * n));
  for (const k of scatter(70, 2, 0.8).slice(0, 3)) {
    const R = 0.027 + k.a * 0.018; // 8.5 to 14.5 cm across
    const tall = 0.85 + k.b * 0.4;
    const ph = k.a * 40;
    const cutX = Math.cos(ph);
    const cutY = Math.sin(ph);
    around(n, k.u, k.v, R * 3.4 * Math.max(1, tall), (i, dx, dy) => {
      const y = dy / tall;
      const r = Math.hypot(dx, y);
      if (r > R * 3.4) return;
      const fall = 1 - smooth(R * 1.5, R * 3.4, r);
      const pull = ((R * R) / Math.max(r * r, R * R)) * fall;
      wu[i] -= dx * pull;
      wv[i] += dy * pull * 0.6;
      if (r > R * 1.7) return; // past here only the bending reaches
      const ang = Math.atan2(y, dx);
      const q = (r / R) * (1 + 0.06 * Math.sin(3 * ang + ph) + 0.04 * Math.sin(5 * ang + ph * 1.7));
      const e = px / R; // one texel, in q
      const rim = smooth(0.58 - e, 0.58 + e, q); // the scar's face gives way to its collar
      const out = smooth(0.98 - 1.5 * e, 0.98 + 1.5 * e, q); // and the collar to the moat round it
      const pit = 1 - smooth(0.2, 0.2 + 2 * e, q);
      const ring = 1 - smooth(e, 2 * e, Math.abs(q - 0.4));
      const round = Math.sqrt(sat(1 - ((q - 0.78) / 0.24) ** 2));
      // A drying check runs from the heart across the growth rings, petering out in the collar.
      const cut = (1 - smooth(0, 1.7 * px, Math.abs(dx * cutY - y * cutX))) *
        smooth(0.12, 0.3, (dx * cutX + y * cutY) / R) * (1 - smooth(0.67, 0.91, q));
      km[i] = Math.max(km[i], 1 - smooth(1.22, 1.22 + 2 * e, q));
      kh[i] = mix(mix(0.5 - pit * 0.38 - ring * 0.14, 0.72 + 0.28 * round, rim), mix(0.12, 0.3, smooth(0.98, 1.22, q)), out) - cut * 0.12;
      kt[i] = mix(mix(0.46 - pit * 0.16 - ring * 0.1, 0.54 + 0.1 * round, rim), 0.32, out) - cut * 0.18;
    });
  }

  // Moss: a few patches, taller than wide. Each is a heap of round cushions at
  // its heart, and further out it only fills the furrows.
  for (const m of scatter(50, 4, 0.9)) {
    if (m.a > 0.5) continue;
    const r = rng(Math.floor(m.b * 1e6));
    const R = 0.035 + m.b * 0.04;
    around(n, m.u, m.v, R * 1.8, (i, dx, dy) => {
      const d = (dx * dx + (dy * dy) / 3.2) / (R * R);
      if (d < 1) mp[i] = Math.max(mp[i], 1 - d);
    });
    for (let k = 3 + Math.floor(m.b * 8); k > 0; k--) {
      const a = r() * 6.283;
      const d = Math.sqrt(r()) * 0.4;
      const rad = (0.009 + 0.011 * r()) * (1.1 - d);
      around(n, m.u + Math.cos(a) * d * R, m.v + Math.sin(a) * d * R * 1.8, rad, (i, dx, dy) => {
        const q = (dx * dx + dy * dy) / (rad * rad);
        if (q < 1) mh[i] = Math.max(mh[i], Math.min(Math.sqrt(1 - q) * (0.5 + rad * 25), ((1 - q) * rad) / (9 * px))); // a dome, its foot antialiased
      });
    }
  }

  // Lichen: flat rosettes with a scalloped rim, in twos and threes, on the plate tops only.
  for (const l of scatter(60, 3, 0.9)) {
    if (l.a > 0.5) continue;
    const r = rng(Math.floor(l.b * 1e6));
    for (let k = 2 + Math.floor(l.b * 2); k > 0; k--) {
      const R = 0.008 + r() * 0.009;
      const ph = r() * 50;
      around(n, l.u + (r() - 0.5) * 0.05, l.v + (r() - 0.5) * 0.07, R * 1.3, (i, dx, dy) => {
        const ang = Math.atan2(dy, dx);
        const q = Math.hypot(dx, dy) / (R * (1 + 0.12 * Math.sin(5 * ang + ph) + 0.08 * Math.sin(8 * ang - ph)));
        const e = (1.5 * px) / R;
        lt[i] = Math.max(lt[i], (1 - smooth(1 - e, 1, q)) * (0.7 + 0.3 * smooth(0.5, 0.5 + e, q)));
      });
    }
  }

  const K = (NY * S) / NX; // turns a border's slope in the stretched space back into a real one
  const W = SPAN / NX; // a plate column, in metres
  const aa = 1.5 * px * SPAN; // the antialiasing ramp, in metres
  let sum = 0;
  // Written out, not left to each() and sat(): the engine will not inline into a body this long, and the calls cost half the time.
  for (let i = 0; i < n * n; i++) {
    const u = ((i % n) + 0.5) * px;
    const v = (Math.floor(i / n) + 0.5) * px;
    const big = tap(BIG, 48, 48, u, v);
    const wob = tap(WOB, 128, 128, u, v);
    // lean the columns and shear the rows, so no furrow runs ruled or level
    const X = (u + wu[i] + big * 0.016 + wob * 0.003) * NX;
    const Y = (v + wv[i] + big * 0.06) * NY;
    // nearest two plate centres, in a space where a plate is as wide as it is tall
    const jr = Math.floor(Y);
    const r0 = Y - jr < 0.5 ? jr - 2 : jr - 1;
    let d1 = 9;
    let d2 = 9;
    let p1 = 0;
    let x1 = 0;
    let y1 = 0;
    let x2 = 0;
    let y2 = 0;
    for (let r = r0; r < r0 + 4; r++) {
      const p = (r + PAD) * PC + PAD + Math.floor(X - 0.5 * (r & 1));
      for (let q = p - 1; q <= p + 1; q++) {
        const dx = X - ax[q];
        const dy = Y * S - ay[q];
        const d = dx * dx + dy * dy;
        if (d < d1) {
          d2 = d1;
          x2 = x1;
          y2 = y1;
          d1 = d;
          p1 = q;
          x1 = dx;
          y1 = dy;
        } else if (d < d2) {
          d2 = d;
          x2 = dx;
          y2 = dy;
        }
      }
    }
    const k1 = id[p1];
    // true distance to the border with the neighbouring plate, in metres
    const ex = x1 - x2;
    const ey = (y1 - y2) * K;
    const rf = rift[k1];
    const edge = ((d2 - d1) / (2 * Math.sqrt(ex * ex + ey * ey) + 1e-6)) * W - gap[k1] - Math.min(Math.abs(rf), Math.max(0, rf * x1 * 4));
    const ramp = Math.min(1, Math.max(0, edge / 0.016));
    const wall = ramp * (0.5 + ramp * (1.5 - ramp)); // a flat chamfer with its two creases eased
    const flat = Math.min(1, Math.max(0, (edge - 0.017) / aa)); // the plate's top
    const face = Math.min(1, Math.max(0, (edge - inset[k1] - wob * 0.006) / aa)); // its second layer

    // each plate: a crest with a facet either side, split and cracked here and there
    const cx = x1 - crest[k1];
    const ly = (y1 / (NY * S)) * SPAN; // metres up the plate
    const sx = Math.abs(x1 - split[k1] + wob * 0.04) * W;
    const groove = Math.min(1, Math.max(0, 1 - (sx - 0.002) / aa)) * Math.min(1, Math.max(0, (edge - 0.012) / 0.02));
    const t = (ly + x1 * slant[k1]) / len[k1] + off[k1];
    const ks = Math.floor(t);
    const ft = t - ks;
    const kb = ft < 0.5 ? ks : ks + 1;
    const kind = hash(25, k1, kb); // no break, a crack across one facet, or a crack right across with a step
    const reach = kind > 0.75 ? 1 : kind < 0.4 ? 0 : Math.min(1, Math.max(0, ((kind < 0.57 ? cx : -cx) * W) / aa + 0.5));
    const signed = (ft < 0.5 ? ft : ft - 1) * len[k1]; // metres past the nearest break
    const crack = Math.min(1, Math.max(0, 1 - (Math.abs(signed) - 0.0025) / aa)) * reach;
    const step = smooth(-1, 1, signed / (kind > 0.75 ? aa : len[k1] * 0.5));
    const level = mix(hash(26, k1, kb - 1), hash(26, k1, kb), step) * 0.14;
    const top = 0.86 + face * 0.1 - Math.abs(cx) * 0.6 - level - lift[k1] * 0.08 + big * 0.04;
    const fibre = tap(GRAIN, 72, 9, X / NX, Y / NY);
    const nick = Math.min(1, Math.max(0, (fibre - 0.66) / 0.06)) * flat;
    // Fine threads follow the bent grain. A pale lip of exposed wood catches light at a snapped end.
    const strand = tap(STRANDS, 168, 23, X / NX + fibre * 0.006, Y / NY) * wall;
    const lip = sat(1 - Math.abs(signed + 0.003 + aa) / aa) * reach * flat;
    let hh = 0.04 + (top - 0.04) * wall - Math.max(crack * 0.22, groove * 0.3) * wall - nick * 0.1;
    hh += strand * 0.053 + lip * 0.028;
    let tt = 0.3 + (0.1 + 0.2 * shade[k1] + face * 0.04 + ly * 0.2 + (fibre - 0.5) * 0.05) * ramp * (2 - ramp);
    tt += big * 0.06 - Math.max(crack, groove) * 0.12 * wall - nick * 0.07;
    tt += strand * 0.15 + lip * 0.13;
    let tn = 0;
    if (lt[i] > 0) {
      const lich = Math.min(1, lt[i] * 1.5) * flat;
      hh += lich * 0.05;
      tt += (0.36 + lt[i] * 0.28 - tt) * lich;
      tn = lich;
    }
    if (mp[i] > 0 || mh[i] > 0) {
      const buds = noise(11, u, v, 96);
      const lump = noise(10, u, v, 32) + buds * 0.3;
      const body = sat((mp[i] - 0.3 + lump * 0.25) / 0.08); // the patch ends bluntly, not in a point
      const lush = mp[i] * 0.024 + 0.003 + lump * 0.005 - edge; // metres inside the moss's own edge
      const moss = Math.max(sat(lush / aa) * body, sat(mh[i] * 3));
      const pad = sat(sat(lush / 0.02) * 0.4 + mh[i] * 0.5 + lump * 0.14);
      const bed = Math.max(hh, 0.42);
      hh = mix(hh, bed + (1 - bed) * pad, moss);
      tt = mix(tt, 0.48 + pad * 0.26 + buds * 0.14, moss);
      tn = Math.max(tn, moss);
    }
    if (km[i] > 0) {
      hh = mix(hh, kh[i], km[i]);
      tt = mix(tt, kt[i], km[i]);
      tn *= 1 - km[i];
    }
    h[i] = Math.min(1, Math.max(0, hh));
    tone[i] = tt;
    tint[i] = tn;
    sum += tt;
  }
  // the palette is the game's: hold the mean tone at one half exactly
  const shift = 0.5 - sum / (n * n);
  for (let i = 0; i < n * n; i++) tone[i] = sat(tone[i] + shift);
}

const bark: Surface = { name: 'bark', span: SPAN, depth: 0.05, base: 0x6b4a36, accent: 0x8ac884, blend: 'mul', paint };
export default bark;

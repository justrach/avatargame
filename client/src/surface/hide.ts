import { type Field, type Surface, around, hash, mix, noise, sat, scatter, smooth, wrapDelta } from './kit.ts';

// The skin of the Gloam: ragged plates of charred leather, each lying over the
// one below it like a slipped scale. v points up and every plate hangs down:
// thick along its back, thin, frayed and torn along its hem. Here and there the
// light inside the creature shows through the crease under an edge.

const S = 0.9; // metres across the tile; the plates are laid out and painted in metres
const NX = 7; // plates across: 13 cm apart
const NY = 10; // staggered rows of them (even, so the stagger tiles): 9 cm apart
const K = NX * NY;
const TOP = 0.3; // how far a plate runs up from its centre, out of sight under the rows above
const TILT = 2.4; // height a plate gains per metre down its length: this is what lays it over the one below
const REACH = 0.022; // how far the shade under an overhanging edge runs out from it
const BEV = 0.005; // width of the cut edge of a plate
const FOOT = 0.26; // how far the crease at the foot of an edge sinks into the plate it lies on
const DARK = 0.2; // tone in a crease

/** A wrapped m by m table (m a power of two), read at u, v: cheap smooth noise for the inner loops. */
const table = (m: number, fn: (u: number, v: number) => number) => Float32Array.from({ length: m * m }, (_, k) => fn((k % m) / m, Math.floor(k / m) / m));
function tap(t: Float32Array, m: number, u: number, v: number): number {
  const x = u * m;
  const y = v * m;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const xa = x0 & (m - 1);
  const xb = (xa + 1) & (m - 1);
  const ya = (y0 & (m - 1)) * m;
  const yb = ((y0 + 1) & (m - 1)) * m;
  const top = t[ya + xa] + (t[ya + xb] - t[ya + xa]) * (x - x0);
  return top + (t[yb + xa] + (t[yb + xb] - t[yb + xa]) * (x - x0) - top) * (y - y0);
}
const FRAY = table(128, (u, v) => 0.5 + 0.38 * noise(9, u, v, 22) + 0.1 * noise(10, u, v, 60)); // ragged edges: 4 cm waves, a little toothed
const DASH = table(64, (u, v) => noise(6, u, v, 14)); // breaks the seams of light into runs
const GRAIN = table(256, (u, v) => hash(8, Math.round(u * 256), Math.round(v * 256))); // 3.5 mm pebbling

// One plate per grid cell. E holds six edges each, as a unit normal x, y and the
// distance out from the centre: three lower edges that fray, two sides, the top.
// NT holds one tear for each lower edge: where along it, how deep, and 1 / half its width.
const [cx, cy, lift, shade, wear, back, kc, ks, ko, half, curl, glow, low, qx, qy, qc] = Array.from({ length: 16 }, () => new Float32Array(K));
const E = new Float32Array(K * 18);
const NT = new Float32Array(K * 9);
for (let k = 0; k < K; k++) {
  const i = k % NX;
  const j = Math.floor(k / NX);
  const R = (m: number) => hash(100 + m, i, j);
  cx[k] = ((i + 0.5 + 0.5 * (j & 1) + (R(0) - 0.5) * 0.5) * S) / NX;
  cy[k] = ((j + 0.5 + (R(1) - 0.5) * 0.8) * S) / NY;
  const mood = noise(5, cx[k] / S, cy[k] / S, 3); // slow drift: 30 cm patches of paler, more worn hide
  const big = R(2) < 0.16 ? 1 : 0;
  const a = (half[k] = 0.066 + 0.022 * R(3) + 0.012 * big);
  const e = 0.04 + 0.035 * R(4) ** 1.5 + 0.02 * big; // how far it hangs below its centre
  const rot = (R(5) - 0.5) * 0.5;
  lift[k] = 0.12 * R(6) + 0.05 * big + 0.03 * mood;
  const edge = (m: number, ang: number, c: number) => E.set([Math.cos(ang + rot), Math.sin(ang + rot), c], k * 18 + m * 3);
  // the hem: a flat bottom from -a q0 to a q2, and an edge slanting up from each end of it
  const [a0, a2, q0, q2] = [0.55 + 0.5 * R(7), 0.55 + 0.5 * R(8), 0.05 + 0.7 * R(9), 0.05 + 0.7 * R(10)];
  edge(0, -Math.PI / 2 - a0, a * q0 * Math.sin(a0) + e * Math.cos(a0));
  edge(1, -Math.PI / 2, e);
  edge(2, -Math.PI / 2 + a2, a * q2 * Math.sin(a2) + e * Math.cos(a2));
  edge(3, Math.PI + (R(11) - 0.5) * 0.25, a);
  edge(4, (R(12) - 0.5) * 0.25, a);
  E.set([0, 1, TOP], k * 18 + 15);
  const l0 = (a * (1 - q0)) / Math.cos(a0);
  const l2 = (a * (1 - q2)) / Math.cos(a2);
  const tears = [
    [e * Math.sin(a0) - a * q0 * Math.cos(a0) - l0 * (0.2 + 0.6 * R(20)), l0],
    [mix(-a * q0, a * q2, 0.2 + 0.6 * R(21)), a * (q0 + q2)],
    [a * q2 * Math.cos(a2) - e * Math.sin(a2) + l2 * (0.2 + 0.6 * R(22)), l2],
  ];
  tears.forEach(([at, len], m) => {
    if (len > 0.03 && R(24 + m) < 0.36) NT.set([at, 0.008 + 0.016 * R(28 + m), 1 / (0.005 + 0.005 * R(32 + m))], k * 9 + m * 3);
  });
  shade[k] = R(40) - 0.5 + 0.35 * mood + (R(41) < 0.12 ? 0.5 : 0); // one in eight is ashen
  wear[k] = sat(R(42) * 1.3 - 0.3 + 0.3 * mood);
  back[k] = R(43) < 0.8 ? 0.017 + 0.016 * R(44) : 9; // how far up from the hem its thick back begins
  kc[k] = Math.cos(rot);
  ks[k] = Math.sin(rot);
  ko[k] = (R(45) - 0.5) * a * 0.6; // where the keel runs down it
  curl[k] = R(46);
  // half the backs have cracked across, a little askew
  const ca = rot + (R(47) - 0.5) * 1.1;
  qx[k] = -Math.sin(ca);
  qy[k] = Math.cos(ca);
  qc[k] = R(48) < 0.55 ? mix(back[k] - e + 0.012, 0.02, R(49)) : 9;
  low[k] = e + 0.2 * a + REACH + 0.006;
}
// a few plates, spread evenly, let light out from under their edges; now and then the next plate along does too
for (const s of scatter(77, 3, 0.8).slice(0, 6)) {
  let best = 0;
  let bd = 9;
  for (let k = 0; k < K; k++) {
    const d = Math.hypot(wrapDelta(s.u, cx[k] / S), wrapDelta(s.v, cy[k] / S));
    if (d < bd) [bd, best] = [d, k];
  }
  glow[best] = 1 + 0.16 * s.a;
  if (s.b < 0.3) glow[best - (best % NX) + ((best + 1) % NX)] = 0.96 + 0.4 * s.b;
}

function paint(f: Field) {
  const n = f.size;
  const t = S / n; // one texel, in metres
  const aa = 1.5 * t;
  const { h, tone, tint } = f;
  const wrap = (i: number) => (i < 0 ? i + n : i >= n ? i - n : i);

  // The distance inside plate k's outline at px, py from its centre (u, v is the same place on the
  // tile). Leaves the distance to the hem in `lo`, to the other edges in `side`, the fray noise in `wob`.
  let [lo, side, wob] = [0, 0, 0];
  const dist = (k: number, px: number, py: number, u: number, v: number): number => {
    const o = k * 18;
    const s3 = E[o + 11] - E[o + 9] * px - E[o + 10] * py;
    const s4 = E[o + 14] - E[o + 12] * px - E[o + 13] * py;
    side = s3 < s4 ? s3 : s4;
    if (TOP - py < side) side = TOP - py;
    lo = 9;
    for (let j = 0; j < 9; j += 3) {
      const nx = E[o + j];
      const ny = E[o + j + 1];
      const bite = 1 - Math.abs(nx * py - ny * px - NT[k * 9 + j]) * NT[k * 9 + j + 2]; // a tear is a notch cut straight into its edge
      const q = E[o + j + 2] - nx * px - ny * py - (bite > 0 ? bite * NT[k * 9 + j + 1] : 0);
      if (q < lo) lo = q;
    }
    wob = 0.5;
    if (lo < 0.04 || side < 0.02) {
      wob = tap(FRAY, 128, u, v);
      // the hem wavers, and splits where the noise crosses either of two levels: narrow tears that taper to a point
      lo -= 0.012 * wob + 0.014 * Math.max(0, 1 - Math.abs(wob - 0.76) * 9, 1 - Math.abs(wob - 0.2) * 9);
      side -= 0.004 * wob;
    }
    return lo < side ? lo : side;
  };
  // The texel columns of the row py above plate k's centre that lie on the plate or within REACH of
  // it, xa to xb, and those well inside it, ia to ib: all that matters for a plate lying under another.
  let [xa, xb, ia, ib] = [0, 0, 0, 0];
  const cols = (k: number, py: number) => {
    let a = -9;
    let b = 9;
    let c = -9;
    let d = 9;
    for (let o = k * 18; o < k * 18 + 15; o += 3) {
      const q = E[o + 2] - E[o + 1] * py;
      if (E[o] > 0.001) {
        b = Math.min(b, (q + REACH + 0.006) / E[o]);
        d = Math.min(d, (q - 0.01) / E[o]);
      } else if (E[o] < -0.001) {
        a = Math.max(a, (q + REACH + 0.006) / E[o]);
        c = Math.max(c, (q - 0.01) / E[o]);
      } else if (q < 0.01) d = b = -9;
    }
    xa = Math.ceil((cx[k] + a) / t - 0.5);
    xb = Math.floor((cx[k] + b) / t - 0.5);
    ia = Math.ceil((cx[k] + c) / t - 0.5);
    ib = Math.floor((cx[k] + d) / t - 0.5);
  };

  // Lay the plates, the top rows first so that little is laid twice. Each texel keeps the plate
  // lying uppermost on it, with what `dist` found there, and the height of the one beneath. Which
  // of two plates is on top never changes across their overlap, because both tilt alike.
  const [p1, p2, dl, ds, dw] = Array.from({ length: 5 }, () => new Float32Array(n * n));
  p1.fill(-9);
  p2.fill(-9);
  const id1 = new Int16Array(n * n).fill(-1);
  // texels just outside an edge, where the plate may overhang whatever ends up on top: texel, distance, height, plate
  const nearI = new Int32Array(n * n);
  const nearK = new Int16Array(n * n);
  const [nearD, nearP] = [new Float32Array(n * n), new Float32Array(n * n)];
  let m = 0;
  /** Lay plate k on the rows whose centres lie between `from` and `to` metres above its own, giving up once two rows running are wholly buried. */
  const lay = (k: number, from: number, to: number) => {
    let buried = 0;
    for (let iy = Math.floor((cy[k] + from) / t - 0.5) + 1; iy <= Math.floor((cy[k] + to) / t - 0.5) && buried < 2; iy++) {
      const py = (iy + 0.5) * t - cy[k];
      const prio = lift[k] - TILT * py;
      const row = wrap(iy) * n;
      cols(k, py);
      buried = py > 0.02 && xa <= xb ? buried + 1 : 0;
      for (let ix = xa; ix <= xb; ix++) {
        const i = row + wrap(ix);
        if (prio < p2[i]) continue;
        buried = 0;
        if (prio < p1[i]) {
          if (ix >= ia && ix <= ib) p2[i] = prio;
          continue;
        }
        const d = dist(k, (ix + 0.5) * t - cx[k], py, (ix + 0.5) / n, (iy + 0.5) / n);
        if (d > 0) {
          p2[i] = p1[i];
          p1[i] = prio;
          id1[i] = k;
          dl[i] = lo;
          ds[i] = side;
          dw[i] = wob;
        } else if (d > -REACH && m < nearI.length) {
          nearI[m] = i;
          nearD[m] = -d;
          nearP[m] = prio;
          nearK[m++] = k;
        }
      }
    }
  };
  // The rows laid first have nothing over them yet, though the last rows will bury their tops from
  // the far side of the wrap: so those tops wait until the end.
  const first = K - 3 * NX;
  for (let k = K - 1; k >= 0; k--) lay(k, -low[k], k < first ? TOP : 0.1);
  for (let k = K - 1; k >= first; k--) lay(k, 0.1, TOP);
  // Now that the top plate is known everywhere: how far each texel is from the nearest edge that
  // overhangs it, and whose edge that is.
  const cr = new Float32Array(n * n).fill(REACH);
  const over = new Int16Array(n * n).fill(-1);
  for (let j = 0; j < m; j++) {
    const i = nearI[j];
    if (nearD[j] >= cr[i] || nearP[j] <= p1[i]) continue;
    cr[i] = nearD[j];
    over[i] = nearK[j];
  }

  // pits: burnt-out pores, some in pairs
  const pit = new Float32Array(n * n);
  for (const s of scatter(31, 7, 0.9)) {
    if (s.a > 0.7) continue;
    for (let j = s.b < 0.3 ? 2 : 1; j > 0; j--) {
      const r = 0.0035 + 0.003 * hash(32, j, Math.floor(s.b * 1e4));
      around(n, s.u + (j - 1) * 0.014, s.v + (j - 1) * 0.006, (r + aa) / S, (i, dx, dy) => {
        pit[i] = Math.max(pit[i], smooth(r + aa / 2, r - aa / 2, Math.hypot(dx, dy) * S));
      });
    }
  }
  // scars: three old slashes, each a curved gouge tapering to a point at both ends. Kept as the distance to its edge.
  const scar = new Float32Array(n * n).fill(1);
  for (const s of scatter(41, 2, 0.8).slice(0, 3)) {
    const ang = (0.5 + s.a * 0.9) * (s.b < 0.5 ? 1 : -1);
    const len = 0.18 + 0.1 * s.b;
    const ex = Math.sin(ang);
    const ey = Math.cos(ang);
    around(n, s.u, s.v, (len / 2 + 0.014) / S, (i, dx, dy) => {
      const al = ((dx * ex + dy * ey) * S * 2) / len; // -1 to 1 along it
      if (Math.abs(al) >= 1) return;
      const d = Math.abs((dx * ey - dy * ex) * S + 0.012 * al * al) - 0.011 * Math.sqrt(1 - al * al);
      if (d < scar[i]) scar[i] = d;
    });
  }

  let sum = 0;
  // Written out, with the clamps in line: the engine will not inline helpers into a body this long.
  for (let i = 0; i < n * n; i++) {
    const u = ((i % n) + 0.5) / n;
    const v = (Math.floor(i / n) + 0.5) / n;
    const k = id1[i];
    const ov = over[i]; // the plate whose edge hangs over this texel
    const cd = cr[i]; // and how far off that edge is
    const groove = ov < 0 ? 0 : 1 - smooth(0.001, 0.011 + 0.005 * curl[ov], cd);
    let z = 0.04;
    let c = DARK;
    let d = 0;
    let ash = 0;
    if (k >= 0) {
      let px = u * S - cx[k];
      let py = v * S - cy[k];
      px -= S * Math.round(px / S);
      py -= S * Math.round(py / S);
      const lo = dl[i];
      const side = ds[i];
      d = lo < side ? lo : side;
      const g = tap(GRAIN, 256, u, v) - 0.5;
      // the thick back of the plate, standing up from the thin skirt round it, with a keel down it
      const bd = Math.min(lo - back[k] - 0.01 * dw[i], side - 0.011);
      const bk = Math.min(1, Math.max(0, bd / 0.003));
      const kx = px * kc[k] + py * ks[k] - ko[k];
      const keel = Math.max(0, 1 - Math.abs(kx) / half[k]);
      const lip = lo < 0.018 ? curl[k] * smooth(0.018, 0.006, lo) : 0;
      // where the back has cracked across, the two shards sit a little apart
      const cz = qx[k] * px + qy[k] * py - qc[k];
      const shard = Math.min(0.5, Math.max(-0.5, cz / aa));
      let top = 0.4 + p1[i] + (bk * (0.12 + 0.1 * keel + 0.06 * shard) + lip * 0.07 + g * 0.03) * (1 - groove);
      // Paint: every plate its own shade, the skirt paler than the back, and the back lighter on the
      // side of its keel that faces the sun, so that the plates hold at noon too.
      let tp = 0.53 + shade[k] * 0.28 + g * 0.03 - Math.min(0.08, lo) + 0.05 * (1 - bk);
      tp += bk * (0.01 - 0.08 * Math.min(0.5, Math.max(-0.5, kx / aa)) + 0.07 * shard + 0.05 * Math.min(1, Math.max(0, 1.4 - bd / 0.005)));
      tp -= 0.1 * (1 - bk) * Math.min(1, Math.max(0, 1 + bd / 0.006));
      // the worn rim: a crisp pale band along the cut edge, broad on the hem and narrow up the sides, ragged on its inner side
      const rw = (0.003 + 0.007 * wear[k]) * (lo < side ? 1 : 0.5) + 0.006 * (dw[i] - 0.5);
      const rim = Math.min(1, Math.max(0, (2 * d) / BEV - 1), Math.max(0, (BEV + rw - d) / aa + 0.5));
      tp += rim * (0.12 + 0.12 * wear[k]);
      ash = rim * (0.02 + 0.035 * wear[k]) + (shade[k] > 0.5 ? 0.02 : 0);
      const hole = Math.max(pit[i] * Math.min(1, Math.max(0, (d - 0.007) / 0.004)), bk * Math.min(1, 1 - (Math.abs(cz) - 0.0012) / aa));
      top -= hole * 0.18;
      tp -= hole * 0.16;
      // a scar: the gouge still dark, between two pale lips of healed hide
      const sc = scar[i];
      if (sc < aa) {
        const lips = smooth(aa / 2, -aa / 2, sc);
        const cut = smooth(-0.006 + aa / 2, -0.006 - aa / 2, sc);
        top += lips * 0.07 - cut * 0.3;
        tp += lips * 0.24 - cut * 0.5;
        ash = Math.max(ash, (lips - cut) * 0.09);
      }
      // its own cut edge, falling to the crease on the plate beneath
      const e = Math.min(1, d / BEV);
      const foot = Math.max(0, 0.4 + p2[i] - FOOT);
      z = foot + (top - foot) * e * (2 - e);
      c = DARK + (Math.min(tp, 0.84) - DARK) * Math.min(1, d / (BEV * 0.7));
      ash *= e * (1 - groove);
    }
    z -= groove * FOOT;
    c += (DARK - c) * Math.max(groove, 0.55 * (1 - cd / REACH) ** 1.5);
    // The seam of light: a hairline in the crease at the foot of a glowing plate's edge, on in runs
    // and off between them, with a little of it spilling onto the hide either side.
    const mine = k < 0 ? 0 : glow[k];
    const theirs = ov < 0 ? 0 : glow[ov];
    let seam = 0;
    let spill = 0;
    if (theirs > 0 || (mine > 0 && d < 0.01)) {
      const dash = tap(DASH, 64, u, v) * 0.6;
      const a = mine > 0 ? smooth(0.45, 0.6, dash + mine * 0.5) : 0;
      const b = theirs > 0 ? smooth(0.45, 0.6, dash + theirs * 0.5) : 0;
      seam = Math.max(a * (1 - smooth(0, aa * 0.7, d)), b * (1 - smooth(0.0035 - aa / 2, 0.0035 + aa / 2, cd)));
      spill = Math.max(a * sat(1 - d / 0.01), b * (1 - cd / REACH) ** 3);
    }
    h[i] = z < 0 ? 0 : z > 1 ? 1 : z;
    tone[i] = c + (0.92 - c) * seam;
    tint[i] = seam + (1 - seam) * Math.max(spill * 0.3, ash);
    sum += tone[i];
  }
  // the palette is the game's: hold the mean tone at one half
  const shift = 0.5 - sum / (n * n);
  for (let i = 0; i < n * n; i++) tone[i] = sat(tone[i] + shift);
}

const hide: Surface = { name: 'hide', span: S, depth: 0.03, base: 0x2c2249, accent: 0xf2a2e4, blend: 'mix', cavity: 0.35, paint };
export default hide;

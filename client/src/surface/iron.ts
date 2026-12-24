// Blacksmith's iron for lantern frames, lamp heads and beacon fittings: a plate
// dressed all over with overlapping hammer prints 2 to 6 cm across, a forged
// strap riveted to it every 10 cm, file marks, pits, and rust blooming out of
// the pits and from under the strap. u runs along the strap and v points up, so
// the rust runs down the picture.
import { type Field, type Surface, around, cell, cells, clamp, hash, mix, noise, pnoise, sat, scatter, smooth, wrapDelta } from './kit.ts';

const CM = 50; // everything below is in centimetres; one repeat is 50 of them
const DEPTH = 1.3; // relief as modelled: the plate's prints fill the lowest 0.6 cm, the strap lies on them and the rivet crowns top it
const FLOOR = 0.36; // how far below nought the deepest print goes
const YS = 30.5; // the strap's middle
const HW = 2.3; // and half its width
const LIFT = 0.5; // level of the strap's face
const BEVEL = 0.4; // width of its rounded edge
const RIVET = 1.2; // radius of a rivet head

// A hammer blow leaves the print of the hammer's face: a flat floor, never quite level, inside a
// steep wall where the edge of the face bit in. The plate is the lowest print at each point, so
// every blow is cut into by its neighbours, and where two floors meet there is a sharp ridge.
const WALL = 1.5; // slope of the wall
interface Blow { x: number; y: number; c: number; ax: number; ay: number; r: number; k: number; cs: number; sn: number; e: number; sq: boolean; shade: number; film: number }
function blow(x: number, y: number, c: number, tilt: number, dir: number, r: number, turn: number, e: number, sq: boolean, shade: number, film = 0): Blow {
  return { x, y, c, ax: Math.cos(dir) * tilt, ay: Math.sin(dir) * tilt, r, k: 0.045 / r, cs: Math.cos(turn), sn: Math.sin(turn), e, sq, shade, film };
}
// Where rust has taken hold out on the plate, and how big each sore is.
const SORES = scatter(41, 3, 0.9).slice(0, 7).map((s, k) => ({ x: s.u * CM, y: s.v * CM, big: [1.35, 0.6, 0.95, 0.45, 1.1, 0.65, 0.8][k] }));
/** `count` squared blows spread over the plate, r0 to r1 across, each floor dropping d0 to d1 from its middle to its low edge. */
const strike = (seed: number, count: number, r0: number, r1: number, d0: number, d1: number) =>
  scatter(seed, count, 1).map((s, i) => {
    const R = (q: number) => hash(seed + 1 + q, i, 0);
    const r = mix(r0, r1, s.a);
    // prints beside a sore have a brown film of rust over them
    const near = SORES.some((o) => Math.hypot(wrapDelta(o.x / CM, s.u), wrapDelta(o.y / CM, s.v)) * CM < 2 + 4 * o.big);
    return blow(s.u * CM, s.v * CM, 0.12 * R(0), mix(d0, d1, R(1)) / r, R(2) * 6.283, r, R(4) * 3.14, 1 + 0.4 * R(5), R(6) < 0.6, (s.b - 0.5) * 0.16 + 0.1 * noise(seed + 9, s.u, s.v, 3), near && R(7) < 0.55 ? 0.1 + 0.14 * R(8) : 0);
  });
// broad blows to flatten the plate, then twice as many small ones to dress it
const PLATE = [...strike(7, 8, 2.8, 3.8, 0.1, 0.32), ...strike(107, 12, 1.4, 2.5, 0.12, 0.42)];
// The strap was drawn out lengthways, so its blows are long across it and follow one another along it.
const STRAP = Array.from({ length: 13 }, (_, i) => {
  const R = (q: number) => hash(90 + q, i, 0);
  return blow(((i + 0.2 + 0.6 * R(0)) / 13) * CM, YS + (R(1) - 0.5) * 2, 0.06 * R(2), 0.04 + 0.08 * R(3), (R(4) < 0.5 ? 0 : 3.14) + (R(5) - 0.5) * 0.9, 1.7 + 0.9 * R(6), (R(7) - 0.5) * 0.6, 0.4, true, (R(8) - 0.5) * 0.14);
});
const RIVETS = [0, 1, 2, 3, 4].map((i) => ({ x: (i + 0.5 + (hash(95, i, 0) - 0.5) * 0.12) * 10, y: YS + (hash(96, i, 0) - 0.5) * 0.5, turn: hash(97, i, 0) * 6.283 }));

let X = 0;
let Y = 0;
/** How far out from the middle of a print a point lies; the floor ends at b.r. A square-faced hammer measures by fourth powers. */
function out(b: Blow, dx: number, dy: number): number {
  X = dx * b.cs + dy * b.sn;
  Y = (dy * b.cs - dx * b.sn) * b.e;
  return b.sq ? Math.sqrt(Math.sqrt(X * X * X * X + Y * Y * Y * Y)) : Math.sqrt(X * X + Y * Y);
}

/** Strike the blows into a fresh sheet lying at `top`, looking no further than `far` from each. For each texel: the lowest print, the next lowest, and whose they are. */
function forge(n: number, blows: Blow[], top: number, far: number) {
  const z = new Float32Array(n * n).fill(top);
  const z2 = new Float32Array(n * n).fill(9);
  const who = new Int16Array(n * n).fill(-1);
  const next = new Int16Array(n * n).fill(-1);
  blows.forEach((b, id) => {
    // a square print reaches a fifth further at its corners; past that, 0.7 cm of wall is as tall as any wall gets
    const reach = Math.min(far, ((b.sq ? 1.19 : 1) * b.r) / Math.min(1, b.e) + 0.7);
    around(n, b.x / CM, b.y / CM, reach / CM, (i, du, dv) => {
      const dx = du * CM;
      const dy = dv * CM;
      const d2 = dx * dx + dy * dy;
      let fz = b.c + b.ax * dx + b.ay * dy + b.k * d2;
      // most of what a blow covers is already lower than its floor, let alone its wall
      if (fz >= z2[i] || d2 > reach * reach) return;
      const o = out(b, dx, dy) - b.r;
      if (o > 0) fz += WALL * o;
      if (fz < z[i]) {
        z2[i] = z[i];
        next[i] = who[i];
        z[i] = fz;
        who[i] = id;
      } else if (fz < z2[i]) {
        z2[i] = fz;
        next[i] = id;
      }
    });
  });
  return { z, z2, who, next };
}
type Forged = ReturnType<typeof forge>;

const G = new Float64Array(5);
/** The slope of one print at x, y, into G; after it the slope its floor would have there if it had no wall, and how far up the wall the point is. */
function slope(b: Blow, x: number, y: number) {
  let dx = x - b.x;
  let dy = y - b.y;
  if (dx > CM / 2) dx -= CM;
  else if (dx < -CM / 2) dx += CM;
  if (dy > CM / 2) dy -= CM;
  else if (dy < -CM / 2) dy += CM;
  const rho = out(b, dx, dy);
  let qx = 0;
  let qy = 0;
  if (rho > b.r) {
    qx = (WALL * (b.sq ? X * X * X : X)) / (b.sq ? rho * rho * rho : rho);
    qy = (WALL * b.e * (b.sq ? Y * Y * Y : Y)) / (b.sq ? rho * rho * rho : rho);
  }
  G[4] = rho - b.r;
  G[2] = b.ax + 2 * b.k * dx;
  G[3] = b.ay + 2 * b.k * dy;
  G[0] = G[2] + qx * b.cs - qy * b.sn;
  G[1] = G[3] + qx * b.sn + qy * b.cs;
}

function paint(f: Field) {
  const n = f.size;
  const px = CM / n;
  const aa = 0.75 * px;
  const { h, tone, tint } = f;
  const plate = forge(n, PLATE, 0.25, 9);
  const strap = forge(n, STRAP, 0.2, HW + 3);

  // Signed distances in centimetres, negative inside, to the nearest rust, pit and scratch.
  const rust = new Float32Array(n * n).fill(9);
  const pit = new Float32Array(n * n).fill(9);
  const file = new Float32Array(n * n).fill(9);
  /** Keep in `buf` the least distance to a round-ended stroke from a to b of radius r. A dot when a is b. */
  const stroke = (buf: Float32Array, ax: number, ay: number, bx: number, by: number, r: number) => {
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey);
    // rust spreads past its strokes into the low prints beside them, so it needs the distance further out
    around(n, (ax + bx) / 2 / CM, (ay + by) / 2 / CM, (len / 2 + r + (buf === rust ? 1.4 : 0.5)) / CM, (i, dx, dy) => {
      const qx = dx * CM + ex / 2;
      const qy = dy * CM + ey / 2;
      const q = sat((qx * ex + qy * ey) / (len * len || 1));
      const d = Math.sqrt((qx - ex * q) ** 2 + (qy - ey * q) ** 2) - r;
      if (d < buf[i]) buf[i] = d;
    });
  };
  const dot = (buf: Float32Array, x: number, y: number, r: number) => stroke(buf, x, y, x, y, r);

  // The strap's edges, a little out of true, one value per column.
  const lo = new Float32Array(n);
  const hi = new Float32Array(n);
  for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n;
    lo[x] = YS - HW + 0.12 * pnoise(21, u * 5, 0.5, 5) + 0.05 * pnoise(22, u * 17, 0.5, 17);
    hi[x] = YS + HW + 0.12 * pnoise(23, u * 6, 0.5, 6) + 0.05 * pnoise(24, u * 19, 0.5, 19);
  }

  // Rivet heads: how far out from the middle (1 at the rim) and how they face the light.
  const rivR = new Float32Array(n * n).fill(9);
  const rivL = new Float32Array(n * n);
  for (const r of RIVETS)
    around(n, r.x / CM, r.y / CM, (RIVET * 1.5) / CM, (i, du, dv) => {
      const dx = du * CM;
      const dy = dv * CM;
      // a hand-set head is never quite round
      rivR[i] = Math.hypot(dx, dy) / (RIVET * (1 + 0.05 * Math.cos(3 * Math.atan2(dy, dx) + r.turn)));
      rivL[i] = (dy - dx) / (RIVET * 1.414);
    });

  /** A tongue of rust running down from under the strap, narrowing as it goes. */
  const streak = (x: number, len: number) => {
    for (let q = 0; q < 1; q += 0.3 / len) dot(rust, x + 0.25 * Math.sin(5 * q + x), YS - HW - q * len, 0.25 + (0.2 + 0.07 * len) * (1 - q));
  };
  // Rust starts in pitted patches out on the plate...
  SORES.forEach(({ x, y, big }, k) => {
    const R = (q: number) => hash(410 + k, q, 0);
    dot(rust, x, y, 1.9 * big);
    for (let j = 0; j < 12; j++) {
      const a = R(j) * 6.283;
      const d = (1.2 + 2.4 * R(20 + j)) * big;
      dot(rust, x + Math.cos(a) * d * 1.25, y + Math.sin(a) * d * 0.85, (0.5 + 1.0 * R(40 + j)) * big);
    }
    for (let j = 0; j < 8 + 22 * big; j++) {
      const a = R(60 + j) * 6.283;
      const d = Math.sqrt(R(100 + j)) * 3.6 * big;
      dot(pit, x + Math.cos(a) * d, y + Math.sin(a) * d, 0.13 + 0.17 * R(140 + j) ** 2);
    }
  });
  // ...and creeps out from under the strap in a ragged fringe, with a tongue or two running down from it.
  for (let k = 0; k < 3; k++) {
    const R = (q: number) => hash(430 + k, q, 0);
    const x0 = (k + 0.2 + 0.5 * R(0)) * (CM / 3);
    const len = 6 + 6 * R(1);
    for (let j = 0, x = x0; x < x0 + len; j++, x += 0.35 + 0.5 * R(10 + j)) {
      const r = (0.4 + 0.9 * R(50 + j) ** 2) * sat(Math.min(x - x0, x0 + len - x) / 1.5 + 0.4);
      dot(rust, x, YS - HW - r * 0.6, r);
    }
    streak(x0 + len * (0.15 + 0.7 * R(2)), 1.5 + 4.5 * R(3) ** 2);
  }
  // two of the rivets weep as well
  for (const k of [1, 3]) {
    const r = RIVETS[k];
    for (let j = 0; j < 7; j++) {
      const a = 3.4 + 2.6 * hash(440 + k, j, 0);
      dot(rust, r.x + Math.cos(a) * RIVET * 1.25, r.y + Math.sin(a) * RIVET * 1.25, 1.0 + 0.5 * hash(441 + k, j, 0));
    }
    streak(r.x + 0.4, 2 + 2.5 * hash(442, k, 0));
  }
  // File marks: short runs of parallel strokes, each run its own way. The last few spots get one long scratch instead.
  scatter(51, 4, 1).forEach((s, k) => {
    const R = (q: number) => hash(510 + k, q, 0);
    const a = (R(0) - 0.5) * 2.2 + (R(1) < 0.5 ? 0 : 1.57);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const gap = 0.36 + 0.2 * R(2);
    const m = k < 12 ? 4 + Math.floor(R(3) * 4) : 1;
    for (let j = 0; j < m; j++) {
      const len = k < 12 ? (1.4 + 2.6 * s.a) * (0.5 + 0.5 * R(10 + j)) : 4 + 4 * s.a;
      const off = (R(20 + j) - 0.5) * 1.2;
      const x = s.u * CM - sa * (j - m / 2) * gap + ca * off;
      const y = s.v * CM + ca * (j - m / 2) * gap + sa * off;
      stroke(file, x - (ca * len) / 2, y - (sa * len) / 2, x + (ca * len) / 2, y + (sa * len) / 2, 0);
    }
  });

  const facet = { z: 0, edge: 0, crease: 0, lit: 0, shade: 0, film: 0 };
  const read = (F: Forged, blows: Blow[], i: number, x: number, y: number) => {
    const a = blows[F.who[i]];
    const b = blows[F.next[i]];
    let ox = 0;
    let oy = 0;
    let up = 9;
    if (b) {
      slope(b, x, y);
      ox = G[0];
      oy = G[1];
      up = G[4] > 0 ? G[4] : 9;
    }
    G[0] = G[1] = G[2] = G[3] = 0;
    if (a) slope(a, x, y);
    ox -= G[0];
    oy -= G[1];
    facet.z = F.z[i];
    // a wall is too thin to paint: it is left to the light, and takes the paint of its floor
    facet.lit = G[2] - G[3];
    facet.crease = Math.sqrt(ox * ox + oy * oy);
    // the difference in height over the difference in slope is how far off the ridge between the two prints lies
    facet.edge = (F.z2[i] - F.z[i]) / Math.max(facet.crease, 0.02);
    // unless the other is a wall that would have to run on inside its own floor to get here: a blow that never cut this deep
    if (facet.edge > up) facet.edge = 9;
    // what belongs to a print changes hands across the ridge over one texel
    const mine = sat(0.5 + facet.edge / (2 * aa));
    facet.shade = mix(b ? b.shade : 0, a ? a.shade : 0, mine);
    facet.film = mix(b ? b.film : 0, a ? a.film : 0, mine);
  };
  const W = Math.max(0.18, 1.5 * aa); // half the width of the worn line along a ridge
  /** Paint for the facet just read: its own shade, the light it would catch from above left, and the rubbed ridge. */
  const look = () => {
    const wear = (1 - smooth(W - aa, W + aa, facet.edge)) * smooth(0.06, 0.3, facet.crease);
    const lit = facet.lit;
    // iron has a sheen: a floor that faces the light flashes pale, the rest stay dark
    return 0.44 + facet.shade + 0.22 * clamp(lit, -0.5, 0.5) + 0.22 * smooth(0.03, 0.13, lit) + 0.36 * wear;
  };

  const flake = cell();
  let sum = 0;
  f.each((i, u, v) => {
    const x = u * CM;
    const y = v * CM;
    const col = i % n;
    read(plate, PLATE, i, x, y);
    let z = facet.z;
    let t = look() - 0.03 + 0.15 * z;
    let low = -z;
    let film = facet.film;

    // the strap, bevelled, with a worn upper arris and grime under its lower edge
    const below = y - lo[col];
    const d = Math.min(below, hi[col] - y);
    if (d > -0.7) {
      t -= 0.12 * smooth(-0.7, 0, d) * (below < HW ? 1 : 0.3);
      const on = smooth(-aa, aa, d);
      if (on > 0) {
        read(strap, STRAP, i, x, y);
        const round = 1 - sat(d / BEVEL);
        const arris = (1 - smooth(BEVEL - aa, BEVEL + aa, d)) * (below < HW ? -0.1 : 0.2);
        z = mix(z, LIFT + facet.z - 0.22 * round * round, on);
        t = mix(t, look() + 0.1 + arris, on);
        low = mix(low, -0.55 - facet.z, on);
        film *= 1 - on;
      }
    }
    // rivets: a dome with a worn crown, lit from above left, in a dark ring where it meets the strap
    const rho = rivR[i];
    if (rho < 1.3) {
      const e = aa / RIVET;
      const on = smooth(1 + e, 1 - e, rho);
      const lit = rivL[i];
      const spot = smooth(0.34 + e, 0.34 - e, Math.sqrt((lit - 0.38) ** 2 + Math.max(0, rho * rho - lit * lit)));
      t -= 0.18 * (1 - on) * smooth(1.3, 1.1, rho);
      z = mix(z, LIFT + 0.16 + 0.4 * Math.max(0, 1 - rho * rho) ** 0.6, on);
      t = mix(t, 0.56 + 0.16 * clamp(lit * 1.6, -1, 1) + 0.24 * spot, on);
      low -= on;
      film *= 1 - on;
    }

    // a scratch is a bright cut with a dull burr either side
    if (file[i] < 0.5) {
      const scr = smooth(0.09 + aa, 0.09 - aa, file[i]);
      t += 0.3 * scr - 0.07 * smooth(0.26 + aa, 0.26 - aa, file[i]);
      z -= 0.015 * scr;
    }
    if (pit[i] < aa && rho > 1.1) {
      const hole = smooth(aa, -aa, pit[i]);
      t = mix(t, 0.2, hole);
      z -= 0.07 * hole;
    }

    // rust: it lies in the low prints and leaves the high ones bare, so its edge is hard and lobed
    tint[i] = film;
    let rd = rust[i] - 1.1 * low;
    if (rd < 0.8) {
      rd += 0.3 * noise(61, u, v, 14) + 0.12 * noise(62, u, v, 40);
      const bloom = smooth(aa, -aa, rd);
      const stain = smooth(0.28 + aa, 0.28 - aa, rd);
      t -= 0.07 * stain;
      tint[i] = Math.max(film, 0.3 * stain);
      if (bloom > 0) {
        // the bloom is a crust of flakes, each its own shade, with dark cracks between them
        cells(71, u, v, 36, 1, flake);
        const crack = smooth(0.14, 0.04, flake.d2 - flake.d1);
        tint[i] = Math.max(tint[i], bloom * (0.72 + 0.28 * smooth(0.5, 0.56, flake.id) - 0.2 * crack));
        t = mix(t, 0.4 + 0.4 * (t - 0.43) + 0.16 * (flake.id - 0.5) - 0.1 * crack, bloom);
        z += (0.03 - 0.03 * crack) * bloom;
      }
    }

    const g = noise(31, u, v, 128);
    h[i] = sat((z + 0.012 * g + FLOOR) / DEPTH);
    tone[i] = t + 0.018 * g;
    sum += tone[i];
  });
  // the game's palette expects a mean of one half
  const lift = 0.5 - sum / (n * n);
  for (let i = 0; i < n * n; i++) tone[i] = clamp(tone[i] + lift, 0.12, 0.88);
}

// The depth is a quarter more than was modelled, so that prints this shallow still catch the light on a colour this dark.
const iron: Surface = { name: 'iron', span: 0.5, depth: 0.016, base: 0x272a36, accent: 0x92451f, blend: 'mix', paint };
export default iron;

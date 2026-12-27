import { type Field, type Surface, around, hash, mix, mod, noise, rng, sat, scatter, smooth, wrapDelta } from './kit.ts';
import { spark } from './spark.ts';

// Coursed, hand-dressed stone for walls: u runs along the wall, v points up.
const S = 2.8; // metres across the tile; the wall is laid out and painted in metres
// course heights, bottom up: seven ordinary courses and one thin levelling course of small stones
const ROWS = [0.37, 0.33, 0.4, 0.21, 0.35, 0.39, 0.34, 0.41];
// a tall block starts in each of these courses and fills the one above as well
const TALL = [1, 5];
const EDGE = 0.3; // height at which a block leaves the mortar

interface Block { x0: number; x1: number; y0: number; y1: number }

/** Lay the courses with seeded dice, throwing again whenever a joint would sit right above another. */
function lay(seed: number): Block[] | null {
  const r = rng(seed);
  const clear = (x: number, cuts: number[]) => cuts.every((c) => Math.abs(wrapDelta(c / S, x / S)) * S > 0.11);
  const rows: number[][] = [];
  const out: Block[] = [];
  let y = -0.1; // so the tile's edge runs through a course, not along a joint
  let tall: number[] | null = null;
  for (let j = 0; j < ROWS.length; j++) {
    const y1 = y + ROWS[j];
    const thin = ROWS[j] < 0.25;
    const lo = thin ? 0.22 : 0.35;
    const hi = thin ? 0.46 : 0.9;
    const avoid = [...(rows[j - 1] ?? []), ...(j === ROWS.length - 1 ? rows[0] : [])];
    const held = tall; // the tall block begun in the course below
    let cuts: number[] = [];
    for (let go = 0; go < 400 && !cuts.length; go++) {
      let from = r() * S;
      let to = from + S;
      if (held) [to, from] = [held[0] + S, held[1]];
      else if (!clear(from, avoid)) continue;
      else if (TALL.includes(j)) {
        const w = 0.42 + r() * 0.14;
        if (!clear(from + w, avoid)) continue;
        tall = [from, from + w];
        from += w;
      }
      cuts = [from];
      for (let x = from; ; ) {
        const rest = to - x;
        if (rest <= hi && (rest < 2 * lo || r() < 0.5)) break;
        x += lo + r() * (hi - lo);
        if (to - x < lo || !clear(x, avoid)) {
          cuts = [];
          break;
        }
        cuts.push(x);
      }
      if (cuts.length) cuts.push(to);
    }
    if (!cuts.length) return null;
    for (let c = 0; c + 1 < cuts.length; c++) {
      const w = cuts[c + 1] - cuts[c];
      // now and then two thinner stones stand in for one block
      const ym = !thin && w > 0.4 && w < 0.75 && r() < 0.13 ? y + ROWS[j] * (0.42 + r() * 0.16) : y1;
      out.push({ x0: cuts[c], x1: cuts[c + 1], y0: y, y1: ym });
      if (ym < y1) out.push({ x0: cuts[c], x1: cuts[c + 1], y0: ym, y1 });
    }
    if (held) tall = null;
    else if (tall) out.push({ x0: tall[0], x1: tall[1], y0: y, y1: y1 + ROWS[j + 1] });
    rows.push(cuts);
    y = y1;
  }
  // slide the wall along until the tile's edge falls in the widest gap between upright joints
  const xs = out.map((b) => mod(b.x0, S)).sort((a, b) => a - b);
  const gaps = xs.map((x, i) => x - (i ? xs[i - 1] : xs[xs.length - 1] - S));
  const i = gaps.indexOf(Math.max(...gaps));
  const at = xs[i] - gaps[i] / 2;
  return out.map((b) => ({ ...b, x0: b.x0 - at, x1: b.x1 - at }));
}
const BLOCKS = (function first(seed: number): Block[] {
  return lay(seed) ?? first(seed + 1);
})(1);
const blockAt = (x: number, y: number) => BLOCKS.findIndex((b) => mod(y - b.y0, S) < b.y1 - b.y0 && mod(x - b.x0, S) < b.x1 - b.x0);

function paint(f: Field) {
  const n = f.size;
  const t = S / n; // one texel in metres
  const e = 0.75 * t; // half the ramp that antialiases an edge
  const { h, tone, tint } = f;
  const dent = new Float32Array(n * n); // tool marks, 0..1 deep
  // signed distances in metres, negative inside, to the nearest crack, moss and lichen
  const crack = new Float32Array(n * n).fill(1);
  const moss = new Float32Array(n * n).fill(1);
  const lichen = new Float32Array(n * n).fill(1);
  /** Keep in `buf` the least distance to a round-ended stroke from a to b of radius r. A dot when a is b. */
  const stroke = (buf: Float32Array, ax: number, ay: number, bx: number, by: number, r: number) => {
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey);
    around(n, (ax + bx) / 2 / S, (ay + by) / 2 / S, (len / 2 + r + 2 * t) / S, (i, dx, dy) => {
      const px = dx * S + ex / 2;
      const py = dy * S + ey / 2;
      const q = sat((px * ex + py * ey) / (len * len || 1));
      const d = Math.hypot(px - ex * q, py - ey * q) - r;
      if (d < buf[i]) buf[i] = d;
    });
  };
  h.fill(0.09);
  tone.fill(0.31);

  BLOCKS.forEach((b, k) => {
    const R = (j: number) => hash(911, k, j);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const hw = (b.x1 - b.x0) / 2;
    const hh = (b.y1 - b.y0) / 2;
    const bw = 0.024 + R(0) * 0.01; // width of the bevel
    const base = 0.5 + (R(2) - 0.5) * 0.17 + (R(3) < 0.22 ? (R(4) < 0.55 ? -0.09 : 0.07) : 0);
    const kind = R(5) < 0.4 || hh > 0.3 ? 0 : R(5) < 0.72 ? 1 : 2; // tooled in rows, struck into facets, or punched
    const top = 0.74 + R(1) * (kind === 2 ? 0.07 : 0.14);
    // a punched block keeps a smooth drafted margin round a raised, rougher panel
    const margin = kind === 2 ? bw + 0.026 + R(53) * 0.014 : 9;
    const edgy = (kind === 2 ? margin : bw) + 0.025; // further in than this the outline no longer matters

    // Edges as ax, ay, c, paint: ax*x + ay*y + c is the distance inside that edge. Each sits back
    // from its cell by half a joint, a little out of true, with a bevel of its own width: narrow
    // where it faces the sky, broad underneath. The paint is that light too, so it holds at noon.
    const E: number[] = [];
    const edge = (ax: number, ay: number, c: number, steep: number) => E.push(ax * steep, ay * steep, c * steep, 0.05 * ax - 0.1 * ay - 0.015);
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([sx, sy], j) => {
      const skew = (R(10 + j) - 0.5) * 0.01;
      const back = 0.0045 + Math.abs(skew) + R(14 + j) * 0.006;
      edge(sx + (sy * sy * skew) / hw, sy + (sx * sx * skew) / hh, sx * sx * hw + sy * sy * hh - back, 1 / ((sx - sy > 0 ? 0.7 : 1) + R(6 + j) * 0.45));
    });
    // a chipped corner is one more edge cut across it, with a broader, shallower bevel
    for (let c = 0; c < 4; c++) {
      if (R(20 + c) > 0.2) continue;
      const sx = c & 1 ? 1 : -1;
      const sy = c & 2 ? 1 : -1;
      const a = 0.03 + R(24 + c) * 0.055;
      const b2 = 0.03 + R(28 + c) * 0.055;
      const nx = (-sx * b2) / Math.hypot(a, b2);
      const ny = (-sy * a) / Math.hypot(a, b2);
      edge(nx, ny, -(nx * sx * (hw - 0.008 - a) + ny * sy * (hh - 0.008)), bw / Math.max(bw, 0.75 * Math.min(a, b2)));
    }
    const inside = (x: number, y: number) => {
      let d = 9;
      for (let j = 0; j < E.length; j += 4) d = Math.min(d, E[j] * x + E[j + 1] * y + E[j + 2]);
      return d;
    };

    // Facets as nx, ny, c, slope, paint: flat planes struck off the face, each falling away from a crease.
    const F: number[] = [];
    for (let j = kind === 1 ? 2 + Math.floor(R(30) * 3.6) : Math.floor(R(30) * 2); j > 0; j--) {
      const a = R(30 + j) * Math.PI * 2;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      const c = -(nx * (R(34 + j) - 0.5) * 1.2 * hw + ny * (R(38 + j) - 0.5) * hh);
      const reach = Math.abs(nx) * hw + Math.abs(ny) * hh - c;
      if (reach > 0.05) F.push(nx, ny, c, (0.14 + R(42 + j) * 0.2) / reach, 0.04 * nx - 0.07 * ny + (R(46 + j) - 0.5) * 0.04);
    }

    for (let iy = Math.floor(b.y0 / t) - 1; iy <= Math.ceil(b.y1 / t); iy++) {
      const y = (iy + 0.5) * t - cy;
      const row = mod(iy, n) * n;
      for (let ix = Math.floor(b.x0 / t) - 1; ix <= Math.ceil(b.x1 / t); ix++) {
        const x = (ix + 0.5) * t - cx;
        // the nearest edge and the next nearest, with their paint
        let d = 9;
        let d2 = 9;
        let p = 0;
        let p2 = 0;
        for (let j = 0; j < E.length; j += 4) {
          const q = E[j] * x + E[j + 1] * y + E[j + 2];
          if (q < d2) {
            d2 = q < d ? d : q;
            p2 = q < d ? p : E[j + 3];
          }
          if (q < d) {
            d = q;
            p = E[j + 3];
          }
        }
        if (d < -e) continue;
        // the cut wavers, and the arris has lost a bite here and there
        if (d < edgy) {
          const w = noise(41, (ix + 0.5) / n, (iy + 0.5) / n, 44);
          d -= (0.5 + 0.5 * w) * 0.004 + smooth(0.45, 0.8, w) * 0.014;
        }
        const cover = smooth(-e, e, d);
        if (cover <= 0) continue;
        let face = top;
        let ft = 0;
        for (let j = 0; j < F.length; j += 5) {
          const ph = top + (F[j] * x + F[j + 1] * y + F[j + 2]) * F[j + 3];
          ft = mix(ft, F[j + 4], sat((face - ph) / (F[j + 3] * 2 * e) + 0.5));
          if (ph < face) face = ph;
        }
        const hb = EDGE + (top - EDGE) * sat(d / bw);
        const onBevel = sat((face - hb) / (((top - EDGE) / bw) * 2 * e) + 0.5);
        const bt = mix(p2, p, 0.5 + 0.5 * sat((d2 - d) / (2 * e)));
        const panel = sat((d - margin) / (2 * e) + 0.5);
        const i = row + mod(ix, n);
        h[i] = mix(h[i], Math.min(hb, face) + panel * 0.075, cover);
        // lighter towards its top edge, as everything under a sky is
        tone[i] = mix(tone[i], base + mix(ft + (0.04 * y) / hh - panel * 0.03, bt, onBevel), cover);
      }
    }

    // Tool marks, all one way on a block: rows of flat chisel strokes, deep at the struck
    // end, or the small square bites of a punch.
    const ang = (0.6 + R(50) * 0.5) * (R(51) < 0.5 ? 1 : -1);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const punch = kind === 2;
    const ga = punch ? 0.055 : 0.13;
    const gb = punch ? 0.05 : 0.052;
    const dens = punch ? 0.45 + R(52) * 0.25 : kind ? 0.06 + R(52) * 0.14 : 0.5 + R(52) * 0.35;
    const m = Math.ceil(Math.hypot(hw, hh) / gb);
    for (let j = -m; j <= m; j++)
      for (let i2 = -m; i2 <= m; i2++) {
        const q = (j2: number) => hash(1000 + k * 8 + j2, i2, j);
        if (q(0) > dens) continue;
        const a0 = (i2 + 0.5 + (j & 1) * 0.5 + (q(1) - 0.5) * 0.3) * ga;
        const b0 = (j + 0.5 + (q(2) - 0.5) * 0.3) * gb;
        const x = a0 * ca - b0 * sa;
        const y = a0 * sa + b0 * ca;
        const len = punch ? 0.018 + q(3) * 0.01 : 0.065 + q(3) * 0.045;
        const w = punch ? 0.016 + q(4) * 0.006 : 0.02 + q(4) * 0.01;
        if (inside(x, y) < (punch ? margin + 0.016 : bw * 1.5 + len * 0.4)) continue;
        around(n, (cx + x) / S, (cy + y) / S, (len / 2 + w) / S, (i, dx, dy) => {
          const la = dx * S * ca + dy * S * sa;
          const lb = dy * S * ca - dx * S * sa;
          const v = smooth(w / 2 + e, w / 2 - e, Math.abs(lb)) * smooth(len / 2 + e, len / 2 - e, Math.abs(la)) * (punch ? 0.8 : 0.4 + 0.6 * sat(0.5 - la / len));
          if (v > dent[i]) dent[i] = v;
        });
      }

    // The masons signed the tall headers. Recess the mark with the same
    // chisel as the tool strokes and leave the stone round it polished.
    if (hh > 0.3) {
      const radius = hw * 0.68;
      around(n, cx / S, cy / S, (hh - 0.05) / S, (i, dx, dy) => {
        const x = Math.abs(dx * S);
        const y = Math.abs(dy * S);
        const seal = spark(x / radius, y / (radius * 1.2)) * radius;
        const point = x + Math.abs(y - hh * 0.65) - 0.028;
        const cut = smooth(e, -e, Math.min(seal, point));
        const flat = smooth(radius + 0.034, radius, x + 0.55 * y);
        dent[i] = mix(dent[i], 0.78 * cut, flat);
      });
    }

    // one block in ten is cracked through, across its short side
    if (k % 10 === 4) {
      const wide = hw > hh;
      const off = (R(60) - 0.5) * (wide ? hw : hh);
      const lean = (R(61) - 0.5) * 0.12;
      let px = 0;
      let py = 0;
      for (let j = 0; j <= 5; j++) {
        const along = (j / 5) * 2 - 1;
        const across = off + lean * along + (j % 5 ? (R(62 + j) - 0.5) * 0.05 : 0);
        const qx = cx + (wide ? across : along * hw);
        const qy = cy + (wide ? along * hh : across);
        if (j) stroke(crack, px, py, qx, qy, 0.0055);
        px = qx;
        py = qy;
      }
    }
  });

  // Moss beds in the joint under a few blocks: a seam of it with a lumpy edge, a low heap of
  // cushions that climbs onto the face, and often a tongue up the corner joint.
  for (const s of scatter(51, 4).slice(0, 7)) {
    const k = blockAt(s.u * S, s.v * S);
    const b = BLOCKS[k];
    const R = (j: number) => hash(912, k, j);
    const len = Math.min(b.x1 - b.x0 - 0.06, 0.14 + s.a * 0.3);
    const xs = b.x0 + 0.03 + s.b * (b.x1 - b.x0 - 0.06 - len);
    stroke(moss, xs, b.y0, xs + len, b.y0, 0.014);
    for (let x = xs, j = 0; x < xs + len; x += 0.02 + R(j) * 0.02, j++) {
      const y = b.y0 + (R(40 + j) - 0.35) * 0.02;
      stroke(moss, x, y, x, y, 0.015 + R(80 + j) ** 2 * 0.016);
    }
    const xc = xs + len * (0.25 + 0.5 * R(120));
    const big = 0.75 + R(121) ** 2 * 0.9;
    for (let j = 0; j < 8 + big * 7; j++) {
      const x = xc + (R(130 + j) * 2 - 1) * 0.095 * big;
      const y = b.y0 + R(160 + j) * (0.085 * big - (x - xc) ** 2 / (0.106 * big)) + (j < 2 ? 0.03 : 0);
      stroke(moss, x, y, x, y, 0.015 + R(190 + j) * 0.015);
    }
    const up = R(1) < 0.6 ? 0.08 + R(2) * 0.12 : 0;
    if (up) stroke(moss, b.x0, b.y0, b.x0, b.y0 + up, 0.012);
    for (let j = 0; j < up * 50; j++) {
      const y = b.y0 + R(230 + j) * up;
      stroke(moss, b.x0 + (R(260 + j) - 0.5) * 0.014, y, b.x0, y, 0.012 + R(290 + j) * 0.012 * (1 - (y - b.y0) / up / 2));
    }
  }
  // lichen: pale rosettes on a few faces
  for (const s of scatter(61, 4).slice(0, 5)) {
    const k = blockAt(s.u * S, s.v * S);
    const b = BLOCKS[k];
    const x = mix(b.x0 + 0.1, b.x1 - 0.1, s.a);
    const y = mix(b.y0 + 0.1, b.y1 - 0.1, s.b);
    for (let j = 0; j < 8; j++) {
      const a = hash(913, k, j) * 6.283;
      const r = j ? 0.02 + hash(915, k, j) * 0.025 : 0;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      stroke(lichen, px, py, px, py, j ? 0.012 + hash(914, k, j) * 0.014 : 0.026);
    }
  }

  let sum = 0;
  f.each((i, u, v) => {
    const g = noise(31, u, v, 128); // grain: tooth on the stone, grit in the mortar, sprigs in the moss
    const stone = smooth(EDGE - 0.1, EDGE, h[i]);
    let z = h[i] - dent[i] * 0.17 + (1 - stone) * g * 0.04;
    let c = tone[i] + stone * g * 0.025 - dent[i] * 0.07;
    const ck = smooth(e, -e, crack[i]);
    z = mix(z, 0.28, ck);
    c = mix(c, 0.3, ck);
    // lichen: a pale rim round a greener heart
    const li = smooth(e, -e, lichen[i]);
    const heart = smooth(0.012 - e, 0.012 + e, -lichen[i]);
    c += li * (0.13 - 0.07 * heart);
    tint[i] = li * (0.42 + 0.2 * heart);
    // moss: a damp green stain on the stone round it, then the cushions, dark skirts and lighter crowns
    const damp = smooth(0.02 + e, 0.02 - e, moss[i]);
    const mo = smooth(e, -e, moss[i]);
    z = mix(z, Math.min(1, Math.max(z, 0.4) + 0.09 * smooth(0, 0.022, -moss[i])), mo);
    c = mix(c - damp * 0.035, 0.4 + 0.15 * smooth(0.009 - e, 0.009 + e, -moss[i]) + g * 0.04, mo);
    tint[i] = Math.max(tint[i], damp * 0.28, mo);
    h[i] = z;
    tone[i] = c;
    sum += c;
  });
  // the game's palette expects a mean of one half
  const lift = 0.5 - sum / (n * n);
  for (let i = 0; i < n * n; i++) tone[i] += lift;
}

const masonry: Surface = { name: 'masonry', span: S, depth: 0.07, base: 0x9a8f98, accent: 0x6f8a4d, blend: 'mix', cavity: 0.3, paint };
export default masonry;

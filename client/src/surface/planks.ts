// Hand-sawn boards running up the picture: eight uneven boards across 1.2 m,
// dark gaps between them, butt joints staggered from board to board and nailed
// at each end. The grain is drawn as the growth rings of a log cut lengthways,
// so it arches down the middle of a board and runs straight along its edges.
import { type Field, type Surface, clamp, hash, mix, mod, pnoise, sat, smooth } from './kit.ts';
import { spark } from './spark.ts';

const CM = 120; // everything below is in centimetres; one repeat is 120 of them
const WIDTH = [16, 12.5, 18.5, 14, 19, 13, 15, 12];
// Where each column of boards is cut, measured up the picture. Neighbours never share a height.
const JOINT = [[12], [58, 112], [88], [20, 70], [42, 106], [84], [32, 100], [66]];
// Shade and greyness of each board, chosen by hand so that no two that touch are alike and none is a landmark.
const LOOK = [0.09, 0.1, 0.64, 0.6, -0.82, 0.2, -0.09, 0.9, -0.64, 0, 0.82, 0.4, 0.27, 0.8, -0.27, 0.15, -1, 0.5, 0.95, 0.25, 0.45, 1, -0.45, 0.3];
const N = WIDTH.length;
const EDGE = [0];
for (const w of WIDTH) EDGE.push(EDGE[EDGE.length - 1] + w);

function board(id: number, from: number, len: number, half: number) {
  const r = (q: number) => hash(500 + q, id, 3);
  const flat = r(0) < 0.65; // flat-sawn boards show arches, the rest straight grain
  const adze = r(1) < 0.45; // hewn boards carry fewer, crisper tool marks than sawn ones
  const knots: number[] = []; // x, y, half-width of each
  const count = len > 100 ? 2 : r(2) < 0.6 ? 1 : 0;
  for (let q = 0; q < count; q++) {
    const a = Math.min(1.7 + 1.3 * r(10 + q), half / 2.6);
    const y = count === 2 ? 0.25 + 0.45 * q + 0.15 * r(12 + q) : 0.3 + 0.4 * r(12);
    knots.push((r(14 + q) - 0.5) * 2 * (half - a - 2.4), y * len, a);
  }
  const splits: number[] = []; // which end, x, length, half-width of each
  for (let e = 0; e < 2; e++) if (r(20 + e) < 0.3) splits.push(e, (r(22 + e) - 0.5) * 2 * (half - 5.5), 7 + r(24 + e) * 0.12 * len, 0.4 + 0.25 * r(26 + e));
  return {
    from,
    len,
    shade: 0.09 * LOOK[id * 2],
    grey: 0.45 * LOOK[id * 2 + 1],
    fade: (r(36) - 0.5) * 0.1, // one end a little darker than the other
    lift: 0.8 + (r(3) - 0.5) * 0.14,
    tilt: (r(5) - 0.5) * 0.12, // an end cut is never quite square
    // The log's heart: how far off the board's middle it runs, how deep under the face it starts, how fast it sinks.
    heart: flat ? (r(6) - 0.5) * half * 0.8 : (r(6) < 0.5 ? -1 : 1) * (half + 6 + 12 * r(7)),
    deep: flat ? 1.2 + 1.3 * r(8) : 3,
    sink: flat ? (3.5 + 2.5 * r(9)) / len : 0.01,
    up: r(30) < 0.5,
    ring: 2.9 + r(31),
    phase: r(32),
    adze,
    cut: adze ? 6.5 + 4 * r(33) : 2.8 + 1.2 * r(33), // spacing of the tool marks
    slant: (r(34) - 0.5) * (adze ? 0.3 : 0.8),
    knots,
    splits,
  };
}
const BOARDS: ReturnType<typeof board>[] = [];
const FIRST = JOINT.map((js, k) => {
  const first = BOARDS.length;
  js.forEach((j, s) => BOARDS.push(board(first + s, j, js.length === 1 ? CM : mod(js[1 - s] - j, CM), WIDTH[k] / 2)));
  return first;
});

/** A smooth random value, 0 to 1, that changes once per whole step of x. Each row is a different one. */
function drift(seed: number, row: number, x: number): number {
  const x0 = Math.floor(x);
  return mix(hash(seed, x0, row), hash(seed, x0 + 1, row), smooth(0, 1, x - x0));
}

function paint(f: Field) {
  const n = f.size;
  const { h, tone, tint } = f;
  const px = CM / n; // centimetres in a texel
  const aa = 0.75 * px;
  const G = new Float32Array(n * n); // ring count; the grain lines are its contours
  const wood = new Float32Array(n * n); // 1 on a board's face, 0 in gaps, splits and nail heads
  const knot = new Float32Array(n * n).fill(9); // 1 on the rim of the nearest knot, 0 at its middle
  const press = new Float32Array(n * n); // how hard the brush leans on a grain line, changing along it
  const owner = new Uint8Array(n * n);
  const wob = new Float32Array(N * n); // a hand saw wanders a few millimetres
  for (let k = 0; k < N; k++)
    for (let y = 0; y < n; y++) {
      const v = (y + 0.5) / n;
      wob[k * n + y] = 0.28 * pnoise(40 + k, v * 4, 0.5, 4) + 0.1 * pnoise(60 + k, v * 13, 0.5, 13);
    }

  // The heart of each log wanders and sinks slowly, so one value per row of a board is enough.
  const heartAt = new Float32Array(BOARDS.length * n);
  const deepAt = new Float32Array(BOARDS.length * n);
  BOARDS.forEach((b, id) => {
    for (let y = 0; y < n; y++) {
      const yb = mod((y + 0.5) * px - b.from, CM);
      heartAt[id * n + y] = b.heart + 1.3 * pnoise(700 + id, yb / 40, 0.5, 64);
      deepAt[id * n + y] = b.deep + b.sink * (b.up ? yb : b.len - yb) + 0.6 * pnoise(710 + id, yb / 28, 0.5, 64);
    }
  });
  // Chips knocked out of the long edges, sharp on one side and feathered on the other. Each edge has two tables, one for the board on either side.
  const nick = new Float32Array(2 * N * n);
  for (let e = 0; e < 2 * N; e++)
    for (let c = 0; c < 6; c++) {
      if (hash(70, e, c) > 0.6) continue;
      const at = (c + hash(71, e, c)) * 20;
      const deep = 0.4 + 0.7 * hash(72, e, c);
      const short = 0.6 + hash(73, e, c);
      const long = 2 + 3 * hash(74, e, c);
      const flip = hash(75, e, c) < 0.5 ? -1 : 1;
      for (let y = Math.floor((at - long) / px); y <= (at + long) / px; y++) {
        const dy = ((y + 0.5) * px - at) * flip;
        const j = e * n + mod(y, n);
        nick[j] = Math.max(nick[j], deep * sat(1 - (dy > 0 ? dy / long : -dy / short)));
      }
    }

  for (let y = 0, i = 0; y < n; y++) {
    const Y = (y + 0.5) * px;
    for (let x = 0; x < n; x++, i++) {
      let X = (x + 0.5) * px;
      let k = 0;
      if (X < wob[y]) {
        k = N - 1;
        X += CM;
      } else if (X >= CM + wob[y]) X -= CM;
      else while (k < N - 1 && X >= EDGE[k + 1] + wob[(k + 1) * n + y]) k++;
      const kr = (k + 1) % N;
      const side = Math.min(X - EDGE[k] - wob[k * n + y] - nick[(2 * k + 1) * n + y], EDGE[k + 1] + wob[kr * n + y] - X - nick[2 * kr * n + y]) - 0.6;
      const half = WIDTH[k] / 2;
      const xc = X - EDGE[k] - half;

      // Each board is measured from its own lower end (yb) and upper end (yt), so nothing inside it has to tile.
      const js = JOINT[k];
      let id = FIRST[k];
      const below = Y - js[0] - BOARDS[id].tilt * xc;
      let yb = mod(below, CM);
      let yt = CM - yb;
      if (js.length === 2) {
        const above = js[1] + BOARDS[id + 1].tilt * xc - Y;
        if (below >= 0 && above > 0) yt = above;
        else {
          id++;
          yb = mod(-above, CM);
        }
      }
      const b = BOARDS[id];
      const end = Math.min(yb, yt);
      const ed = end - 0.45;
      // how far into the board from its sawn edge, with the corners knocked round
      const d = side < 0.9 && ed < 0.9 ? 0.9 - Math.sqrt((0.9 - side) * (0.9 - side) + (0.9 - ed) * (0.9 - ed)) : Math.min(side, ed);
      if (d <= -aa) {
        owner[i] = 255; // the gap belongs to no board
        tone[i] = 0.43;
        tint[i] = 0.5;
        continue;
      }
      owner[i] = id;
      const face = smooth(-aa, aa, d);
      const bevel = 1 - (1 - sat(d / 2.2)) * (1 - sat(d / 2.2));

      // Grain: rings around the heart, pushed aside by knots the way water parts round a stone.
      let xe = xc;
      let rho = 9;
      for (let q = 0; q < b.knots.length; q += 3) {
        const du = xc - b.knots[q];
        const dv = (yb - b.knots[q + 1]) / 1.3;
        const a = b.knots[q + 2];
        const r2 = (du * du + dv * dv) / (a * a);
        if (r2 < 16) {
          const r = Math.sqrt(r2);
          rho = Math.min(rho, r);
          xe -= (du / Math.max(r2, 1)) * (1 - smooth(1.2, 4, r));
        }
      }
      knot[i] = rho;
      const hx = xe - heartAt[id * n + y];
      const hy = deepAt[id * n + y];
      const wave = pnoise(720 + id, xc / 4, yb / 19, 64);
      const g = Math.sqrt(hx * hx + hy * hy) / b.ring + 0.2 * wave + b.phase;
      G[i] = g;
      press[i] = drift(760 + id, Math.floor(g), yb / 24);

      // Saw or adze marks: a soft ramp between cuts across the board, each cut a different strength.
      const s = (yb + b.slant * xc + 0.9 * wave) / b.cut;
      const s0 = Math.floor(s);
      const fs = s - s0;
      const cut = mix((fs - 0.5) * (0.5 + hash(731 + id, s0, 0)), -0.5 * (0.5 + hash(731 + id, s0 + 1, 0)), smooth(b.adze ? 1 - (2 * px) / b.cut : 0.55, 1, fs));
      const rub = d < 1.8 ? 0.45 + 1.1 * drift(740 + id, xc < 0 ? 0 : 1, yb / 5) : 0;
      const worn = 1 - smooth(rub - 0.25, rub + 0.1, d);

      // Grime gathers beside the gaps and the middle of a board is rubbed paler; the very edge is worn palest of all.
      let ti = b.grey + 0.3 * worn;
      // The accent can only darken, so greyed wood is lifted to match: weathering should bleach a board, not dirty it.
      let t = (0.5 + b.shade + b.fade * (yb / b.len - 0.5) + 0.05 * (smooth(0, 4, d) - 0.7) + (b.adze ? 0.06 : 0.03) * cut + 0.1 * worn) * (1 + 0.42 * ti);
      let hh = (b.lift + 0.05 * cut) * (0.42 + 0.58 * bevel);

      // The sawmill burns the Hearth mark into a few wide boards after
      // planing. The hot iron leaves a pale raised lip around the scorch.
      if (half > 7.4 && Math.abs(yb - 10) < 5 && Math.abs(xc) < 5) {
        const mark = spark(xc / 3.65, (yb - 10 + 0.12 * xc) / 4.1) * 3.8;
        const char = smooth(aa, -aa, mark);
        const lip = smooth(0.52 + aa, 0.1, mark) * (1 - char);
        hh += 0.046 * lip - 0.155 * char;
        t += 0.06 * lip - 0.28 * char;
        ti *= 1 - 0.8 * char;
      }

      let crack = 0;
      for (let q = 0; q < b.splits.length; q += 4) {
        const yy = b.splits[q] ? yt : yb;
        const along = yy / b.splits[q + 2];
        if (along >= 1) continue;
        const wide = b.splits[q + 3] * (1 - along) ** 0.6;
        const off = Math.abs(xc - b.splits[q + 1] - 0.9 * along * pnoise(750 + id + q, yy / 6, 0.5, 64));
        const w = Math.max(wide, aa);
        crack = Math.max(crack, (1 - smooth(w - aa, w + aa, off)) * sat(wide / aa));
      }
      t = mix(t, 0.43, crack);
      hh *= 1 - 0.85 * crack;
      ti = mix(ti, 0.5, crack);

      let iron = 0;
      if (end < 6 && half - Math.abs(xc) < 6) {
        const q = id * 4 + (yb < yt ? 0 : 2) + (xc < 0 ? 0 : 1);
        const nx = (Math.abs(xc) - half + 3.3 + (hash(91, q, 0) - 0.5) * 0.8) * (xc < 0 ? -1 : 1);
        const ny = (end - 3.1 - (hash(92, q, 0) - 0.5) * 1.4) * (yb < yt ? 1 : -1);
        const dn = Math.sqrt(nx * nx + ny * ny);
        iron = 1 - smooth(1 - aa, 1 + aa, dn);
        const dent = 1 - smooth(1, 1.9, dn);
        const lit = sat(0.5 + (ny - nx) * 0.5);
        const bevel = smooth(0.36 + aa, 0, Math.abs(dn - 0.78));
        t = mix(t - 0.1 * dent, 0.18 + lit * lit * (0.25 + 0.36 * bevel), iron);
        hh = mix(hh * (1 - 0.14 * dent), hh * (0.92 + 0.1 * (1 - dn * dn) + 0.048 * bevel), iron);
        ti = mix(ti + 0.3 * dent, 1, iron);
      }

      wood[i] = face * (1 - crack) * (1 - iron);
      h[i] = hh * face;
      tone[i] = mix(0.43, t, face);
      tint[i] = mix(0.5, sat(ti), face);
    }
  }

  let sum = 0;
  for (let y = 0, i = 0; y < n; y++) {
    const dn = (y ? y - 1 : n - 1) * n;
    const up = (y + 1 === n ? 0 : y + 1) * n;
    for (let x = 0; x < n; x++, i++) {
      const w = wood[i];
      if (w > 0) {
        const id = owner[i];
        const g = G[i];
        const l = y * n + (x ? x - 1 : n - 1);
        const r = y * n + (x + 1 === n ? 0 : x + 1);
        const gx = owner[l] === id ? (owner[r] === id ? (G[r] - G[l]) / 2 : g - G[l]) : owner[r] === id ? G[r] - g : 0;
        const gy = owner[dn + x] === id ? (owner[up + x] === id ? (G[up + x] - G[dn + x]) / 2 : g - G[dn + x]) : owner[up + x] === id ? G[up + x] - g : 0;
        // Dividing by the slope turns "how far from the contour, in rings" into centimetres, so every line keeps its width.
        const slope = Math.max(1e-4, Math.sqrt(gx * gx + gy * gy)) / px;
        const ring = Math.floor(g);
        const off = (g - ring - 0.5) / slope;
        // a brush stroke: each line swells, thins and now and then lifts off the board
        const wide = Math.max((0.36 + 0.4 * hash(802 + id, ring, 0)) * (0.65 + 0.7 * press[i]), aa);
        const strong = (0.55 + 0.45 * hash(801 + id, ring, 0)) * smooth(0.04, 0.17, press[i]);
        let line = (1 - smooth(wide - aa, wide + aa, Math.abs(off))) * strong;
        // a thinner, fainter line between each pair of bold ones
        const thin = Math.max(0.16 + 0.12 * hash(805 + id, ring, 0), aa);
        line = Math.max(line, (1 - smooth(thin - aa, thin + aa, (0.5 - Math.abs(g - ring - 0.5)) / slope)) * 0.4 * smooth(0.3, 0.6, hash(806 + id, Math.round(g), 0)));
        // and a paler stroke laid beside each bold one
        const pale = smooth(wide, wide + 2 * aa, off) * (1 - smooth(wide + 0.3, wide + 1.4, off)) * strong;
        // broad bands and fine streaks that follow the same flow
        const streak = drift(803 + id, 0, g * 3.7) - 0.5 + 1.3 * (drift(804 + id, 0, g * 0.9 + 0.3) - 0.5);
        let t = tone[i] + (0.07 * streak * smooth(0.03, 0.12, slope) + 0.06 * pale) * w;
        // Pores follow the growth rings, thinning into broken lines as
        // the grain tightens. Fade strokes narrower than two texels.
        const fibre = Math.abs(off) - wide;
        const pore = (smooth(0.34, 0, Math.abs(fibre - 0.28)) - smooth(0.32, 0, Math.abs(fibre - 0.63)))
          * smooth(2, 4, 0.9 / px) * press[i] * w;
        t += 0.036 * pore;
        let hh = h[i] + 0.019 * pore;
        const rho = knot[i];
        if (rho < 1.6) {
          const body = 1 - smooth(0.88, 1.12, rho);
          const rings = Math.max(1 - smooth(0.08, 0.2, Math.abs(rho - 0.9)), 1 - smooth(0.05, 0.14, Math.abs(rho - 0.5)), 1 - smooth(0.1, 0.22, rho));
          t = mix(t - 0.07 * (1 - smooth(1, 1.6, rho)), t * 0.7 - 0.13 * rings, body * w);
          hh += (0.08 * (1 - rho * rho) - 0.07 * rings) * body * w;
          line *= 1 - body;
        }
        line *= w;
        tone[i] = clamp(t - 0.27 * line, 0.16, 0.73);
        h[i] = hh - 0.1 * line;
      }
      sum += tone[i];
    }
  }
  const fix = 0.5 - sum / (n * n); // hold the mean at 0.5 so the game's palette survives
  for (let i = 0; i < n * n; i++) tone[i] += fix;
}

// The accent is a cool multiplier that cancels the brown: a light tint greys a weathered board or a worn edge, a full one turns a nail head to iron.
const planks: Surface = { name: 'planks', span: 1.2, depth: 0.022, base: 0x7c5641, accent: 0xaad1f9, blend: 'mul', paint };
export default planks;

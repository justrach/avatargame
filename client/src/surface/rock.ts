import { type Field, type Surface, around, clamp, hash, mix, mod, noise, rng, sat, scatter, smooth } from './kit.ts';

// Bedded, jointed rock for cliffs and boulders: u runs along the face, v points up.
const SPAN = 6;
const DEPTH = 0.6;
// Bottom to top: 0 a massive bed that stands proud, 1 a thin shaly bed weathered back, 2 a wedge that pinches out.
const BEDS = [0, 0, 0, 1, 2, 0, 0, 1, 0, 2, 0, 2, 1, 0];
const COLS = 18; // joint lines that climb the whole face; each bed breaks along some of them
// A block is: height, tilt along, tilt up, tone, then its left joint's half-width, slant, line and darkness, then how many cuts follow.
const HEAD = 9;
// A cut is a plane that slices part of the face away: direction x, y, where it starts (0 centre, 1 edge), slope, tone.
const CUT = 5;
const STRIDE = HEAD + 7 * CUT;

/** Noise made of straight runs and corners, -1..1, with n corners per repeat: a cut edge rather than a wobble. */
function kink(seed: number, t: number, n: number): number {
  const x = t * n + hash(seed, 3, 5);
  const i = Math.floor(x);
  return mix(hash(seed, mod(i, n), 0), hash(seed, mod(i + 1, n), 0), x - i) * 2 - 1;
}

/** Stamp a line from a to b into `d`, keeping the strongest: `k` within its half-width, fading to 0 over 1.5 texels. */
function line(d: Float32Array, size: number, ax: number, ay: number, bx: number, by: number, wa: number, wb: number, k = 1) {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  around(size, (ax + bx) / 2, (ay + by) / 2, Math.sqrt(l2) / 2 + Math.max(wa, wb) + 1.5 / size, (i, dx, dy) => {
    const px = dx + ex / 2;
    const py = dy + ey / 2;
    const t = sat((px * ex + py * ey) / l2);
    const m = k * (1 - smooth(0, 1.5 / size, Math.hypot(px - ex * t, py - ey * t) - mix(wa, wb, t)));
    if (m > d[i]) d[i] = m;
  });
}

/** A crack: a zigzag of straight runs that thins to a point at both ends, with a short spur carrying straight on past some corners. `dir` is measured from straight up. */
function fracture(d: Float32Array, size: number, r: () => number, u: number, v: number, dir: number, steps: number, step: number, width: number) {
  const taper = (s: number) => width * Math.sqrt(Math.sin((Math.PI * s) / steps));
  let side = r() < 0.5 ? 1 : -1;
  let was = dir;
  for (let s = 0; s < steps; s++) {
    const a = dir + side * (0.2 + 0.5 * r());
    const l = step * (0.5 + r());
    if (s > 0 && r() < 0.3) line(d, size, u, v, u + Math.sin(was) * l * 0.5, v + Math.cos(was) * l * 0.5, taper(s) * 0.8, 0);
    line(d, size, u, v, (u += Math.sin(a) * l), (v += Math.cos(a) * l), taper(s), taper(s + 1));
    was = a;
    side = -side;
  }
}

function paint(f: Field) {
  const n = f.size;
  const nb = BEDS.length;
  const aa = (1.5 * SPAN) / n; // edge ramp, metres
  const r = rng(5);
  const { h, tone, tint } = f;

  const [thick, proud, seam, lode, nominal, colU, list, first, count]: number[][] = [[], [], [], [], [], [], [], [], []];
  let sum = 0;
  BEDS.forEach((kind, k) => {
    thick[k] = kind === 0 ? 0.9 + 0.75 * r() : kind === 1 ? 0.55 + 0.2 * r() : 0.5;
    // the big form: a massive bed that sits on a weak one overhangs it, and the massive beds above step back in turn
    let below = 0;
    while (BEDS[mod(k - 1 - below, nb)] === 0) below++;
    proud[k] = kind === 0 ? 0.085 - 0.035 * below + (r() - 0.5) * 0.02 : -0.12 + 0.03 * r();
    seam[k] = 0.003 + 0.008 * r();
    lode[k] = kind === 0 && r() < 0.6 ? (r() < 0.5 ? 1 : -1) * (0.15 + 0.5 * r()) : 0;
    sum += thick[k];
  });
  for (let k = 0, at = 0; k < nb; at += thick[k++] / sum) nominal[k] = at;

  // Joint lines: each climbs the face in straight runs, leaning one way then the other.
  const colX = new Float32Array(COLS * n);
  for (let m = 0; m < COLS; m++) {
    colU[m] = (m + 0.5 + (hash(21, m, 0) - 0.5) * 0.4) / COLS;
    for (let y = 0; y < n; y++) colX[m * n + y] = colU[m] + kink(100 + m, (y + 0.5) / n, 3 + (m % 3)) * 0.02;
  }

  // Blocks: each bed breaks along some of the joint lines, massive beds into the longest blocks.
  let v0 = 0;
  BEDS.forEach((kind, k) => {
    first[k] = list.length / STRIDE;
    const b0 = ((thick[k] / sum) * SPAN) / 2;
    const want = () => (kind === 0 ? 0.6 + 0.9 * r() : 0.4 + 0.9 * r() ** 2);
    const start = Math.floor(r() * COLS);
    const picks = [start];
    let run = 0;
    let goal = want();
    for (let q = 1; q < COLS; q++) {
      run += mod(colU[(start + q) % COLS] - colU[(start + q - 1) % COLS], 1) * SPAN;
      if (run < goal - 0.15) continue;
      picks.push((start + q) % COLS);
      run = 0;
      goal = want();
    }
    if (mod(colU[start] - colU[picks[picks.length - 1]], 1) * SPAN < 0.3) picks.pop();
    count[k] = picks.length;
    for (let j = 0; j < picks.length; j++) {
      const a0 = (mod(colU[picks[(j + 1) % picks.length]] - colU[picks[j]], 1) * SPAN) / 2;
      const big = noise(9, colU[picks[j]] + a0 / SPAN, v0 + b0 / SPAN, 2); // buttresses and bays a few metres across
      const back = kind ? 0 : r() < 0.15 ? -0.065 : r() < 0.2 ? 0.035 : 0; // a block fallen out leaves a socket; a few stick out
      const broad = kind === 1 ? 0 : 1 + Math.floor(r() * 2);
      const chips = kind === 1 ? 0 : 1 + Math.floor(r() * 3);
      const gy = (r() - 0.5) * 0.2;
      list.push(proud[k] + big * 0.08 + (r() - 0.5) * 0.025 + back, (r() - 0.5) * 0.14, gy, proud[k] * 0.7 + big * 0.03 + (r() - 0.5) * 0.05 - gy * 0.3);
      // most joints are hairlines, a few gape
      list.push(0.003 + 0.007 * r() ** 2, (r() - 0.5) * (r() < 0.45 ? 1.4 : 0.2), picks[j], r() < 0.55 ? 0.08 + 0.15 * r() : 0.45 + 0.45 * r(), 2 + broad + chips);
      const cut = (ang: number, at: number, drop: number) => {
        const nx = Math.cos(ang);
        const ny = Math.sin(ang);
        const s = clamp(drop / ((Math.abs(nx) * a0 + Math.abs(ny) * b0) * (1 - at)), 0.08, 1.2);
        // each facet gets a flat value of its own: lighter the more it looks up at the sky, which on a cliff is always above
        list.push(nx, ny, at, s, clamp(s * ny * 0.35, -0.14, 0.14) + (r() - 0.5) * 0.17);
      };
      cut(Math.PI / 2 + (r() - 0.5) * 0.8, 0.4 + 0.5 * r(), 0.025 + 0.055 * r()); // top edge, catches the light
      cut(-Math.PI / 2 + (r() - 0.5) * 0.8, 0.5 + 0.45 * r(), 0.015 + 0.04 * r()); // underside
      for (let c = 0; c < broad; c++) cut(r() * 6.283, 0.5 * r(), 0.04 + 0.07 * r()); // wide planes across the face
      for (let c = 0; c < chips; c++) cut(Math.PI / 4 + (Math.PI / 2) * Math.floor(r() * 4) + (r() - 0.5) * 0.7, 0.66 + 0.24 * r(), 0.04 + 0.05 * r()); // corners knocked off
      while (list.length % STRIDE) list.push(0);
    }
    v0 += thick[k] / sum;
  });
  const blk = Float32Array.from(list);

  // Cracks and fine strokes are drawn first so the blocks can be painted in one pass.
  const crack = new Float32Array(n * n);
  for (const s of scatter(31, 3, 0.9)) if (s.a > 0.3) fracture(crack, n, r, s.u, s.v, (s.b - 0.5) * 0.9, 4 + Math.floor(r() * 3), 0.04, 0.0008);
  // Fine grain: short partings along the bedding, each a stroke that thins to one end.
  for (const s of scatter(57, 12)) {
    if (s.a < 0.3) continue;
    const l = 0.004 + 0.022 * s.b * s.b;
    const lean = (r() - 0.5) * 0.25;
    line(crack, n, s.u - l, s.v - l * lean, s.u + l, s.v + l * lean, 0.9 / n, 0, 0.2 + 0.15 * r());
  }

  const face = new Float32Array(n * n); // 1 on open rock, 0 in joints and cracks
  const rim = new Float32Array(n * n); // 1 along the edges of blocks
  // Each column of texels first gets its own stack of beds: where every seam sits, how dark it is, how wide any streak.
  const W = nb + 1;
  const B = new Float32Array(n * W);
  const dark = new Float32Array(n * W);
  const vein = new Float32Array(n * W);
  const shift = new Float32Array(n);
  for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n;
    const c = x * W;
    let cum = 0;
    for (let k = 0; k < nb; k++) {
      B[c + k] = cum;
      cum += thick[k] * Math.max(0, 1 + (BEDS[k] === 2 ? 1.7 : 0.42) * kink(40 + k, u, 3 + (k % 3)));
      dark[c + k] = 0.2 + 0.7 * sat(0.5 + kink(200 + k, u, 7) * 1.3); // bedding seams open and close along their length
      vein[c + k] = lode[k] ? 0.016 * sat(kink(500 + k, u, 5) * 2.5 - 0.8) * (0.75 + 0.25 * kink(520 + k, u, 23)) : 0; // a mineral streak swells and pinches out
    }
    // Slide the stack so that no seam stays put while the others wander (it would rule a straight line across the
    // cliff), and so that the repeat falls inside a massive bed rather than along a seam.
    shift[x] = noise(3, u, 0.5, 2) * 0.012 - (0.5 * thick[0]) / sum;
    for (let k = 0; k < nb; k++) {
      B[c + k] /= cum;
      shift[x] += (nominal[k] - B[c + k]) / nb;
    }
    B[c + nb] = 1;
    dark[c + nb] = dark[c];
  }
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    let k = 0;
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const u = (x + 0.5) / n;
      const c = x * W;
      const vv = mod(v - shift[x], 1);
      if (vv < B[c + k]) k = 0;
      while (vv >= B[c + k + 1]) k++;
      const dy = vv - (B[c + k] + B[c + k + 1]) / 2;
      // Which block: the one between the nearest joint on the left and the next.
      let el = 2;
      let j = 0;
      for (let q = 0; q < count[k]; q++) {
        const p = (first[k] + q) * STRIDE;
        const d = u - colX[blk[p + 6] * n + y] - blk[p + 5] * dy;
        if (d - Math.floor(d) < el) {
          el = d - Math.floor(d);
          j = q;
        }
      }
      const o = (first[k] + j) * STRIDE;
      const oR = (first[k] + ((j + 1) % count[k])) * STRIDE;
      const er = mod(colX[blk[oR + 6] * n + y] + blk[oR + 5] * dy - u, 1) * SPAN;
      el *= SPAN;
      const a = (el + er) / 2;
      const xl = el - a;
      const b = ((B[c + k + 1] - B[c + k]) * SPAN) / 2;
      const yl = dy * SPAN;
      // The face: a tilted plane with its edges and corners sliced away by flat cuts. Keep the two lowest planes, to
      // blend their tones across the crease between them and to draw a highlight along it.
      let hm = blk[o] + blk[o + 1] * xl + blk[o + 2] * yl;
      let h2 = 9;
      let p1 = -1;
      let p2 = -1;
      for (let c = 0, p = o + HEAD; c < blk[o + 8]; c++, p += CUT) {
        const cut = blk[o] - blk[p + 3] * (blk[p] * xl + blk[p + 1] * yl - (Math.abs(blk[p]) * a + Math.abs(blk[p + 1]) * b) * blk[p + 2]);
        if (cut < hm) {
          h2 = hm;
          p2 = p1;
          hm = cut;
          p1 = p;
        } else if (cut < h2) {
          h2 = cut;
          p2 = p;
        }
      }
      const crease = sat(1 - (h2 - hm) / (aa * 0.3)) * 0.5;
      let t = 0.5 + blk[o + 3] + mix(p1 < 0 ? 0 : blk[p1 + 4], p2 < 0 ? 0 : blk[p2 + 4], crease) + crease * 0.07;
      const et = b - yl;
      const eb = b + yl;
      if (BEDS[k] === 1) {
        // shaly beds: fine ledges, each shading the one below, that come and go along the bed
        const ph = eb / 0.08;
        const fr = ph - Math.floor(ph);
        const on = sat(0.7 + kink(320 + k + 9 * Math.floor(ph), u, 6) * 1.5);
        hm += 0.01 * on * ((1 - fr) * smooth(0, aa / 0.08, fr) - 0.5);
        t -= 0.03 * on * smooth(0.35, 0, fr);
      }
      if (vein[c + k] > 0) {
        // A second seam splits off the main gold vein. The ore stands
        // slightly proud of the stone and chips away at each joint.
        const width = vein[c + k];
        const offset = yl - lode[k] * b - blk[o + 1] * xl * 2.5;
        const split = kink(540 + k, u, 17) * 0.06;
        const splitEdge = Math.abs(offset + split) - width * 0.45;
        const d = Math.min(Math.abs(offset) - width, splitEdge);
        const m = smooth(aa, -0.2 * aa, d) * sat(width / aa * 2) * smooth(0, 0.04, Math.min(el, er));
        tint[i] = 0.82 * m;
        t += m * 0.14 - smooth(aa * 2, 0, Math.abs(d - aa)) * 0.04;
        hm += m * 0.009;
      }
      const edge = Math.min(el, er, et, eb);
      // the groove along the nearest joint or seam, each as dark as it is open
      let g = 0;
      if (edge < 0.016 + aa) g = Math.max((1 - smooth(0, aa, el - blk[o + 4])) * blk[o + 7], (1 - smooth(0, aa, er - blk[oR + 4])) * blk[oR + 7], (1 - smooth(0, aa, et - seam[(k + 1) % nb])) * dark[c + k + 1], (1 - smooth(0, aa, eb - seam[k])) * dark[c + k]);
      t = mix(t, 0.22, g * 0.85);
      h[i] = sat((hm - g * 0.03 - crack[i] * 0.04 + 0.38) / DEPTH);
      tone[i] = mix(t, 0.13, crack[i] * 0.9);
      face[i] = (1 - g) * (1 - crack[i]);
      rim[i] = smooth(1.2 * aa, 0.4 * aa, edge);
    }
  }

  // One block meets the next in a hard step, which would stair-step along a slanted joint: soften just those edges.
  const hs = Float32Array.from(h);
  const ts = Float32Array.from(tone);
  for (let i = 0; i < n * n; i++) {
    if (rim[i] === 0) continue;
    let sh = 0;
    let st = 0;
    for (let q = 0; q < 9; q++) {
      const at = mod(Math.floor(i / n) + Math.floor(q / 3) - 1, n) * n + mod((i % n) + (q % 3) - 1, n);
      sh += hs[at];
      st += ts[at];
    }
    h[i] = mix(h[i], sh / 9, rim[i]);
    tone[i] = mix(tone[i], st / 9, rim[i]);
  }

  // Spalls: shallow flat-bottomed scars where a flake has come off a face, each with four straight sides.
  for (const s of scatter(53, 9)) {
    if (s.b < 0.35) continue;
    const rad = (0.04 + 0.07 * s.a) / SPAN;
    const side = [0, 1, 2, 3].map((q) => [s.b * 9 + q * 1.571 + Math.sin(s.a * 40 + q * 2.4) * 0.5, rad * (0.7 + 0.3 * Math.cos(s.b * 50 + q * 1.9))]);
    const edge = side.map(([a, d]) => [Math.cos(a), Math.sin(a), d]);
    around(n, s.u, s.v, rad * 1.5, (i, dx, dy) => {
      let m = 1;
      for (const [ex, ey, d] of edge) m = Math.min(m, ((d - dx * ex - dy * ey) * n) / 1.5);
      m = sat(m) * face[i] * smooth(0.5, 0.56, h[i]);
      h[i] -= (m * 0.014) / DEPTH;
      tone[i] -= m * 0.03;
    });
  }

  // Little plates of mica catch the light on exposed stone. Each flake
  // has a bright and a dark face, fading together on smaller textures.
  for (const s of scatter(81, 29)) {
    if (s.a < 0.25) continue;
    const size = 0.0025 + s.a * s.a * 0.005;
    const tilt = (s.b - 0.5) * 1.3;
    around(n, s.u, s.v, 1.4 * size + 1 / n, (i, dx, dy) => {
      const y = dy + tilt * dx;
      const dist = Math.abs(dx) + 1.8 * Math.abs(y) - size;
      const m = smooth(1 / n, -1 / n, dist) * face[i];
      h[i] += m * 0.012;
      tone[i] += m * (0.22 * smooth(-0.5 / n, 0.5 / n, y) - 0.07);
      tint[i] = Math.max(tint[i], m * 0.37);
    });
  }

  // Lichen on faces that stand proud: big scales huddled together and smaller ones straying from them.
  for (const s of scatter(41, 6)) {
    if (s.a > 0.45) continue;
    for (let q = 0; q < 9; q++) {
      const rad = 0.012 / (1 + q * 0.4);
      const off = 0.005 * q * (0.5 + r());
      const ang = r() * 6.283;
      around(n, s.u + Math.cos(ang) * off, s.v + Math.sin(ang) * off * 0.7, rad + 1 / n, (i, dx, dy) => {
        const m = smooth(rad + 0.75 / n, rad - 0.75 / n, Math.hypot(dx, dy)) * smooth(0.5, 0.56, h[i]) * 0.75;
        if (m > tint[i]) tint[i] = m;
      });
    }
  }

  // Every lip shades the rock under it and every ledge catches the sky along its top edge. Painted in, because the
  // sun cannot throw a shadow through a normal map, and because the layers must still read when the cliff is in shade.
  const glow = Math.max(2, Math.round((0.06 * n) / SPAN));
  const fall = (0.6 * SPAN) / n / DEPTH; // height a ray from the sky drops per texel
  const over = new Float32Array(n).fill(-9);
  let mean = 0;
  // walk down the face twice round, carrying for each column the highest thing above as the sky ray sees it
  for (let at = 2 * n - 1; at >= 0; at--)
    for (let x = 0; x < n; x++) {
      const i = (at % n) * n + x;
      if (at < n) {
        let top = 0;
        for (let d = 1; d <= glow; d++) top = Math.max(top, (h[i] - h[((at + d) % n) * n + x]) * (1 - (d - 1) / glow));
        tone[i] += smooth(0.03, 0.2, top) * 0.08 - smooth(0, 0.12, over[x] + at * fall - h[i]) * 0.15;
        if (tint[i] > 0) tint[i] *= face[i] * (0.8 + 0.2 * noise(43, (x + 0.5) / n, (at + 0.5) / n, 48));
        mean += tone[i];
      }
      over[x] = Math.max(over[x], h[i] - at * fall);
    }
  mean = 0.5 - mean / (n * n);
  for (let i = 0; i < n * n; i++) tone[i] = clamp(tone[i] + mean, 0.16, 0.9);
}

const rock: Surface = { name: 'rock', span: SPAN, depth: DEPTH, base: 0x837b84, accent: 0xb9b07a, blend: 'mix', paint };
export default rock;

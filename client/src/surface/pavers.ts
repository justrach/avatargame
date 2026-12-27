import { type Field, type Spot, type Surface, around, hash, mix, mod, noise, rng, sat, scatter, smooth, wrapDelta } from './kit.ts';
import { spark } from './spark.ts';

const SPAN = 4;
const CM = 0.01 / SPAN; // one centimetre in u, v

/** One flagstone: where it lies, and everything that makes it differ from its neighbours. */
function stone(id: number, u: number, v: number, r: number, cm: number, P: () => number) {
  const tool = P() * Math.PI;
  const split = P() * Math.PI;
  const lean = P() * Math.PI * 2;
  const tilt = (0.05 + P() * 0.11) / r;
  const big = cm > 20;
  return {
    id, u, v,
    r, // radius of the circle it was packed as
    reach: r, // how far its outline gets from u, v
    planes: new Float64Array(0), // nx, ny, c for each neighbour: the straight edge shared with it
    round: Math.min(r * 0.3, (2 + P() * 5) * CM), // how worn its corners are
    bevel: (2.4 + P() * 2) * CM,
    top: 0.66 + P() * 0.1,
    tx: Math.cos(lean) * tilt,
    ty: Math.sin(lean) * tilt,
    // big stones and wedges are kept near the middle tone: an odd one out shows as a grid from far off
    tone: (big ? 0.545 : 0.52) + (P() - 0.5) * 0.13 * Math.min(1, (21 * CM) / r),
    green: cm < 25 && P() < 0.3 ? 0.05 + P() * 0.07 : 0, // a faint cast of the accent over the whole stone
    dish: P() * 2 - 1, // -1 dished, 1 domed
    mx: Math.cos(tool),
    my: Math.sin(tool),
    marks: P() < 0.55 ? 0.5 + P() * 0.5 : 0, // strength of its tool marks, which run along mx, my
    cx: Math.cos(split),
    cy: Math.sin(split),
    coff: (P() - 0.5) * 0.5 * r,
    bend: (P() - 0.5) * 0.7,
    crack: cm > 15 && id % 6 === 3 ? 0.03 + P() * 0.04 : 0, // the drop across a crack along cx, cy; one stone in six has one
    flake: big && P() < 0.4, // a layer has flaked off part of the face
    wash: P() * 0.8 - 0.4, // shifts its patches of lighter and darker
  };
}
type Stone = ReturnType<typeof stone>;

/** Pack circles from big to small, then cut the ground between them along the lines where neighbours meet (a power diagram), so stones of every size get straight sides and fitted neighbours. */
function lay(): Stone[] {
  const R = rng(181);
  const P = rng(49);
  const out: Stone[] = [];
  const clear = (u: number, v: number, r: number, slack: number) => out.every((s) => Math.hypot(wrapDelta(s.u, u), wrapDelta(s.v, v)) > (s.r + r) * slack);
  // radius in cm, how many, how much they may crowd; the last row is the wedges that fill holes
  const sizes = [[35.5, 2, 0.95], [31.5, 5, 0.92], [27.5, 10, 0.9], [23.5, 15, 0.88], [19.5, 16, 0.88], [15.5, 8, 0.9], [8.5, 6, 1]];
  for (const [cm, count, slack] of sizes)
    for (let k = 0, end = out.length + count; k < 2500 && out.length < end; k++) {
      const u = R();
      const v = R();
      const r = cm * CM * (0.94 + R() * 0.12);
      if (clear(u, v, r, slack)) out.push(stone(out.length, u, v, r, cm, P));
    }
  for (const s of out) {
    const p: number[] = [];
    for (const o of out) {
      if (o === s) continue;
      const qx = wrapDelta(s.u, o.u);
      const qy = wrapDelta(s.v, o.v);
      const q = Math.hypot(qx, qy);
      const gap = (1.5 + (hash(5, s.id, 0) + hash(5, o.id, 0)) * 0.75) * CM; // each side's half of a 3 to 6 cm joint
      p.push(qx / q, qy / q, (q * q + s.r * s.r - o.r * o.r) / (2 * q) - gap);
    }
    // walk out along spokes to the nearest edge: that finds how far the stone reaches, and which neighbours really shape it
    const keep = new Set<number>();
    for (let a = 0; a < 128; a++) {
      const ax = Math.cos((a * Math.PI) / 64);
      const ay = Math.sin((a * Math.PI) / 64);
      const hit = (j: number) => (p[j] * ax + p[j + 1] * ay > 0.01 ? p[j + 2] / (p[j] * ax + p[j + 1] * ay) : 9);
      let t = 0.5;
      for (let j = 0; j < p.length; j += 3) t = Math.min(t, hit(j));
      for (let j = 0; j < p.length; j += 3) if (hit(j) < t * 1.3 + 3 * CM) keep.add(j);
      s.reach = Math.max(s.reach, t);
    }
    s.reach += 6 * CM;
    s.planes = Float64Array.from([...keep].flatMap((j) => [p[j], p[j + 1], p[j + 2]]));
  }
  return out;
}
let laid: Stone[] | undefined;

/** Smooth noise worked out on a grid `step` times coarser and stretched up: far cheaper than asking for it at every texel. */
function coarse(n: number, seed: number, freq: number, amp: number, step = 4): Float32Array {
  const m = Math.round(n / step);
  const g = new Float32Array(m * m);
  for (let y = 0, i = 0; y < m; y++) for (let x = 0; x < m; x++, i++) g[i] = noise(seed, x / m, y / m, freq) * amp;
  const out = new Float32Array(n * n);
  for (let y = 0, i = 0; y < n; y++) {
    const y0 = Math.floor((y * m) / n);
    const ty = (y * m) / n - y0;
    const a = y0 * m;
    const b = ((y0 + 1) % m) * m;
    for (let x0 = 0; x0 < m; x0++) {
      const x1 = (x0 + 1) % m;
      const l = mix(g[a + x0], g[b + x0], ty);
      const r = mix(g[a + x1], g[b + x1], ty);
      for (let x = Math.ceil((x0 * n) / m), end = ((x0 + 1) * n) / m; x < end; x++, i++) out[i] = mix(l, r, (x * m) / n - x0);
    }
  }
  return out;
}

function paint(f: Field) {
  const STONES = (laid ??= lay()); // laid once, on the first paint rather than on import
  const n = f.size;
  const px = 1 / n;
  const at = (u: number, v: number) => mod(Math.floor(v * n), n) * n + mod(Math.floor(u * n), n);
  const wx = coarse(n, 11, 11, 1.3 * CM); // bows the edges a little
  const wy = coarse(n, 12, 11, 1.3 * CM);
  const blotch = coarse(n, 13, 13, 0.67);
  const blotch2 = coarse(n, 14, 27, 0.33);
  const layer = coarse(n, 15, 6, 1);
  const grit = coarse(n, 21, 110, 1, 2);
  // which stone owns each texel: the nearest, once each stone's size is taken off its distance
  const own = new Uint8Array(n * n);
  const near = new Float32Array(n * n).fill(9);
  for (const s of STONES)
    around(n, s.u, s.v, s.reach, (i, dx, dy) => {
      if (dx * dx + dy * dy > s.reach * s.reach) return;
      const d = (dx + wx[i]) ** 2 + (dy + wy[i]) ** 2 - s.r * s.r;
      if (d < near[i]) {
        near[i] = d;
        own[i] = s.id;
      }
    });
  // sd: distance in from the edge of that stone, negative in the gaps
  const sd = new Float32Array(n * n);
  f.each((i, u, v) => {
    const s = STONES[own[i]];
    const p = s.planes;
    const k = s.round;
    const x = wrapDelta(s.u, u) + wx[i];
    const y = wrapDelta(s.v, v) + wy[i];
    let e = 1;
    for (let j = 0; j < p.length; j += 3) {
      const d = p[j + 2] - x * p[j] - y * p[j + 1];
      const m = Math.max(k - Math.abs(e - d), 0);
      e = Math.min(e, d) - (m * m) / (4 * k); // a smooth minimum: this is what rounds the corners
    }
    sd[i] = e;
  });
  // chipped edges: a shallow V nicked out of the outline, pointing into the stone, never two close enough to leave a tooth between them
  const cut: Spot[] = [];
  for (const c of scatter(31, 30, 1)) {
    const i0 = at(c.u, c.v);
    const d0 = sd[i0];
    if (c.a > 0.45 || d0 < 0.3 * CM || d0 > 4 * CM || STONES[own[i0]].r < 19 * CM) continue;
    if (cut.some((o) => Math.hypot(wrapDelta(o.u, c.u), wrapDelta(o.v, c.v)) < 16 * CM)) continue;
    const gx = sd[at(c.u + 2 * px, c.v)] - sd[at(c.u - 2 * px, c.v)];
    const gy = sd[at(c.u, c.v + 2 * px)] - sd[at(c.u, c.v - 2 * px)];
    const g = Math.hypot(gx, gy) || 1;
    const nx = gx / g;
    const ny = gy / g;
    if (sd[at(c.u + nx * 3 * CM, c.v + ny * 3 * CM)] < d0 + 2.4 * CM) continue; // not a clean straight edge: a corner, or chipped already
    const deep = (1.2 + c.b * 2) * CM - d0;
    cut.push(c);
    around(n, c.u + nx * deep, c.v + ny * deep, 8 * CM, (i, dx, dy) => {
      if (own[i] !== own[i0]) return;
      const side = dy * nx - dx * ny;
      const k = 0.3 + hash(32, c.a * 65536, side > 0 ? 0 : 1) * 0.6; // each arm of the V at its own angle
      sd[i] = Math.min(sd[i], Math.max((dx * nx + dy * ny + Math.abs(side) * k) / Math.hypot(1, k), Math.hypot(dx, dy) - 7 * CM));
    });
  }
  f.each((i, u, v) => {
    const s = STONES[own[i]];
    const x = wrapDelta(s.u, u);
    const y = wrapDelta(s.v, v);
    const grain = grit[i];
    const mott = blotch[i] + blotch2[i];
    const d = sd[i] + grain * 0.2 * CM;
    // a steep side, a flat worn bevel above it that catches the light, then a face that swells or sinks towards the middle
    const wall = smooth(0, 1.1 * CM, d);
    const cham = sat((d - 0.6 * CM) / s.bevel);
    const crown = smooth(0, 5 * CM, d + mott * 1.5 * CM - Math.min(s.r * 0.3, s.bevel * 1.5));
    const prof = 0.44 * wall + cham * (0.42 + 0.14 * (0.5 + s.dish * (crown - 0.5)));
    let top = s.top + x * s.tx + y * s.ty + mott * 0.03;
    // flat patches of lighter and darker stone with edges of their own, placed differently on every stone
    const wash = blotch[i] * 1.5 + blotch2[i] * 0.6 + s.wash;
    let tone = s.tone + mott * 0.03 + grain * 0.014 + s.dish * (crown - 0.5) * 0.03 + smooth(0.2, 0.2 + 26 * px, wash) * 0.05 - smooth(0.26, 0.26 + 26 * px, -wash) * 0.05;
    if (s.flake) {
      const lower = 1 - smooth(-9 * px, 9 * px, layer[i] + s.wash);
      top -= lower * 0.1;
      tone -= lower * 0.03;
    }
    if (s.marks) {
      // rows of short pecked chisel marks
      const row = (y * s.mx - x * s.my) / (6 * CM);
      const ri = Math.floor(row);
      const dash = (x * s.mx + y * s.my) / (14 * CM) + hash(7, s.id, ri);
      const along = dash - Math.floor(dash);
      const mark = (1 - smooth(0.1, 0.1 + px / (4 * CM), Math.abs(row - ri - 0.5))) * smooth(0, 0.12, along) * (1 - smooth(0.55, 0.67, along)) * s.marks * smooth(-0.07, 0.07, blotch2[i]);
      top -= mark * 0.035;
      tone -= mark * 0.025;
    }
    if (s.crack) {
      const side = y * s.cx - x * s.cy - s.coff - s.bend * Math.abs(x * s.cx + y * s.cy) - mott * 2 * CM;
      const line = 1 - smooth(0.2 * CM, 0.2 * CM + 1.5 * px, Math.abs(side));
      top -= smooth(-px, px, side) * s.crack + line * 0.18;
      tone -= line * 0.22;
    }
    const on = smooth(-0.75 * px, 0.75 * px, d);
    f.h[i] = mix(0.1 + 0.06 * grain, top, prof);
    f.tone[i] = mix(0.31 + grain * 0.03, tone, on);
    f.tint[i] = on * s.green;
  });
  // The masons cut the same spark that the Wicks sew on their cloaks.
  // Recess it into the broad stones, with a worn pale rim and lichen in
  // the cut. Turn each stamp along the grain of its own stone.
  for (const s of STONES) {
    if (s.r < 23 * CM || s.id % 3 !== 1) continue;
    const r = s.r * 0.61;
    around(n, s.u, s.v, r + 2 * px, (i, dx, dy) => {
      if (own[i] !== s.id || sd[i] < s.bevel) return;
      const d = spark((dx * s.mx + dy * s.my) / r, (dy * s.mx - dx * s.my) / r) * r + grit[i] * 0.45 * CM;
      if (d > 2.7 * px) return;
      const wear = smooth(s.bevel, s.bevel + 4 * CM, sd[i]) * (0.8 + 0.2 * layer[i]);
      const recess = smooth(px, -px, d) * wear;
      const lip = smooth(2 * px, 0, Math.abs(d - 0.7 * px)) * wear;
      f.h[i] += 0.03 * lip - 0.13 * recess;
      f.tone[i] += 0.16 * lip - 0.26 * recess;
      f.tint[i] += recess * smooth(-0.3, 0.45, blotch[i]) * 0.6;
    });
  }
  // pits: mostly small, a few broad and shallow
  for (const p of scatter(41, 40, 1)) {
    const r = (1.2 + p.b * p.b * p.b * 4.2) * CM;
    if (p.a > 0.3 || sd[at(p.u, p.v)] < r + 3.5 * CM) continue;
    const t = hash(42, p.a * 65536, p.b * 65536) * Math.PI;
    const c = Math.cos(t);
    const s = Math.sin(t);
    around(n, p.u, p.v, r * 1.5, (i, dx, dy) => {
      const dent = 1 - smooth(0.45, 1, Math.hypot(dx * c + dy * s, (dy * c - dx * s) * 1.5) / r);
      f.h[i] -= dent * 0.1;
      f.tone[i] -= dent * 0.05;
    });
  }
  // moss: cushions packed along the joints, overlapping into lumpy bands that spill onto the stones where it grows thickest
  const cushion = new Float32Array(n * n).fill(-9);
  const shade = new Float32Array(n * n);
  const moss = new Float32Array(n * n);
  for (const p of scatter(51, 104, 1)) {
    const d = sd[at(p.u, p.v)];
    if (d > 1.8 * CM || d > mix(-7, 1.8, smooth(0, 0.4, noise(52, p.u, p.v, 10) + (p.a - 0.5) * 0.2)) * CM) continue;
    const r = (1.9 + p.b * p.b * (d < -2.5 * CM ? 5 : 3.2)) * CM;
    const tone = 0.37 + hash(53, p.a * 65536, p.b * 65536) * 0.13;
    around(n, p.u, p.v, r + px, (i, dx, dy) => {
      const c = 1 - (dx * dx + dy * dy) / (r * r);
      moss[i] = Math.max(moss[i], Math.min(1, 0.5 + (c * r) / (3 * px))); // an edge about a texel and a half wide
      if (c > cushion[i]) {
        cushion[i] = c;
        shade[i] = tone;
      }
    });
  }
  for (let i = 0; i < n * n; i++) {
    const m = moss[i];
    if (m <= 0) continue;
    const c = Math.max(cushion[i], 0);
    f.tint[i] = Math.max(f.tint[i], m);
    f.tone[i] = mix(f.tone[i], shade[i] + c * 0.08, m);
    f.h[i] = mix(f.h[i], Math.max(f.h[i], 0.24) + 0.2 * c, m);
  }
}

const pavers: Surface = { name: 'pavers', span: SPAN, depth: 0.08, base: 0xa89c8c, accent: 0x6e8f4a, blend: 'mix', paint };
export default pavers;

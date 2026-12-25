import { type Surface, fbm, hash, mod, sat, smooth } from './kit.ts';

// Bundled dried reeds and mushroom gills: packed parallel stalks running up v,
// staggered cross-nodes, crisp vertical shadows between strands, and warm dry
// straw variation.

const SPAN = 0.8;
const STALKS = 22;

const thatch: Surface = {
  name: 'thatch',
  span: SPAN,
  depth: 0.032,
  base: 0xc9a36a,
  accent: 0x5c422a,
  blend: 'mul',
  cavity: 0.6,
  paint(f) {
    const { h, tone, tint } = f;

    f.each((i, u, v) => {
      const wobble = fbm(131, u, v, 4, 2, 0.5) * 0.03;
      const sx = (u + wobble) * STALKS;
      const sid = mod(Math.floor(sx), STALKS);
      const q = sx - Math.floor(sx);
      const r1 = hash(137, sid, 0);
      const r2 = hash(139, sid, 1);

      // Rounded cylinder profile for each stalk with dark groove between neighbours.
      const body = Math.sqrt(Math.max(0, 1 - ((q - 0.5) * 2) ** 2));
      const cutRows = 3 + Math.floor(r1 * 2);
      const nv = (v + r2) * cutRows;
      const seg = Math.floor(nv);
      const fseg = nv - seg;
      const segRand = hash(149, sid, mod(seg, cutRows));
      const node = smooth(0.08, 0.015, Math.min(fseg, 1 - fseg));
      const fiber = fbm(151, u * 4, v, 12, 3, 0.5);

      const height = body * (0.68 + segRand * 0.24) + node * 0.12 + fiber * 0.06;
      h[i] = sat(height);
      tone[i] = sat(0.36 + body * 0.24 + (segRand - 0.5) * 0.16 - node * 0.14 + fiber * 0.05);
      tint[i] = sat((1 - body) * 0.72 + node * 0.45 + Math.max(0, 0.45 - segRand) * 0.35);
    });
  },
};

export default thatch;

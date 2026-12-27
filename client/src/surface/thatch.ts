import { type Surface, hash, mix, mod, noise, sat, smooth } from './kit.ts';

// Bundled dried reeds and mushroom gills: packed parallel stalks running up v,
// staggered cross-nodes, crisp vertical shadows between strands, and warm dry
// straw variation.

const SPAN = 0.8;
const STALKS = 22;

const thatch: Surface = {
  name: 'thatch',
  span: SPAN,
  depth: 0.021,
  base: 0xc9a36a,
  accent: 0x5c422a,
  blend: 'mul',
  cavity: 0.38,
  paint(f) {
    const { h, tone, tint } = f;
    const aa = STALKS / f.size;
    const grain = smooth(7, 21, 1 / aa);

    f.each((i, u, v) => {
      const wobble = noise(131, u, v, 3) * 0.026 + noise(132, u, v, 7) * 0.006;
      const sx = (u + wobble) * STALKS + 0.5;
      const sid = mod(Math.floor(sx), STALKS);
      const q = sx - Math.floor(sx);
      const r1 = hash(137, sid, 0);
      const r2 = hash(139, sid, 1);

      // Rounded cylinder profile for each stalk with dark groove between neighbours.
      const body = 4 * q * (1 - q);
      const cutRows = 3 + Math.floor(r1 * 2);
      const nv = (v + r2) * cutRows + (r1 - 0.5) * q * 0.1 + body * 0.018;
      const seg = Math.floor(nv);
      const fseg = nv - seg;
      // A pale ridge above a narrow notch. Ease into the next section on
      // approach to the node so that its height also wraps at the tile edge.
      const seed = hash(149, sid, mod(seg, cutRows));
      const shade = fseg < 0.9 ? seed : mix(seed, hash(149, sid, mod(seg + 1, cutRows)), smooth(0.9, 1, fseg));
      const notch = smooth(0.046, 0.006, Math.min(fseg, 1 - fseg));
      const ridge = smooth(0.045, 0, Math.abs(fseg - 0.056));
      const seam = (ridge - notch) * body;
      // Fibres run with the bent stalk. Reduce the fine ridges on small
      // atlases, keeping the long tapering split below the node.
      const fiber = grain * Math.cos((q * (4 + 2 * r2) + r1) * Math.PI * 2 + 0.4 * Math.sin(fseg * Math.PI * 2));
      const split = smooth(0.065 + aa, 0, Math.abs(q - 0.21 - 0.55 * seed + fseg * 0.09))
        * smooth(0.65, 0.92, fseg) * smooth(1, 0.95, fseg);
      h[i] = sat(0.07 + body * (0.57 + shade * 0.22 + 0.022 * fiber) + 0.09 * seam - 0.2 * split);
      tone[i] = 0.37 + body * (0.2 + 0.034 * fiber + (shade - 0.5) * 0.13) + 0.12 * seam - 0.14 * split;
      tint[i] = sat((1 - body) * 0.46 + notch * 0.3 + (1 - r1) * 0.1 + split * 0.24);
    });
  },
};

export default thatch;

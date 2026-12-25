import { type Surface, cell, cells, fbm, hash, mix, ridged, sat, smooth } from './kit.ts';

// Weathered pale bone and horn: longitudinal marrow grain, porous pits concentrated
// in shallow hollows, subtle growth bands, and fine aged hairline fractures.

const SPAN = 0.85;

const bone: Surface = {
  name: 'bone',
  span: SPAN,
  depth: 0.028,
  base: 0xd9cfe6,
  accent: 0x62506d,
  blend: 'mul',
  cavity: 0.58,
  paint(f) {
    const { h, tone, tint } = f;
    const c = cell();

    f.each((i, u, v) => {
      // Stretched lengthwise along v so horns, claws, and cage bars carry axial grain.
      const grain = fbm(71, u * 3, v, 8, 4, 0.52);
      const streak = fbm(73, u * 2, v, 4, 3, 0.48);
      const ring = Math.sin(v * Math.PI * 2 * 7 + fbm(79, u, v, 4, 2) * 1.4) * 0.5 + 0.5;
      const crackA = smooth(0.0, 0.045, Math.abs(ridged(83, u, v, 5, 3, 0.5) - 0.92));
      const crack = 1 - crackA;

      cells(89, u, v, 14, 0.9, c);
      const poreMask = smooth(0.55, 0.95, streak * 0.5 + 0.5);
      const pore = smooth(0.26, 0.07, c.d1) * (hash(97, Math.floor(c.id * 997), 1) > 0.35 ? 1 : 0) * poreMask;

      const baseH = 0.62 + grain * 0.16 + streak * 0.1 + (ring - 0.5) * 0.09 - pore * 0.28 - crack * 0.34;
      h[i] = sat(baseH);
      tone[i] = sat(0.52 + grain * 0.07 + streak * 0.06 + (ring - 0.5) * 0.05 - pore * 0.22 - crack * 0.28);
      tint[i] = sat(mix(0.06, 0.55, smooth(0.5, 0.18, baseH)) + pore * 0.45 + crack * 0.5);
    });
  },
};

export default bone;

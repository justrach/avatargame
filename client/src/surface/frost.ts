import { type Surface, cell, cells, fbm, hash, mix, ridged, sat, smooth } from './kit.ts';

// Glazed rime ice: sharp crystalline cleavage facets, feathered frost veins,
// and bright trapped air pockets under a cold reflective crust.

const SPAN = 1.0;

const frost: Surface = {
  name: 'frost',
  span: SPAN,
  depth: 0.042,
  base: 0xbfe9ff,
  accent: 0xf4fbff,
  blend: 'mix',
  cavity: 0.62,
  paint(f) {
    const { h, tone, tint } = f;
    const c1 = cell();
    const c2 = cell();

    f.each((i, u, v) => {
      cells(101, u, v, 5, 0.92, c1);
      cells(103, u, v, 11, 0.85, c2);
      const edge1 = c1.d2 - c1.d1;
      const edge2 = c2.d2 - c2.d1;
      const seam = smooth(0.09, 0.012, edge1);
      const micro = smooth(0.08, 0.015, edge2);
      const facetSlope = (hash(107, Math.floor(c1.id * 991), 2) - 0.5) * 0.28;
      const veins = Math.pow(ridged(109, u, v, 8, 4, 0.56), 3);
      const drift = fbm(113, u, v, 6, 3, 0.5);
      const bubbles = smooth(0.76, 0.88, fbm(127, u, v, 24, 2, 0.5) * 0.5 + 0.5);

      const height = 0.56 + facetSlope + drift * 0.14 + seam * 0.24 + micro * 0.1 + veins * 0.16 - bubbles * 0.08;
      h[i] = sat(height);
      tone[i] = sat(0.49 + facetSlope * 0.55 + seam * 0.16 + veins * 0.1 + bubbles * 0.08 - (1 - drift) * 0.04);
      tint[i] = sat(mix(0.08, 0.88, seam * 0.72 + veins * 0.45 + micro * 0.22 + bubbles * 0.35));
    });
  },
};

export default frost;

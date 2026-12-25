import { type Surface, blur, fbm, hash, mix, noise, ridged, sat, scatter, smooth } from './kit.ts';

// Handmade mulberry lantern paper: faint horizontal bamboo ribs from the deckle
// mould, tangled long cotton and bast fibres, warm pulp mottling, and soft
// crease lines where sheets were folded around the lantern frame.

const SPAN = 0.7;

const paper: Surface = {
  name: 'paper',
  span: SPAN,
  depth: 0.012,
  base: 0xfff2d8,
  accent: 0xcab087,
  blend: 'mul',
  cavity: 0.32,
  paint(f) {
    const n = f.size;
    const { h, tone, tint } = f;

    // Base pulp tooth + faint horizontal laid lines (mould ribs).
    f.each((i, u, v) => {
      const mottle = fbm(31, u, v, 4, 4, 0.52);
      const grain = fbm(37, u, v, 16, 3, 0.5);
      const rib = Math.sin(v * Math.PI * 2 * 24 + fbm(41, u, v, 6, 2) * 0.45) * 0.5 + 0.5;
      const chain = Math.pow(Math.max(0, Math.cos(u * Math.PI * 2 * 4)), 28);
      const crease = Math.pow(ridged(43, u, v, 3, 2, 0.45), 6);
      h[i] = 0.5 + mottle * 0.16 + grain * 0.07 + rib * 0.08 + chain * 0.05 - crease * 0.16;
      tone[i] = 0.5 + mottle * 0.06 + grain * 0.03 + (rib - 0.5) * 0.03 - crease * 0.05;
      tint[i] = sat(0.08 + (0.5 - mottle) * 0.16 + crease * 0.18);
    });

    // Scatter short & long pressed mulberry fibres that wrap across seams.
    const spots = scatter(53, 18, 1);
    const fibres = new Float32Array(n * n);
    for (let s = 0; s < spots.length; s++) {
      const sp = spots[s];
      const ang = sp.a * Math.PI * 2;
      const len = 0.028 + sp.b * 0.065;
      const steps = Math.max(8, Math.ceil(len * n * 1.6));
      const curve = (hash(59, s, 0) - 0.5) * 0.9;
      const thick = 0.45 + hash(61, s, 1) * 0.9;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const a = ang + (t - 0.5) * curve;
        const u = sp.u + Math.cos(a) * (t - 0.5) * len;
        const v = sp.v + Math.sin(a) * (t - 0.5) * len;
        const taper = Math.sin(t * Math.PI);
        const x = ((Math.floor(u * n) % n) + n) % n;
        const y = ((Math.floor(v * n) % n) + n) % n;
        const i = y * n + x;
        const val = taper * (0.28 + 0.42 * thick);
        if (val > fibres[i]) fibres[i] = val;
      }
    }
    const softFibres = blur(fibres, n, Math.max(1, n / 512), 1);

    // Warm faint pulp flecks and pressed petals/specks.
    f.each((i, u, v) => {
      const fb = softFibres[i];
      const speck = smooth(0.79, 0.89, noise(67, u, v, 24) * 0.5 + 0.5);
      h[i] = sat(h[i] + fb * 0.14 - speck * 0.03);
      tone[i] = sat(tone[i] + fb * 0.05 - speck * 0.12);
      tint[i] = sat(mix(tint[i], 0.55, fb * 0.32) + speck * 0.42);
    });
  },
};

export default paper;

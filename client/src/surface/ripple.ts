import { cell, cells, fbm, noise, smooth, stretch, type Surface } from './kit.ts';

// Wind ripples on open water. The water shader slides three copies of this over
// each other at different sizes, so it only has to be one honest patch of
// wavelets: several wave trains crossing at odd angles, each with a sharpened
// crest, and a scatter of small dimples where they collide.

/** whole-number wave counts across and up (so each train tiles), strength, and how peaked the crest is */
const TRAINS = [
  [3, 1, 1.0, 1.6],
  [-2, 4, 0.8, 1.9],
  [5, -3, 0.62, 2.2],
  [7, 4, 0.4, 2.6],
  [-6, 7, 0.34, 2.4],
  [11, -2, 0.2, 3.0],
] as const;

const ripple: Surface = {
  name: 'ripple',
  span: 8,
  depth: 0.16,
  base: 0x2a7f8c,
  accent: 0xffffff,
  blend: 'mul',
  cavity: 0,
  paint(f) {
    const c = cell();
    f.each((i, u, v) => {
      // Bend the trains so no crest runs straight for long, and let each one swell and die away from place to place.
      const wu = u + fbm(11, u, v, 2, 3) * 0.11;
      const wv = v + fbm(12, u, v, 2, 3) * 0.11;
      const mood = [noise(13, u, v, 3), noise(14, u, v, 4), noise(15, u, v, 5)];
      let h = 0;
      let crest = 0;
      for (let k = 0; k < TRAINS.length; k++) {
        const [kx, ky, amp, peak] = TRAINS[k];
        const wave = 0.5 + 0.5 * Math.sin((kx * wu + ky * wv) * 6.2832 + k * 1.7 + mood[k % 3] * 2.2);
        const sharp = wave ** peak * amp * (0.55 + 0.75 * Math.max(0, 0.5 + mood[(k + 1) % 3]));
        h += sharp;
        crest += sharp * wave ** (peak * 3);
      }
      cells(31, wu, wv, 17, 1, c);
      h += (1 - smooth(0, 0.62, c.d1)) * 0.22 * (0.4 + c.id);
      f.h[i] = h;
      f.tone[i] = crest;
    });
    stretch(f.h);
    // Tone marks the tops of the waves, where the water shader lets the sun glint.
    stretch(f.tone);
  },
};

export default ripple;

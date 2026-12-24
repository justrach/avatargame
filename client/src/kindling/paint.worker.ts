import { buildField, METRES, N, rim } from '../../../shared/kindling.ts';
import { clamp, noise2, smoothstep } from '../../../shared/noise.ts';
import { realmSeed, WorldGen } from '../../../shared/world.ts';

// Paints the ground of one round as a picture, looking straight down, by daylight. The
// board shader decides which parts of it are lit. Several of these work on bands of the
// same picture at once.

export const PX = 4; // pixels to a cell

export interface PaintJob {
  realm: string;
  round: number;
  /** rows of the picture to paint, from and up to */
  from: number;
  to: number;
  /** also send the field itself: what is where, and the landmarks */
  field: boolean;
}

//            Lowmeadow       Copperwood     Glass Dunes      Pale Reach       Mirefen
const TONE = [[134, 172, 78], [186, 128, 62], [232, 200, 140], [214, 226, 240], [92, 134, 108]];

self.onmessage = (e: MessageEvent<PaintJob>) => {
  const { realm, round, from, to, field: wanted } = e.data;
  const f = buildField(realm, round);
  if (wanted) postMessage({ round, field: { ...f } });
  const gen = new WorldGen(realmSeed(realm), 4);
  const W = N * PX;
  const step = METRES / PX;
  const out = new Uint8ClampedArray(W * (to - from) * 4);
  let above = new Float32Array(W);
  let row = new Float32Array(W);
  const height = (x: number, y: number) => gen.carve(f.cx + (x + 0.5 - W / 2) * step, f.cz + (y + 0.5 - W / 2) * step);
  for (let x = 0; x < W; x++) above[x] = height(x, from - 1);
  for (let y = from; y < to; y++) {
    for (let x = 0; x < W; x++) {
      const h = (row[x] = height(x, y));
      const wx = f.cx + (x + 0.5 - W / 2) * step;
      const wz = f.cz + (y + 0.5 - W / 2) * step;
      const up = above[x];
      const left = x ? row[x - 1] : h;
      let r = 0;
      let g = 0;
      let b = 0;
      let water = 0;
      if (h < 0.3) {
        const d = clamp(-h / 5, 0, 1);
        r = 92 - d * 58;
        g = 168 - d * 88;
        b = 184 - d * 62;
        water = smoothstep(0.3, -0.4, h);
      } else if (h < 1.5) [r, g, b] = [226, 208, 160];
      else {
        const { w } = gen.climate(wx, wz);
        for (let k = 0; k < 5; k++) {
          r += w[k] * TONE[k][0];
          g += w[k] * TONE[k][1];
          b += w[k] * TONE[k][2];
        }
        // Woods read as clumps of crowns, dunes as ripples, everything else as uneven ground.
        const wood = w[1] + w[0] * 0.45 + w[4] * 0.6 + w[3] * 0.35;
        const crown = noise2(round + 3, wx / 7, wz / 7) * smoothstep(-0.2, 0.35, noise2(round + 4, wx / 70, wz / 70));
        const dark = crown > 0.22 ? -34 * wood : crown > 0.14 ? 12 * wood : 0;
        const ripple = w[2] * Math.max(0, noise2(round + 5, (wx + wz * 0.4) / 9, wz / 46)) * 22;
        const mottle = noise2(round + 6, wx / 26, wz / 26) * 9;
        r += dark + ripple + mottle;
        g += dark + ripple + mottle;
        b += dark * 0.7 + ripple * 0.6 + mottle;
        const snow = smoothstep(40, 52, h);
        r += (236 - r) * snow;
        g += (238 - g) * snow;
        b += (248 - b) * snow;
      }
      if (h >= 0.3) {
        // Sun from the north-west, and a contour every 8 metres.
        const slope = clamp((h - up + h - left) * 17, -62, 48);
        const line = Math.floor(h / 8) !== Math.floor(up / 8) || Math.floor(h / 8) !== Math.floor(left / 8) ? -20 : 0;
        r += slope + line;
        g += slope + line;
        b += slope * 0.85 + line;
      }
      // Past the edge of the board the picture falls away into the dark.
      const k = 1 - smoothstep(0.97, 1.07, rim(round, x / PX - 0.5, y / PX - 0.5));
      const o = ((y - from) * W + x) * 4;
      out[o] = 23 + (r - 23) * k;
      out[o + 1] = 18 + (g - 18) * k;
      out[o + 2] = 40 + (b - 40) * k;
      out[o + 3] = 255 - water * 200 * k;
    }
    [above, row] = [row, above];
  }
  postMessage({ round, from, to, picture: out }, { transfer: [out.buffer] });
};

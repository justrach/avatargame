import { expect, test } from 'vitest';
import bark from '../client/src/surface/bark.ts';
import cloth from '../client/src/surface/cloth.ts';
import dirt from '../client/src/surface/dirt.ts';
import { pack } from '../client/src/surface/kit.ts';
import masonry from '../client/src/surface/masonry.ts';
import paper from '../client/src/surface/paper.ts';
import pavers from '../client/src/surface/pavers.ts';
import planks from '../client/src/surface/planks.ts';
import rock from '../client/src/surface/rock.ts';
import sand from '../client/src/surface/sand.ts';
import thatch from '../client/src/surface/thatch.ts';
import turf from '../client/src/surface/turf.ts';

for (const surface of [cloth, pavers, turf, sand, paper, bark, masonry, dirt, planks, rock, thatch]) {
  test.each([256, 512, 768])(`${surface.name} tiles and preserves the base colour's brightness at %i px`, (n) => {
    const { a, b } = pack(surface, n);
    const repeat = pack(surface, n);
    expect(Buffer.compare(a, repeat.a)).toBe(0);
    expect(Buffer.compare(b, repeat.b)).toBe(0);
    // The neighbours across a repeat should be about as alike as adjacent
    // texels inside the tile. Compare height, tone and tint as in scripts/surface.ts.
    const distance = (i: number, j: number) =>
      Math.abs(a[i * 4 + 2] - a[j * 4 + 2]) +
      Math.abs(a[i * 4 + 3] - a[j * 4 + 3]) +
      Math.abs(b[i] - b[j]);
    let tone = 0;
    let across = 0;
    let up = 0;
    let edgeX = 0;
    let edgeY = 0;
    for (let i = 0; i < n * n; i++) {
      tone += a[i * 4 + 3];
      if (i % n) across += distance(i, i - 1);
      else edgeX += distance(i, i + n - 1);
      if (i >= n) up += distance(i, i - n);
      else edgeY += distance(i, i + n * (n - 1));
    }
    expect(edgeX * (n - 1)).toBeLessThan(1.8 * across);
    expect(edgeY * (n - 1)).toBeLessThan(1.8 * up);
    expect(Math.abs(tone / (255 * n * n) - 0.5)).toBeLessThan(0.03);
  });
}

// Paint one surface and save a lit picture of it, so it can be judged without
// starting the game.
//
//   node scripts/surface.ts bark
//   node scripts/surface.ts cloth --base 0xc85a3c --sun 60 --out /some/folder
//
// The picture is 1536 x 1024:
//   left   two repeats each way, one texel per pixel: look here for seams and edges
//   top right     as seen in play, one centimetre per pixel (5 m across)
//   bottom right  from far off, six centimetres per pixel (31 m across): look here for repetition
// Light comes from the upper left, low in the sky. v points up the picture.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { pack, type Surface } from '../client/src/surface/kit.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : args[i + 1];
};
const name = args[0];
if (!name || name.startsWith('--')) {
  console.error('usage: node scripts/surface.ts <name> [--size 512] [--base 0xrrggbb] [--sun 35] [--out folder]');
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
const size = +opt('size', '512');
const outDir = resolve(opt('out', resolve(import.meta.dirname, '../.surf')));
const s: Surface = (await import(join(here, '../client/src/surface', name + '.ts'))).default;
const base = +opt('base', String(s.base));
const sunUp = (+opt('sun', '35') * Math.PI) / 180;

pack(s, size);
const p = pack(s, size);

// ------------------------------------------------------------------- mipmaps
interface Mip {
  n: number;
  a: Float32Array; // nx, ny, h, tone, tint
}
const mips: Mip[] = [];
{
  let n = size;
  let a = new Float32Array(n * n * 5);
  for (let i = 0; i < n * n; i++) {
    for (let k = 0; k < 4; k++) a[i * 5 + k] = p.a[i * 4 + k] / 255;
    a[i * 5 + 4] = p.b[i] / 255;
  }
  mips.push({ n, a });
  while (n > 1) {
    const m = n >> 1;
    const b = new Float32Array(m * m * 5);
    for (let y = 0; y < m; y++)
      for (let x = 0; x < m; x++)
        for (let k = 0; k < 5; k++) b[(y * m + x) * 5 + k] = (a[(2 * y * n + 2 * x) * 5 + k] + a[(2 * y * n + 2 * x + 1) * 5 + k] + a[((2 * y + 1) * n + 2 * x) * 5 + k] + a[((2 * y + 1) * n + 2 * x + 1) * 5 + k]) / 4;
    mips.push({ n: m, a: b });
    n = m;
    a = b;
  }
}
const texel = new Float32Array(5);
const tmp = new Float32Array(5);
function bilinear(m: Mip, u: number, v: number, out: Float32Array) {
  const x = u * m.n - 0.5;
  const y = v * m.n - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const w = (k: number) => ((k % m.n) + m.n) % m.n;
  const i00 = (w(y0) * m.n + w(x0)) * 5;
  const i10 = (w(y0) * m.n + w(x0 + 1)) * 5;
  const i01 = (w(y0 + 1) * m.n + w(x0)) * 5;
  const i11 = (w(y0 + 1) * m.n + w(x0 + 1)) * 5;
  for (let k = 0; k < 5; k++) out[k] = (m.a[i00 + k] * (1 - fx) + m.a[i10 + k] * fx) * (1 - fy) + (m.a[i01 + k] * (1 - fx) + m.a[i11 + k] * fx) * fy;
}
function sample(u: number, v: number, lod: number) {
  const l = Math.max(0, Math.min(mips.length - 1, lod));
  const l0 = Math.floor(l);
  bilinear(mips[l0], u, v, texel);
  if (l > l0) {
    bilinear(mips[Math.min(mips.length - 1, l0 + 1)], u, v, tmp);
    for (let k = 0; k < 5; k++) texel[k] += (tmp[k] - texel[k]) * (l - l0);
  }
}

// -------------------------------------------------------------------- shading
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c: number) => Math.round(255 * (c <= 0 ? 0 : c >= 1 ? 1 : c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
const rgb = (hex: number) => [lin(((hex >> 16) & 255) / 255), lin(((hex >> 8) & 255) / 255), lin((hex & 255) / 255)];
const B = rgb(base);
const A = rgb(s.accent);
const L = [-Math.cos(sunUp) * 0.7071, Math.cos(sunUp) * 0.7071, Math.sin(sunUp)];
const W = size * 2 + 512;
const H = Math.max(size * 2, 1024);
const img = new Uint8Array(W * H * 3).fill(24);

/** Same sums as the game's shader: tint picks the colour, tone scales it, the normal catches the sun. */
function shade(px: number, py: number) {
  const nx = texel[0] * 2 - 1;
  const ny = texel[1] * 2 - 1;
  const nz = Math.sqrt(Math.max(0.0001, 1 - nx * nx - ny * ny));
  const light = 0.4 * (0.8 + 0.2 * nz) + (0.6 * Math.max(0, nx * L[0] + ny * L[1] + nz * L[2])) / L[2];
  const k = texel[3] * 2 * light;
  const t = texel[4];
  for (let c = 0; c < 3; c++) {
    const col = s.blend === 'mix' ? B[c] + (A[c] - B[c]) * t : B[c] * (1 + (A[c] - 1) * t);
    img[(py * W + px) * 3 + c] = srgb(col * k);
  }
}
function panel(x0: number, y0: number, w: number, h: number, metresPerPixel: number) {
  const perPixel = metresPerPixel / s.span; // repeats per pixel
  const lod = Math.log2(perPixel * size);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      sample((x + 0.5) * perPixel, (h - y - 0.5) * perPixel, lod);
      shade(x0 + x, y0 + y);
    }
}
panel(0, 0, size * 2, size * 2, s.span / size);
panel(size * 2, 0, 512, 510, 0.01);
panel(size * 2, 514, 512, 510, 0.06);

// ------------------------------------------------------------------------ png
function png(w: number, h: number, data: Uint8Array): Buffer {
  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rows.set(data.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
mkdirSync(outDir, { recursive: true });
const file = join(outDir, name + '.png');
writeFileSync(file, png(W, H, img));

// ---------------------------------------------------------------------- stats
const n = size * size;
let toneSum = 0;
let toneLo = 1;
let toneHi = 0;
let tintSum = 0;
let hLo = 1;
let hHi = 0;
let steep = 0;
const tilts = new Float32Array(n);
for (let i = 0; i < n; i++) {
  const t = p.a[i * 4 + 3] / 255;
  toneSum += t;
  toneLo = Math.min(toneLo, t);
  toneHi = Math.max(toneHi, t);
  tintSum += p.b[i] / 255;
  const h = p.a[i * 4 + 2] / 255;
  hLo = Math.min(hLo, h);
  hHi = Math.max(hHi, h);
  const nx = p.a[i * 4] / 127.5 - 1;
  const ny = p.a[i * 4 + 1] / 127.5 - 1;
  tilts[i] = (Math.asin(Math.min(1, Math.hypot(nx, ny))) * 180) / Math.PI;
  if (tilts[i] > 70) steep++;
}
tilts.sort();
// A seam shows as a jump across the wrap that is bigger than jumps elsewhere.
const jump = (k: number, axis: 0 | 1) => {
  let sum = 0;
  for (let j = 0; j < size; j++) {
    const a = axis ? j * size + k : k * size + j;
    const b = axis ? j * size + ((k + 1) % size) : ((k + 1) % size) * size + j;
    for (const c of [2, 3]) sum += Math.abs(p.a[a * 4 + c] - p.a[b * 4 + c]);
    sum += Math.abs(p.b[a] - p.b[b]);
  }
  return sum;
};
const seam = ([0, 1] as const).map((axis) => {
  let inside = 0;
  for (let k = 0; k < size - 1; k++) inside += jump(k, axis);
  return jump(size - 1, axis) / Math.max(1, inside / (size - 1));
});
const mean = toneSum / n;
const flag = (ok: boolean) => (ok ? 'ok  ' : 'WARN');
console.log(`${name}: ${size}px, span ${s.span} m, depth ${s.depth} m, base #${base.toString(16).padStart(6, '0')}`);
console.log(`${flag(p.ms < 150)} paint ${p.ms.toFixed(0)} ms (aim under 150)`);
console.log(`${flag(Math.abs(mean - 0.5) < 0.03)} tone mean ${mean.toFixed(3)} (aim 0.47 to 0.53), range ${toneLo.toFixed(2)} to ${toneHi.toFixed(2)}`);
console.log(`${flag(hHi - hLo > 0.6)} height range ${hLo.toFixed(2)} to ${hHi.toFixed(2)} (aim to use most of 0 to 1)`);
console.log(`${flag(seam[0] < 1.8 && seam[1] < 1.8)} seam jump ${seam[0].toFixed(2)} across, ${seam[1].toFixed(2)} up (1 is seamless, over 1.8 shows)`);
console.log(`${flag(steep / n < 0.08)} tilt median ${tilts[n >> 1].toFixed(0)} deg, 95th ${tilts[Math.floor(n * 0.95)].toFixed(0)} deg, ${((steep / n) * 100).toFixed(1)}% steeper than 70 deg (aim under 8%)`);
console.log(`     tint covers ${((tintSum / n) * 100).toFixed(1)}%`);
console.log(file);

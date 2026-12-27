import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';

const movies = process.argv.slice(2);
if (movies.length !== 4 || movies.some(file => !statSync(file).isFile() || !statSync(file).size)) {
  throw new Error('Usage: node broadcast/pack.mjs <guide-1080.mp4> <guide-720.mp4> <short-1080.mp4> <short-4k.mp4>');
}

// The per-asset limit applies to individual files, including large MP4s.
const partSize = 12 * 1024 * 1024;
const dist = join(import.meta.dirname, 'dist');
rmSync(dist, { recursive: true, force: true });
cpSync(join(import.meta.dirname, 'public'), dist, { recursive: true });
mkdirSync(join(dist, 'parts'));

async function pack(name, file) {
  const hash = createHash('sha256');
  const parts = [];
  let size = 0;
  const source = await open(file);
  try {
    const buffer = Buffer.allocUnsafe(partSize);
    while (true) {
      const { bytesRead } = await source.read(buffer);
      if (!bytesRead) break;
      const chunk = buffer.subarray(0, bytesRead);
      const path = `/parts/${name}-${parts.length}.bin`;
      writeFileSync(join(dist, path), chunk);
      parts.push({ path, offset: size, size: bytesRead });
      hash.update(chunk);
      size += bytesRead;
    }
  } finally {
    await source.close();
  }
  console.log(`${name}.mp4: ${size} bytes in ${parts.length} parts`);
  return { size, etag: `"${hash.digest('hex')}"`, parts };
}

const manifest = {
  '/wickwild.mp4': await pack('wickwild', movies[0]),
  '/wickwild-720.mp4': await pack('wickwild-720', movies[1]),
  '/first-light.mp4': await pack('first-light', movies[2]),
  '/first-light-4k.mp4': await pack('first-light-4k', movies[3]),
};
mkdirSync(join(import.meta.dirname, '.wrangler'), { recursive: true });
writeFileSync(join(import.meta.dirname, '.wrangler/films.json'), JSON.stringify(manifest));

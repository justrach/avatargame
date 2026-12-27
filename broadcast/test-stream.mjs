import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { unstable_dev } from 'wrangler';

// Exercise real Worker streams and asset bindings without touching a release.
test('seekable movie delivery', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wickwild-stream-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['pack.mjs', 'worker.js', 'wrangler.jsonc']) {
    copyFileSync(join(import.meta.dirname, name), join(dir, name));
  }
  mkdirSync(join(dir, 'public'));
  writeFileSync(join(dir, 'public/index.html'), 'Player');
  const boundary = 12 * 1024 * 1024;
  const movie = Buffer.alloc(2 * boundary + 123, '123456789abcdef');
  writeFileSync(join(dir, 'demo.mp4'), movie);
  writeFileSync(join(dir, 'short.mp4'), 'short');
  execFileSync(process.execPath, ['pack.mjs', 'demo.mp4', 'short.mp4', 'short.mp4', 'short.mp4'], { cwd: dir });
  const server = await unstable_dev(join(dir, 'worker.js'), {
    config: join(dir, 'wrangler.jsonc'),
    local: true, port: 0, logLevel: 'error',
    experimental: { disableExperimentalWarning: true, watch: false },
  });
  t.after(() => server.stop());
  const get = (headers, method = 'GET') => server.fetch('/wickwild.mp4', { method, headers });
  assert.equal(await (await server.fetch('/')).text(), 'Player');
  assert.equal((await server.fetch('/parts/wickwild-0.bin')).status, 404);
  const head = await get({}, 'HEAD');
  assert.equal(head.headers.get('content-length'), String(movie.length));
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(head.headers.get('content-type'), 'video/mp4');
  const tag = head.headers.get('etag');
  assert.ok(tag);
  assert.equal((await get({ 'If-None-Match': tag })).status, 304);
  for (const [range, start, end] of [
    ['0-1', 0, 1],
    ['-9', movie.length - 9, movie.length - 1],
    [`${boundary - 4}-${boundary + 2}`, boundary - 4, boundary + 2],
    [`${2 * boundary}-`, 2 * boundary, movie.length - 1],
    [`${movie.length - 1}-99999999`, movie.length - 1, movie.length - 1],
  ]) {
    const response = await get({ Range: 'bytes=' + range, 'If-Range': tag });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${movie.length}`);
    assert.equal(response.headers.get('content-length'), String(end - start + 1));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), movie.subarray(start, end + 1));
  }
  for (const range of ['-', '-0', '5-2', `${movie.length}-`, '0-2,4-6']) {
    const invalid = await get({ Range: 'bytes=' + range });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('content-range'), `bytes */${movie.length}`);
  }
  const seek = await get({ Range: 'bytes=0-' });
  await seek.body.cancel();
  const full = await get({ Range: 'bytes=0-1', 'If-Range': '"old"' });
  assert.equal(full.status, 200);
  assert.ok(Buffer.from(await full.arrayBuffer()).equals(movie));
  const download = await server.fetch('/first-light.mp4?download');
  assert.match(download.headers.get('content-disposition'), /attachment; filename="first-light.mp4"/);
  assert.equal(await download.text(), 'short');
  for (const name of ['first-light-4k', 'wickwild-720']) {
    assert.equal(await (await server.fetch('/' + name + '.mp4')).text(), 'short');
  }
});

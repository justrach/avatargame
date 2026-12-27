import films from './.wrangler/films.json';

// A single range covers the initial Safari probe, seeking and normal playback.
function byteRange(value, size) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end ? [start, end] : null;
}

// ASSETS can return a full file even for a byte probe. Trim just the boundary
// parts in the Worker and pipe the others directly, respecting backpressure.
async function stream(assets, url, parts, start, end, output) {
  try {
    for (const part of parts) {
      const from = Math.max(0, start - part.offset);
      const to = Math.min(part.size, end + 1 - part.offset);
      if (from >= to) continue;
      const asset = await assets.fetch(new URL(part.path, url));
      if (asset.status !== 200) throw new Error(`Missing movie part ${part.path}`);
      let body = asset.body;
      if (from || to !== part.size) {
        let pos = 0;
        body = body.pipeThrough(new TransformStream({
          transform(chunk, controller) {
            const left = Math.max(0, from - pos);
            const right = Math.min(chunk.length, to - pos);
            if (left < right) controller.enqueue(chunk.subarray(left, right));
            pos += chunk.length;
            if (pos >= to) controller.terminate();
          },
        }));
      }
      await body.pipeTo(output, { preventClose: true });
    }
    await output.close();
  } catch (error) {
    // A player can cancel the previous read on every seek.
    await output.abort(error).catch(() => {});
  }
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/parts/')) return new Response(null, { status: 404 });
    const film = films[url.pathname];
    if (!film) return env.ASSETS.fetch(request);
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const { size, etag, parts } = film;
    const headers = new Headers({
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=0, must-revalidate, no-transform',
      ETag: etag,
    });
    if (url.searchParams.has('download')) {
      headers.set('Content-Disposition', `attachment; filename="${url.pathname.slice(1)}"`);
    }
    if (request.headers.get('If-None-Match') === etag) {
      return new Response(null, { status: 304, headers });
    }
    const validator = request.headers.get('If-Range');
    const partial = request.method === 'GET' && request.headers.has('Range') && (!validator || validator === etag);
    const range = partial ? byteRange(request.headers.get('Range'), size) : [0, size - 1];
    if (!range) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    const [start, end] = range;
    if (partial) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end + 1 - start));
    if (request.method === 'HEAD') return new Response(null, { headers });

    const bytes = new FixedLengthStream(end + 1 - start);
    void stream(env.ASSETS, url, parts, start, end, bytes.writable);
    return new Response(bytes.readable, { status: partial ? 206 : 200, headers });
  },
};

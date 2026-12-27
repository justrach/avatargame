import sizes from './.wrangler/sizes.json';

// Mobile video players probe a couple of bytes before requesting the movie.
// Static assets may return the whole file even for a single-byte request.
export default {
  async fetch(request, env) {
    const asset = await env.ASSETS.fetch(request);
    const size = sizes[new URL(request.url).pathname];
    if (asset.status !== 200 || !size) return asset;
    const headers = new Headers(asset.headers);
    headers.set('Accept-Ranges', 'bytes');
    const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '');
    const match = request.headers.get('If-Range');
    if (request.method !== 'GET' || !range || (!range[1] && !range[2]) ||
        (match && match !== headers.get('ETag'))) {
      return new Response(asset.body, { headers });
    }

    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) {
      await asset.body.cancel();
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    if (start === 0 && end === size - 1) return new Response(asset.body, { status: 206, headers });

    // Bound memory to a chunk per viewer and stop reading at the last byte.
    let offset = 0;
    const slice = new TransformStream({
      transform(chunk, controller) {
        const from = Math.max(0, start - offset);
        const to = Math.min(chunk.length, end + 1 - offset);
        if (from < to) controller.enqueue(chunk.subarray(from, to));
        offset += chunk.length;
        if (offset > end) controller.terminate();
      },
    });
    const bytes = new FixedLengthStream(end - start + 1);
    asset.body.pipeThrough(slice).pipeTo(bytes.writable).catch(() => {
      // A seek can cancel the previous request before the last byte arrives.
    });
    return new Response(bytes.readable, { status: 206, headers });
  },
};

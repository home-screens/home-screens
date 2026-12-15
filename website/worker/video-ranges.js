// Answers partial requests for /videos/*.
//
// Cloudflare's static file hosting sends the whole file whatever part a browser
// asks for. Safari will not play a video served that way, and no browser can
// skip ahead in one. wrangler.jsonc sends only /videos/* through this Worker;
// every other path is served as a plain static file and never runs it.
//
// The static host does not tell a Worker how big a file is, so the deploy step
// (scripts/check-tour-video.mjs) writes the sizes to /videos/sizes.json.

const CACHE = 'public, max-age=604800';

/** The first and last byte a Range header asks for, or null when it cannot be met. */
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;
  let start;
  let end;
  if (match[1] === '') {
    // "bytes=-500": the last 500 bytes.
    const tail = Number(match[2]);
    if (tail === 0) return null;
    start = Math.max(0, size - tail);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start > end || start >= size) return null;
  return { start, end };
}

/** Copies bytes start..end of `body` into `writable`, then stops reading. */
async function copySlice(body, writable, start, end) {
  const reader = body.getReader();
  const writer = writable.getWriter();
  let offset = 0;
  try {
    while (offset <= end) {
      const { done, value } = await reader.read();
      if (done) break;
      const from = Math.max(start - offset, 0);
      const to = Math.min(end + 1 - offset, value.byteLength);
      if (to > from) await writer.write(value.subarray(from, to));
      offset += value.byteLength;
    }
    await writer.close();
  } catch {
    // The viewer went away or skipped again; there is nobody left to send to.
    await writer.abort().catch(() => {});
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** How many bytes the video at `url` has, or 0 when the deploy step did not record it. */
async function recordedSize(env, url) {
  const sizes = await env.ASSETS.fetch(new Request(new URL('/videos/sizes.json', url)));
  if (sizes.status !== 200) return 0;
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  const size = (await sizes.json().catch(() => ({})))[name];
  return Number.isInteger(size) && size > 0 ? size : 0;
}

const worker = {
  async fetch(request, env, ctx) {
    const wanted = request.headers.get('Range');
    const head = request.method === 'HEAD';
    if (request.method !== 'GET' && !head) return env.ASSETS.fetch(request);

    // Ask for the whole file: the static host ignores Range anyway.
    const asset = await env.ASSETS.fetch(new Request(request.url, { method: 'GET' }));
    if (asset.status !== 200 || !asset.body) return asset;
    const size = await recordedSize(env, request.url);
    // No recorded size: send the whole file, as the static host would have.
    if (!size) return asset;

    const headers = new Headers(asset.headers);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', CACHE);
    headers.set('Content-Length', String(size));

    if (!wanted) {
      if (head) await asset.body.cancel();
      if (head) return new Response(null, { status: 200, headers });
      const whole = new FixedLengthStream(size);
      ctx.waitUntil(asset.body.pipeTo(whole.writable).catch(() => {}));
      return new Response(whole.readable, { status: 200, headers });
    }

    const range = parseRange(wanted, size);
    if (!range) {
      await asset.body.cancel();
      headers.set('Content-Range', `bytes */${size}`);
      headers.delete('Content-Length');
      return new Response(null, { status: 416, headers });
    }

    const length = range.end - range.start + 1;
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    headers.set('Content-Length', String(length));
    if (head) {
      await asset.body.cancel();
      return new Response(null, { status: 206, headers });
    }

    const { readable, writable } = new FixedLengthStream(length);
    ctx.waitUntil(copySlice(asset.body, writable, range.start, range.end));
    return new Response(readable, { status: 206, headers });
  },
};

export default worker;

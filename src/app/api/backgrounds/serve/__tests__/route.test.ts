import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import sharp from 'sharp';
import { signMediaToken } from '@/lib/media-token';

// Controllable auth: `authRejects` simulates auth-enabled with no valid
// Bearer/session/IP credential; `secret` is the media-token signing secret.
const authState = vi.hoisted(() => ({ authRejects: false, secret: null as string | null }));

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {
    if (authState.authRejects) throw new Response('{"error":"Authentication required"}', { status: 401 });
  }),
  requireDisplayAuth: vi.fn(async () => {
    if (authState.authRejects) throw new Response('{"error":"Authentication required"}', { status: 401 });
  }),
  getMediaTokenSecret: vi.fn(async () => authState.secret),
  isAuthEnabled: vi.fn(async () => authState.secret !== null),
}));

const SECRET = 's'.repeat(64);
// 1000 distinguishable bytes so range assertions can verify exact slices
const VIDEO_BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));

let tmpDir: string;
let origCwd: () => string;
let bgsDir: string;

beforeEach(async () => {
  authState.authRejects = false;
  authState.secret = null;
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bg-serve-test-'));
  origCwd = process.cwd;
  process.cwd = () => tmpDir;
  bgsDir = path.join(tmpDir, 'public', 'backgrounds');
  await fs.mkdir(bgsDir, { recursive: true });
  vi.resetModules();
});

afterEach(async () => {
  process.cwd = origCwd;
  await fs.rm(tmpDir, { recursive: true, force: true });
});

async function getGET() {
  const mod = await import('@/app/api/backgrounds/serve/route');
  return mod.GET;
}

function makeRequest(params: Record<string, string>, headers?: Record<string, string>): NextRequest {
  const url = new URL('http://localhost/api/backgrounds/serve');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, { headers });
}

describe('video streaming with Range support', () => {
  beforeEach(async () => {
    await fs.writeFile(path.join(bgsDir, 'clip.mp4'), VIDEO_BYTES);
  });

  it('serves the full file with 200 when no Range header is sent', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('video/mp4');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('Content-Length')).toBe('1000');
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(VIDEO_BYTES)).toBe(true);
  });

  it('serves a mid-file range as 206 with exact bytes', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }, { range: 'bytes=100-199' }));
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 100-199/1000');
    expect(res.headers.get('Content-Length')).toBe('100');
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(VIDEO_BYTES.subarray(100, 200))).toBe(true);
  });

  it('serves an open-ended range to EOF', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }, { range: 'bytes=900-' }));
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 900-999/1000');
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(VIDEO_BYTES.subarray(900))).toBe(true);
  });

  it('returns 416 with the file size for an unsatisfiable range', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }, { range: 'bytes=5000-' }));
    expect(res.status).toBe(416);
    expect(res.headers.get('Content-Range')).toBe('bytes */1000');
  });

  it('returns 416 for a malformed Range header', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }, { range: 'bytes=oops' }));
    expect(res.status).toBe(416);
  });

  it('returns 404 for a missing video file', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'ghost.mp4' }));
    expect(res.status).toBe(404);
  });

  it('serves .webm and .mov with their video MIME types', async () => {
    const GET = await getGET();
    await fs.writeFile(path.join(bgsDir, 'a.webm'), VIDEO_BYTES);
    await fs.writeFile(path.join(bgsDir, 'b.mov'), VIDEO_BYTES);
    expect((await GET(makeRequest({ file: 'a.webm' }))).headers.get('Content-Type')).toBe('video/webm');
    expect((await GET(makeRequest({ file: 'b.mov' }))).headers.get('Content-Type')).toBe('video/quicktime');
  });
});

describe('media token gate (auth enabled, no Bearer/session)', () => {
  beforeEach(async () => {
    authState.authRejects = true;
    authState.secret = SECRET;
    await fs.writeFile(path.join(bgsDir, 'clip.mp4'), VIDEO_BYTES);
    await fs.writeFile(path.join(bgsDir, 'photo.jpg'), Buffer.from('jpeg-bytes'));
  });

  it('rejects a video request without a token', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }));
    expect(res.status).toBe(401);
  });

  it('accepts a video request with a valid token bound to the file', async () => {
    const GET = await getGET();
    const mt = signMediaToken(SECRET, 'clip.mp4');
    const res = await GET(makeRequest({ file: 'clip.mp4', mt }));
    expect(res.status).toBe(200);
  });

  it('rejects a token minted for a different file', async () => {
    const GET = await getGET();
    const mt = signMediaToken(SECRET, 'other.mp4');
    const res = await GET(makeRequest({ file: 'clip.mp4', mt }));
    expect(res.status).toBe(401);
  });

  it('rejects an expired token', async () => {
    const GET = await getGET();
    const mt = signMediaToken(SECRET, 'clip.mp4', -1000);
    const res = await GET(makeRequest({ file: 'clip.mp4', mt }));
    expect(res.status).toBe(401);
  });

  it('still rejects images without any credential', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'photo.jpg' }));
    expect(res.status).toBe(401);
  });

  it('accepts images with a Bearer credential (requireDisplayAuth passes)', async () => {
    authState.authRejects = false;
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'photo.jpg' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
  });
});

describe('auth disabled', () => {
  it('serves video without any token', async () => {
    await fs.writeFile(path.join(bgsDir, 'clip.mp4'), VIDEO_BYTES);
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'clip.mp4' }));
    expect(res.status).toBe(200);
  });
});

describe('path safety', () => {
  it('rejects traversal in the file parameter', async () => {
    const GET = await getGET();
    const res = await GET(makeRequest({ file: '../../etc/passwd' }));
    expect(res.status).toBe(400);
  });

  it('rejects traversal to a video outside the backgrounds root', async () => {
    await fs.writeFile(path.join(tmpDir, 'outside.mp4'), VIDEO_BYTES);
    const GET = await getGET();
    const res = await GET(makeRequest({ file: '../../outside.mp4' }));
    expect(res.status).toBe(400);
  });
});

describe('svg art', () => {
  it('serves svg as image/svg+xml with a no-scripts CSP header', async () => {
    const dir = path.join(bgsDir, 'calendar-art');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'party.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'calendar-art/party.svg' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; style-src 'unsafe-inline'");
  });

  it('serves jfif as image/jpeg (a JPEG spelling)', async () => {
    const dir = path.join(bgsDir, 'calendar-art');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'photo.jfif'), 'jpeg bytes');
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'calendar-art/photo.jfif' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
  });
});

describe('thumbnails (w= param)', () => {
  async function seedPng(name: string, width: number, height: number) {
    await fs.writeFile(path.join(bgsDir, name), await sharp({
      create: { width, height, channels: 3, background: '#cc2222' },
    }).png().toBuffer());
  }

  it('serves a WebP copy at the requested width and caches it under data/thumbnails', async () => {
    await seedPng('wide.png', 1600, 400);
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'wide.png', w: '480' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.width).toBe(480);
    expect(meta.height).toBe(120);
    expect(await fs.readdir(path.join(tmpDir, 'data', 'thumbnails'))).toHaveLength(1);
  });

  it('ignores a width that is not on the list and serves the original', async () => {
    await seedPng('wide.png', 1600, 400);
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'wide.png', w: '999' }));
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(1600);
  });

  it('leaves svg and gif whole even when a width is asked for', async () => {
    await fs.writeFile(path.join(bgsDir, 'art.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'art.svg', w: '480' }));
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
  });

  it('falls back to the original when the picture cannot be decoded', async () => {
    await fs.writeFile(path.join(bgsDir, 'broken.jpg'), 'not a jpeg');
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'broken.jpg', w: '480' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(await res.text()).toBe('not a jpeg');
  });

  it('still requires a credential for a thumbnail', async () => {
    authState.authRejects = true;
    await seedPng('wide.png', 100, 100);
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'wide.png', w: '480' }));
    expect(res.status).toBe(401);
  });
});

describe('wall copies (w= and h= params)', () => {
  async function seedPng(name: string, width: number, height: number) {
    await fs.writeFile(path.join(bgsDir, name), await sharp({
      create: { width, height, channels: 3, background: '#2266cc' },
    }).png().toBuffer());
  }

  it('serves a JPEG that still covers the box, with the original\'s tag', async () => {
    await seedPng('camera.png', 4000, 3000);
    const GET = await getGET();
    const original = await GET(makeRequest({ file: 'camera.png' }));
    const res = await GET(makeRequest({ file: 'camera.png', w: '1080', h: '1920' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('ETag')).toBe(original.headers.get('ETag'));
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([2560, 1920]);
  });

  it('serves the original when it is already about the size of the box', async () => {
    await seedPng('fits.png', 1080, 1920);
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'fits.png', w: '1080', h: '1920' }));
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(1080);
  });

  it('serves the original for a box that is not on the list, and never a grid tile', async () => {
    await seedPng('camera.png', 4000, 3000);
    const GET = await getGET();
    for (const box of [{ w: '1000', h: '1920' }, { w: '480', h: 'x' }]) {
      const res = await GET(makeRequest({ file: 'camera.png', ...box }));
      expect(res.headers.get('Content-Type')).toBe('image/png');
    }
    expect(await fs.readdir(path.join(tmpDir, 'data', 'thumbnails')).catch(() => [])).toEqual([]);
  });

  it('leaves gif whole', async () => {
    await fs.writeFile(path.join(bgsDir, 'party.gif'), 'GIF89a');
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'party.gif', w: '1080', h: '1920' }));
    expect(res.headers.get('Content-Type')).toBe('image/gif');
  });

  it('falls back to the original when the picture cannot be decoded', async () => {
    await fs.writeFile(path.join(bgsDir, 'broken.jpg'), 'not a jpeg');
    const GET = await getGET();
    const res = await GET(makeRequest({ file: 'broken.jpg', w: '1080', h: '1920' }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('not a jpeg');
  });
});

describe('image revalidation', () => {
  it('tags images by size and mtime, answers a matching If-None-Match with 304, and never expires them', async () => {
    await fs.writeFile(path.join(bgsDir, 'pic.jpg'), 'jpeg bytes');
    const GET = await getGET();
    const first = await GET(makeRequest({ file: 'pic.jpg' }));
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('no-cache');
    const etag = first.headers.get('ETag');
    expect(etag).toMatch(/^W\/"\d+-\d+"$/);

    const again = await GET(makeRequest({ file: 'pic.jpg' }, { 'if-none-match': etag! }));
    expect(again.status).toBe(304);
    expect(again.headers.get('ETag')).toBe(etag);

    // A replaced file (new size) gets a new tag, so the old one no longer matches.
    await fs.writeFile(path.join(bgsDir, 'pic.jpg'), 'different jpeg bytes');
    const replaced = await GET(makeRequest({ file: 'pic.jpg' }, { 'if-none-match': etag! }));
    expect(replaced.status).toBe(200);
    expect(replaced.headers.get('ETag')).not.toBe(etag);
  });

  it('lets the browser keep a picture asked for with its current version, and only that', async () => {
    await fs.writeFile(path.join(bgsDir, 'pic.jpg'), 'jpeg bytes');
    const version = String(Math.round((await fs.stat(path.join(bgsDir, 'pic.jpg'))).mtimeMs));
    const GET = await getGET();

    const kept = await GET(makeRequest({ file: 'pic.jpg', v: version }));
    expect(kept.status).toBe(200);
    expect(kept.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');

    // An address from before the file was replaced names a picture that is
    // gone: it is served, but never kept.
    const stale = await GET(makeRequest({ file: 'pic.jpg', v: String(Number(version) - 5000) }));
    expect(stale.status).toBe(200);
    expect(stale.headers.get('Cache-Control')).toBe('no-cache');
    for (const v of ['', '0', 'abc', `${version}.5`]) {
      expect((await GET(makeRequest({ file: 'pic.jpg', v }))).headers.get('Cache-Control'), v).toBe('no-cache');
    }
  });

  it('lets the browser keep a small copy asked for with the current version too', async () => {
    await fs.writeFile(path.join(bgsDir, 'wide.png'), await sharp({
      create: { width: 800, height: 200, channels: 3, background: '#cc2222' },
    }).png().toBuffer());
    const version = String(Math.round((await fs.stat(path.join(bgsDir, 'wide.png'))).mtimeMs));
    const GET = await getGET();
    const tile = await GET(makeRequest({ file: 'wide.png', w: '480', v: version }));
    expect(tile.headers.get('Content-Type')).toBe('image/webp');
    expect(tile.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
  });

  it('gives a thumbnail the same tag as its original', async () => {
    await fs.writeFile(path.join(bgsDir, 'wide.png'), await sharp({
      create: { width: 800, height: 200, channels: 3, background: '#cc2222' },
    }).png().toBuffer());
    const GET = await getGET();
    const original = await GET(makeRequest({ file: 'wide.png' }));
    const thumb = await GET(makeRequest({ file: 'wide.png', w: '320' }));
    expect(thumb.headers.get('ETag')).toBe(original.headers.get('ETag'));
    const cached = await GET(makeRequest({ file: 'wide.png', w: '320' }, { 'if-none-match': original.headers.get('ETag')! }));
    expect(cached.status).toBe(304);
  });
});

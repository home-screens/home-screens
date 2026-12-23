import { beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'fs';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { call, inHub, setUpStorageHub } from '../../../__tests__/storage-harness';

const mocks = vi.hoisted(() => ({ follow: vi.fn(), safe: vi.fn(async () => true), space: vi.fn(async (): Promise<{ freeBytes?: number }> => ({})) }));
vi.mock('@/lib/url-safety', async (orig) => ({ ...(await orig<object>()), isSafeExternalUrl: mocks.safe, isSafeLocalOrExternalUrl: mocks.safe }));
vi.mock('@/lib/plugin-proxy', async (orig) => ({ ...(await orig<object>()), followRedirectsWithValidation: mocks.follow }));
vi.mock('@/lib/library-files', async (orig) => ({ ...(await orig<object>()), volumeSpace: mocks.space }));

setUpStorageHub();

const imageFiles = () => fs.readdir(inHub('data/plugin-data/photos/images')).catch(() => []);

describe('plugin pictures', () => {
  beforeEach(() => {
    mocks.follow.mockReset();
    mocks.space.mockResolvedValue({});
  });

  const answer = (data: Uint8Array | string, init: ResponseInit = {}) => mocks.follow.mockImplementation(async () => ({ ok: true, response: new Response(data as BodyInit, init) }));
  const photo = (width = 40, height = 20) => sharp({ create: { width, height, channels: 3, background: 'red' } });
  const save = (key: string, extra: object = {}) => call('images', 'POST', { body: { key, url: 'https://pics.example.com/a.jpg', ...extra } });

  it('downloads, turns upright, strips the location and serves WebP', async () => {
    answer(await photo().jpeg().withExif({ IFD0: { Copyright: 'secret-place' } }).withMetadata({ orientation: 6 }).toBuffer());
    const { status, body } = await save('p1');
    expect(status).toBe(200);
    expect(body.image).toMatchObject({ key: 'p1', width: 20, height: 40 });
    const { GET } = await import('../serve/route');
    const served = await GET(new NextRequest(`http://hub${body.image.url}`), { params: Promise.resolve({ pluginId: 'photos' }) });
    expect(served.headers.get('content-type')).toBe('image/webp');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
  });

  it('makes a large photo smaller', async () => {
    answer(await photo(4000, 3000).jpeg().toBuffer());
    expect((await save('p1')).body.image).toMatchObject({ width: 2160, height: 1620 });
  });

  it('downloads a picture once, however many displays ask, until told to replace it', async () => {
    answer(await photo().png().toBuffer());
    const asked = await Promise.all([save('p1'), save('p1'), save('p1')]);
    expect(asked.map((a) => a.status)).toEqual([200, 200, 200]);
    await save('p1', { url: 'https://pics.example.com/a.jpg?signature=2' });
    expect(mocks.follow).toHaveBeenCalledTimes(1);
    answer(await photo(10, 10).png().toBuffer());
    expect((await save('p1', { replace: true })).body.image.width).toBe(10);
    expect(await imageFiles()).toHaveLength(1);
  });

  it('replaces a picture even while a plain save of it is running', async () => {
    answer(await photo().png().toBuffer());
    await save('p1');
    answer(await photo(10, 10).png().toBuffer());
    const [, replaced] = await Promise.all([save('p1'), save('p1', { replace: true })]);
    expect(replaced.body.image.width).toBe(10);
  });

  it('keeps a file two keys share until neither needs it', async () => {
    answer(await photo().png().toBuffer());
    await save('a'); await save('b');
    expect(await imageFiles()).toHaveLength(1);
    await call('images', 'DELETE', { query: '?key=a' });
    expect(await imageFiles()).toHaveLength(1);
    await call('images', 'DELETE', { query: '?key=b' });
    expect(await imageFiles()).toHaveLength(0);
  });

  it.each([
    ['a web page', '<html><script>alert(1)</script></html>'],
    ['an SVG', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>'],
  ])('refuses %s', async (_what, text) => {
    answer(text, { headers: { 'content-type': 'image/jpeg' } });
    expect((await save('p1')).body.code).toBe('not-a-picture');
    expect(await imageFiles()).toHaveLength(0);
  });

  it('refuses a cut off picture, one too large to unpack and one too big to download', async () => {
    const whole = await photo(400, 400).png().toBuffer();
    answer(whole.subarray(0, whole.length - 40));
    expect((await save('p1')).body.code).toBe('not-a-picture');
    // A header that claims 30000 by 30000 pixels.
    const bomb = Buffer.from(whole); bomb.writeUInt32BE(30000, 16); bomb.writeUInt32BE(30000, 20);
    answer(bomb);
    expect(['too-big', 'not-a-picture']).toContain((await save('p1')).body.code);
    answer('x', { headers: { 'content-length': String(16 * 1024 * 1024) } });
    expect((await save('p1')).body.code).toBe('too-big');
  });

  it('goes only where the plugin may, and says why a download failed', async () => {
    expect((await save('p1', { url: 'https://elsewhere.example.org/a.jpg' })).body.code).toBe('fetch-failed');
    expect(mocks.follow).not.toHaveBeenCalled();
    expect((await save('p1', { secretInjections: { header: { Authorization: '{{token}}' } } })).body.code).toBe('secret-missing');
    answer('gone', { status: 404 });
    expect((await save('p1')).body.code).toBe('fetch-failed');
  });

  it('saves none when the card is nearly full', async () => {
    mocks.space.mockResolvedValue({ freeBytes: 1024 });
    expect((await save('p1')).body.code).toBe('low-space');
  });
});

import { describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { inHub, setUpStorageHub } from '../../../../__tests__/storage-harness';

setUpStorageHub();

const SECRET = 'a'.repeat(64);
const lock = () => fs.writeFile(inHub('data/auth.json'), JSON.stringify({ passwordHash: 'x', cookieSecret: SECRET }));

async function serve(address: string, id = 'photos') {
  const { GET } = await import('../route');
  return GET(new NextRequest(`http://hub${address}`), { params: Promise.resolve({ pluginId: id }) });
}

async function savedAddress(id = 'photos') {
  const storage = await import('@/lib/plugin-storage');
  const { pluginImageAnswer } = await import('@/lib/plugin-image-http');
  const data = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).webp().toBuffer();
  return (await pluginImageAnswer(id, 'a', await storage.storePluginImage(id, 'a', data, { width: 4, height: 4 }))).url;
}

describe('serving a picture a plugin saved', () => {
  it('needs its signed address on a hub with a password, and that opens no other plugin', async () => {
    await lock();
    const url = await savedAddress();
    expect(url).toContain('&mt=');
    expect((await serve(url)).status).toBe(200);
    expect((await serve(url.split('&mt=')[0])).status).toBe(401);
    expect((await serve(url.replace('/photos/', '/other/'), 'other')).status).toBe(401);
  });

  it('answers only names the store gives', async () => {
    await savedAddress();
    for (const h of ['', '../data.json', '..%2Fimages.json', 'abc']) {
      expect((await serve(`/api/plugins/images/photos/serve?h=${h}`)).status).toBe(400);
    }
    expect((await serve(`/api/plugins/images/photos/serve?h=${'0'.repeat(64)}`)).status).toBe(404);
  });
});

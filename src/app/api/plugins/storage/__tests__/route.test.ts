import { describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import { NextRequest } from 'next/server';
import { call, inHub, install, put, setUpStorageHub } from '../../__tests__/storage-harness';

setUpStorageHub();

describe('letting go of what a plugin saved', () => {
  it('survives an update and goes with an uninstall, after a backup', async () => {
    await put('n', 1);
    await fs.rm(inHub('data/plugins/photos'), { recursive: true });
    await install('photos');
    expect((await call('data', 'GET')).body.entries).toHaveLength(1);
    const { DELETE } = await import('../../install/route');
    expect((await DELETE(new NextRequest('http://hub/api/plugins/install', { method: 'DELETE', body: JSON.stringify({ pluginId: 'photos' }) }))).status).toBe(200);
    await expect(fs.access(inHub('data/plugin-data/photos'))).rejects.toThrow();
    const { listAutoBackups } = await import('@/lib/auto-backup-files');
    expect((await listAutoBackups()).map((copy) => copy.beforeRemoval)).toEqual([true]);
  });

  it('clears one plugin and says what each keeps', async () => {
    await install('other');
    await put('n', 1);
    await call('data', 'PUT', { id: 'other', body: { key: 'n', value: 1 } });
    const { GET, DELETE } = await import('../route');
    const usage = async () => (await (await GET(new NextRequest('http://hub/api/plugins/storage'))).json()).plugins;
    expect(await usage()).toMatchObject({ photos: { entries: 1, images: 0 }, other: { entries: 1 } });
    await DELETE(new NextRequest('http://hub/api/plugins/storage', { method: 'DELETE', body: JSON.stringify({ pluginId: 'photos' }) }));
    expect(Object.keys(await usage())).toEqual(['other']);
  });
});

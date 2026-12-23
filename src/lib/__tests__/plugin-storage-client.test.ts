import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('../display-fetch', () => ({ displayFetch: fetchMock, DISPLAY_FETCH_LONG_TIMEOUT_MS: 60_000 }));
import { pluginStorageClient as sdk } from '../plugin-storage-client';

const answer = (body: unknown, status = 200) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
beforeEach(() => { fetchMock.mockReset(); });

describe('the storage calls a plugin makes', () => {
  it('rejects a read that failed, so it is never taken for nothing saved', async () => {
    answer({ entry: null });
    await expect(sdk.getData('p', 'k')).resolves.toBeNull();
    answer({ error: 'Failed to read plugin data' }, 500);
    await expect(sdk.getData('p', 'k')).rejects.toThrow('Failed to read plugin data');
    await expect(sdk.listImages('p')).rejects.toThrow();
    fetchMock.mockImplementation(async () => { throw new Error('offline'); });
    await expect(sdk.listData('p')).rejects.toThrow('offline');
  });

  it('answers a save that did not happen instead of throwing', async () => {
    fetchMock.mockRejectedValue(new TypeError('no network'));
    await expect(sdk.setData('p', 'k', 1)).resolves.toMatchObject({ ok: false, code: 'offline' });
    answer({ error: 'taken', code: 'conflict', current: { value: 2, revision: 'r2' } }, 409);
    await expect(sdk.setData('p', 'k', 1, { ifRevision: 'r1' })).resolves.toMatchObject({ ok: false, code: 'conflict', current: { value: 2, revision: 'r2' } });
    answer({ error: 'Failed' }, 500);
    await expect(sdk.removeImage('p', 'k')).resolves.toMatchObject({ ok: false, code: 'failed' });
  });

  it('sends "there was none" as null and leaves the check out when not asked', async () => {
    answer({ revision: 'r' });
    await sdk.setData('p', 'k', 1, { ifRevision: null });
    await sdk.setData('p', 'k', 1);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([{ key: 'k', value: 1, ifRevision: null }, { key: 'k', value: 1 }]);
  });

  it('gives the hub time to download a picture', async () => {
    answer({ image: { key: 'a', url: '/x' } });
    await expect(sdk.saveImage('p', 'a', { url: 'https://x.test/a.jpg' })).resolves.toEqual({ ok: true, image: { key: 'a', url: '/x' } });
    expect(fetchMock.mock.calls[0][1].timeoutMs).toBe(60_000);
  });
});

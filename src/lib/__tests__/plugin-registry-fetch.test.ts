import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetch = vi.fn();
vi.mock('@/lib/api-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-utils')>()),
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));

import { fetchRegistry, __resetRegistryCacheForTests } from '../plugins';

/**
 * The plugin list is fetched from GitHub. A hub that had the list and then
 * cannot refresh it (a DNS blip, a filter that blocks the address) keeps
 * serving the one it had; the panel used to say there were no plugins.
 */

const list = (name: string) => ({ plugins: [{ id: name }] });
const answers = (body: unknown) => mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z'), toFake: ['Date'] });
  mockFetch.mockReset();
  __resetRegistryCacheForTests();
});
afterEach(() => vi.useRealTimers());

describe('fetchRegistry', () => {
  it('asks once and serves that list for five minutes', async () => {
    answers(list('first'));
    expect(await fetchRegistry()).toEqual(list('first'));
    vi.advanceTimersByTime(4 * MINUTE);
    expect(await fetchRegistry()).toEqual(list('first'));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps serving the last good list when a refresh fails', async () => {
    answers(list('first'));
    await fetchRegistry();
    vi.advanceTimersByTime(6 * MINUTE);

    mockFetch.mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND'));
    expect(await fetchRegistry()).toEqual(list('first'));

    mockFetch.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    vi.advanceTimersByTime(2 * MINUTE);
    expect(await fetchRegistry()).toEqual(list('first'));
  });

  it('does not ask again for a minute after a failed refresh, then picks up the new list', async () => {
    answers(list('first'));
    await fetchRegistry();
    vi.advanceTimersByTime(6 * MINUTE);
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await fetchRegistry();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(30_000);
    expect(await fetchRegistry()).toEqual(list('first'));
    expect(mockFetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(31_000);
    answers(list('second'));
    expect(await fetchRegistry()).toEqual(list('second'));
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('still fails when there has never been a list, so the panel can say so', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await expect(fetchRegistry()).rejects.toThrow('offline');
    mockFetch.mockResolvedValueOnce(new Response('nope', { status: 404 }));
    await expect(fetchRegistry()).rejects.toThrow('Registry fetch failed: 404');
  });
});

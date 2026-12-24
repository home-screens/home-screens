import { afterEach, describe, expect, it, vi } from 'vitest';
import { serviceUserAgent } from '../remote-service-agent';
import { askService } from '../remote-service-fetch';

afterEach(() => { vi.unstubAllGlobals(); });

describe('how the hub names itself to the remote access service', () => {
  it('says its release and its helper', () => {
    expect(serviceUserAgent('1.18.0', '2026.5.0')).toBe('HomeScreensHub/1.18.0 cloudflared/2026.5.0');
    expect(serviceUserAgent('1.18.0-rc.2', '2026.5.0')).toBe('HomeScreensHub/1.18.0-rc.2 cloudflared/2026.5.0');
  });

  it('leaves the helper out on a computer it has none for', () => {
    expect(serviceUserAgent('1.18.0', null)).toBe('HomeScreensHub/1.18.0');
  });

  it('puts nothing in the header that is not part of a version', () => {
    expect(serviceUserAgent('1.18.0\r\nX-Evil: 1', ' 2026.5.0 (beta)')).toBe('HomeScreensHub/1.18.0X-Evil1 cloudflared/2026.5.0beta');
    expect(serviceUserAgent('', null)).toBe('HomeScreensHub/0.0.0');
    expect(serviceUserAgent('9'.repeat(200), null).length).toBeLessThan(60);
  });
});

describe('a request to the remote access service', () => {
  it('carries that name, the caller\'s own headers, no redirect and a deadline', async () => {
    const fetched = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetched);
    await askService('https://service.example/v1/hub', { method: 'POST', headers: { Authorization: 'Bearer hsk_x', 'User-Agent': 'something-else' }, body: '{"a":1}' }, 5000);
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe('https://service.example/v1/hub');
    expect(init).toMatchObject({ method: 'POST', body: '{"a":1}', cache: 'no-store', redirect: 'error' });
    // The caller's own word for itself never wins.
    expect(init!.headers).toEqual({ Authorization: 'Bearer hsk_x', 'User-Agent': expect.stringMatching(/^HomeScreensHub\/\d+\.\d+\.\d+\S*(?: cloudflared\/\S+)?$/) });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it('gives up with a TimeoutError once its deadline is up', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    await expect(askService('https://service.example/slow', { method: 'GET', headers: {} }, 20)).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { serviceUserAgent } from '../remote-service-agent';
import { askService } from '../remote-service-fetch';

/** The most of an answer in words that is read, as `remote-service-fetch.ts` has it. */
const SERVICE_ANSWER_MAX_BYTES = 64 * 1024;
import { createRemoteService } from '../remote-service';
import { createRemoteBackupService } from '../remote-backup-service';

afterEach(() => { vi.unstubAllGlobals(); });

describe('how the hub names itself to the remote access service', () => {
  it('says its release and its helper', () => {
    expect(serviceUserAgent('1.18.0', '2026.5.0')).toBe('HomeScreensHub/1.18.0 cloudflared/2026.5.0');
    expect(serviceUserAgent('1.18.0-rc.2', '2026.5.0')).toBe('HomeScreensHub/1.18.0-rc.2 cloudflared/2026.5.0');
  });

  it('says its relay helper too, which is how the service knows it may send the hub to a relay', () => {
    expect(serviceUserAgent('1.18.0', '2026.5.0', '0.72.1')).toBe('HomeScreensHub/1.18.0 cloudflared/2026.5.0 frpc/0.72.1');
    expect(serviceUserAgent('1.18.0', null, '0.72.1')).toBe('HomeScreensHub/1.18.0 frpc/0.72.1');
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
    expect(init!.headers).toEqual({ Authorization: 'Bearer hsk_x', 'User-Agent': expect.stringMatching(/^HomeScreensHub\/\d+\.\d+\.\d+\S*(?: cloudflared\/\S+)?(?: frpc\/\S+)?$/) });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it('gives up with a TimeoutError once its deadline is up', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    await expect(askService('https://service.example/slow', { method: 'GET', headers: {} }, 20)).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  describe('whose answer is longer than it may be', () => {
    /** An answer that never ends, and says how much of it was taken and whether it was let go. */
    function endless(headers: Record<string, string> = {}) {
      const seen = { bytes: 0, letGo: false };
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          seen.bytes += 16 * 1024;
          controller.enqueue(new Uint8Array(16 * 1024).fill(0x20));
        },
        cancel() { seen.letGo = true; },
      });
      vi.stubGlobal('fetch', async () => new Response(body, { status: 200, headers }));
      return seen;
    }
    const ask = (maxAnswerBytes?: number | null) => askService('https://service.example/v1/hub', { method: 'GET', headers: {}, ...(maxAnswerBytes === undefined ? {} : { maxAnswerBytes }) }, 5000);

    it('is read no further than that, and the connection is let go', async () => {
      const seen = endless();
      await expect((await ask()).json()).rejects.toMatchObject({ name: 'ServiceAnswerTooLongError' });
      expect(seen.letGo).toBe(true);
      // One piece past the most, and a little the stream had ready: nowhere near all there was.
      expect(seen.bytes).toBeLessThanOrEqual(SERVICE_ANSWER_MAX_BYTES + 64 * 1024);
    });

    it('is not read at all when it says so up front', async () => {
      const seen = endless({ 'Content-Length': String(SERVICE_ANSWER_MAX_BYTES + 1) });
      await expect(ask()).rejects.toMatchObject({ name: 'ServiceAnswerTooLongError' });
      expect(seen.letGo).toBe(true);
    });

    it('is the service not answering, to everything that asks it', async () => {
      endless();
      const fetchImpl = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array }) => askService(url, init, 5000);
      expect(await createRemoteService('https://service.example', fetchImpl).hubStanding(`hsk_${'a'.repeat(32)}`)).toMatchObject({ ok: false, reason: 'unreachable' });
      const backups = createRemoteBackupService('https://service.example', (url, init) => askService(url, { ...init, maxAnswerBytes: init.headers.Range ? 400 : undefined }, 5000));
      expect(await backups.list(`hsk_${'a'.repeat(32)}`)).toEqual({ ok: false, reason: 'unreachable' });
      vi.stubGlobal('fetch', async () => new Response(new Uint8Array(4096), { status: 206 }));
      expect(await backups.openStart(`hsk_${'a'.repeat(32)}`, '00000000-0000-4000-8000-000000000001', 400)).toEqual({ ok: false, reason: 'unreachable' });
    });

    it('is still read whole when it fits, and when the caller takes it as it comes', async () => {
      vi.stubGlobal('fetch', async () => new Response('{"a":1}', { status: 200 }));
      expect(await (await ask()).json()).toEqual({ a: 1 });
      vi.stubGlobal('fetch', async () => new Response(null, { status: 204 }));
      expect((await ask()).status).toBe(204);
      const whole = new Uint8Array(SERVICE_ANSWER_MAX_BYTES * 2);
      vi.stubGlobal('fetch', async () => new Response(whole, { status: 200 }));
      expect((await (await ask(null)).arrayBuffer()).byteLength).toBe(whole.byteLength);
    });
  });
});

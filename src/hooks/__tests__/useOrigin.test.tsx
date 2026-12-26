// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useAppAddresses, useOrigin, useOriginStatus, OFF_NETWORK_RECHECK_MS, __resetOriginForTests } from '../useOrigin';
import { isLoopbackHost } from '@/lib/loopback-host';

// jsdom's default location is http://localhost:3000/, the kiosk-on-the-hub case.
function mockAddress(body: unknown, ok = true) {
  const fetchMock = vi.fn(async (_input: string | URL | Request) => ({ ok, json: async () => body }) as Response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('isLoopbackHost', () => {
  it('recognises every spelling of "this machine" and nothing else', () => {
    for (const h of ['localhost', 'LOCALHOST', 'hub.localhost', '127.0.0.1', '127.1.2.3', '[::1]', '::1', '0.0.0.0']) {
      expect(isLoopbackHost(h), h).toBe(true);
    }
    for (const h of ['192.168.1.20', 'homescreens.local', 'localhost.example.com', '10.0.0.1']) {
      expect(isLoopbackHost(h), h).toBe(false);
    }
  });
});

describe('useOrigin', () => {
  beforeEach(() => { __resetOriginForTests(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('swaps a loopback origin for the hub LAN address, fetching it once for every caller', async () => {
    const fetchMock = mockAddress({ origin: 'http://192.168.1.20:3000' });
    const a = renderHook(() => useOrigin());
    const b = renderHook(() => useOrigin());
    await waitFor(() => expect(a.result.current).toBe('http://192.168.1.20:3000'));
    await waitFor(() => expect(b.result.current).toBe('http://192.168.1.20:3000'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/system/address');
  });

  it('falls back to the loopback origin when the hub has no LAN address', async () => {
    mockAddress({ origin: null });
    const { result } = renderHook(() => useOrigin());
    await waitFor(() => expect(result.current).toBe('http://localhost:3000'));
  });

  it('says a hub with no LAN address is off the network, and asks again until it has one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let body: { origin: string | null } = { origin: null };
      const fetchMock = vi.fn(async () => ({ ok: true, json: async () => body }) as Response);
      vi.stubGlobal('fetch', fetchMock);
      const { result } = renderHook(() => useOriginStatus());
      await waitFor(() => expect(result.current).toEqual({ origin: 'http://localhost:3000', offNetwork: true, addressUnknown: false, outside: false, noAnswer: false }));
      body = { origin: 'http://192.168.1.20:3000' };
      await vi.advanceTimersByTimeAsync(OFF_NETWORK_RECHECK_MS);
      await waitFor(() => expect(result.current).toEqual({ origin: 'http://192.168.1.20:3000', offNetwork: false, addressUnknown: false, outside: false, noAnswer: false }));
      const calls = fetchMock.mock.calls.length;
      await vi.advanceTimersByTimeAsync(OFF_NETWORK_RECHECK_MS * 3);
      expect(fetchMock.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not call a failed lookup "off the network"', async () => {
    mockAddress({}, false);
    const { result } = renderHook(() => useOriginStatus());
    await waitFor(() => expect(result.current).toEqual({ origin: '', offNetwork: false, addressUnknown: false, outside: false, noAnswer: true }));
  });

  it('says when a hub cannot tell its own address, without calling it off the network or asking again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetchMock = mockAddress({ origin: null, unknown: true });
      const { result } = renderHook(() => useOriginStatus());
      await waitFor(() => expect(result.current).toEqual({ origin: 'http://localhost:3000', offNetwork: false, addressUnknown: true, outside: false, noAnswer: false }));
      await vi.advanceTimersByTimeAsync(OFF_NETWORK_RECHECK_MS * 2);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('at an address that is not plainly a home one', () => {
    beforeEach(() => {
      vi.stubGlobal('location', { ...window.location, hostname: 'smith.example.com', host: 'smith.example.com', origin: 'https://smith.example.com' });
    });

    it('gives the address at home when the page is open from outside', async () => {
      mockAddress({ origin: 'http://192.168.1.20:3000', outside: true });
      const { result } = renderHook(() => useOriginStatus());
      await waitFor(() => expect(result.current).toEqual({ origin: 'http://192.168.1.20:3000', offNetwork: false, addressUnknown: false, outside: true, noAnswer: false }));
    });

    it('gives none, never the outside one, when the hub cannot tell its address at home', async () => {
      mockAddress({ origin: null, unknown: true, outside: true });
      const { result } = renderHook(() => useOriginStatus());
      await waitFor(() => expect(result.current).toEqual({ origin: '', offNetwork: false, addressUnknown: true, outside: true, noAnswer: false }));
    });

    it.each(['an error', 'no reply'])('gives no address after %s, never this one, and has the right one once the hub answers', async (how) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let answers = false;
        vi.stubGlobal('fetch', vi.fn(async () => {
          if (answers) return { ok: true, json: async () => ({ origin: 'http://192.168.1.20:3000', outside: true }) } as Response;
          if (how === 'no reply') throw new Error('offline');
          return { ok: false, json: async () => ({}) } as Response;
        }));
        const { result } = renderHook(() => useOriginStatus());
        await waitFor(() => expect(result.current).toEqual({ origin: '', offNetwork: false, addressUnknown: false, outside: false, noAnswer: true }));
        answers = true;
        // Whoever opens next asks afresh, and the page already open asks again by itself.
        const next = renderHook(() => useOrigin());
        await waitFor(() => expect(next.result.current).toBe('http://192.168.1.20:3000'));
        await vi.advanceTimersByTimeAsync(OFF_NETWORK_RECHECK_MS);
        await waitFor(() => expect(result.current).toEqual({ origin: 'http://192.168.1.20:3000', offNetwork: false, addressUnknown: false, outside: true, noAnswer: false }));
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps a web address of the household\'s own that is reached at home', async () => {
      mockAddress({ origin: 'http://192.168.1.20:3000' });
      const { result } = renderHook(() => useOriginStatus());
      await waitFor(() => expect(result.current.origin).toBe('https://smith.example.com'));
      expect(result.current.outside).toBe(false);
    });
  });

  it('asks nobody at an ordinary home address', async () => {
    const fetchMock = mockAddress({ origin: 'http://10.0.0.1:3000' });
    vi.stubGlobal('location', { ...window.location, hostname: '192.168.1.20', host: '192.168.1.20:3000', origin: 'http://192.168.1.20:3000' });
    const { result } = renderHook(() => useOrigin());
    await waitFor(() => expect(result.current).toBe('http://192.168.1.20:3000'));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('useAppAddresses', () => {
  beforeEach(() => { __resetOriginForTests(); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const useBoth = () => useAppAddresses(useOriginStatus());

  it('gives what the hub tells of itself, asking the hub once for both hooks', async () => {
    const fetchMock = mockAddress({ origin: 'http://192.168.1.20:3000', home: ['http://192.168.1.20:3000', 'http://kitchen.local:3000'] });
    const { result } = renderHook(useBoth);
    await waitFor(() => expect(result.current.known).toBe(true));
    expect(result.current).toEqual({
      addresses: ['http://192.168.1.20:3000', 'http://kitchen.local:3000'],
      fromBrowser: false,
      known: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('has none at "localhost" on a hub that cannot tell its address', async () => {
    mockAddress({ origin: null, unknown: true, home: [] });
    const { result } = renderHook(useBoth);
    await waitFor(() => expect(result.current.known).toBe(true));
    expect(result.current.addresses).toEqual([]);
    expect(result.current.fromBrowser).toBe(false);
  });

  it('never gives the address for outside, or one in https', async () => {
    mockAddress({ origin: 'https://home.example.com', home: [] });
    const { result } = renderHook(useBoth);
    await waitFor(() => expect(result.current.known).toBe(true));
    expect(result.current.addresses).toEqual([]);
  });

  it('is not known before the hub has answered, and is once it did not answer', async () => {
    mockAddress({}, false);
    const { result } = renderHook(useBoth);
    expect(result.current.known).toBe(false);
    await waitFor(() => expect(result.current.known).toBe(true));
    expect(result.current.addresses).toEqual([]);
  });

  describe('open at a home address', () => {
    const real = window.location;
    beforeEach(() => {
      Object.defineProperty(window, 'location', { configurable: true, value: new URL('http://192.168.1.50:3000/editor/settings') });
    });
    afterEach(() => { Object.defineProperty(window, 'location', { configurable: true, value: real }); });

    it('gives the address the browser came by when the hub cannot tell its own, and says so', async () => {
      mockAddress({ origin: null, unknown: true, home: [] });
      const { result } = renderHook(useBoth);
      await waitFor(() => expect(result.current.known).toBe(true));
      expect(result.current).toEqual({ addresses: ['http://192.168.1.50:3000'], fromBrowser: true, known: true });
    });

    it('adds what the hub tells of itself to the one the browser came by', async () => {
      mockAddress({ origin: 'http://192.168.1.50:3000', home: ['http://192.168.1.50:3000', 'http://kitchen.local:3000'] });
      const { result } = renderHook(useBoth);
      await waitFor(() => expect(result.current.known).toBe(true));
      expect(result.current).toEqual({
        addresses: ['http://192.168.1.50:3000', 'http://kitchen.local:3000'],
        fromBrowser: false,
        known: true,
      });
    });

    it('still gives the browser\'s own when the hub does not answer', async () => {
      mockAddress({}, false);
      const { result } = renderHook(useBoth);
      await waitFor(() => expect(result.current.known).toBe(true));
      expect(result.current.addresses).toEqual(['http://192.168.1.50:3000']);
      expect(result.current.fromBrowser).toBe(false);
    });
  });
});

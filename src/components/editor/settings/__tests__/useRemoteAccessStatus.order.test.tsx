// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { RemoteAccessStatus } from '@/lib/remote-access-view';

/**
 * The page reads the hub's status on a timer and changes it with buttons.
 * A read that set off before a press was answered may be carrying how things
 * were before the press, and must never put that back on the page.
 */

const asks: Array<{ url: string; method: string; answer: (status: RemoteAccessStatus) => void }> = [];
vi.mock('@/lib/editor-fetch', () => ({
  isSessionExpired: () => false,
  editorFetch: (url: string, init?: { method?: string }) => new Promise<Response>((resolve) => {
    asks.push({ url, method: init?.method ?? 'GET', answer: (status) => resolve(new Response(JSON.stringify(status), { status: 200 })) });
  }),
}));

import { useRemoteAccessStatus } from '../useRemoteAccessStatus';

const status = (state: 'off' | 'on'): RemoteAccessStatus => ({
  password: 'ok', onlyAllowedNetworks: false, fromOutside: false, signInPausedUntil: null, canUpdateItself: true, serviceConfigured: true, helper: 'provided', ended: null, linking: null,
  linked: {
    label: 'Kitchen', reachable: true, keyRefused: false, step: 'ready', address: 'https://smith.example', website: null, nextUrl: null, helperStopsOn: null,
    access: {
      state, step: null, problem: null, stopped: null, everOn: true, link: state === 'on' ? 'connected' : 'notConnected',
      starting: false, retrying: false, linkSince: 0, lastConnectedAt: null, lastOpenedAt: null,
    },
  },
});

beforeEach(() => { asks.length = 0; });
afterEach(cleanup);

describe('the order answers arrive in', () => {
  it('drops a read that set off before a press and is answered after it', async () => {
    const { result } = renderHook(() => useRemoteAccessStatus());
    // The read the page makes as it opens, still on its way.
    expect(asks.map((ask) => ask.method)).toEqual(['GET']);
    let pressed!: Promise<RemoteAccessStatus>;
    act(() => { pressed = result.current.actions.turnOn(); });
    await act(async () => {
      asks[1].answer(status('on'));
      await pressed;
    });
    expect(result.current.status?.linked?.access.state).toBe('on');
    // The slow read lands now, saying what was true before the press.
    await act(async () => {
      asks[0].answer(status('off'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.status?.linked?.access.state).toBe('on');
  });

  it('drops a read that set off while the press was still being answered', async () => {
    const { result } = renderHook(() => useRemoteAccessStatus());
    await act(async () => { asks[0].answer(status('off')); });
    await waitFor(() => expect(result.current.status?.linked?.access.state).toBe('off'));
    let pressed!: Promise<RemoteAccessStatus>;
    act(() => { pressed = result.current.actions.turnOn(); });
    // The page comes back into view while the press is under way, and reads.
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(asks.map((ask) => ask.method)).toEqual(['GET', 'POST', 'GET']);
    await act(async () => {
      asks[1].answer(status('on'));
      await pressed;
    });
    await act(async () => {
      asks[2].answer(status('off'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.status?.linked?.access.state).toBe('on');
  });

  it('keeps a read that set off after the press was answered', async () => {
    const { result } = renderHook(() => useRemoteAccessStatus());
    await act(async () => { asks[0].answer(status('off')); });
    let pressed!: Promise<RemoteAccessStatus>;
    act(() => { pressed = result.current.actions.turnOn(); });
    await act(async () => {
      asks[1].answer(status('on'));
      await pressed;
    });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => {
      asks[asks.length - 1].answer(status('off'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // The hub turned it off by itself since: that is news, and it shows.
    expect(result.current.status?.linked?.access.state).toBe('off');
  });
});

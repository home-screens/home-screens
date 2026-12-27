// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

/**
 * The hub answers `null` for a display that has never sent a heartbeat (a
 * 200, so a new install's phone console stays clean). The phone must still
 * tell that apart from a display it has heard from, so the hero can say
 * "hasn't connected yet" instead of waiting forever.
 */

let body: unknown = null;
vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response),
  isSessionExpired: () => false,
}));

const { useRemoteStatus } = await import('../hooks');
const { editorFetch } = await import('@/lib/editor-fetch');

afterEach(() => cleanup());

describe('useRemoteStatus', () => {
  it('reads a null answer as a display that has not connected yet', async () => {
    body = null;
    const { result } = renderHook(() => useRemoteStatus('kitchen', false, 60_000));
    await waitFor(() => expect(result.current.neverConnected).toBe(true));
    expect(result.current.status).toBeNull();
    expect(result.current.isConnected).toBe(true);
    expect(result.current.lastUpdated).toBeNull();
  });

  it('reads a reported status as connected', async () => {
    body = {
      currentScreen: { index: 0, id: 's1', name: 'Main' }, screenCount: 1, activeProfile: null,
      displayState: 'active', timestamp: 123,
    };
    const { result } = renderHook(() => useRemoteStatus('kitchen', false, 60_000));
    await waitFor(() => expect(result.current.status?.currentScreen.id).toBe('s1'));
    expect(result.current.neverConnected).toBe(false);
    expect(result.current.lastUpdated).not.toBeNull();
  });

  it('says it is watching only while the controls are on screen, without starting the status over', async () => {
    const asked = vi.mocked(editorFetch);
    asked.mockClear();
    const { result, rerender } = renderHook(({ watching }) => useRemoteStatus('kitchen', watching, 60_000), {
      initialProps: { watching: true },
    });
    await waitFor(() => expect(result.current.status).not.toBeNull());
    expect(asked.mock.calls.map(([url]) => url)).toEqual(['/api/display/status?watching=1&display=kitchen']);

    rerender({ watching: false });
    expect(result.current.status).not.toBeNull();
    expect(asked).toHaveBeenCalledTimes(1);
    act(() => result.current.nudge());
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    expect(asked.mock.calls[1][0]).toBe('/api/display/status?display=kitchen');
  });
});

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const editorFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/editor-fetch', () => ({ editorFetch }));
import { useEditorStore } from '@/stores/editor-store';

import { useActiveBackground } from '../useActiveBackground';
import { DISPLAY_FETCH_LONG_TIMEOUT_MS } from '@/lib/display-fetch';

const PHOTO: Record<string, string> = {
  a: '/api/backgrounds/serve?file=rotation-unsplash-a.jpg',
  b: '/api/backgrounds/serve?file=rotation-unsplash-b.jpg',
};

// Lookups stay open until the test answers them, so the wait is observable.
let open: Array<{ id: string; settle: (res: Response | Error) => void }> = [];

beforeEach(() => {
  open = [];
  editorFetch.mockReset();
  editorFetch.mockImplementation((url: string) => new Promise<Response>((resolve, reject) => {
    const id = new URL(url, 'http://hub').searchParams.get('screenId')!;
    open.push({ id, settle: (res) => (res instanceof Error ? reject(res) : resolve(res)) });
  }));
});

async function answer(id: string, res: Response | Error = new Response(JSON.stringify({ path: PHOTO[id] }))) {
  await waitFor(() => expect(open.some((o) => o.id === id)).toBe(true));
  const lookup = open.splice(open.findIndex((o) => o.id === id), 1)[0];
  await act(async () => { lookup.settle(res); });
}

function mount(id: string, on: boolean) {
  return renderHook(({ id, on, key }: { id: string; on: boolean; key?: string }) => useActiveBackground(id, on, key), { initialProps: { id, on } as { id: string; on: boolean; key?: string } });
}

describe('useActiveBackground', () => {
  it('re-asks once the save carrying a rotation change has landed, not on the next 30 s poll', async () => {
    const { rerender } = mount('a', true);
    await answer('a');
    expect(open).toHaveLength(0);

    // The edit is still unsaved: the hub would answer from the old config.
    act(() => { useEditorStore.setState({ isDirty: true, isSaving: false }); });
    rerender({ id: 'a', on: true, key: 'tiles-changed' });
    await act(async () => { await Promise.resolve(); });
    expect(open).toHaveLength(0);
    act(() => { useEditorStore.setState({ isDirty: false, isSaving: true }); });
    await act(async () => { await Promise.resolve(); });
    expect(open).toHaveLength(0);

    // Saved: ask now.
    act(() => { useEditorStore.setState({ isDirty: false, isSaving: false }); });
    await act(async () => { await Promise.resolve(); });
    expect(open.some((o) => o.id === 'a')).toBe(true);
  });

  it('has no answer for a rotating screen until its lookup comes back', async () => {
    const { result } = mount('a', true);
    expect(result.current).toBeUndefined();
    await answer('a');
    expect(result.current).toBe(PHOTO.a);
  });

  it('never hands a screen the photo of the screen selected before it', async () => {
    const { result, rerender } = mount('a', true);
    await answer('a');

    rerender({ id: 'b', on: true });
    expect(result.current).toBeUndefined();
    await answer('b');
    expect(result.current).toBe(PHOTO.b);

    // Going back shows the first screen's photo at once, and a failed
    // lookup on the way does not take it away.
    rerender({ id: 'a', on: true });
    expect(result.current).toBe(PHOTO.a);
    await answer('a', new Error('offline'));
    expect(result.current).toBe(PHOTO.a);
  });

  it('keeps the own picture up when rotation is switched on, until the photo arrives', async () => {
    const { result, rerender } = mount('a', false);
    expect(result.current).toBeNull();

    rerender({ id: 'a', on: true });
    expect(result.current).toBeNull();
    await answer('a');
    expect(result.current).toBe(PHOTO.a);
  });

  it('settles on the own picture when the first lookup fails', async () => {
    const { result } = mount('a', true);
    await answer('a', new Error('offline'));
    expect(result.current).toBeNull();
  });

  /**
   * An ask can make the hub download a picture, so it gets the long budget a
   * picture gets and never an open-ended wait: a hub that went away must
   * end the request.
   */
  it('gives the lookup the long budget and never an open-ended one', async () => {
    mount('a', true);
    await waitFor(() => expect(editorFetch).toHaveBeenCalled());
    expect(editorFetch).toHaveBeenCalledWith(
      '/api/backgrounds/rotate?screenId=a',
      { timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS },
    );
  });

  it('asks nothing while the editor tab is hidden, and asks again when it is back', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    vi.useFakeTimers();
    try {
      visibility.mockReturnValue('hidden');
      mount('a', true);
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
      expect(editorFetch).not.toHaveBeenCalled();

      visibility.mockReturnValue('visible');
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(editorFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      visibility.mockRestore();
    }
  });

  it('settles on the own picture when the hub has no photo', async () => {
    const { result } = mount('a', true);
    await answer('a', new Response(JSON.stringify({ path: null })));
    expect(result.current).toBeNull();
  });
});

// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ displayFetch: vi.fn() }));

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: (...args: unknown[]) => mocks.displayFetch(...args),
}));

import { useTargetBrightness } from '../useTargetBrightness';

const displays = [{ id: 'kitchen', name: 'Kitchen' }];
const render = () => renderHook(() => useTargetBrightness({ target: 'kitchen', selfId: 'kitchen', availableDisplays: displays, live: true }));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.displayFetch.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the brightness poll on a wall', () => {
  // With the hub away each read lives its full deadline; a tick that started
  // another on top filled the browser's connections with dead requests.
  it('does not start a read while the last one is still open', async () => {
    let fail: (reason: unknown) => void = () => {};
    mocks.displayFetch.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    render();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
    expect(mocks.displayFetch).toHaveBeenCalledTimes(1);

    // The open one ends (its deadline): the next tick reads again.
    await act(async () => { fail(new Error('timed out')); await vi.advanceTimersByTimeAsync(5_000); });
    expect(mocks.displayFetch).toHaveBeenCalledTimes(2);
  });

  it('keeps reading every five seconds while the hub answers', async () => {
    mocks.displayFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ displays: [{ id: 'kitchen', status: { brightness: 40 }, lastSeen: 1_800_000_000_000 }] }),
    }));
    const { result } = render();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mocks.displayFetch).toHaveBeenCalledTimes(3);
    expect(result.current.value).toBe(40);
  });
});

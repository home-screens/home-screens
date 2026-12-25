// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useWallWakeLock } from '../useWallWakeLock';

let visibility: DocumentVisibilityState = 'visible';

async function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
}

/** A lock as the browser hands one out: `released` turns true once it is gone. */
function makeLock() {
  const lock = {
    released: false,
    release: vi.fn(async () => { lock.released = true; }),
  };
  return lock;
}

function installWakeLock(request: (type: string) => unknown) {
  const spy = vi.fn(request);
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: spy } });
  return spy;
}

/** Renders the hook and lets the browser's answer land. */
async function mount(enabled?: boolean) {
  const rendered = renderHook(() => useWallWakeLock(enabled));
  await act(async () => {});
  return rendered;
}

const unhandled = vi.fn();

beforeEach(() => {
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  unhandled.mockClear();
  process.on('unhandledRejection', unhandled);
});

afterEach(async () => {
  cleanup();
  // Give a rejection nobody caught a turn to be reported.
  await new Promise((resolve) => setTimeout(resolve, 0));
  process.off('unhandledRejection', unhandled);
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  vi.restoreAllMocks();
  expect(unhandled).not.toHaveBeenCalled();
});

describe('useWallWakeLock', () => {
  it('asks for a screen lock when the wall mounts', async () => {
    const request = installWakeLock(async () => makeLock());
    await mount();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
  });

  it('does nothing in a browser without the API', async () => {
    expect('wakeLock' in navigator).toBe(false);
    const listen = vi.spyOn(document, 'addEventListener');
    const { unmount } = await mount();
    expect(listen.mock.calls.some(([type]) => type === 'visibilitychange')).toBe(false);
    await setVisibility('hidden');
    await setVisibility('visible');
    expect(() => unmount()).not.toThrow();
  });

  it('does nothing when the browser has the name but no way to ask', async () => {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {} });
    const { unmount } = await mount();
    expect(() => unmount()).not.toThrow();
  });

  it('stays quiet when the browser refuses, and asks again when the page comes back', async () => {
    const lock = makeLock();
    const request = installWakeLock(vi.fn()
      .mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
      .mockResolvedValueOnce(lock));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { unmount } = await mount();
    expect(request).toHaveBeenCalledTimes(1);

    await setVisibility('hidden');
    await setVisibility('visible');
    expect(request).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();

    unmount();
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when asking throws outright', async () => {
    const request = installWakeLock(() => { throw new Error('not here'); });
    const { unmount } = await mount();
    expect(request).toHaveBeenCalledTimes(1);
    expect(() => unmount()).not.toThrow();
  });

  it('asks again when the page becomes visible after the browser dropped the lock', async () => {
    const first = makeLock();
    const second = makeLock();
    const request = installWakeLock(vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second));
    const { unmount } = await mount();

    // Hiding the page is when the browser takes the lock back.
    first.released = true;
    await setVisibility('hidden');
    expect(request).toHaveBeenCalledTimes(1);

    await setVisibility('visible');
    expect(request).toHaveBeenCalledTimes(2);

    unmount();
    expect(first.release).not.toHaveBeenCalled();
    expect(second.release).toHaveBeenCalledTimes(1);
  });

  it('does not ask twice while it still holds the lock', async () => {
    const request = installWakeLock(async () => makeLock());
    await mount();
    await setVisibility('visible');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not ask while the page is hidden', async () => {
    visibility = 'hidden';
    const request = installWakeLock(async () => makeLock());
    await mount();
    expect(request).not.toHaveBeenCalled();
    await setVisibility('visible');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('lets go when the wall unmounts, and stops listening', async () => {
    const lock = makeLock();
    const request = installWakeLock(async () => lock);
    const { unmount } = await mount();
    unmount();
    expect(lock.release).toHaveBeenCalledTimes(1);

    await setVisibility('hidden');
    await setVisibility('visible');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('lets go of a lock that arrives after the wall unmounted', async () => {
    const lock = makeLock();
    let answer: (held: unknown) => void = () => {};
    installWakeLock(() => new Promise((resolve) => { answer = resolve; }));
    const { unmount } = await mount();
    unmount();
    expect(lock.release).not.toHaveBeenCalled();
    await act(async () => { answer(lock); });
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when letting go fails', async () => {
    const lock = { released: false, release: vi.fn(async () => { throw new Error('gone'); }) };
    installWakeLock(async () => lock);
    const { unmount } = await mount();
    expect(() => unmount()).not.toThrow();
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('asks for nothing when switched off', async () => {
    const request = installWakeLock(async () => makeLock());
    await mount(false);
    await setVisibility('visible');
    expect(request).not.toHaveBeenCalled();
  });
});

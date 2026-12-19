// @vitest-environment jsdom

/**
 * A wall that was running before the home's first display was added has no
 * display name, so it polls the unnamed command queue and shows the old
 * screens while the hub talks to the main display. Once a config read shows
 * a display registry it loads the page again, which the hub renders as the
 * main display. The reverse, a named wall whose display is gone, goes back
 * to `/display`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import type { GlobalSettings, Screen, ScreenConfiguration } from '@/types/config';
import { publishRevisions } from '@/lib/display-heartbeat';
import { useLiveConfig } from '../useLiveConfig';

let configBody = '';
let configEtag = '';
let configVersion = 0;
const fetched: string[] = [];
const configReads = () => fetched.filter((url) => url.startsWith('/api/config'));

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: async (url: string) => {
    fetched.push(url);
    if (url.startsWith('/api/config?display=')) {
      return { ok: true, text: async () => configBody, headers: new Headers({ ETag: configEtag }) };
    }
    if (url === '/api/plugins/installed') {
      return { ok: true, json: async () => ({ pluginHash: '', plugins: [] }) };
    }
    throw new Error(`unexpected fetch: ${url}`);
  },
}));

const settings = { rotationIntervalMs: 5_000, timezone: 'UTC' } as unknown as GlobalSettings;
const screens: Screen[] = [{ id: 's1', name: 'Home', backgroundImage: '', modules: [] }];

function singleDisplay(): ScreenConfiguration {
  return { version: 1, screens, settings } as ScreenConfiguration;
}

function withDisplays(): ScreenConfiguration {
  return {
    version: 1,
    screens,
    settings,
    displays: [
      { id: 'main', name: 'Main display', screens },
      { id: 'kitchen', name: 'Kitchen', screens: [] },
    ],
  } as ScreenConfiguration;
}

/** Serve a new config and announce it with a beat, then flush the fetch. */
async function serve(config: ScreenConfiguration) {
  configBody = JSON.stringify(config);
  configEtag = `"v${++configVersion}"`;
  await act(async () => {
    publishRevisions({ config: configEtag, plugins: 'p' });
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('useLiveConfig and the display registry', () => {
  const original = window.location;
  let reload: ReturnType<typeof vi.fn<() => void>>;
  let replace: ReturnType<typeof vi.fn<(url: string) => void>>;
  let location: { href: string; reload: () => void; replace: (url: string) => void };

  beforeEach(() => {
    vi.useFakeTimers();
    fetched.length = 0;
    reload = vi.fn<() => void>();
    replace = vi.fn<(url: string) => void>();
    location = { href: '', reload, replace };
    // jsdom cannot leave the page, so the location only records what was asked.
    Object.defineProperty(window, 'location', { configurable: true, value: location });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('loads an unnamed wall again, once, when the first display is added', async () => {
    renderHook(() => useLiveConfig({ initialScreens: screens, initialSettings: settings, hubTimezone: 'UTC' }));

    // Still one wall: nothing to change.
    await serve(singleDisplay());
    expect(reload).not.toHaveBeenCalled();

    await serve(withDisplays());
    expect(configReads().at(-1)).toBe('/api/config?display=__default__');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();

    // Another change before the page has gone does not reload it twice.
    await serve({ ...withDisplays(), screens: [] });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps a wall that runs the main display where it is', async () => {
    renderHook(() =>
      useLiveConfig({ initialScreens: screens, initialSettings: settings, hubTimezone: 'UTC', displayId: 'main' }),
    );

    await serve(withDisplays());
    expect(configReads().at(-1)).toBe('/api/config?display=main');
    expect(reload).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends a named wall back to /display once the home has no displays again', async () => {
    renderHook(() =>
      useLiveConfig({ initialScreens: screens, initialSettings: settings, hubTimezone: 'UTC', displayId: 'main' }),
    );

    await serve(singleDisplay());
    // Replaced, not pushed: the wall must keep no history to swipe back through.
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/display');
    expect(location.href).toBe('');
    expect(reload).not.toHaveBeenCalled();
  });
});

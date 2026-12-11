// @vitest-environment jsdom

/**
 * Scoped cache invalidation in useLiveConfig: a config change that cannot
 * affect fetched data (position, size, zIndex, style, schedule, visibility,
 * enabled) must NOT clear the display cache, while data-affecting changes
 * (module config, settings) still must. Observes the real seam, a spy on
 * displayCache.forgetAnswers, with each config change announced by a beat.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import type { GlobalSettings, Screen, ScreenConfiguration } from '@/types/config';
import { DEFAULT_MODULE_STYLE } from '@/types/config';
import { displayCache } from '@/lib/display-cache';
import { publishRevisions } from '@/lib/display-heartbeat';
import { useLiveConfig } from '../useLiveConfig';

// The current config body served by the mocked /api/config, mutable per step,
// and its ETag, which the beat names.
let configBody = '';
let configEtag = '';
let configVersion = 0;

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: async (url: string) => {
    if (url === '/api/config?display=__default__') {
      return { ok: true, text: async () => configBody, headers: new Headers({ ETag: configEtag }) };
    }
    if (url === '/api/plugins/installed') {
      return { ok: true, json: async () => ({ pluginHash: '', plugins: [] }) };
    }
    throw new Error(`unexpected fetch: ${url}`);
  },
}));

function makeConfig(modules: Screen['modules']): ScreenConfiguration {
  return {
    screens: [{ id: 's1', name: 'S1', backgroundImage: '', modules }],
    settings: { rotationIntervalMs: 5_000, timezone: 'UTC' } as unknown as GlobalSettings,
  } as ScreenConfiguration;
}

function weatherModule(overrides: Partial<Screen['modules'][number]> = {}): Screen['modules'][number] {
  return {
    id: 'mod-1',
    type: 'weather',
    position: { x: 0, y: 0 },
    size: { w: 100, h: 100 },
    zIndex: 1,
    config: { view: 'current' },
    style: { ...DEFAULT_MODULE_STYLE },
    ...overrides,
  };
}

const initial = makeConfig([weatherModule()]);

/** Serve a new config and announce it with a beat, then flush the fetch. */
async function serve(config: ScreenConfiguration) {
  configBody = JSON.stringify(config);
  configEtag = `"v${++configVersion}"`;
  await act(async () => {
    publishRevisions({ config: configEtag, plugins: 'p' });
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('useLiveConfig scoped cache invalidation', () => {
  let clearSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    clearSpy = vi.spyOn(displayCache, 'forgetAnswers');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    clearSpy.mockRestore();
  });

  it('skips presentational-only changes, clears on data changes, from the very first edit', async () => {
    const { unmount } = renderHook(() =>
      useLiveConfig({ initialScreens: initial.screens, initialSettings: initial.settings, hubTimezone: 'UTC' }),
    );
    // The wall starts from the config its page rendered, so an unchanged
    // config announced by a beat clears nothing.
    await serve(initial);
    expect(clearSpy).toHaveBeenCalledTimes(0);

    // Position + style + visibility change only: bytes differ, data doesn't.
    await serve(
      makeConfig([
        weatherModule({
          position: { x: 500, y: 500 },
          style: { ...DEFAULT_MODULE_STYLE, borderRadius: 24 },
          visibility: { conditions: [{ kind: 'state', sourceKey: 'plugin:ha:door', equals: 'on' }] },
        }),
      ]),
    );
    expect(clearSpy).toHaveBeenCalledTimes(0);

    // Module config change: fetched data can differ, cache must clear.
    await serve(makeConfig([weatherModule({ config: { view: 'forecast' } })]));
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Settings change (e.g. timezone): also data-affecting.
    const settingsChanged = makeConfig([weatherModule({ config: { view: 'forecast' } })]);
    (settingsChanged.settings as { timezone?: string }).timezone = 'America/Chicago';
    await serve(settingsChanged);
    expect(clearSpy).toHaveBeenCalledTimes(2);

    unmount();
  });
});

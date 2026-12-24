// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeLocalStorage } from '@/test-utils';
import { loadAllPlugins } from '@/lib/plugin-loader';
import { usePluginStore } from '@/stores/plugin-store';
import { sharedStateStore } from '@/lib/shared-state-store';
import type { PluginManifest } from '@/types/plugins';

/**
 * An installed, switched-on plugin whose bundle throws while it runs: the
 * failure names the bundle's own error, not only the exports it never set,
 * and carries the card type so the plugin's cards can say it is not working.
 */

const manifest = {
  id: 'tp-lan',
  name: 'Test LAN',
  version: '1.0.2',
  description: '',
  author: 'test',
  license: 'MIT',
  minAppVersion: '1.0.0',
  moduleType: 'tp-lan',
  category: 'Custom',
  icon: 'Star',
  defaultConfig: {},
  defaultSize: { w: 200, h: 200 },
  exports: { component: 'default' },
} as PluginManifest;

function mockFetch(bundle: string) {
  return vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : (input as Request).url;
    if (url.includes('/api/plugins/installed')) {
      return new Response(JSON.stringify({ plugins: [{ id: 'tp-lan', moduleType: 'tp-lan', version: '1.0.2', enabled: true, installedAt: '2026-03-01T10:00:00.000Z' }] }), { status: 200 });
    }
    if (url.includes('/api/plugins/manifest/tp-lan')) return new Response(JSON.stringify(manifest), { status: 200 });
    if (url.includes('/api/plugins/bundle/tp-lan')) return new Response(bundle, { status: 200 });
    if (url.includes('/api/config')) return new Response(JSON.stringify({ settings: { locale: 'en-US' } }), { status: 200 });
    return new Response('Not Found', { status: 404 });
  });
}

describe('a plugin whose bundle will not start', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorage());
    sharedStateStore.__resetForTests();
    usePluginStore.setState({ plugins: new Map(), errors: new Map(), pluginSettings: new Map(), loading: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Injected scripts run in jsdom's inner window; bridge the global the bundle sets.
    const inner = (globalThis as unknown as { jsdom: { window: Record<string, unknown> } }).jsdom.window;
    Object.defineProperty(globalThis, '__HS_PLUGIN__', {
      configurable: true,
      get: () => inner.__HS_PLUGIN__,
      set: (v) => { inner.__HS_PLUGIN__ = v; },
    });
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__HS_PLUGIN__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('records the error the bundle threw, and the type of the cards it leaves empty', async () => {
    mockFetch('throw new Error("tp-badbundle throws while loading");');
    await loadAllPlugins({ surface: 'display' });

    const state = usePluginStore.getState();
    expect(state.plugins.has('plugin:tp-lan')).toBe(false);
    expect(state.errors.get('tp-lan')).toEqual({
      message: 'Bundle execution failed: tp-badbundle throws while loading',
      phase: 'load',
      moduleType: 'plugin:tp-lan',
    });
  });

  it('asks for the bundle of this install, so a cache cannot answer with an older build of the same version', async () => {
    const fetched = mockFetch('');
    await loadAllPlugins({ surface: 'display' });
    const asked = fetched.mock.calls.map(([input]) => String(input)).find((url) => url.includes('/api/plugins/bundle/'));
    expect(asked).toContain('v=1.0.2&at=2026-03-01T10%3A00%3A00.000Z');
  });

  it('still says what is missing when the bundle runs but sets nothing', async () => {
    mockFetch('var nothing = 1;');
    await loadAllPlugins({ surface: 'display' });
    expect(usePluginStore.getState().errors.get('tp-lan')).toMatchObject({
      message: 'Bundle execution failed: Bundle did not set window.__HS_PLUGIN__',
      moduleType: 'plugin:tp-lan',
    });
  });

  it('loads a bundle that runs cleanly with no error left behind', async () => {
    mockFetch('window.__HS_PLUGIN__ = { default: function Card() { return null; } };');
    await loadAllPlugins({ surface: 'display' });
    const state = usePluginStore.getState();
    expect(state.plugins.has('plugin:tp-lan')).toBe(true);
    expect(state.errors.size).toBe(0);
  });
});

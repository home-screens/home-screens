import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ComponentType } from 'react';
import type { PluginManifest } from '@/types/plugins';

/**
 * Tests for the `getModuleComponent` resolver, which routes both built-in
 * and plugin module types to their React components. The resolver is the
 * single point of indirection the display renderer uses, so a bug here
 * would paint a blank slot for the module (silent failure, hard to
 * diagnose on a kiosk).
 *
 * We dynamic-import the module under test so every suite gets a fresh
 * plugin-store (otherwise register calls from earlier tests would leak
 * into later ones).
 */

// Next gives the app's client code next/dynamic's app-router build (an alias
// for the app folder); without this, vitest would load the pages-router one,
// which is not what draws a module on the wall.
vi.mock('next/dynamic', async () => {
  const appDynamic = await vi.importActual<{ default?: unknown }>('next/dist/shared/lib/app-dynamic');
  return { default: appDynamic.default ?? appDynamic };
});

let getModuleComponent: typeof import('@/lib/module-components').getModuleComponent;
let usePluginStore: typeof import('@/stores/plugin-store').usePluginStore;

beforeEach(async () => {
  vi.resetModules();
  const mcMod = await import('@/lib/module-components');
  const psMod = await import('@/stores/plugin-store');
  getModuleComponent = mcMod.getModuleComponent;
  usePluginStore = psMod.usePluginStore;
});

function makeManifest(moduleType: string): PluginManifest {
  return {
    id: `test-${moduleType}`,
    name: `Test ${moduleType}`,
    version: '1.0.0',
    description: '',
    author: 'test',
    license: 'MIT',
    minAppVersion: '1.0.0',
    moduleType,
    category: 'Custom',
    icon: 'Star',
    defaultConfig: {},
    defaultSize: { w: 200, h: 200 },
    exports: { component: 'default' },
  };
}

describe('getModuleComponent', () => {
  it('returns a component for a built-in module type (clock)', () => {
    // We cannot assert on the exact component identity because Next.js
    // `dynamic(...)` wraps the real component in a LoadableComponent
    // proxy: what matters is that the resolver returns something for
    // every registered built-in (not undefined).
    expect(getModuleComponent('clock')).toBeTruthy();
  });

  it('returns a component for every built-in type in the registry (spot check)', () => {
    // A smattering spanning every category so a missing dynamic import in
    // the hardcoded map surfaces immediately.
    const samples = [
      'clock', 'calendar', 'weather', 'countdown', 'dad-joke',
      'text', 'image', 'stock-ticker', 'news',
      'fullscreen-calendar', 'fullscreen-chore-chart',
      'display-control',
    ] as const;
    for (const t of samples) {
      expect(getModuleComponent(t), `component missing for ${t}`).toBeTruthy();
    }
  });

  it('returns undefined for an unknown, non-plugin module type', () => {
    // Type-punning a bogus string past the ModuleType union so we exercise
    // the real fallthrough path the display renderer would hit if a
    // config referenced a deleted module.
    expect(getModuleComponent('no-such-module' as never)).toBeUndefined();
  });

  it('returns undefined for a plugin type that has not been registered', () => {
    // Even the correct namespace prefix should not conjure a component
    // out of thin air; the plugin must actually be loaded.
    expect(getModuleComponent('plugin:unknown' as never)).toBeUndefined();
  });

  it('resolves a plugin component once the plugin store has registered it', () => {
    const FakeComponent = (() => null) as unknown as ComponentType<Record<string, unknown>>;
    usePluginStore.getState().registerPlugin(
      'plugin:test-widget',
      FakeComponent,
      makeManifest('test-widget'),
    );
    expect(getModuleComponent('plugin:test-widget' as never)).toBe(FakeComponent);
  });

  it('stops resolving a plugin after it is unregistered', () => {
    const FakeComponent = (() => null) as unknown as ComponentType<Record<string, unknown>>;
    usePluginStore.getState().registerPlugin(
      'plugin:test-widget',
      FakeComponent,
      makeManifest('test-widget'),
    );
    expect(getModuleComponent('plugin:test-widget' as never)).toBe(FakeComponent);

    usePluginStore.getState().unregisterPlugin('plugin:test-widget');
    expect(getModuleComponent('plugin:test-widget' as never)).toBeUndefined();
  });

  it('never checks the plugin store for a type that does not start with "plugin:"', () => {
    // Guard rail: a plugin accidentally registered under a non-namespaced
    // key (e.g. "weather") must not be able to shadow the built-in
    // weather module. The resolver short-circuits on the built-in branch
    // for any non-"plugin:"-prefixed type.
    const FakeComponent = (() => null) as unknown as ComponentType<Record<string, unknown>>;
    usePluginStore.getState().registerPlugin(
      'weather',
      FakeComponent,
      makeManifest('weather'),
    );
    // Should still return the built-in dynamic component, NOT the fake.
    const resolved = getModuleComponent('weather');
    expect(resolved).not.toBe(FakeComponent);
    expect(resolved).toBeTruthy();
  });
});

describe('loadScreenCode', () => {
  const mod = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra }) as unknown as import('@/types/config').ModuleInstance;

  it('reaches the code of every built-in type through the component that draws it', async () => {
    // loadScreenCode starts the same lazy component React draws, found inside
    // next/dynamic's wrapper. A Next.js that wraps it differently would leave
    // every screen change waiting inside its transition again.
    const { loadScreenCode, BUILTIN_COMPONENT_TYPES } = await import('@/lib/module-components');
    const asked = BUILTIN_COMPONENT_TYPES.map((type) => [type, loadScreenCode({ modules: [mod(type)] })] as const);
    expect(asked.filter(([, arriving]) => !(arriving instanceof Promise)).map(([type]) => type)).toEqual([]);
    expect(await Promise.all(asked.map(([, arriving]) => arriving))).toEqual(asked.map(() => true));
    // React draws each of them at once now.
    expect(loadScreenCode({ modules: BUILTIN_COMPONENT_TYPES.map((type) => mod(type)) })).toBeNull();
  }, 60_000);

  it('answers at once for a screen with nothing to fetch', async () => {
    const { loadScreenCode } = await import('@/lib/module-components');
    expect(loadScreenCode({ modules: [] })).toBeNull();
    // Plugins, modules shown on every screen, background providers and switched-off modules are not asked for.
    expect(loadScreenCode({ modules: [
      mod('plugin:anything'),
      mod('clock', { showOnEveryScreen: true }),
      mod('clock', { backgroundProvider: true }),
      mod('clock', { enabled: false }),
    ] })).toBeNull();
  });

  it('waits for the code once, then answers at once', async () => {
    const { loadScreenCode } = await import('@/lib/module-components');
    const screen = { modules: [mod('text'), mod('text')] };
    const arriving = loadScreenCode(screen);
    const askedAgain = loadScreenCode(screen);
    expect(arriving).toBeInstanceOf(Promise);
    expect(askedAgain).toBeInstanceOf(Promise);
    await expect(arriving).resolves.toBe(true);
    await expect(askedAgain).resolves.toBe(true);
    expect(loadScreenCode(screen)).toBeNull();
  });
});

import { describe, it, expect, afterEach } from 'vitest';
import type { ModuleInstance, Screen, ScreenConfiguration } from '@/types/config';
import { parseManifest, type ModuleManifest } from '../module-manifest';
import { setModuleManifestForTests } from '../module-manifest-file';
import { configForWall, wallEtag, withoutUnofferedModules } from '../wall-config';

function manifestOf(raw: unknown): ModuleManifest {
  const parsed = parseManifest(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.manifest;
}

const mod = (id: string, type: string) => ({ id, type }) as unknown as ModuleInstance;
const screen = (id: string, modules: ModuleInstance[]) => ({ id, name: id, backgroundImage: '', modules }) as Screen;

function configOf(screens: Screen[], displayScreens?: Screen[]): ScreenConfiguration {
  return {
    version: 1,
    settings: { calendar: {} },
    screens,
    ...(displayScreens ? { displays: [{ id: 'main', name: 'Main', screens: displayScreens }] } : {}),
  } as unknown as ScreenConfiguration;
}

afterEach(() => setModuleManifestForTests(null));

describe('withoutUnofferedModules', () => {
  const noSports = manifestOf({ version: 1, modules: { except: ['sports'] } });

  it('hands back the same config with no manifest, or with nothing to leave out', () => {
    const config = configOf([screen('a', [mod('1', 'clock')])]);
    expect(withoutUnofferedModules(config, null)).toBe(config);
    expect(withoutUnofferedModules(config, noSports)).toBe(config);
  });

  it('leaves the module out on both screen pools', () => {
    const config = configOf(
      [screen('a', [mod('1', 'clock'), mod('2', 'sports')])],
      [screen('b', [mod('3', 'sports'), mod('4', 'text')])],
    );
    const offered = withoutUnofferedModules(config, noSports);
    expect(offered.screens[0]!.modules.map((m) => m.id)).toEqual(['1']);
    expect(offered.displays![0]!.screens[0]!.modules.map((m) => m.id)).toEqual(['4']);
    // The saved config is not touched: the editor still holds every card.
    expect(config.screens[0]!.modules).toHaveLength(2);
  });

  it('leaves a module out when the service it needs is off', () => {
    const config = configOf([screen('a', [mod('1', 'standings'), mod('2', 'clock')])]);
    const offered = withoutUnofferedModules(config, manifestOf({ version: 1, sources: { except: ['espn'] } }));
    expect(offered.screens[0]!.modules.map((m) => m.type)).toEqual(['clock']);
  });

  it('switches off a screen the manifest empties, and leaves one that was empty before', () => {
    const config = configOf([
      screen('scores', [mod('1', 'sports')]),
      screen('picture', []),
      screen('home', [mod('2', 'clock')]),
    ]);
    const offered = withoutUnofferedModules(config, noSports);
    expect(offered.screens.map((s) => [s.id, s.enabled])).toEqual([['scores', false], ['picture', undefined], ['home', undefined]]);
    // Still there by id, so a profile, a rule or an open button that names it resolves.
    expect(offered.screens).toHaveLength(3);
  });

  it('leaves plugins out by one name or all', () => {
    const config = configOf([screen('a', [mod('1', 'plugin:strava'), mod('2', 'plugin:ha'), mod('3', 'clock')])]);
    expect(withoutUnofferedModules(config, manifestOf({ version: 1, modules: { except: ['plugin:strava'] } })).screens[0]!.modules.map((m) => m.id)).toEqual(['2', '3']);
    expect(withoutUnofferedModules(config, manifestOf({ version: 1, modules: { except: ['plugin:*'] } })).screens[0]!.modules.map((m) => m.id)).toEqual(['3']);
  });
});

describe('what a wall is sent', () => {
  it('is the saved config exactly, with no modules file', () => {
    const config = configOf([screen('a', [mod('1', 'sports')])]);
    expect(configForWall(config)).toBe(config);
    expect(wallEtag('abc', 'America/Chicago')).toBe('"abc.America%2FChicago"');
  });

  it('leaves the modules out and carries a mark in the ETag once a file is in force', () => {
    setModuleManifestForTests(manifestOf({ version: 1, modules: { except: ['sports'] } }));
    const config = configOf([screen('a', [mod('1', 'sports'), mod('2', 'clock')])]);
    expect(configForWall(config).screens[0]!.modules.map((m) => m.id)).toEqual(['2']);
    const first = wallEtag('abc', 'America/Chicago');
    expect(first).toMatch(/^"abc\.America%2FChicago\.[0-9a-f]{8}"$/);

    // A changed file changes the ETag though the config's revision did not, so an open wall reads again.
    setModuleManifestForTests(manifestOf({ version: 1, modules: { except: ['sports', 'quote'] } }));
    expect(wallEtag('abc', 'America/Chicago')).not.toBe(first);
  });
});

import { describe, expect, it } from 'vitest';
import type { DisplayNode, ScreenConfiguration } from '@/types/config';
import type { LayoutExport } from '@/types/layout-export';
import { makeTestConfig, makeTestModule, makeTestScreen, makeTestSettings } from '@/test-utils';
import { DEFAULT_CONFIG } from '@/lib/config';
import { migrateUp, getLatestSchemaVersion } from '@/lib/migrations';
import {
  applyStarterLayout,
  layoutSize,
  lookFitsScreen,
  lookSignature,
  matchLook,
  keepSetupMark,
  matchLocale,
  needsSetup,
  screenOrientation,
  setupQuestions,
  setupSteps,
  sizeForOrientation,
  stepFromQuery,
  unitsForCountry,
  withBlankScreen,
  withLanguage,
  withPlace,
  withScreenOrientation,
  withSetupComplete,
} from '../setup-wizard';

const NEW_HUB = { passwordSet: false, hasDisplaysRegistry: false };

function layoutOf(over: Partial<LayoutExport> = {}): LayoutExport {
  return {
    _type: 'home-screens-layout',
    _version: 1,
    metadata: {
      name: 'Kitchen',
      exportedAt: '2026-01-01T00:00:00.000Z',
      configVersion: getLatestSchemaVersion(),
      sourceDisplay: { width: 1080, height: 1920 },
      screenCount: 1,
      moduleCount: 1,
    },
    visual: { rotationIntervalMs: 45000 },
    screens: [makeTestScreen('kitchen', [makeTestModule('clock')], { name: 'Kitchen' })],
    ...over,
  };
}

describe('needsSetup', () => {
  it('is true only for a config that carries the mark', () => {
    expect(needsSetup({ setupPending: true })).toBe(true);
    expect(needsSetup({})).toBe(false);
    expect(needsSetup(null)).toBe(false);
    expect(needsSetup(undefined)).toBe(false);
  });

  it('takes nothing but true for the mark, so a hand-edited file never opens setup', () => {
    for (const value of [false, 'true', 1, 'yes']) {
      expect(needsSetup({ setupPending: value } as unknown as ScreenConfiguration), String(value)).toBe(false);
    }
  });
});

describe('the mark on a config', () => {
  it('is on a config made from nothing', () => {
    expect(DEFAULT_CONFIG.setupPending).toBe(true);
    expect(needsSetup(DEFAULT_CONFIG)).toBe(true);
  });

  it('is never added by reading an older config up to the latest version', () => {
    // An updated install: saved by an earlier release, no mark.
    const { setupPending: _mark, ...older } = structuredClone(DEFAULT_CONFIG);
    const { config: migrated, migrationsRun } = migrateUp({ ...older, version: 1 });
    expect(migrationsRun.length).toBeGreaterThan(0);
    expect(migrated.version).toBe(getLatestSchemaVersion());
    expect('setupPending' in migrated).toBe(false);
    expect(needsSetup(migrated)).toBe(false);
  });

  it('is kept when a new hub seeded on an older version is read up to the latest', () => {
    // The Pi image's seed can be older than the release that first reads it.
    const { config: migrated, migrationsRun } = migrateUp({ ...structuredClone(DEFAULT_CONFIG), version: 1 });
    expect(migrationsRun.length).toBeGreaterThan(0);
    expect(migrated.version).toBe(getLatestSchemaVersion());
    expect(needsSetup(migrated)).toBe(true);
  });

  it('is neither added nor dropped when the config is already on the latest version', () => {
    expect(needsSetup(migrateUp(structuredClone(DEFAULT_CONFIG)).config)).toBe(true);
    expect('setupPending' in migrateUp(makeTestConfig()).config).toBe(false);
  });
});

describe('setupQuestions and setupSteps', () => {
  it('asks a new hub everything, Welcome first and Done last', () => {
    expect(setupQuestions(NEW_HUB)).toEqual(['screen', 'place', 'people', 'look', 'lock']);
    expect(setupSteps(NEW_HUB)).toEqual(['welcome', 'screen', 'place', 'people', 'look', 'lock', 'done']);
  });

  it('does not ask for a password when there is one already', () => {
    const steps = setupSteps({ ...NEW_HUB, passwordSet: true });
    expect(steps).toEqual(['welcome', 'screen', 'place', 'people', 'look', 'done']);
  });

  it('asks for neither the screen shape nor a look once displays exist: each display has its own screens then', () => {
    const steps = setupSteps({ ...NEW_HUB, hasDisplaysRegistry: true });
    expect(steps).toEqual(['welcome', 'place', 'people', 'lock', 'done']);
  });

  it('drops all three when both are true', () => {
    expect(setupQuestions({ passwordSet: true, hasDisplaysRegistry: true })).toEqual(['place', 'people']);
  });
});

describe('stepFromQuery', () => {
  const steps = setupSteps(NEW_HUB);

  it('reads a step this hub has', () => {
    expect(stepFromQuery('place', steps)).toBe('place');
    expect(stepFromQuery('done', steps)).toBe('done');
  });

  it('answers Welcome for a missing or unknown value', () => {
    expect(stepFromQuery(null, steps)).toBe('welcome');
    expect(stepFromQuery(undefined, steps)).toBe('welcome');
    expect(stepFromQuery('', steps)).toBe('welcome');
    expect(stepFromQuery('Place', steps)).toBe('welcome');
    expect(stepFromQuery('constructor', steps)).toBe('welcome');
  });

  it('answers Welcome for a real step this hub is not asked', () => {
    // A bookmarked ?step=lock on a hub that has a password must not open the password page.
    expect(stepFromQuery('lock', setupSteps({ ...NEW_HUB, passwordSet: true }))).toBe('welcome');
    expect(stepFromQuery('screen', setupSteps({ ...NEW_HUB, hasDisplaysRegistry: true }))).toBe('welcome');
  });
});

describe('matchLocale', () => {
  it('takes an exact tag, whatever its letter case', () => {
    expect(matchLocale('de-DE')).toBe('de-DE');
    expect(matchLocale('PT-br')).toBe('pt-BR');
  });

  it('reads the same language from another country, or with no country', () => {
    expect(matchLocale('de-AT')).toBe('de-DE');
    expect(matchLocale('fr')).toBe('fr-FR');
    expect(matchLocale('pt-PT')).toBe('pt-BR');
  });

  it('follows the q weights of an Accept-Language header, not the order written', () => {
    expect(matchLocale('en-US;q=0.5, de-DE;q=0.9')).toBe('de-DE');
    expect(matchLocale('ja;q=0.9, sv;q=0.4, it;q=0.8')).toBe('it-IT');
  });

  it('keeps the order the browser gave among equal weights', () => {
    expect(matchLocale('nl-NL, da-DK')).toBe('nl-NL');
    expect(matchLocale('da, nl;q=1.0')).toBe('da-DK');
    expect(matchLocale('es;q=0.8, pl;q=0.8')).toBe('es-ES');
  });

  it('skips a language we do not have and takes the next one the browser listed', () => {
    expect(matchLocale('ja-JP, ko;q=0.9, pl;q=0.8, en;q=0.7')).toBe('pl-PL');
  });

  it('never takes a language the browser refused with q=0, a wildcard or a weight it cannot read', () => {
    expect(matchLocale('de;q=0, fr;q=0.3')).toBe('fr-FR');
    expect(matchLocale('*, sv;q=0.1')).toBe('sv-SE');
    expect(matchLocale('de;q=abc, it;q=0.2')).toBe('it-IT');
  });

  it('takes navigator.languages as a list, first fit first', () => {
    expect(matchLocale(['ja-JP', 'nb', 'de-DE'])).toBe('nb-NO');
    expect(matchLocale(['es-MX'])).toBe('es-ES');
  });

  it('falls back to English when nothing fits', () => {
    expect(matchLocale('ja-JP, ko;q=0.9')).toBe('en-US');
    expect(matchLocale('')).toBe('en-US');
    expect(matchLocale(null)).toBe('en-US');
    expect(matchLocale(undefined)).toBe('en-US');
    expect(matchLocale([])).toBe('en-US');
  });
});

describe('unitsForCountry', () => {
  it('is Fahrenheit where the weather is read that way, whatever the letter case', () => {
    expect(unitsForCountry('US')).toBe('imperial');
    expect(unitsForCountry('us')).toBe('imperial');
    expect(unitsForCountry('BS')).toBe('imperial');
  });

  it('is Celsius everywhere else, the United Kingdom and Canada included', () => {
    for (const code of ['DE', 'GB', 'CA', 'BR', 'NO']) expect(unitsForCountry(code), code).toBe('metric');
  });

  it('is Celsius when the country is not known', () => {
    expect(unitsForCountry(null)).toBe('metric');
    expect(unitsForCountry(undefined)).toBe('metric');
    expect(unitsForCountry('')).toBe('metric');
  });
});

describe('screenOrientation', () => {
  it('goes by the shape of a screen whose size is known', () => {
    expect(screenOrientation({ displayWidth: 1080, displayHeight: 1920, displayTransform: '90' })).toEqual({ orientation: 'portrait', flipped: false });
    expect(screenOrientation({ displayWidth: 1920, displayHeight: 1080, displayTransform: 'normal' })).toEqual({ orientation: 'landscape', flipped: false });
  });

  it('believes the shape over a rotation that disagrees with it', () => {
    expect(screenOrientation({ displayWidth: 1920, displayHeight: 1080, displayTransform: '90' }).orientation).toBe('landscape');
    expect(screenOrientation({ displayWidth: 1080, displayHeight: 1920, displayTransform: 'normal' }).orientation).toBe('portrait');
  });

  it('reads upside down from the rotation that means it for that orientation', () => {
    expect(screenOrientation({ displayWidth: 1080, displayHeight: 1920, displayTransform: '270' })).toEqual({ orientation: 'portrait', flipped: true });
    expect(screenOrientation({ displayWidth: 1920, displayHeight: 1080, displayTransform: '180' })).toEqual({ orientation: 'landscape', flipped: true });
    // 180 is not the upside-down of a standing screen, nor 270 of a lying one.
    expect(screenOrientation({ displayWidth: 1080, displayHeight: 1920, displayTransform: '180' }).flipped).toBe(false);
    expect(screenOrientation({ displayWidth: 1920, displayHeight: 1080, displayTransform: '270' }).flipped).toBe(false);
  });

  it('goes by the rotation alone for the 0 by 0 the Pi image seeds', () => {
    expect(screenOrientation({ displayWidth: 0, displayHeight: 0, displayTransform: '90' })).toEqual({ orientation: 'portrait', flipped: false });
    expect(screenOrientation({ displayWidth: 0, displayHeight: 0, displayTransform: '270' })).toEqual({ orientation: 'portrait', flipped: true });
    expect(screenOrientation({ displayWidth: 0, displayHeight: 0, displayTransform: 'normal' })).toEqual({ orientation: 'landscape', flipped: false });
    expect(screenOrientation({ displayWidth: 0, displayHeight: 0, displayTransform: '180' })).toEqual({ orientation: 'landscape', flipped: true });
    expect(screenOrientation({ displayWidth: 0, displayHeight: 0 }).orientation).toBe('landscape');
  });

  it('calls a square screen landscape', () => {
    expect(screenOrientation({ displayWidth: 1080, displayHeight: 1080, displayTransform: 'normal' }).orientation).toBe('landscape');
  });
});

describe('sizeForOrientation', () => {
  it('stands the long side up for portrait and lays it across for landscape, whichever way it came in', () => {
    expect(sizeForOrientation(1920, 1080, 'portrait')).toEqual({ displayWidth: 1080, displayHeight: 1920 });
    expect(sizeForOrientation(1080, 1920, 'portrait')).toEqual({ displayWidth: 1080, displayHeight: 1920 });
    expect(sizeForOrientation(1080, 1920, 'landscape')).toEqual({ displayWidth: 1920, displayHeight: 1080 });
    expect(sizeForOrientation(3840, 2160, 'landscape')).toEqual({ displayWidth: 3840, displayHeight: 2160 });
  });

  it('makes the 0 by 0 the Pi image seeds 1080p', () => {
    expect(sizeForOrientation(0, 0, 'portrait')).toEqual({ displayWidth: 1080, displayHeight: 1920 });
    expect(sizeForOrientation(0, 0, 'landscape')).toEqual({ displayWidth: 1920, displayHeight: 1080 });
  });

  it('does not keep half of a size when only one side is known', () => {
    expect(sizeForOrientation(2560, 0, 'landscape')).toEqual({ displayWidth: 1920, displayHeight: 1080 });
    expect(sizeForOrientation(0, 1440, 'portrait')).toEqual({ displayWidth: 1080, displayHeight: 1920 });
  });
});

describe('withScreenOrientation', () => {
  it('saves the size and the rotation together', () => {
    const portrait = makeTestConfig();
    const landscape = withScreenOrientation(portrait, 'landscape', false);
    expect(landscape.settings).toMatchObject({ displayWidth: 1920, displayHeight: 1080, displayTransform: 'normal' });
    expect(withScreenOrientation(portrait, 'landscape', true).settings.displayTransform).toBe('180');
    expect(withScreenOrientation(landscape, 'portrait', true).settings).toMatchObject({ displayWidth: 1080, displayHeight: 1920, displayTransform: '270' });
  });

  it('reads back as what was chosen, from the Pi image seed too', () => {
    const seeded = makeTestConfig({ settings: makeTestSettings({ displayWidth: 0, displayHeight: 0, displayTransform: 'normal' }) });
    for (const orientation of ['portrait', 'landscape'] as const) {
      for (const flipped of [false, true]) {
        const next = withScreenOrientation(seeded, orientation, flipped);
        expect(screenOrientation(next.settings), `${orientation} ${flipped}`).toEqual({ orientation, flipped });
      }
    }
  });

  it('leaves a size nobody has read alone for a standing screen, and writes one only for lying down', () => {
    const seeded = makeTestConfig({ settings: makeTestSettings({ displayWidth: 0, displayHeight: 0, displayTransform: '90' }) });
    // Standing: the wall draws 0 by 0 as 1080 by 1920 already, and a size here would force a screen mode.
    expect(withScreenOrientation(seeded, 'portrait', true).settings).toMatchObject({ displayWidth: 0, displayHeight: 0, displayTransform: '270' });
    expect(layoutSize(withScreenOrientation(seeded, 'portrait', false).settings)).toEqual({ width: 1080, height: 1920 });
    // Lying down: nothing else would say the wall is wide.
    expect(withScreenOrientation(seeded, 'landscape', false).settings).toMatchObject({ displayWidth: 1920, displayHeight: 1080, displayTransform: 'normal' });
  });

  it('changes nothing else and leaves the config it was given alone', () => {
    const config = makeTestConfig({ setupPending: true, settings: makeTestSettings({ locale: 'de-DE' }) });
    const before = structuredClone(config);
    const next = withScreenOrientation(config, 'landscape', false);
    expect(config).toEqual(before);
    expect(next.settings.locale).toBe('de-DE');
    expect(next.screens).toBe(config.screens);
    expect(next.setupPending).toBe(true);
  });
});

describe('withLanguage', () => {
  it('saves the language and names the untouched first screen in it', () => {
    const next = withLanguage(makeTestConfig(), 'de-DE', 'Bildschirm 1');
    expect(next.settings.locale).toBe('de-DE');
    expect(next.screens[0].name).toBe('Bildschirm 1');
  });

  it('leaves a first screen somebody named, and every other screen, as they are', () => {
    const config = makeTestConfig({
      screens: [makeTestScreen('default', [], { name: 'Kitchen' }), makeTestScreen('other', [], { name: 'Screen 1' })],
    });
    const next = withLanguage(config, 'de-DE', 'Bildschirm 1');
    expect(next.settings.locale).toBe('de-DE');
    expect(next.screens.map((s) => s.name)).toEqual(['Kitchen', 'Screen 1']);
  });

  it('saves the language and renames nothing when no name is given', () => {
    const next = withLanguage(makeTestConfig(), 'fr-FR');
    expect(next.settings.locale).toBe('fr-FR');
    expect(next.screens[0].name).toBe('Screen 1');
  });

  it('refuses a language that is not registered', () => {
    const config = makeTestConfig();
    expect(withLanguage(config, 'ja-JP', 'Gamen 1')).toBe(config);
    expect(withLanguage(config, 'de', 'Bildschirm 1')).toBe(config);
  });

  it('names the first screen in the language chosen last when Welcome is visited twice', () => {
    // Start in German, go back to Welcome, pick French, start again. Nobody
    // named the screen, so it should not be left with the German name.
    const german = withLanguage(makeTestConfig(), 'de-DE', 'Bildschirm 1');
    // Picking French on the German page puts the hub's own name back first.
    const french = withLanguage(withLanguage(german, 'fr-FR', 'Screen 1', 'Bildschirm 1'), 'fr-FR', 'Écran 1');
    expect(french.settings.locale).toBe('fr-FR');
    expect(french.screens[0].name).toBe('Écran 1');
  });
});

describe('withPlace', () => {
  const place = { latitude: 44.71, longitude: -93.42, locationName: 'Prior Lake', timezone: 'America/Chicago', units: 'imperial' as const };

  it('saves the place, its time zone and the weather units, keeping the weather source', () => {
    const config = makeTestConfig({ settings: makeTestSettings({ weather: { provider: 'open-meteo', units: 'metric' } }) });
    const next = withPlace(config, place);
    expect(next.settings).toMatchObject({ latitude: 44.71, longitude: -93.42, locationName: 'Prior Lake', timezone: 'America/Chicago' });
    expect(next.settings.weather).toEqual({ provider: 'open-meteo', units: 'imperial' });
  });

  it('writes a clock only when the family chose one', () => {
    const next = withPlace(makeTestConfig(), { ...place, timeFormat: '24h' });
    expect(next.settings.timeFormat).toBe('24h');
    expect('timeFormat' in withPlace(makeTestConfig(), place).settings).toBe(false);
  });

  it('takes away a clock chosen on an earlier visit when none is chosen now', () => {
    const chosen = withPlace(makeTestConfig(), { ...place, timeFormat: '24h' });
    const again = withPlace(chosen, place);
    expect('timeFormat' in again.settings).toBe(false);
  });

  it('keeps the name and time zone it had when the new place gives none', () => {
    const first = withPlace(makeTestConfig(), place);
    const next = withPlace(first, { latitude: 1, longitude: 2, units: 'metric' });
    expect(next.settings).toMatchObject({ latitude: 1, longitude: 2, locationName: 'Prior Lake', timezone: 'America/Chicago' });
    expect(next.settings.weather.units).toBe('metric');
  });

  it('leaves every other setting and the config it was given alone', () => {
    const config = makeTestConfig({ setupPending: true, settings: makeTestSettings({ locale: 'sv-SE', timeFormat: '12h' }) });
    const before = structuredClone(config);
    const next = withPlace(config, place);
    expect(config).toEqual(before);
    expect(next.settings.locale).toBe('sv-SE');
    expect(next.settings.rotationIntervalMs).toBe(before.settings.rotationIntervalMs);
    expect(next.setupPending).toBe(true);
  });
});

describe('the look: applyStarterLayout, withBlankScreen', () => {
  it('puts the picked look in place of the empty first screen', () => {
    const next = applyStarterLayout(makeTestConfig({ setupPending: true }), layoutOf());
    expect(next.screens).toHaveLength(1);
    expect(next.screens[0].name).toBe('Kitchen');
    expect(next.screens[0].modules.map((m) => m.type)).toEqual(['clock']);
    expect(next.settings.rotationIntervalMs).toBe(45000);
    // Picking a look is not finishing setup.
    expect(next.setupPending).toBe(true);
  });

  it('fits a look to the size the wall draws when no size has been read, and leaves that size unread', () => {
    const seeded = makeTestConfig({ settings: makeTestSettings({ displayWidth: 0, displayHeight: 0, displayTransform: '90' }) });
    const layout = layoutOf({ screens: [makeTestScreen('kitchen', [makeTestModule('clock', { position: { x: 0, y: 960 }, size: { w: 1080, h: 960 } })], { name: 'Kitchen' })] });
    const next = applyStarterLayout(seeded, layout);
    expect(next.settings).toMatchObject({ displayWidth: 0, displayHeight: 0 });
    expect(next.screens[0].modules[0].size.w).toBeGreaterThan(0);
    expect(next.screens[0].modules[0].size.h).toBeGreaterThan(0);
    expect(lookFitsScreen(next)).toBe(true);
  });

  it('knows a look by its cards, whatever language named its screen', () => {
    const looks = [
      { id: 'clock-only', signatures: [lookSignature([makeTestScreen('a', [makeTestModule('clock')])])] },
      { id: 'weather-day', signatures: [lookSignature([makeTestScreen('a', [makeTestModule('weather'), makeTestModule('calendar')])])] },
    ];
    const german = makeTestConfig({ screens: [makeTestScreen('s', [makeTestModule('calendar'), makeTestModule('weather')], { name: 'Wetterstation' })] });
    expect(matchLook(german, looks)).toBe('weather-day');
    // Nothing on a screen yet, or a look somebody has added to: none of them.
    expect(matchLook(makeTestConfig(), looks)).toBeNull();
    const added = makeTestConfig({ screens: [makeTestScreen('s', [makeTestModule('clock'), makeTestModule('quote')])] });
    expect(matchLook(added, looks)).toBeNull();
  });

  it('says a look no longer fits once the screen is turned under it', () => {
    const tall = makeTestConfig({
      settings: makeTestSettings({ displayWidth: 1080, displayHeight: 1920 }),
      screens: [makeTestScreen('s', [makeTestModule('clock', { position: { x: 0, y: 1200 }, size: { w: 1080, h: 600 } })])],
    });
    expect(lookFitsScreen(tall)).toBe(true);
    expect(lookFitsScreen(withScreenOrientation(tall, 'landscape', false))).toBe(false);
    // An empty hub fits any way round.
    expect(lookFitsScreen(makeTestConfig())).toBe(true);
  });

  it('swaps the look when another is picked, never stacking them', () => {
    const first = applyStarterLayout(makeTestConfig(), layoutOf());
    const second = applyStarterLayout(first, layoutOf({
      screens: [makeTestScreen('hall', [makeTestModule('weather'), makeTestModule('calendar')], { name: 'Hall' })],
    }));
    expect(second.screens.map((s) => s.name)).toEqual(['Hall']);
    expect(second.screens[0].modules.map((m) => m.type)).toEqual(['weather', 'calendar']);
  });

  it('fits the look to the screen shape chosen earlier in setup', () => {
    const landscape = withScreenOrientation(makeTestConfig(), 'landscape', false);
    const layout = layoutOf({
      screens: [makeTestScreen('kitchen', [makeTestModule('clock', { position: { x: 0, y: 1500 }, size: { w: 1080, h: 420 } })])],
    });
    const [placed] = applyStarterLayout(landscape, layout).screens[0].modules;
    expect(placed.position.x + placed.size.w).toBeLessThanOrEqual(1920);
    expect(placed.position.y + placed.size.h).toBeLessThanOrEqual(1080);
  });

  it('goes back to one empty first screen for "Blank screen", with the name given', () => {
    const looked = applyStarterLayout(makeTestConfig({ setupPending: true }), layoutOf({
      profiles: [{ id: 'p1', name: 'Morning', screenIds: ['kitchen'] }],
    }));
    expect(looked.profiles).toHaveLength(1);

    const blank = withBlankScreen(looked, 'Bildschirm 1');
    expect(blank.screens).toEqual([{ id: 'default', name: 'Bildschirm 1', backgroundImage: '', modules: [] }]);
    // A look's profiles name screens that are gone now.
    expect('profiles' in blank).toBe(false);
    expect(blank.screens[0].modules).toEqual([]);
    expect(blank.setupPending).toBe(true);
    expect(blank.settings.displayWidth).toBe(looked.settings.displayWidth);
  });

  it('names the blank screen as a new hub does when no name is given, so a later language choice still renames it', () => {
    const blank = withBlankScreen(applyStarterLayout(makeTestConfig(), layoutOf()));
    expect(blank.screens[0].name).toBe('Screen 1');
    expect(withLanguage(blank, 'de-DE', 'Bildschirm 1').screens[0].name).toBe('Bildschirm 1');
  });
});

describe('withSetupComplete', () => {
  it('takes the mark off and leaves the rest', () => {
    const config = makeTestConfig({ setupPending: true });
    const done = withSetupComplete(config);
    expect('setupPending' in done).toBe(false);
    expect(done).toEqual(makeTestConfig());
    expect(config.setupPending).toBe(true);
  });

  it('hands back the same config when there is no mark', () => {
    const config = makeTestConfig();
    expect(withSetupComplete(config)).toBe(config);
  });

  it('leaves no key behind, so the saved file never says setupPending at all', () => {
    expect(JSON.stringify(withSetupComplete(makeTestConfig({ setupPending: true })))).not.toContain('setupPending');
  });
});

describe('keepSetupMark', () => {
  const pending = () => makeTestConfig({ setupPending: true });
  const setUp = () => makeTestConfig();

  it('keeps the mark on a save made while setup is still pending', () => {
    const incoming = pending();
    expect(keepSetupMark(pending(), incoming)).toBe(incoming);
  });

  it('lets a save take the mark off', () => {
    const incoming = setUp();
    const saved = keepSetupMark(pending(), incoming);
    expect(saved).toBe(incoming);
    expect(needsSetup(saved)).toBe(false);
  });

  it('never puts the mark back on a hub that is set up', () => {
    // An editor tab left open since before setup finished sends its old copy.
    const saved = keepSetupMark(setUp(), pending());
    expect('setupPending' in saved).toBe(false);
    expect(saved).toEqual(setUp());
  });

  it('never puts the mark on when nothing was saved before', () => {
    expect('setupPending' in keepSetupMark(null, pending())).toBe(false);
  });

  it('does not add the mark to a save that came without it, pending or not', () => {
    expect('setupPending' in keepSetupMark(pending(), setUp())).toBe(false);
    expect('setupPending' in keepSetupMark(setUp(), setUp())).toBe(false);
  });

  it('strips a mark that is anything but true, whatever is saved', () => {
    const odd = { ...setUp(), setupPending: false } as unknown as ScreenConfiguration;
    expect('setupPending' in keepSetupMark(pending(), odd)).toBe(false);
    expect('setupPending' in keepSetupMark(setUp(), odd)).toBe(false);
  });

  it('changes nothing else about the save it strips', () => {
    const display: DisplayNode = { id: 'main', name: 'Main', screens: [], displayWidth: 1080, displayHeight: 1920 } as unknown as DisplayNode;
    const incoming = makeTestConfig({ setupPending: true, displays: [display], settings: makeTestSettings({ locale: 'it-IT' }) });
    const { setupPending: _mark, ...rest } = incoming;
    expect(keepSetupMark(setUp(), incoming)).toEqual(rest);
  });
});

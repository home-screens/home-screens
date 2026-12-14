import { describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG } from '@/lib/config';
import { FIRST_SCREEN_ID, FIRST_SCREEN_NAME, NEW_SCREEN_NAME_KEY, renameUntouchedFirstScreen } from '@/lib/first-screen-name';
import { lookupKey } from '@/i18n';
import { makeTestConfig, makeTestScreen } from '@/test-utils';
import en from '@/translations/en-US/editor.json';
import type { DisplayNode, ScreenConfiguration } from '@/types/config';

function withScreens(names: Array<[id: string, name: string]>): ScreenConfiguration {
  return makeTestConfig({ screens: names.map(([id, name]) => makeTestScreen(id, [], { name })) });
}

describe('the first screen a new hub makes', () => {
  it('is named what the editor names a first screen in English', () => {
    expect(DEFAULT_CONFIG.screens[0].id).toBe(FIRST_SCREEN_ID);
    expect(DEFAULT_CONFIG.screens[0].name).toBe(FIRST_SCREEN_NAME);
    expect(lookupKey(en, NEW_SCREEN_NAME_KEY, { number: 1 })).toBe(FIRST_SCREEN_NAME);
  });
});

describe('renameUntouchedFirstScreen', () => {
  it("names a new hub's first screen in the language picked first", () => {
    const next = renameUntouchedFirstScreen(withScreens([['default', 'Screen 1']]), 'Screen 1', 'Bildschirm 1');
    expect(next.screens[0].name).toBe('Bildschirm 1');
  });

  it('follows a second change of language while nobody has renamed it', () => {
    const german = withScreens([['default', 'Bildschirm 1']]);
    expect(renameUntouchedFirstScreen(german, 'Bildschirm 1', 'Écran 1').screens[0].name).toBe('Écran 1');
  });

  it('treats the English name a new hub writes as untouched in any language', () => {
    // A hub that was already German before this rule still holds "Screen 1".
    const config = withScreens([['default', 'Screen 1']]);
    expect(renameUntouchedFirstScreen(config, 'Bildschirm 1', 'Écran 1').screens[0].name).toBe('Écran 1');
  });

  it('keeps a name someone gave it', () => {
    const config = withScreens([['default', 'Kitchen']]);
    expect(renameUntouchedFirstScreen(config, 'Screen 1', 'Bildschirm 1')).toBe(config);
  });

  it('leaves every other screen alone, even one called "Screen 1"', () => {
    const config = withScreens([['s-other', 'Screen 1'], ['s-two', 'Screen 2']]);
    expect(renameUntouchedFirstScreen(config, 'Screen 1', 'Bildschirm 1')).toBe(config);
  });

  it('renames the first screen inside the main display once displays exist', () => {
    const main: DisplayNode = { id: 'main', name: 'Main display', screens: [makeTestScreen('default', [], { name: 'Screen 1' })] };
    const config = makeTestConfig({ screens: [], displays: [main] });
    const next = renameUntouchedFirstScreen(config, 'Screen 1', 'Pantalla 1');
    expect(next.displays?.[0].screens[0].name).toBe('Pantalla 1');
    expect(next.screens).toBe(config.screens);
  });

  it('changes nothing without a name to give', () => {
    const config = withScreens([['default', 'Screen 1']]);
    expect(renameUntouchedFirstScreen(config, 'Screen 1', '  ')).toBe(config);
  });
});

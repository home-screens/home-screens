import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { FULLSCREEN_THEMES } from '@/lib/fullscreen-themes';
import { LOCALES } from '@/i18n/manifest';
import { fullscreenThemeName } from '../fullscreen-theme-name';

const names = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(process.cwd(), 'src/translations', locale, 'editor.json'), 'utf8')).settings.defaultDisplayPage.themeNames;

describe('fullscreenThemeName', () => {
  it('has a name of its own for every look in every language', () => {
    for (const code of Object.keys(LOCALES)) {
      const all = names(code);
      expect(Object.keys(all), code).toEqual(FULLSCREEN_THEMES.map((theme) => theme.id));
      expect(new Set(Object.values(all)).size, code).toBe(FULLSCREEN_THEMES.length);
    }
    expect(names('de-DE').mist).not.toBe('Mist');
  });

  it('reads the dictionary by the saved id, and hands back an id it does not know', () => {
    const t = (key: string) => (key.endsWith('.mist') ? 'Nebel' : key);
    expect(fullscreenThemeName('mist', t)).toBe('Nebel');
    expect(fullscreenThemeName('gone', t)).toBe('gone');
  });
});

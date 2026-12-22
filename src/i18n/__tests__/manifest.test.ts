import { describe, it, expect } from 'vitest';
import {
  LOCALES,
  FALLBACK_LOCALE,
  DEFAULT_LOCALE,
  isRegisteredLocale,
} from '@/i18n/manifest';

describe('locale manifest', () => {
  it('registers exactly the shipped set of locales', () => {
    expect(Object.keys(LOCALES).sort()).toEqual(
      ['da-DK', 'de-DE', 'en-US', 'es-ES', 'fr-FR', 'it-IT', 'nb-NO', 'nl-NL', 'pl-PL', 'pt-BR', 'sv-SE'].sort(),
    );
  });

  it('every entry has a tag, native name, and english name', () => {
    for (const [tag, entry] of Object.entries(LOCALES)) {
      expect(entry.tag).toBe(tag);
      expect(entry.nativeName).toBeTruthy();
      expect(entry.englishName).toBeTruthy();
    }
  });

  it('uses native-language labels (not English) for nativeName', () => {
    expect(LOCALES['de-DE'].nativeName).toBe('Deutsch');
    expect(LOCALES['fr-FR'].nativeName).toBe('Français');
    expect(LOCALES['es-ES'].nativeName).toBe('Español');
    expect(LOCALES['nl-NL'].nativeName).toBe('Nederlands');
    expect(LOCALES['pt-BR'].nativeName).toBe('Português');
    expect(LOCALES['da-DK'].nativeName).toBe('Dansk');
    expect(LOCALES['it-IT'].nativeName).toBe('Italiano');
    expect(LOCALES['sv-SE'].nativeName).toBe('Svenska');
    expect(LOCALES['nb-NO'].nativeName).toBe('Norsk bokmål');
    expect(LOCALES['pl-PL'].nativeName).toBe('Polski');
  });

  it('FALLBACK_LOCALE is en-US and is registered', () => {
    expect(FALLBACK_LOCALE).toBe('en-US');
    expect(LOCALES[FALLBACK_LOCALE]).toBeDefined();
  });

  it('DEFAULT_LOCALE is en-US and is registered', () => {
    expect(DEFAULT_LOCALE).toBe('en-US');
    expect(LOCALES[DEFAULT_LOCALE]).toBeDefined();
  });

  it('isRegisteredLocale recognises every shipped tag', () => {
    expect(isRegisteredLocale('en-US')).toBe(true);
    expect(isRegisteredLocale('de-DE')).toBe(true);
    expect(isRegisteredLocale('pt-BR')).toBe(true);
  });

  it('isRegisteredLocale rejects unregistered tags', () => {
    expect(isRegisteredLocale('xx-YY')).toBe(false);
    expect(isRegisteredLocale('de-AT')).toBe(false);
    expect(isRegisteredLocale('')).toBe(false);
  });
});

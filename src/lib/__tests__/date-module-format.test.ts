import { describe, expect, it } from 'vitest';
import { formatDateSync } from '@/i18n';
import { dateModulePattern, standaloneMonthPattern } from '../date-module-format';

const SEPT_29 = new Date(2026, 8, 29, 12);
const write = (pattern: string, locale: string) => formatDateSync(SEPT_29, dateModulePattern(pattern, locale), { locale });

describe('a month without its day', () => {
  it('names the month on its own, in Polish the only language where that is another word', () => {
    const december = new Date(2026, 11, 24, 12);
    const month = (locale: string) => formatDateSync(december, dateModulePattern('MMMM yyyy', locale), { locale });
    expect(Object.fromEntries(['en-US', 'de-DE', 'fr-FR', 'es-ES', 'nl-NL', 'pt-BR', 'da-DK', 'it-IT', 'sv-SE', 'nb-NO', 'pl-PL'].map((l) => [l, month(l)]))).toEqual({
      'en-US': 'December 2026', 'de-DE': 'Dezember 2026', 'fr-FR': 'décembre 2026', 'es-ES': 'diciembre 2026', 'nl-NL': 'december 2026',
      'pt-BR': 'dezembro 2026', 'da-DK': 'december 2026', 'it-IT': 'dicembre 2026', 'sv-SE': 'december 2026', 'nb-NO': 'desember 2026', 'pl-PL': 'grudzień 2026',
    });
    expect(formatDateSync(december, dateModulePattern('MMMM d', 'pl-PL'), { locale: 'pl-PL' })).toBe('24 grudnia');
  });

  it('leaves a pattern with a day, the short month and quoted words alone', () => {
    for (const pattern of ['EEEE, MMMM d', 'd MMMM yyyy', 'MMMM do', 'MMM yyyy', "'MMMM' yyyy", 'MMMMM']) expect(standaloneMonthPattern(pattern)).toBe(pattern);
    expect(standaloneMonthPattern("EEEE, MMMM 'and'")).toBe("EEEE, LLLL 'and'");
  });
});

describe('dateModulePattern', () => {
  it('leaves English exactly as the presets are stored', () => {
    for (const preset of ['MMMM d', 'EEEE, MMMM d', 'EEE, MMM d', 'MMMM d, yyyy', 'MMM d, yyyy']) {
      expect(dateModulePattern(preset, 'en-US')).toBe(preset);
    }
  });

  it('writes a preset in the order the language writes dates', async () => {
    expect(write('MMMM d', 'de-DE')).toBe('29. September');
    expect(write('MMMM d', 'fr-FR')).toBe('29 septembre');
    expect(write('MMMM d', 'es-ES')).toBe('29 de septiembre');
    expect(write('EEEE, MMMM d', 'de-DE')).toBe('Dienstag, 29. September');
    expect(write('MMMM d, yyyy', 'nl-NL')).toBe('29 september 2026');
  });

  it('uses a pattern typed by hand, and the all-number presets, as they are', () => {
    for (const pattern of ['dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd', "d 'of' MMMM", 'MMMM do']) {
      expect(dateModulePattern(pattern, 'de-DE')).toBe(pattern);
    }
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import {
  formatDateSync,
  formatNumber,
  formatRelativeTime,
  __resetFormatterLocaleCacheForTests,
} from '@/i18n/formatters';

/**
 * Formatter matrix for the shipped locales not already exercised by
 * `formatters.test.ts` (which covers en-US, de-DE, fr-FR). Together these two
 * files assert a representative date / number / relative-time case for every
 * locale in the manifest, proving each produces its own
 * locale-specific output rather than silently falling through to en-US.
 */

const OTHER_LOCALES = ['es-ES', 'nl-NL', 'pt-BR', 'da-DK', 'it-IT', 'sv-SE', 'nb-NO', 'pl-PL'] as const;

// 2024-03-04 10:30 UTC is a Monday: keeps weekday strings deterministic
// regardless of the machine's timezone.
const MONDAY = new Date(2024, 2, 4, 10, 30);

// date-fns weekday (EEEE) for each locale: distinct per language.
const EXPECTED_WEEKDAY: Record<(typeof OTHER_LOCALES)[number], string> = {
  'es-ES': 'lunes',
  'nl-NL': 'maandag',
  'pt-BR': 'segunda-feira',
  'da-DK': 'mandag',
  'it-IT': 'lunedì',
  'sv-SE': 'måndag',
  'nb-NO': 'mandag',
  'pl-PL': 'poniedziałek',
};

// Intl number grouping/decimal shape. es/nl/pt-BR/da/it use dot grouping and
// comma decimals; sv/nb/pl group with a space. Either still proves the locale
// tag reached Intl rather than defaulting to en-US ("1,234,567.89"). Matched
// with a regex (mirroring formatters.test.ts) because Intl emits a no-break
// space (U+00A0) or a narrow one (U+202F) as the grouping separator depending
// on the ICU version.
const DOT_GROUPED = /^1\.234\.567,89$/;
const SPACE_GROUPED = /^1[\u00a0\u202f ]234[\u00a0\u202f ]567,89$/;
const EXPECTED_NUMBER: Record<(typeof OTHER_LOCALES)[number], RegExp> = {
  'es-ES': DOT_GROUPED,
  'nl-NL': DOT_GROUPED,
  'pt-BR': DOT_GROUPED,
  'da-DK': DOT_GROUPED,
  'it-IT': DOT_GROUPED,
  'sv-SE': SPACE_GROUPED,
  'nb-NO': SPACE_GROUPED,
  'pl-PL': SPACE_GROUPED,
};

// Intl.RelativeTimeFormat "now" (numeric: auto): distinct per language.
const EXPECTED_NOW: Record<(typeof OTHER_LOCALES)[number], string> = {
  'es-ES': 'ahora',
  'nl-NL': 'nu',
  'pt-BR': 'agora',
  'da-DK': 'nu',
  'it-IT': 'ora',
  'sv-SE': 'nu',
  'nb-NO': 'nå',
  'pl-PL': 'teraz',
};

// Intl.RelativeTimeFormat +1 hour (numeric: always): distinct per language.
const EXPECTED_IN_ONE_HOUR: Record<(typeof OTHER_LOCALES)[number], string> = {
  'es-ES': 'dentro de 1 hora',
  'nl-NL': 'over 1 uur',
  'pt-BR': 'em 1 hora',
  'da-DK': 'om 1 time',
  'it-IT': 'tra 1 ora',
  'sv-SE': 'om 1 timme',
  'nb-NO': 'om 1 time',
  'pl-PL': 'za 1 godzinę',
};

describe('formatters across the remaining shipped locales', () => {
  beforeEach(() => {
    __resetFormatterLocaleCacheForTests();
  });

  for (const locale of OTHER_LOCALES) {
    describe(locale, () => {
      it('formatDate: weekday is localized', async () => {
        const out = formatDateSync(MONDAY, 'EEEE', { locale });
        expect(out).toBe(EXPECTED_WEEKDAY[locale]);
      });

      it('formatNumber: groups and writes decimals the way the language does', () => {
        expect(formatNumber(1234567.89, { locale })).toMatch(EXPECTED_NUMBER[locale]);
      });

      it('formatRelativeTime: same instant is localized "now"', () => {
        const t = Date.now();
        expect(formatRelativeTime(t, t, { locale })).toBe(EXPECTED_NOW[locale]);
      });

      it('formatRelativeTime: +1h (numeric: always) is localized', () => {
        const from = new Date('2024-01-01T00:00:00Z').getTime();
        const to = from + 60 * 60 * 1000;
        expect(formatRelativeTime(from, to, { locale, numeric: 'always' })).toBe(
          EXPECTED_IN_ONE_HOUR[locale],
        );
      });
    });
  }
});

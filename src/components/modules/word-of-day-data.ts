/**
 * Per-locale "Word of the Day" seed data and selection logic.
 *
 * The seed lists are content (not UI chrome), so they live alongside the
 * module (in `word-of-day-words/`) rather than in the translation
 * dictionaries: keeping `src/translations/*.json` to plain user-facing
 * strings.
 *
 * Each locale ships 732 entries (2 × 366): a two-year supply with no
 * repeats inside a cycle. `getWordEntryForDate` deterministically maps a
 * date to an entry via a cycle-seeded Fisher–Yates shuffle, so every
 * display shows the same word on the same day with no stored state, and
 * each new two-year cycle re-deals the word→date pairing.
 *
 * `getWordsForLocale(tag)` returns the closest-match list, walking the
 * locale fallback chain so e.g. `de-AT` reuses the `de-DE` table.
 * Unconfigured locales fall back to en-US.
 */

import { getDayOfYear } from 'date-fns';
import { resolveLocaleChain } from '@/i18n/fallback';
import { mulberry32 } from '@/lib/prng';
import { shuffleArray } from '@/lib/shuffle';
import { EN_US_WORDS } from './word-of-day-words/en-US';
import { DE_DE_WORDS } from './word-of-day-words/de-DE';
import { FR_FR_WORDS } from './word-of-day-words/fr-FR';
import { ES_ES_WORDS } from './word-of-day-words/es-ES';
import { NL_NL_WORDS } from './word-of-day-words/nl-NL';
import { PT_BR_WORDS } from './word-of-day-words/pt-BR';
import { DA_DK_WORDS } from './word-of-day-words/da-DK';
import { IT_IT_WORDS } from './word-of-day-words/it-IT';
import { SV_SE_WORDS } from './word-of-day-words/sv-SE';
import { NB_NO_WORDS } from './word-of-day-words/nb-NO';
import { PL_PL_WORDS } from './word-of-day-words/pl-PL';
import type { WordEntry, PartOfSpeech } from './word-of-day-words/types';

export type { WordEntry, PartOfSpeech };

/** Days reserved per year of the cycle (leap-year safe). */
const SLOTS_PER_YEAR = 366;

const WORDS_BY_LOCALE: Record<string, WordEntry[]> = {
  'en-US': EN_US_WORDS,
  'de-DE': DE_DE_WORDS,
  'fr-FR': FR_FR_WORDS,
  'es-ES': ES_ES_WORDS,
  'nl-NL': NL_NL_WORDS,
  'pt-BR': PT_BR_WORDS,
  'da-DK': DA_DK_WORDS,
  'it-IT': IT_IT_WORDS,
  'sv-SE': SV_SE_WORDS,
  'nb-NO': NB_NO_WORDS,
  'pl-PL': PL_PL_WORDS,
};

/**
 * Resolve the seed list for `locale`, walking the same fallback chain as
 * the rest of the i18n runtime (so `de-AT` picks up `de-DE`, etc.). Locales
 * with no seed list fall through to en-US.
 */
export function getWordsForLocale(locale: string): WordEntry[] {
  for (const tag of resolveLocaleChain(locale)) {
    const words = WORDS_BY_LOCALE[tag];
    if (words) return words;
  }
  return EN_US_WORDS;
}

/**
 * The order of `[0..length)` for one cycle. Seeded with the cycle number so
 * every client derives the identical permutation with no coordination.
 */
function seededPermutation(length: number, seed: number): number[] {
  return shuffleArray(Array.from({ length }, (_, i) => i), mulberry32(seed));
}

/**
 * Deterministically pick the entry for `date`.
 *
 * The list is treated as an N-year cycle (N = ceil(length / 366)). Within
 * a cycle every entry appears at most once; when the cycle rolls over, a
 * new seed re-shuffles the deck so words never land on the same calendar
 * date twice in a row. Non-leap years skip the day-366 slot: that one
 * unused word per cycle is the cost of leap-year safety.
 */
export function getWordEntryForDate(words: WordEntry[], date: Date): WordEntry {
  const year = date.getFullYear();
  const cycleYears = Math.max(1, Math.ceil(words.length / SLOTS_PER_YEAR));
  const cycle = Math.floor(year / cycleYears);
  const order = seededPermutation(words.length, cycle);
  const slot =
    ((year % cycleYears) * SLOTS_PER_YEAR + (getDayOfYear(date) - 1)) % words.length;
  return words[order[slot]];
}

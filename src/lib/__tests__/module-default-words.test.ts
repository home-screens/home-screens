import { describe, it, expect } from 'vitest';
import { buildDefaultModule, getAllModuleDefinitions, getModuleDefinition } from '@/lib/module-registry';
import { lookupKey } from '@/i18n';
import type { Dictionary, TranslateFn } from '@/i18n/types';
import { LOCALES } from '@/i18n/manifest';
import { loadDict } from '@/i18n/__tests__/helpers/dict';
import en from '@/translations/en-US/editor.json';
import type { ModuleType } from '@/types/config';

/**
 * A module added from the palette starts with words someone reads (a
 * greeting's name, a sticky note's text). Those are said in the household's
 * language, the way a starter template's are, so a German hub never gets
 * "Friend" or "Yard waste".
 */

function translator(locale: string): TranslateFn {
  const dict = loadDict(locale, 'editor') as Dictionary;
  return (key, vars) => lookupKey(dict, key, vars, locale) ?? key;
}

const dims = { width: 1080, height: 1920 };
const add = (type: ModuleType, t?: TranslateFn, configOverrides?: Record<string, unknown>) =>
  buildDefaultModule(getModuleDefinition(type)!, type, { dims, t, configOverrides, position: { x: 0, y: 0 } }).config;

describe('a module added in the household language', () => {
  it('starts with German words on a German hub', () => {
    const de = translator('de-DE');
    expect(add('greeting', de).name).toBe('Freund');
    expect(add('garbage-day', de).customLabel).toBe('Gartenabfall');
    expect(add('sticky-note', de).content).toBe('Schreib hier etwas');
    expect(add('text', de).content).toBe('Hallo, Welt!');
  });

  it('keeps a setting the caller passed', () => {
    expect(add('greeting', translator('fr-FR'), { name: 'Les enfants' }).name).toBe('Les enfants');
  });

  it('starts with the English words when no dictionary is given', () => {
    expect(add('greeting').name).toBe('Friend');
  });

  it('names a key for every word, in every language, matching the English default', () => {
    for (const def of getAllModuleDefinitions()) {
      for (const [field, key] of Object.entries(def.defaultWords ?? {})) {
        expect(lookupKey(en as Dictionary, key), `${def.type}.${field}`).toBe(def.defaultConfig[field]);
        for (const locale of Object.keys(LOCALES)) {
          const said = lookupKey(loadDict(locale, 'editor') as Dictionary, key, undefined, locale);
          expect(said, `${locale} ${key}`).toBeTruthy();
        }
      }
    }
  });
});

/**
 * Settings whose value is a string but not words a household reads, so they
 * stay as written. Anything else with a space or a capital is words, and has
 * to be in its definition's `defaultWords`.
 */
const NOT_WORDS: Record<string, string> = {
  'news.feeds': 'the feed is picked per language by `defaultPresetForLocale`',
  'fullscreen-news.feeds': 'the feed is picked per language by `defaultPresetForLocale`',
  'date.dateFormat': 'a date pattern, put in the household order by `dateModulePattern`',
  'stock-ticker.symbols': 'ticker symbols',
  'crypto.ids': 'coin ids',
  'qr-code.authType': 'the Wi-Fi security type a phone reads from the code',
  'iframe.sandbox': 'browser sandbox flags',
  'todoist.title': 'the product name, Todoist',
};

function wordsIn(value: unknown, path: string, out: string[]): void {
  if (typeof value === 'string') {
    const looksLikeWords = /\s/.test(value) || /^\p{Lu}/u.test(value);
    if (looksLikeWords && !/^#[0-9a-f]{3,8}$/i.test(value) && !/^https?:/.test(value)) out.push(path);
  } else if (Array.isArray(value)) {
    for (const item of value) wordsIn(item, path, out);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) wordsIn(item, path, out);
  }
}

describe('registry default words', () => {
  it('lists every setting a module starts with words in', () => {
    const unlisted: string[] = [];
    for (const def of getAllModuleDefinitions()) {
      for (const [field, value] of Object.entries(def.defaultConfig)) {
        const found: string[] = [];
        wordsIn(value, `${def.type}.${field}`, found);
        if (found.length === 0) continue;
        if (def.defaultWords?.[field] || NOT_WORDS[`${def.type}.${field}`]) continue;
        unlisted.push(`${def.type}.${field}`);
      }
    }
    expect(unlisted, 'Add these to the definition\'s defaultWords with an editor key, or to NOT_WORDS with a reason').toEqual([]);
  });
});

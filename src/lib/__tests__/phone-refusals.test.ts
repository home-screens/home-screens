/**
 * The refusals of the phone app's routes: every code they can send is on the
 * list, and every code on the list has a sentence in every language. The app
 * shows the hub's sentence as it arrives, so a code with no sentence is
 * English on a German phone.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { LOCALES } from '@/i18n/manifest';
import { PHONE_REFUSALS, phoneRefusalWords } from '../phone-refusals';

const SRC = path.join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) return name === '__tests__' || name === 'translations' ? [] : sources(file);
    return /\.tsx?$/.test(name) ? [file] : [];
  });
}

const sentence = (locale: string, key: string): unknown =>
  key.split('.').reduce<unknown>((at, part) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[part] : undefined), JSON.parse(readFileSync(path.join(SRC, 'translations', locale, 'core.json'), 'utf8')));

describe('the refusals of the phone app\'s routes', () => {
  it('lists every phone code the hub can send', () => {
    // Said by the editor's own list of phones, which has its own words.
    const NOT_THE_APPS = new Set(['phone.notFound']);
    const thrown = new Set(sources(SRC).flatMap((file) => readFileSync(file, 'utf8').match(/'phone\.[A-Za-z]+'/g) ?? []).map((quoted) => quoted.slice(1, -1)));
    expect(thrown.size).toBeGreaterThan(20);
    expect([...thrown].filter((code) => !NOT_THE_APPS.has(code) && !PHONE_REFUSALS[code])).toEqual([]);
  });

  it('lists the status each one is really thrown with', () => {
    const text = sources(SRC).map((file) => readFileSync(file, 'utf8')).join('\n');
    const wrong: string[] = [];
    for (const [, status, code] of text.matchAll(/RefusalError\(\s*(\d{3}),\s*'([A-Za-z_.]+)'/g)) {
      const listed = PHONE_REFUSALS[code];
      if (listed && code !== 'auth.signInNeeded' && listed.status !== Number(status)) wrong.push(`${code}: thrown with ${status}, listed as ${listed.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('has a sentence for each in every language, with the same blanks to fill as the English one', () => {
    const missing: string[] = [];
    const blanks = (text: string) => (text.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    for (const [code, { words }] of Object.entries(PHONE_REFUSALS)) {
      const english = sentence('en-US', words);
      for (const locale of Object.keys(LOCALES)) {
        const said = sentence(locale, words);
        if (typeof said !== 'string' || said === '' || typeof english !== 'string' || blanks(said) !== blanks(english)) missing.push(`${locale}: ${code}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('finds any other refusal\'s sentence where every refusal\'s is', () => {
    expect(phoneRefusalWords('library.full')).toBe('refusals.library.full');
    expect(phoneRefusalWords('rate_limited')).toBe('refusals.phone.tooManyTries');
  });
});

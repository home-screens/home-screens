import { describe, expect, it } from 'vitest';
import { resolveEnglishOnlyNote } from '../module-registry';

describe('resolveEnglishOnlyNote', () => {
  const t = (key: string) => key;

  it('warns a household that reads another language, for the modules whose sources write English', () => {
    for (const type of ['dad-joke', 'quote', 'history'] as const) {
      expect(resolveEnglishOnlyNote(type, t, 'pl-PL')).toBe('registry.englishOnly');
      expect(resolveEnglishOnlyNote(type, t, 'en-US')).toBe('');
    }
    expect(resolveEnglishOnlyNote('word-of-day', t, 'pl-PL')).toBe('');
  });
});

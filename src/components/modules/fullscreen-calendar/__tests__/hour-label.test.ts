import { describe, it, expect } from 'vitest';
import { formatHourLabel, hourGutterWidth } from '../shared-time-grid';

describe('formatHourLabel', () => {
  it('writes a time grid hour the way the formatting language does', () => {
    expect(formatHourLabel(8, '24h', 'en-US')).toBe('08:00');
    expect(formatHourLabel(20, '24h', 'da-DK')).toBe('20.00');
    expect(formatHourLabel(8, '24h', 'es-ES')).toBe('8:00');
    expect(formatHourLabel(20, '12h', 'en-US')).toBe('8 PM');
    expect(formatHourLabel(20, '12h', 'es-ES')).toBe('8 p. m.');
    // German's 12-hour day period is Intl's, not the old dictionary's "nachm.".
    expect(formatHourLabel(20, '12h', 'de-DE')).toBe('8 PM');
  });

  it('reads the end-of-day line, 24, as midnight', () => {
    expect(formatHourLabel(24, '12h', 'en-US')).toBe('12 AM');
    expect(formatHourLabel(24, '24h', 'nl-NL')).toBe('00:00');
  });
});

describe('hourGutterWidth', () => {
  const width = (fontSize: number, locale = 'en-US', timeFormat: '12h' | '24h' = '12h') => hourGutterWidth({
    base: 48, hourStart: 7, hourEnd: 21, fontSize, labelFont: 0.75, labelInset: 5, badgeInset: 3, scale: { bu: 10.8 }, timeFormat, locale,
  });

  it('is the ordinary width while the labels fit it', () => {
    expect(width(8)).toBe(48);
  });

  it('grows with the text size, and with a language that writes longer hours', () => {
    expect(width(30)).toBeGreaterThan(70);
    expect(width(40)).toBeGreaterThan(width(30));
    expect(width(30, 'es-ES')).toBeGreaterThan(width(30));
  });
});

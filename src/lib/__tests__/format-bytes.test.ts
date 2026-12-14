import { describe, it, expect } from 'vitest';
import { bytesOfTotalParts, formatBytes } from '../format-bytes';

const MB = 1024 ** 2;
const GB = 1024 ** 3;

describe('formatBytes', () => {
  it('reads zero, a negative or a non-number as 0 B', () => {
    expect(formatBytes(0, 'en-US')).toBe('0 B');
    expect(formatBytes(-5, 'en-US')).toBe('0 B');
    expect(formatBytes(Number.NaN, 'en-US')).toBe('0 B');
  });

  it('keeps one decimal below ten and none from ten up', () => {
    expect(formatBytes(3.1 * MB, 'en-US')).toBe('3.1 MB');
    expect(formatBytes(11 * GB, 'en-US')).toBe('11 GB');
    expect(formatBytes(461 * 1024, 'en-US')).toBe('461 kB');
  });

  it('steps up a unit at every 1024', () => {
    expect(formatBytes(1023, 'en-US')).toBe('1023 B');
    expect(formatBytes(1024, 'en-US')).toBe('1.0 kB');
    expect(formatBytes(MB, 'en-US')).toBe('1.0 MB');
    expect(formatBytes(GB, 'en-US')).toBe('1.0 GB');
    expect(formatBytes(1024 ** 4, 'en-US')).toBe('1.0 TB');
  });

  it('stays in TB past the last unit', () => {
    expect(formatBytes(2048 * 1024 ** 4, 'en-US')).toBe('2048 TB');
  });

  it("follows the locale's decimal mark", () => {
    expect(formatBytes(3.1 * MB, 'de-DE')).toBe('3,1 MB');
    expect(formatBytes(3.1 * MB, 'en-US')).toBe('3.1 MB');
    expect(formatBytes(11 * GB, 'de-DE')).toBe('11 GB');
    expect(formatBytes(0, 'de-DE')).toBe('0 B');
  });

  it("writes the language's own unit symbols, French in octets", () => {
    expect(formatBytes(512, 'fr-FR')).toBe('512 o');
    expect(formatBytes(461 * 1024, 'fr-FR')).toBe('461 ko');
    expect(formatBytes(3.1 * MB, 'fr-FR')).toBe('3,1 Mo');
    expect(formatBytes(11 * GB, 'fr-FR')).toBe('11 Go');
    expect(formatBytes(1024 ** 4, 'fr-FR')).toBe('1,0 To');
    expect(formatBytes(0, 'fr-FR')).toBe('0 o');
  });

  it.each([
    ['en-US', '512 B', '461 kB', '3.1 MB', '11 GB'],
    ['de-DE', '512 B', '461 kB', '3,1 MB', '11 GB'],
    ['es-ES', '512 B', '461 kB', '3,1 MB', '11 GB'],
    ['nl-NL', '512 B', '461 kB', '3,1 MB', '11 GB'],
    ['pt-BR', '512 B', '461 kB', '3,1 MB', '11 GB'],
    ['da-DK', '512 B', '461 kB', '3,1 MB', '11 GB'],
  ])('writes a byte as B and the larger units as kB, MB, GB in %s', (locale, bytes, kilo, mega, giga) => {
    expect(formatBytes(512, locale)).toBe(bytes);
    expect(formatBytes(461 * 1024, locale)).toBe(kilo);
    expect(formatBytes(3.1 * MB, locale)).toBe(mega);
    expect(formatBytes(11 * GB, locale)).toBe(giga);
  });

  it('keeps one plain space between the number and its unit, which the System Health card splits on', () => {
    for (const locale of ['en-US', 'de-DE', 'fr-FR', 'es-ES', 'nl-NL', 'pt-BR', 'da-DK']) {
      expect(formatBytes(3.1 * MB, locale)).toMatch(/^\S+ \S+$/);
    }
  });

  it('never puts a thousands mark in a number that can read as a decimal one', () => {
    // German writes a thousands mark as a point: "1.010 kB" beside "3,1 MB".
    expect(formatBytes(1010 * 1024, 'de-DE')).toBe('1010 kB');
    expect(formatBytes(1010 * 1024, 'en-US')).toBe('1010 kB');
  });
});

describe('bytesOfTotalParts', () => {
  it('writes a shared unit once, after the total, by the same rule as formatBytes', () => {
    expect(bytesOfTotalParts(1.8 * GB, 3.7 * GB, 'de-DE')).toEqual({ used: '1,8', usedUnit: null, total: '3,7', unit: 'GB' });
    expect(bytesOfTotalParts(27.1 * GB, 29 * GB, 'fr-FR')).toEqual({ used: '27', usedUnit: null, total: '29', unit: 'Go' });
  });

  it('gives the amount its own unit when it reads in a smaller one', () => {
    expect(bytesOfTotalParts(900 * MB, 1.9 * GB, 'en-US')).toEqual({ used: '900', usedUnit: 'MB', total: '1.9', unit: 'GB' });
    expect(bytesOfTotalParts(512 * 1024, 2 * MB, 'de-DE')).toEqual({ used: '512', usedUnit: 'kB', total: '2,0', unit: 'MB' });
    expect(bytesOfTotalParts(900 * MB, 1.9 * GB, 'fr-FR')).toEqual({ used: '900', usedUnit: 'Mo', total: '1,9', unit: 'Go' });
  });

  it('writes nothing used as a bare 0 in the total\'s unit', () => {
    expect(bytesOfTotalParts(0, 29 * GB, 'en-US')).toEqual({ used: '0', usedUnit: null, total: '29', unit: 'GB' });
  });
});

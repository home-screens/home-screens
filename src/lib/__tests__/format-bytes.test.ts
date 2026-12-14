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
    expect(formatBytes(461 * 1024, 'en-US')).toBe('461 KB');
  });

  it('steps up a unit at every 1024', () => {
    expect(formatBytes(1023, 'en-US')).toBe('1023 B');
    expect(formatBytes(1024, 'en-US')).toBe('1.0 KB');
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

  it('never puts a thousands mark in a number that can read as a decimal one', () => {
    // German writes a thousands mark as a point: "1.010 KB" beside "3,1 MB".
    expect(formatBytes(1010 * 1024, 'de-DE')).toBe('1010 KB');
    expect(formatBytes(1010 * 1024, 'en-US')).toBe('1010 KB');
  });
});

describe('bytesOfTotalParts', () => {
  it('writes a shared unit once, after the total, by the same rule as formatBytes', () => {
    expect(bytesOfTotalParts(1.8 * GB, 3.7 * GB, 'de-DE')).toEqual({ used: '1,8', usedUnit: null, total: '3,7', unit: 'GB' });
    expect(bytesOfTotalParts(27.1 * GB, 29 * GB, 'fr-FR')).toEqual({ used: '27', usedUnit: null, total: '29', unit: 'GB' });
  });

  it('gives the amount its own unit when it reads in a smaller one', () => {
    expect(bytesOfTotalParts(900 * MB, 1.9 * GB, 'en-US')).toEqual({ used: '900', usedUnit: 'MB', total: '1.9', unit: 'GB' });
    expect(bytesOfTotalParts(512 * 1024, 2 * MB, 'de-DE')).toEqual({ used: '512', usedUnit: 'KB', total: '2,0', unit: 'MB' });
  });

  it('writes nothing used as a bare 0 in the total\'s unit', () => {
    expect(bytesOfTotalParts(0, 29 * GB, 'en-US')).toEqual({ used: '0', usedUnit: null, total: '29', unit: 'GB' });
  });
});

import { describe, it, expect } from 'vitest';
import { applyAllowances, codeMatches, describeHits, readSource, sourceFiles, type GuardAllowance, type GuardHit } from './source-guards';

/**
 * A clock time (`HH:MM`) and a calendar day (`YYYY-MM-DD`) are each taken
 * apart in one file. A parser written again beside its use picks its own
 * answer for a bad value: one returns null, one lets `7:5` through, one hands
 * `NaN` to a comparison that is then quietly false.
 */

/** The two files that may split a time or a day into numbers. */
const HOMES = ['src/lib/clock-time.ts', 'src/lib/iso-date.ts'];

/** `.split(':').map(Number)` and `.split('-').map(Number)`, with any quotes and spacing. */
const SPLIT_TO_NUMBERS = /\.split\(\s*(['"`])[:-]\1\s*\)\s*\.map\(\s*Number\s*\)/g;

const ALLOWED: GuardAllowance[] = [
  {
    file: 'src/lib/calendar-write.ts',
    reason: 'A repeat rule names the month and the day of the month as numbers (BYMONTH, BYMONTHDAY), and the cap on a series adds whole years to the year; neither wants a Date, and iso-date has no helper for either.',
  },
  {
    file: 'src/lib/school-holidays.ts',
    reason: 'The school year is read off the year and month numbers alone; no Date is built and no day arithmetic is done.',
  },
  { file: 'src/lib/api-utils.ts', reason: 'pending' },
  { file: 'src/app/api/history/route.ts', reason: 'pending' },
];

function hitsIn(file: string, source: string): GuardHit[] {
  return codeMatches(file, source, SPLIT_TO_NUMBERS).map(({ file: f, line, text }) => ({ file: f, line, text }));
}

describe('taking a clock time or a calendar day apart', () => {
  const files = sourceFiles(['src']).filter((file) => !HOMES.includes(file));

  it('happens only in clock-time.ts and iso-date.ts', () => {
    const hits = files.flatMap((file) => hitsIn(file, readSource(file)));
    const { offenders, stale } = applyAllowances(hits, ALLOWED);
    expect(
      offenders,
      `Use the shared pieces instead of splitting the text here. A time of day: parseTimeToMinutes and minutesToClockTime (@/lib/clock-time). A day: localDateFromIso for a Date to format, isoUtcMs and addIsoDays for sums, isIsoDate and parseIsoDate to check one (@/lib/iso-date).\n${describeHits(offenders)}`,
    ).toEqual([]);
    expect(stale, 'These allowances no longer allow anything; remove them.').toEqual([]);
  });

  it('still looks at the source and still finds the two homes doing it', () => {
    expect(files.length).toBeGreaterThan(1000);
    for (const home of HOMES) expect(hitsIn(home, readSource(home)).length).toBeGreaterThan(0);
  });

  it('finds a split however it is quoted, and leaves comments and other splits alone', () => {
    const found = (source: string) => hitsIn('src/lib/sample.ts', source).length;
    expect(found("const [h, m] = time.split(':').map(Number);")).toBe(1);
    expect(found('const [y, mo, d] = iso.split("-").map( Number );')).toBe(1);
    expect(found("// time.split(':').map(Number) is what this replaces\nconst n = parseTimeToMinutes(time);")).toBe(0);
    expect(found("const [ns, id] = key.split(':');")).toBe(0);
    expect(found("const parts = version.split('.').map(Number);")).toBe(0);
  });
});

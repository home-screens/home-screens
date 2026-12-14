const UNITS = ['kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;
type ByteUnit = 'byte' | (typeof UNITS)[number];

const symbolCache = new Map<string, Record<ByteUnit, string>>();

/**
 * The unit symbols the language writes after a byte count, from the browser's
 * own `Intl`: "kB", "MB", "GB" in most languages, "ko", "Mo", "Go" in French.
 * `narrow` is the one width that gives a symbol in every language and every
 * browser back to Chromium 85; `short` writes "1023 byte" in English. A byte
 * itself is the kilobyte's symbol without its "k" ("B", "o"), because the
 * browsers disagree about it ("Byte", "bytes") from one version to the next.
 */
function byteSymbols(locale: string): Record<ByteUnit, string> {
  let symbols = symbolCache.get(locale);
  if (!symbols) {
    const read = (unit: (typeof UNITS)[number]) =>
      new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'narrow' })
        .formatToParts(2)
        .find((part) => part.type === 'unit')?.value ?? unit;
    const [kilobyte, megabyte, gigabyte, terabyte] = UNITS.map(read);
    const byte = /^k/i.test(kilobyte) && kilobyte.length > 1 ? kilobyte.slice(1) : 'B';
    symbols = { byte, kilobyte, megabyte, gigabyte, terabyte };
    symbolCache.set(locale, symbols);
  }
  return symbols;
}

/** The symbol for a kilobyte, megabyte or gigabyte in `locale` ("kB", "Mo"), for a size written by hand. */
export function byteUnit(unit: ByteUnit, locale: string): string {
  return byteSymbols(locale)[unit];
}

/**
 * A byte count as people read it, as its number and its unit apart, for a
 * place that styles the unit on its own: { value: "3.1", unit: "MB" }. One
 * decimal below ten, none above, with the household's decimal mark ("3,1"
 * in German; pass `useFormattingLocale()` on the client) and the language's
 * unit ("3,1 Mo" in French). A number is never above 1023, so it is written
 * without a thousands mark: "1010 kB", never "1.010 kB" beside "3,1 MB".
 */
function byteParts(bytes: number, locale: string): { value: string; unit: string } {
  const symbols = byteSymbols(locale);
  if (!(bytes > 0)) return { value: '0', unit: symbols.byte };
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length);
  const value = bytes / Math.pow(1024, i);
  const digits = value < 10 ? 1 : 0;
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value);
  return { value: number, unit: i === 0 ? symbols.byte : symbols[UNITS[i - 1]] };
}

/** The same in one piece: "461 kB", "3.1 MB", "11 GB" ("3,1 MB" in German, "3,1 Mo" in French). */
export function formatBytes(bytes: number, locale: string): string {
  const { value, unit } = byteParts(bytes, locale);
  return `${value} ${unit}`;
}

/**
 * An amount and the whole it is part of, for "used / total": the unit is
 * written once, after the total, when both read in it ("1.3 / 3.7 GB"), and
 * the amount keeps its own when it does not ("900 MB / 1.9 GB"), so a
 * smaller amount never reads as the total's unit. Nothing used is "0 / 1.9 GB".
 */
export function bytesOfTotalParts(used: number, total: number, locale: string): {
  used: string;
  /** Set only when it differs from the total's. */
  usedUnit: string | null;
  total: string;
  unit: string;
} {
  const u = byteParts(used, locale);
  const t = byteParts(total, locale);
  const shared = u.unit === t.unit || !(used > 0);
  return { used: u.value, usedUnit: shared ? null : u.unit, total: t.value, unit: t.unit };
}

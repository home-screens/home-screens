const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/**
 * A byte count as people read it, as its number and its unit apart, for a
 * place that styles the unit on its own: { value: "3.1", unit: "MB" }. One
 * decimal below ten, none above, with the household's decimal mark ("3,1"
 * in German; pass `useFormattingLocale()` on the client). The unit letters
 * are the same everywhere. A number is never above 1023, so it is written
 * without a thousands mark: "1010 KB", never "1.010 KB" beside "3,1 MB".
 */
function byteParts(bytes: number, locale: string): { value: string; unit: string } {
  if (!(bytes > 0)) return { value: '0', unit: 'B' };
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / Math.pow(1024, i);
  const digits = value < 10 ? 1 : 0;
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value);
  return { value: number, unit: UNITS[i] };
}

/** The same in one piece: "461 KB", "3.1 MB", "11 GB" ("3,1 MB" in German). */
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

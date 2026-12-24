/**
 * The record of how each day's automatic backup went, and what the Backups
 * page shows of it: one mark a day for the last two weeks.
 *
 * Pure rules, no file access. `auto-backup-state.ts` keeps the record and
 * `auto-backup-run.ts` adds to it after every run.
 */
import type { AutoBackupErrorCode } from './auto-backup-state';

/** One day a backup was tried, on the household's clock. */
export interface BackupDayRecord {
  /** `YYYY-MM-DD`. */
  day: string;
  /** A backup was saved that day. Once true it stays true: a later failed try does not take a good backup away. */
  ok: boolean;
  /** Why the last try failed, while no backup was saved that day. */
  error?: AutoBackupErrorCode;
}

/** Days kept. The page shows fourteen; the rest is room for a longer look later. */
const BACKUP_DAYS_KEPT = 60;
/** Days the page shows. */
const BACKUP_DAYS_SHOWN = 14;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The saved list with anything unreadable dropped, oldest first. */
export function normalizeBackupDays(raw: unknown): BackupDayRecord[] {
  if (!Array.isArray(raw)) return [];
  const byDay = new Map<string, BackupDayRecord>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { day, ok, error } = item as Record<string, unknown>;
    if (typeof day !== 'string' || !DAY_RE.test(day) || typeof ok !== 'boolean') continue;
    byDay.set(day, ok || (error !== 'no-room' && error !== 'failed') ? { day, ok } : { day, ok, error });
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-BACKUP_DAYS_KEPT);
}

/** The list after one more run on `day`. */
export function recordBackupDay(
  days: readonly BackupDayRecord[],
  day: string,
  outcome: { ok: true } | { ok: false; error: AutoBackupErrorCode },
): BackupDayRecord[] {
  const before = days.find((d) => d.day === day);
  const next: BackupDayRecord = outcome.ok || before?.ok ? { day, ok: true } : { day, ok: false, error: outcome.error };
  return normalizeBackupDays([...days.filter((d) => d.day !== day), next]);
}

/**
 * How one day reads on the page.
 * - `ok`: a backup was saved.
 * - `failed`: one was tried and none was saved.
 * - `missed`: one was due and none was tried (the hub was off or busy).
 * - `none`: nothing was due.
 * - `unknown`: from before the record began, with no copy left to prove it. A
 *   hub updated from a version that kept no record has weeks of these, and
 *   its older copies are only gone because newer ones took their place.
 */
export type BackupDayState = 'ok' | 'failed' | 'missed' | 'none' | 'unknown';

export interface BackupDayMark {
  day: string;
  state: BackupDayState;
  error?: AutoBackupErrorCode;
}

function shiftDay(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
}

export interface BackupDayMarksInput {
  records: readonly BackupDayRecord[];
  /** Days a kept copy was saved on. A copy made before the record began still proves its day. */
  copyDays: readonly string[];
  /** Today on the household's clock. */
  today: string;
  /** Backups run by themselves every day. Only then is a day with no try a missed one. */
  daily: boolean;
  /** The day the schedule was last changed, when known. Days before it were under another schedule. */
  scheduleSince: string | null;
  count?: number;
}

/**
 * The last `count` days, oldest first, ending today.
 *
 * A day with no try is `missed` only when the page can be sure one was due:
 * backups are daily, the day is over, the record already existed (there is
 * an older entry), and the schedule has not changed since. Anything less
 * certain is `none` or `unknown`, because telling a family a backup was missed when none
 * was due is worse than a blank.
 */
export function backupDayMarks({ records, copyDays, today, daily, scheduleSince, count = BACKUP_DAYS_SHOWN }: BackupDayMarksInput): BackupDayMark[] {
  const byDay = new Map(records.map((r) => [r.day, r]));
  const copies = new Set(copyDays);
  const firstRecorded = records.length > 0 ? records.reduce((min, r) => (r.day < min ? r.day : min), records[0].day) : null;
  const marks: BackupDayMark[] = [];
  for (let back = count - 1; back >= 0; back--) {
    const day = shiftDay(today, -back);
    const record = byDay.get(day);
    if (record?.ok || copies.has(day)) {
      marks.push({ day, state: 'ok' });
    } else if (record) {
      marks.push({ day, state: 'failed', ...(record.error ? { error: record.error } : {}) });
    } else if (
      daily && day < today && firstRecorded !== null && day > firstRecorded &&
      (scheduleSince === null || day > scheduleSince)
    ) {
      marks.push({ day, state: 'missed' });
    } else if (day < today && (firstRecorded === null || day < firstRecorded)) {
      marks.push({ day, state: 'unknown' });
    } else {
      marks.push({ day, state: 'none' });
    }
  }
  return marks;
}

/**
 * "13 of the last 14 days", counted only as far back as every day is known,
 * or null while that is less than two days. A day nobody can say anything
 * about must not read as one without a backup.
 */
export function backupDaysSummary(marks: readonly BackupDayMark[]): { good: number; count: number } | null {
  const known = marks.slice(marks.findLastIndex((mark) => mark.state === 'unknown') + 1);
  return known.length < 2 ? null : { good: known.filter((mark) => mark.state === 'ok').length, count: known.length };
}

/** How many of the trailing days, today included, have no backup: 0 when the newest day is fine. */
export function daysWithoutBackup(marks: readonly BackupDayMark[]): number {
  let count = 0;
  for (let i = marks.length - 1; i >= 0; i--) {
    const { state } = marks[i];
    if (state === 'ok') break;
    // Today with nothing tried yet is not a day without a backup; it has not had its turn.
    if (state === 'none' && i === marks.length - 1) continue;
    if (state === 'none' || state === 'unknown') break;
    count++;
  }
  return count;
}

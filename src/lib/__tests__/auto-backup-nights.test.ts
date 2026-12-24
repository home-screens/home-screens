import { describe, expect, it } from 'vitest';
import {
  backupDayMarks,
  backupDaysSummary,
  daysWithoutBackup,
  normalizeBackupDays,
  recordBackupDay,
  type BackupDayRecord,
} from '../auto-backup-nights';

const ok = (day: string): BackupDayRecord => ({ day, ok: true });

/** Days the record keeps; the page shows the last fourteen of them. */
const BACKUP_DAYS_KEPT = 60;

describe('recordBackupDay', () => {
  it('adds a day and keeps the list oldest first', () => {
    const days = recordBackupDay([ok('2026-12-20')], '2026-12-19', { ok: true });
    expect(days.map((d) => d.day)).toEqual(['2026-12-19', '2026-12-20']);
  });

  it('keeps a good backup when a later try that day fails', () => {
    const days = recordBackupDay([ok('2026-12-20')], '2026-12-20', { ok: false, error: 'no-room' });
    expect(days).toEqual([{ day: '2026-12-20', ok: true }]);
  });

  it('turns a failed day good when a later try works', () => {
    const failed = recordBackupDay([], '2026-12-20', { ok: false, error: 'failed' });
    expect(failed).toEqual([{ day: '2026-12-20', ok: false, error: 'failed' }]);
    expect(recordBackupDay(failed, '2026-12-20', { ok: true })).toEqual([{ day: '2026-12-20', ok: true }]);
  });

  it('keeps only the newest days', () => {
    let days: BackupDayRecord[] = [];
    for (let i = 0; i < BACKUP_DAYS_KEPT + 10; i++) {
      days = recordBackupDay(days, new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), { ok: true });
    }
    expect(days).toHaveLength(BACKUP_DAYS_KEPT);
    expect(days[0].day).toBe('2026-01-11');
  });
});

describe('normalizeBackupDays', () => {
  it('drops what it cannot read and an error it does not know', () => {
    expect(normalizeBackupDays([
      null, 'x', { day: 'soon', ok: true }, { day: '2026-12-01' },
      { day: '2026-12-02', ok: false, error: 'made-up' },
      { day: '2026-12-03', ok: true, error: 'failed' },
    ])).toEqual([{ day: '2026-12-02', ok: false }, { day: '2026-12-03', ok: true }]);
    expect(normalizeBackupDays(undefined)).toEqual([]);
  });
});

describe('backupDayMarks', () => {
  const base = { today: '2026-12-21', daily: true, scheduleSince: null, copyDays: [] as string[] };

  it('gives fourteen days ending today', () => {
    const marks = backupDayMarks({ ...base, records: [] });
    expect(marks).toHaveLength(14);
    expect(marks[0].day).toBe('2026-12-08');
    expect(marks[13].day).toBe('2026-12-21');
    expect(marks.slice(0, 13).every((m) => m.state === 'unknown')).toBe(true);
    expect(marks[13].state).toBe('none');
  });

  it('marks a missed day only between known days of a daily schedule', () => {
    const records = [ok('2026-12-10'), ok('2026-12-11'), ok('2026-12-13'), ok('2026-12-21')];
    const marks = backupDayMarks({ ...base, records });
    const state = (day: string) => marks.find((m) => m.day === day)?.state;
    expect(state('2026-12-09')).toBe('unknown');
    expect(state('2026-12-10')).toBe('ok');
    expect(state('2026-12-12')).toBe('missed');
    expect(state('2026-12-14')).toBe('missed');
  });

  it('never calls today missed', () => {
    const marks = backupDayMarks({ ...base, records: [ok('2026-12-19')] });
    expect(marks[13]).toEqual({ day: '2026-12-21', state: 'none' });
    expect(marks[12].state).toBe('missed');
  });

  it('calls no day missed when backups are not daily or the schedule changed since', () => {
    const records = [ok('2026-12-10'), ok('2026-12-17')];
    expect(backupDayMarks({ ...base, daily: false, records }).some((m) => m.state === 'missed')).toBe(false);
    const changed = backupDayMarks({ ...base, scheduleSince: '2026-12-19', records });
    expect(changed.filter((m) => m.state === 'missed').map((m) => m.day)).toEqual(['2026-12-20']);
  });

  it('shows a failed day with its reason, and a kept copy as proof of its day', () => {
    const marks = backupDayMarks({
      ...base,
      records: [{ day: '2026-12-20', ok: false, error: 'no-room' }],
      copyDays: ['2026-12-15', '2026-12-20'],
    });
    expect(marks.find((m) => m.day === '2026-12-15')?.state).toBe('ok');
    expect(marks.find((m) => m.day === '2026-12-20')?.state).toBe('ok');
    const failed = backupDayMarks({ ...base, records: [{ day: '2026-12-20', ok: false, error: 'no-room' }] });
    expect(failed.find((m) => m.day === '2026-12-20')).toEqual({ day: '2026-12-20', state: 'failed', error: 'no-room' });
  });
});

describe('backupDaysSummary', () => {
  const base = { today: '2026-12-21', daily: true, scheduleSince: null };

  it('counts only from the first day anything is known about, as on a hub just updated', () => {
    const copyDays = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'];
    const marks = backupDayMarks({ ...base, copyDays, records: [ok('2026-12-21')] });
    expect(marks[0].state).toBe('unknown');
    expect(backupDaysSummary(marks)).toEqual({ good: 7, count: 7 });
  });

  it('counts a missed day once the record covers it', () => {
    const marks = backupDayMarks({ ...base, copyDays: [], records: [ok('2026-12-18'), ok('2026-12-20'), ok('2026-12-21')] });
    expect(backupDaysSummary(marks)).toEqual({ good: 3, count: 4 });
  });

  it('says nothing from one day', () => {
    expect(backupDaysSummary(backupDayMarks({ ...base, copyDays: [], records: [ok('2026-12-21')] }))).toBeNull();
  });
});

describe('daysWithoutBackup', () => {
  const base = { today: '2026-12-21', daily: true, scheduleSince: null, copyDays: [] as string[] };

  it('is zero when today or yesterday has one and today has not had its turn', () => {
    expect(daysWithoutBackup(backupDayMarks({ ...base, records: [ok('2026-12-21')] }))).toBe(0);
    expect(daysWithoutBackup(backupDayMarks({ ...base, records: [ok('2026-12-19'), ok('2026-12-20')] }))).toBe(0);
  });

  it('counts failed and missed days back to the last good one', () => {
    const records: BackupDayRecord[] = [
      ok('2026-12-17'), ok('2026-12-18'),
      { day: '2026-12-19', ok: false, error: 'no-room' },
      { day: '2026-12-21', ok: false, error: 'no-room' },
    ];
    expect(daysWithoutBackup(backupDayMarks({ ...base, records }))).toBe(3);
  });

  it('stops at a day nothing is known about', () => {
    expect(daysWithoutBackup(backupDayMarks({ ...base, daily: false, records: [{ day: '2026-12-21', ok: false, error: 'failed' }] }))).toBe(1);
  });
});

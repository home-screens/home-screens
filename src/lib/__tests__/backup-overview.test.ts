import { describe, expect, it } from 'vitest';
import { backupHeadline, backupPlaceCount, folderIsBehind } from '../backup-overview';
import type { AutoBackupStatus } from '../auto-backup-types';

function status(over: Partial<AutoBackupStatus> = {}): AutoBackupStatus {
  return {
    lastAttemptAt: '2026-12-21T09:00:00.000Z',
    lastOkAt: '2026-12-21T09:00:00.000Z',
    lastError: null,
    keysLeftOut: null,
    picturesLeftOut: null,
    pluginsLeftOut: null,
    offsite: { lastAttemptAt: null, lastOkAt: null, lastError: null, pending: false },
    away: { on: false, lastAttemptAt: null, lastOkAt: null, lastError: null, pending: false },
    lastPulledAt: null,
    nextRun: null,
    today: '2026-12-21',
    copies: [{ name: 'a', bytes: 1, savedAt: '2026-12-21T09:00:00.000Z', withKeys: false, withPictures: false, beforeRemoval: false, inFolder: false, away: false }],
    hasBackupPassword: false,
    destination: null,
    hasLink: false,
    editorPasswordSet: true,
    running: false,
    days: [],
    daysWithout: 0,
    ...over,
  };
}

describe('backupHeadline', () => {
  it('is good when the newest day has a whole backup', () => {
    expect(backupHeadline(true, status())).toEqual({ kind: 'good' });
  });

  it('says off, and whether copies are kept anyway', () => {
    expect(backupHeadline(false, status())).toEqual({ kind: 'off', hasCopies: true });
    expect(backupHeadline(false, status({ copies: [] }))).toEqual({ kind: 'off', hasCopies: false });
  });

  it('waits for the first backup', () => {
    expect(backupHeadline(true, status({ lastOkAt: null, lastAttemptAt: null, copies: [] }))).toEqual({ kind: 'waiting' });
  });

  it('is behind with the reason when the last try failed, at least one day', () => {
    expect(backupHeadline(true, status({ lastError: 'no-room', daysWithout: 3 }))).toEqual({ kind: 'behind', days: 3, error: 'no-room' });
    expect(backupHeadline(true, status({ lastError: 'failed', daysWithout: 0 }))).toEqual({ kind: 'behind', days: 1, error: 'failed' });
  });

  it('lets one quiet day pass and speaks up at two', () => {
    expect(backupHeadline(true, status({ daysWithout: 1 }))).toEqual({ kind: 'good' });
    expect(backupHeadline(true, status({ daysWithout: 2 }))).toEqual({ kind: 'behind', days: 2, error: null });
  });

  it('names what was left out, pictures first', () => {
    const picturesLeftOut = { neededBytes: 2, freeBytes: 1 };
    expect(backupHeadline(true, status({ picturesLeftOut, keysLeftOut: 'no-backup-password' }))).toEqual({ kind: 'partial', leftOut: 'pictures' });
    expect(backupHeadline(true, status({ keysLeftOut: 'no-backup-password' }))).toEqual({ kind: 'partial', leftOut: 'keys' });
    expect(backupHeadline(true, status({ pluginsLeftOut: ['Big one'] }))).toEqual({ kind: 'partial', leftOut: 'plugins' });
  });
});

describe('places', () => {
  const destination = { kind: 'smb', host: 'nas.local', share: 'Backups', folder: '', username: 'taylor', domain: '' } as unknown as AutoBackupStatus['destination'];

  it('counts the hub, and the folder only once something reached it', () => {
    expect(backupPlaceCount(status())).toBe(1);
    expect(backupPlaceCount(status({ destination }))).toBe(1);
    expect(backupPlaceCount(status({ destination, offsite: { lastAttemptAt: 'x', lastOkAt: 'x', lastError: null, pending: false } }))).toBe(2);
    expect(backupPlaceCount(status({ copies: [] }))).toBe(0);
  });

  it('knows a folder that could not take the newest copy', () => {
    expect(folderIsBehind(status({ destination, offsite: { lastAttemptAt: 'x', lastOkAt: null, lastError: 'no-write', pending: true } }))).toBe(true);
    expect(folderIsBehind(status({ destination }))).toBe(false);
  });
});

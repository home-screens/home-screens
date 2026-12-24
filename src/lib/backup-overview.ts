/**
 * What the top of Settings > Backups & data says: one answer to "is my home
 * backed up?", worked out from the status the hub gives. Pure, so the same
 * answer can be drawn anywhere.
 */
import type { AutoBackupErrorCode, AutoBackupStatus } from './auto-backup-types';
import type { PictureBackupChoice } from './backup-pictures-types';

export type BackupHeadline =
  /** Backups do not run by themselves. `hasCopies`: some are kept anyway (saved before a removal, or before the switch went off). */
  | { kind: 'off'; hasCopies: boolean }
  /** Switched on, and the schedule has not made a backup yet. `hasCopies` as for `off`: the first one is then not still to come. */
  | { kind: 'waiting'; hasCopies: boolean }
  /** The newest day has a backup and nothing was left out of it. */
  | { kind: 'good' }
  /** The newest backup was saved with something left out of it. */
  | { kind: 'partial'; leftOut: 'pictures' | 'keys' | 'plugins' }
  /**
   * All is well with the backups, but the pictures on the family's screens
   * are not in them: left out by the schedule, or (`coming`) included now
   * and not yet in the newest one.
   */
  | { kind: 'noPictures'; coming: boolean }
  /** No backup for `days` days: the last try failed (`error`), or none was tried (`error` null). */
  | { kind: 'behind'; days: number; error: AutoBackupErrorCode | null };

/** What the schedule does with pictures, and how many the screens use. */
interface PictureFacts {
  choice: PictureBackupChoice;
  used: number;
}

export function backupHeadline(enabled: boolean, status: AutoBackupStatus, pictures?: PictureFacts): BackupHeadline {
  if (!enabled) return { kind: 'off', hasCopies: status.copies.length > 0 };
  const failed = !!status.lastError && !!status.lastAttemptAt;
  if (failed) return { kind: 'behind', days: Math.max(1, status.daysWithout), error: status.lastError };
  if (!status.lastOkAt) return { kind: 'waiting', hasCopies: status.copies.length > 0 };
  // One quiet day can be a hub that was off overnight and will catch up; two is worth saying.
  if (status.daysWithout >= 2) return { kind: 'behind', days: status.daysWithout, error: null };
  if (status.picturesLeftOut) return { kind: 'partial', leftOut: 'pictures' };
  if (status.keysLeftOut) return { kind: 'partial', leftOut: 'keys' };
  if (status.pluginsLeftOut?.length) return { kind: 'partial', leftOut: 'plugins' };
  if (pictures && pictures.used > 0) {
    if (pictures.choice === 'off') return { kind: 'noPictures', coming: false };
    const newest = status.copies.find((copy) => !copy.beforeRemoval);
    if (newest && !newest.withPictures) return { kind: 'noPictures', coming: true };
  }
  return { kind: 'good' };
}

/** How many places hold the family's backups: this hub, and the storage folder once something reached it. */
export function backupPlaceCount(status: AutoBackupStatus): number {
  return (status.copies.length > 0 ? 1 : 0) + (status.destination && status.offsite.lastOkAt ? 1 : 0)
    + (status.away.on && status.away.lastOkAt ? 1 : 0);
}

/** The storage folder has a copy waiting that it could not take. */
export function folderIsBehind(status: AutoBackupStatus): boolean {
  return !!status.destination && !!status.offsite.lastError && status.offsite.pending;
}

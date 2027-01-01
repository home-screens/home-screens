/**
 * What `GET /api/backup/auto` answers, typed with no server imports so the
 * editor can read it.
 */
import type { AutoBackupErrorCode, KeysLeftOutReason, OffsiteErrorCode } from './auto-backup-state';
import type { DestinationSummary } from './storage-destination';
import type { BackupDayMark } from './auto-backup-nights';
import type { AwayErrorCode } from './remote-backup-upload';

export type { AutoBackupErrorCode, KeysLeftOutReason, OffsiteErrorCode } from './auto-backup-state';
export type { DestinationSummary } from './storage-destination';

export interface AutoBackupCopyInfo {
  name: string;
  bytes: number;
  /** ISO. */
  savedAt: string;
  withKeys: boolean;
  withPictures: boolean;
  /** Saved just before a person, a group or a list was removed, or before a restore. */
  beforeRemoval: boolean;
  /** It was a restore, not a removal. */
  beforeRestore?: true;
  /** ...or before an update of the Raspberry Pi itself. */
  beforeUpdate?: true;
  /** This copy was sent to the storage folder and has not been removed there since. */
  inFolder: boolean;
  /** This copy is also kept away from home with Home Screens Plus. */
  away: boolean;
}

export interface AutoBackupStatus {
  lastAttemptAt: string | null;
  lastOkAt: string | null;
  lastError: AutoBackupErrorCode | null;
  keysLeftOut: KeysLeftOutReason | null;
  picturesLeftOut: { neededBytes: number; freeBytes: number } | null;
  pluginsLeftOut: string[] | null;
  offsite: {
    lastAttemptAt: string | null;
    lastOkAt: string | null;
    lastError: OffsiteErrorCode | null;
    /** A copy is waiting to be sent again. */
    pending: boolean;
  };
  /** Home Screens Plus: whether each backup is also kept away from home, and how the last send went. */
  away: {
    on: boolean;
    lastAttemptAt: string | null;
    lastOkAt: string | null;
    lastError: AwayErrorCode | null;
    /** A copy is waiting to be sent again. */
    pending: boolean;
  };
  lastPulledAt: string | null;
  /** When the next backup (or the next try after a failure) is, on the household's clock. Null when off or nothing is scheduled in this process. */
  nextRun: { date: string; time: string } | null;
  /** Today on the household's clock, `YYYY-MM-DD`. */
  today: string;
  copies: AutoBackupCopyInfo[];
  hasBackupPassword: boolean;
  /** Where backups are sent, without the password. */
  destination: DestinationSummary | null;
  hasLink: boolean;
  editorPasswordSet: boolean;
  /** A backup is being saved right now. */
  running: boolean;
  /** The last fourteen days on the household's clock, oldest first, today last. */
  days: BackupDayMark[];
  /** Days in a row, up to today, with no backup saved. 0 when the newest day is fine. */
  daysWithout: number;
}

/** What a copy holds, for the restore prompts. Same fields `POST /api/backup/upload` answers. */
export interface BackupContentsSummary {
  /** When the backup was made, ISO, when it says so. */
  savedAt?: string;
  /** Which kinds of thing are in it. What a backup does not hold stays as it is. */
  holds: { screens: boolean; family: boolean; lists: boolean };
  hasCredentials: boolean;
  credentialsEncrypted: boolean;
  hasCustomIcons: boolean;
  usesCustomIcons: boolean;
  pictures: { count: number; bytes: number; skipped: number };
  /** How many saved notes the copy carries. A restore adds them to the hub's; absent when it carries none. */
  savedNotes?: number;
}

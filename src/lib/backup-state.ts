import { createJsonStore } from './json-store';

export interface BackupState {
  /** The last backup downloaded from this hub. Only ever a real one. */
  lastBackupDate: string | null;
  lastDismissedDate: string | null;
  /**
   * When the reminder began counting on a hub with no backup yet, so a new
   * household is not reminded on its first visit. Never shown as a backup.
   */
  reminderStartedDate?: string | null;
}

const store = createJsonStore<BackupState>({
  path: 'data/backup-state.json',
  defaultValue: { lastBackupDate: null, lastDismissedDate: null },
  transient: true,
});

export const readBackupState = store.read;
export const writeBackupState = store.write;

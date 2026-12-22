/**
 * The folded parts at the bottom of Settings > Backups & data, and which one
 * each of the page's fields lives in. A search result or a link names a
 * field; the page opens that field's part so there is something to scroll
 * to. A field in none of them sits on the page itself.
 */
export type BackupRowId = 'schedule' | 'file' | 'earlier' | 'update' | 'link' | 'layouts';

const ROW_OF_FIELD: Record<string, BackupRowId> = {
  'data.autoBackup': 'schedule',
  'data.autoBackupEnabled': 'schedule',
  'data.autoBackupEvery': 'schedule',
  'data.autoBackupTime': 'schedule',
  'data.autoBackupKeep': 'schedule',
  'data.autoBackupPictures': 'schedule',
  'data.autoBackupKeys': 'schedule',
  'data.fullBackupExport': 'file',
  'data.fullBackupIncludeIcons': 'file',
  'data.fullBackupPictures': 'file',
  'data.fullBackupIncludeCredentials': 'file',
  'data.fullBackupProtectCredentials': 'file',
  'data.backupReminderEnabled': 'file',
  'data.backupReminderInterval': 'file',
  'data.earlierSaves': 'earlier',
  'data.configBackups': 'update',
  'data.autoBackupLink': 'link',
  'data.shareLayoutExport': 'layouts',
  'data.shareLayoutImport': 'layouts',
};

export function backupRowForField(fieldId: string): BackupRowId | null {
  return ROW_OF_FIELD[fieldId] ?? null;
}

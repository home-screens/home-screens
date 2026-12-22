import { describe, expect, it } from 'vitest';
import { backupRowForField } from '../backup-page-rows';
import { SETTINGS_FIELD_INDEX } from '../settings-search-index';

/** Fields drawn on the page itself, outside every folded part. */
const ON_THE_PAGE = new Set([
  'data.autoBackupNow',
  'data.autoBackupFolder',
  'data.autoBackupCopies',
  'data.fullBackupRestore',
]);

describe('the folded parts of Backups & data', () => {
  it('knows where every field the settings search can send someone to lives', () => {
    const fields = SETTINGS_FIELD_INDEX.filter((entry) => entry.pageId === 'data').map((entry) => entry.fieldId);
    expect(fields.length).toBeGreaterThan(10);
    const lost = fields.filter((field) => !ON_THE_PAGE.has(field) && backupRowForField(field) === null);
    expect(lost, 'a field in a folded part the page would not open').toEqual([]);
  });

  it('opens nothing for a field on the page itself or one it has never heard of', () => {
    expect(backupRowForField('data.fullBackupRestore')).toBeNull();
    expect(backupRowForField('security.changePassword')).toBeNull();
  });
});

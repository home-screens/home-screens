/**
 * The backup bundle, built on the hub. `GET /api/backup` answers it as is
 * (the editor and the phone then add the icons and keys they chose); an
 * automatic backup asks for the icons and the locked keys as well. The
 * installed plugins ride in every one. A new store joins both by its one
 * `BACKUP_SECTIONS` row.
 */
import { settleTodoMigration } from './todo-data';
import { withFamilyData } from './family-api';
import { BACKUP_SECTIONS } from './backup-sections';
import { readCustomIconBackup, readCustomIcons } from './custom-icon-data';
import { libraryBytes } from './custom-icons';
import { PLUGIN_BACKUP_MARGIN_BYTES, archiveTextBytes, collectPluginBackup } from './backup-plugins';
import { MAX_RESTORE_BYTES } from './backup-limits';
import { collectCredentials } from './backup-credentials';
import { readSavedNotesBackup } from './saved-notes-data';
import { readPluginStorageBackup } from './plugin-storage';
import { encryptCredentials } from './backup-crypto';
import type { EncryptedCredentialEnvelope } from './backup-credentials-types';

export interface BackupBundle {
  _type: 'home-screens-backup';
  _version: 2;
  _createdAt: string;
  config?: unknown;
  customIcons?: unknown;
  /** The saved notes and each drawing's lines (`saved-notes-data.ts`). In every bundle, with no switch. */
  savedNotes?: unknown;
  /** What plugins saved on the hub (`plugin-storage.ts`). In every bundle, with no switch. */
  pluginStorage?: unknown;
  /** The installed plugins and their files (`backup-plugins.ts`). */
  plugins?: unknown;
  credentials?: EncryptedCredentialEnvelope;
  [section: string]: unknown;
}

export interface BuildBundleOptions {
  /** Add the family's own icons, when there are any. */
  customIcons?: boolean;
  /** Add the keys and connected accounts, locked with this password. */
  credentialsPassphrase?: string;
  now?: Date;
}

/**
 * Every content section, read under the family lock so the sections agree
 * with each other, plus whatever `options` asks for. The keys are only ever
 * added locked: the caller has already decided that a password exists.
 */
export async function buildBackupBundle(options: BuildBundleOptions = {}): Promise<BackupBundle> {
  const bundle = await withFamilyData(async () => {
    // The fold rewrites config.json, so let it finish before the reads below:
    // in parallel the very first export after an upgrade could pair a
    // pre-fold config with post-fold lists and back up neither faithfully.
    await settleTodoMigration();
    const sections = await Promise.all(BACKUP_SECTIONS.map(async (section) => [section.key, await section.read()] as const));
    return {
      _type: 'home-screens-backup',
      // v2 adds the optional `credentials` section. A v2 bundle without that
      // section is byte-identical in effect to v1, and v1 bundles still restore.
      _version: 2,
      _createdAt: (options.now ?? new Date()).toISOString(),
      // A section whose store has nothing saved reads as null and is left out,
      // so a restore does not create its file.
      ...Object.fromEntries(sections.filter(([, value]) => value !== null)),
    } as BackupBundle;
  });
  // The keepsakes, always: a backup that lost the kids' drawings is not one
  // anyone meant to make. Before the plugins, so they get the room it leaves.
  const savedNotes = await readSavedNotesBackup();
  if (savedNotes) bundle.savedNotes = savedNotes;
  const pluginStorage = await readPluginStorageBackup();
  if (pluginStorage) bundle.pluginStorage = pluginStorage;
  if (options.customIcons) {
    const icons = await readCustomIconBackup();
    if (icons.icons.length > 0) bundle.customIcons = icons;
  }
  if (options.credentialsPassphrase) {
    bundle.credentials = await encryptCredentials(await collectCredentials(), options.credentialsPassphrase);
  }
  // Always, and last, so they get the room the rest leaves: a backup that
  // brings the screens back without the plugins their cards need is not the
  // backup anyone meant to make. A restore refuses a bundle past
  // `MAX_RESTORE_BYTES`, so that is the one ceiling; where the caller adds
  // the icons itself afterwards, their room is set aside here.
  const iconReserve = options.customIcons ? 0 : archiveTextBytes(libraryBytes(await readCustomIcons().catch(() => [])));
  const budgetBytes = MAX_RESTORE_BYTES - Buffer.byteLength(JSON.stringify(bundle, null, 2)) - iconReserve - PLUGIN_BACKUP_MARGIN_BYTES;
  const plugins = await collectPluginBackup({ budgetBytes }).catch(() => null);
  if (plugins) bundle.plugins = plugins;
  return bundle;
}

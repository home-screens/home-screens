import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { promises as fs } from 'fs';
import { readConfig } from '@/lib/config';
import { writeBackupState } from '@/lib/backup-state';
import { withAuth, parseJsonBody, getClientIP } from '@/lib/api-utils';
import { requirePasswordSession } from '@/lib/auth';
import { RefusalError, refusalBody } from '@/lib/refusal';
import { newerSchemaProblem, validateConfigForWrite } from '@/lib/config-validation';
import { planCredentialRestore } from '@/lib/backup-credentials';
import { startWindowAfterRestoredPassword } from '@/lib/display-walls';
import { removeAllPhones } from '@/lib/phone-keys';
import { planFamilyRestore } from '@/lib/family-import';
import { BACKUP_SECTIONS, type BackupContent } from '@/lib/backup-sections';
import { commitDataTransaction, withDataTransaction } from '@/lib/data-transaction';
import {
  decryptCredentials,
  BadPassphraseError,
  MalformedEnvelopeError,
} from '@/lib/backup-crypto';
import {
  isCredentialEnvelope,
  isEncryptedEnvelope,
  type CredentialApplyResult,
  type CredentialEnvelope,
  type CredentialPayload,
} from '@/lib/backup-credentials-types';
import { audit } from '@/lib/audit';
import { planCustomIconRestore, readCustomIcons, sweepCustomIconFiles, verifyCustomIconBackup } from '@/lib/custom-icon-data';
import { missingCustomIconIds } from '@/lib/custom-icon-usage';
import { planPluginStorageRestore, sweepPluginImages, validatePluginStorageSection, type PluginStorageBackup } from '@/lib/plugin-storage';
import { stagePluginImages } from '@/lib/plugin-image-restore';
import { SAVED_NOTES_INDEX_PATH, planSavedNotesRestore, sweepSavedNoteFiles, validateSavedNotesSection } from '@/lib/saved-notes-data';
import { inspectRestoreArchive, keepStagedArchive, openArchiveEntry, readArchiveEntryText, stagedArchivePath, type ArchivePictureEntry, type ArchivePluginImageEntry } from '@/lib/backup-archive';
import { autoBackupPath } from '@/lib/auto-backup-files';
import { saveCopyBeforeRestore } from '@/lib/auto-backup-run';
import { readAutoBackupSecrets } from '@/lib/auto-backup-secrets';
import { forgetKeysPassword, rememberedKeysPassword } from '@/lib/backup-key-note';
import { buildBackupBundle } from '@/lib/backup-compose';
import { NO_COPY_CODE } from '@/lib/backup-restore-flow';
import { MAX_RESTORE_BYTES } from '@/lib/backup-limits';
import {
  RESTORE_FREE_SPACE_MARGIN,
  pictureBackupSummary,
  pictureEntryProblem,
  planPictureWrites,
  type PictureWrite,
} from '@/lib/backup-pictures';
import { safeLibraryPath, volumeSpace, walkLibrary, writeLibraryFileTemp } from '@/lib/library-files';
import { isSameAsZipped, keepBeside } from '@/lib/library-keep-beside';
import { LIVE_COMPANION_RE, MAX_IMPORT_IMAGE_BYTES, MAX_VIDEO_BYTES, mediaKindOf } from '@/lib/media-formats';
import { removeThumbnails } from '@/lib/thumbnails';
import { bumpLibraryRevision } from '@/lib/library-revision';
import { enqueueCommand } from '@/lib/display-commands';
import { parsePluginBackup, pluginArchiveBytes } from '@/lib/backup-plugins';
import { applyPluginRestore, discardStagedPlugins, stagePluginRestore, type PluginRestoreEntry, type PluginRestoreReport, type StagedPluginRestore } from '@/lib/plugins';
import { usedPluginModuleTypes } from '@/lib/plugin-modules';
import { logger } from '@/lib/logger';

const log = logger('backup');
import type { ScreenConfiguration } from '@/types/config';

export const dynamic = 'force-dynamic';

// GET: export a full backup bundle, one field per section in BACKUP_SECTIONS.
export const GET = withAuth(async () => {
  const bundle = await buildBackupBundle();

  // Write both fields directly to avoid a read-modify-write race with
  // concurrent dismiss POSTs.
  await writeBackupState({
    lastBackupDate: new Date().toISOString(),
    lastDismissedDate: null,
  }).catch(() => {});

  return NextResponse.json(bundle);
}, 'Failed to create backup');

// Fields a restore bundle may carry beyond its content sections.
// screens/settings let the legacy config-only format be recognized before it
// is written as a full ScreenConfiguration.
interface RestoreBundle extends BackupContent {
  _type?: unknown;
  /**
   * Transient: the password for an encrypted `credentials` section. Never
   * part of the bundle on disk: the editor adds it to the request body only,
   * and the handler strips it before anything else touches the object.
   */
  _passphrase?: unknown;
  /**
   * Transient: the id `POST /api/backup/upload` answered for a staged zip.
   * The bundle is read out of that archive and its pictures are written
   * around the data commit; the rest of the body is then only `_passphrase`
   * and `_withoutKeys`.
   */
  _archive?: unknown;
  /** Transient: drop the archive's `credentials` section (the client cannot strip it itself). */
  _withoutKeys?: unknown;
  /** Transient: go on although no copy of how things are now could be saved. */
  _withoutCopy?: unknown;
  /**
   * Transient: the name of an automatic backup kept on the hub, restored the
   * way a staged archive is but never removed afterwards.
   */
  _auto?: unknown;
  /** Transient: unlock an automatic backup's keys with the saved backup password. */
  _useSavedPassword?: unknown;
  credentials?: unknown;
  /**
   * Optional: the family's own icons, when the export left them in. Not a
   * content section: the pictures come as base64 and are checked and written
   * by the icon store itself, and `GET /api/backup/custom-icons` is where
   * they are exported from.
   */
  customIcons?: unknown;
  /**
   * Optional: the saved notes and their drawings. Not a content section: a
   * restore adds them to what the hub already has and never takes one away.
   */
  savedNotes?: unknown;
  /**
   * Optional: what plugins saved on the hub. Not a content section: each
   * plugin has its own files, and a restore only touches the plugins it names.
   */
  pluginStorage?: unknown;
  /**
   * Optional: the installed plugins and their files. Not a content section:
   * the files are checked the way an install checks them and placed after
   * the commit, like the pictures.
   */
  plugins?: unknown;
  screens?: unknown;
  settings?: unknown;
}

// Restore is planned completely before publication. Content, credentials and
// any legacy folds share a durable journal; handled failures record rollback
// before restoring before-images, and a restart resumes the saved decision.

/**
 * A sentence for anything that prints `error` verbatim, plus the machine code
 * the editor maps to localized copy. Both, always: `error` alone reaches a
 * phone, and a code alone would show it the word `bad_passphrase`.
 */
const CREDENTIAL_ERRORS = {
  passphrase_required: 'This backup\'s saved keys are password protected. Enter the password to restore them.',
  bad_passphrase: 'That password does not match the one this backup was saved with.',
  invalid_credentials: 'The saved keys in this backup are damaged and cannot be read.',
} as const;

/**
 * The refusals that are questions: about the backup's saved keys, or about
 * going on with no copy to go back to. Each is answered by posting the same
 * backup again, so a staged zip has to outlive them.
 */
const askAgainRefusals = new WeakSet<NextResponse>();

function credentialError(code: keyof typeof CREDENTIAL_ERRORS): NextResponse {
  const response = NextResponse.json({ error: CREDENTIAL_ERRORS[code], code }, { status: 400 });
  askAgainRefusals.add(response);
  return response;
}

/**
 * Turn the bundle's `credentials` field into a payload we can write, or into
 * the 400 the client needs to drive its passphrase prompt. Runs BEFORE any
 * disk write, so a wrong password costs nothing. `passphrase_required` is
 * what opens the password modal on the restore path.
 */
async function resolveCredentials(
  raw: unknown,
  passphrase: string | undefined,
): Promise<CredentialPayload | NextResponse> {
  if (!isCredentialEnvelope(raw)) {
    return credentialError('invalid_credentials');
  }
  const envelope = raw as CredentialEnvelope;
  if (!isEncryptedEnvelope(envelope)) return envelope.data;

  if (!passphrase) {
    return credentialError('passphrase_required');
  }
  try {
    return await decryptCredentials(envelope, passphrase);
  } catch (err) {
    if (err instanceof BadPassphraseError) {
      return credentialError('bad_passphrase');
    }
    if (err instanceof MalformedEnvelopeError) {
      return credentialError('invalid_credentials');
    }
    throw err;
  }
}

/** The pictures a restore put back, for the editor's and the phone's finished notice. */
interface PictureRestoreReport {
  added: number;
  replaced: number;
  /** Already there, the same file. */
  kept: number;
  /** Pictures of the hub's own whose name a restored one took, kept beside it under a new name. */
  keptBeside: number;
  /** Zip entries that were not pictures of ours. */
  skipped: number;
  /** Written but not renamed into place; listed under Missing on the Media library page. */
  failed: number;
}

/** A staged archive's pictures, written under temporary names before the commit. */
interface StagedPictures {
  writes: PictureWrite[];
  temps: Map<string, string>;
  report: PictureRestoreReport;
}

function noRoomForPictures(): NextResponse {
  return NextResponse.json(refusalBody(new RefusalError(400, 'backup.noRoomForPictures', 'Not enough space on the hub for the pictures in this backup.')), { status: 400 });
}

/**
 * Write every added or replaced picture to a temporary name beside its
 * target, so the commit can rename them into place and a failed restore
 * leaves nothing behind. Answers a 400 (nothing written) when a picture
 * breaks a rule or the volume lacks the room.
 */
async function stagePictures(archive: string, entries: ArchivePictureEntry[], skipped: number): Promise<StagedPictures | NextResponse> {
  const existing = new Map<string, 'same' | 'different'>();
  for (const entry of entries) {
    const abs = safeLibraryPath(entry.libraryPath);
    if (!abs || !(await fs.stat(abs).catch(() => null))) continue;
    existing.set(entry.libraryPath, await isSameAsZipped(abs, entry) ? 'same' : 'different');
  }
  const plan = planPictureWrites(entries, existing);
  const { freeBytes } = await volumeSpace();
  if (freeBytes !== undefined && plan.bytesNeeded > freeBytes - RESTORE_FREE_SPACE_MARGIN) {
    return noRoomForPictures();
  }
  const byPath = new Map(entries.map((entry) => [entry.libraryPath, entry]));
  for (const write of plan.writes) {
    if (write.action === 'keep') continue;
    const entry = byPath.get(write.libraryPath)!;
    const problem = await pictureEntryProblem(write.libraryPath, write.bytes, () => readArchiveEntryText(archive, entry.entryName));
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  }
  const temps = new Map<string, string>();
  try {
    for (const write of plan.writes) {
      if (write.action === 'keep') continue;
      const entry = byPath.get(write.libraryPath)!;
      const target = safeLibraryPath(write.libraryPath)!;
      await fs.mkdir(target.slice(0, target.lastIndexOf('/')), { recursive: true });
      const cap = mediaKindOf(write.libraryPath) === 'video' ? MAX_VIDEO_BYTES : MAX_IMPORT_IMAGE_BYTES;
      temps.set(write.libraryPath, await writeLibraryFileTemp(target, await openArchiveEntry(archive, entry.entryName), cap));
    }
  } catch (err) {
    await discardPictures(temps);
    throw err;
  }
  const report: PictureRestoreReport = {
    added: plan.writes.filter((w) => w.action === 'add').length,
    replaced: plan.writes.filter((w) => w.action === 'replace').length,
    kept: plan.writes.filter((w) => w.action === 'keep').length,
    keptBeside: 0,
    skipped,
    failed: 0,
  };
  return { writes: plan.writes, temps, report };
}

async function discardPictures(temps: Map<string, string>): Promise<void> {
  await Promise.all([...temps.values()].map((tmp) => fs.rm(tmp, { force: true }).catch(() => {})));
}

/**
 * After the commit: the temporary files take their names, and the walls hear
 * about it. Whatever holds a name by now, one uploaded a moment ago included,
 * is kept beside the restored file first. Pictures go before Live Photo clips,
 * so a clip is numbered with the picture it moves.
 */
async function placePictures(staged: StagedPictures): Promise<void> {
  let replaced = 0;
  const inBackup = new Set(staged.writes.map((write) => write.libraryPath));
  const keptClips = new Set<string>();
  const isClip = (write: PictureWrite) => LIVE_COMPANION_RE.test(write.libraryPath);
  for (const write of [...staged.writes.filter((w) => !isClip(w)), ...staged.writes.filter(isClip)]) {
    const tmp = staged.temps.get(write.libraryPath);
    if (!tmp) continue;
    try {
      const beside = keptClips.has(write.libraryPath) ? null : await keepBeside(write.libraryPath, inBackup);
      try {
        await fs.rename(tmp, safeLibraryPath(write.libraryPath)!);
      } catch (err) {
        await beside?.undo();
        throw err;
      }
      if (beside) {
        staged.report.keptBeside += 1;
        if (beside.clip) keptClips.add(beside.clip);
        await beside.settle();
      }
      if (beside || write.action === 'replace') {
        replaced += 1;
        await removeThumbnails(write.libraryPath);
      }
    } catch (err) {
      staged.report.failed += 1;
      log.warn('Restored picture could not be placed', write.libraryPath, err);
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }
  if (staged.writes.some((w) => w.action !== 'keep')) bumpLibraryRevision();
  // The wall keeps a picture in an <img> that never re-requests an unchanged
  // URL, so a replaced file needs every display to start over.
  if (replaced > 0) enqueueCommand('all', 'reload');
}

/**
 * How the restored screens and the library stand to each other: references to
 * pictures the library does not hold, and, for a backup that brought no
 * pictures, whether the screens show any. Those are the hub's own of today,
 * which is not what "everything is back" sounds like.
 */
async function pictureOutcome(broughtPictures: boolean): Promise<{ missingPictures: number; picturesNotInBackup?: true }> {
  try {
    const [config, library] = await Promise.all([readConfig(), walkLibrary()]);
    const { missing, used } = pictureBackupSummary(config, library);
    return { missingPictures: missing, ...(!broughtPictures && used.count > 0 ? { picturesNotInBackup: true as const } : {}) };
  } catch {
    return { missingPictures: 0 };
  }
}

/**
 * After the commit: the staged plugins take their folders, and whatever the
 * restored screens still need is written down. Never fails a restore that
 * has already landed; a plugin that could not be placed is simply still
 * needed.
 */
async function settlePlugins(staged: StagedPluginRestore[], entries: PluginRestoreEntry[], warnings: string[] = []): Promise<PluginRestoreReport> {
  try {
    const used = usedPluginModuleTypes(await readConfig());
    const report = await applyPluginRestore(staged, entries, used);
    if (report.restored.length > 0) audit({ action: 'plugin_backup_restore', plugins: report.restored.length });
    return report;
  } catch (err) {
    log.warn('Restored the backup but could not put its plugins back', err);
    warnings.push('plugins');
    await discardStagedPlugins(staged);
    return { restored: [], awaiting: [] };
  }
}

/** The plugin half of the answer: how many came back, and which are still needed (never their settings). */
function pluginReportBody(report: PluginRestoreReport) {
  return {
    restored: report.restored.length,
    awaiting: report.awaiting.map((row) => ({ moduleType: row.moduleType, ...(row.name ? { name: row.name } : {}) })),
  };
}

// Everything up to the plan runs outside the data lock: the body can be
// 25 MB over a phone's Wi-Fi, and every display poll queues behind the lock
// while it is held. Validation and decryption read only the body, so no
// current source is consulted before the replacement has been checked; a good
// full backup must be able to repair corrupt files it replaces. Pending
// journals recover when the lock is taken for the plan and commit.
export const POST = withAuth(async (request: NextRequest) => {
  const posted = await parseJsonBody<RestoreBundle>(request, {
    maxBytes: MAX_RESTORE_BYTES,
  });
  if (posted instanceof NextResponse) return posted;
  const withoutCopy = posted._withoutCopy === true;
  delete posted._withoutCopy;

  // A zip, staged from a computer or kept on the hub: the bundle comes out of
  // the archive, the pictures with it. A staged zip is removed once the
  // restore is over, whatever the outcome, except a refusal that is really a
  // question (its saved keys, or no copy to go back to): it is then posted
  // again with the answer, and the sweep takes it if nobody does. A kept copy
  // is never removed.
  let hubFile: { file: string; removeAfter: boolean; keptName?: string } | null = null;
  if (posted._archive !== undefined) {
    const staged = stagedArchivePath(posted._archive);
    if (!staged) return NextResponse.json({ error: 'That backup is no longer on the hub. Pick the file again.' }, { status: 400 });
    hubFile = { file: staged, removeAfter: true };
  } else if (posted._auto !== undefined) {
    const kept = autoBackupPath(posted._auto);
    if (!kept) return NextResponse.json({ error: 'That backup is no longer on the hub.' }, { status: 400 });
    hubFile = { file: kept, removeAfter: false, keptName: posted._auto as string };
  }

  let answer: NextResponse | undefined;
  try {
    let source: RestoreSource = { bundle: posted, archive: null, withoutCopy };
    if (hubFile) {
      const read = await readRestoreSource(hubFile.file, hubFile.removeAfter
        ? 'That backup is no longer on the hub. Pick the file again.'
        : 'That backup is no longer on the hub.');
      if (read instanceof NextResponse) return read;
      source = { ...read, keptName: hubFile.keptName, withoutCopy };
      const body = source.bundle;
      if (posted._passphrase !== undefined) body._passphrase = posted._passphrase;
      // Opened moments ago with what opens its keys as well: not asked again.
      else if (posted._archive !== undefined) body._passphrase = rememberedKeysPassword(posted._archive);
      // The password saved for automatic backups unlocks their keys without
      // ever leaving the hub.
      if (posted._auto !== undefined && posted._useSavedPassword === true) {
        const { backupPassword } = await readAutoBackupSecrets();
        if (backupPassword) body._passphrase = backupPassword;
      }
      if (posted._withoutKeys === true) delete body.credentials;
    }
    answer = await restore(request, source);
    return answer;
  } finally {
    if (hubFile?.removeAfter) {
      if (answer && askAgainRefusals.has(answer)) await keepStagedArchive(hubFile.file);
      else {
        forgetKeysPassword(posted._archive);
        await fs.rm(hubFile.file, { force: true }).catch(() => {});
      }
    }
  }
}, 'Failed to restore backup');

/**
 * What a restore reads from: the bundle, and the zip it came out of when
 * there is one. The zip's pictures only mean something beside the file they
 * are read from, so the three travel together.
 */
interface RestoreSource {
  bundle: RestoreBundle;
  archive: { file: string; pictures: ArchivePictureEntry[]; pluginImages: ArchivePluginImageEntry[]; skipped: number } | null;
  /** The name of the kept copy being restored, when it is one. */
  keptName?: string;
  /** The family was told that no copy of how things are could be saved, and said to go on. */
  withoutCopy?: boolean;
}

/**
 * The bundle of a backup file on the hub, and the pictures beside it when it
 * is a zip. A JSON copy is read whole under the same cap a posted one has.
 */
async function readRestoreSource(file: string, goneMessage: string): Promise<RestoreSource | NextResponse> {
  const gone = () => NextResponse.json({ error: goneMessage }, { status: 400 });
  const unrecognized = notABackup;
  let text: string;
  let archive: RestoreSource['archive'] = null;
  if (file.endsWith('.zip')) {
    const inspected = await inspectRestoreArchive(file, MAX_RESTORE_BYTES);
    if (!inspected) return gone();
    text = inspected.bundleText;
    archive = { file, pictures: inspected.pictures, pluginImages: inspected.pluginImages, skipped: inspected.skipped };
  } else {
    try {
      if ((await fs.stat(file)).size > MAX_RESTORE_BYTES) return unrecognized();
      text = await fs.readFile(file, 'utf8');
    } catch {
      return gone();
    }
  }
  let bundle: RestoreBundle;
  try {
    bundle = JSON.parse(text) as RestoreBundle;
  } catch {
    return unrecognized();
  }
  if (!bundle || typeof bundle !== 'object') return unrecognized();
  return { bundle, archive };
}

/**
 * Everything a restore writes before its commit: pictures under temporary
 * names and plugin folders extracted and checked. One owner, so every way
 * out before the commit clears all of it with the one call.
 */
interface StagedRestore {
  pictures: StagedPictures | null;
  /** Plugins whose saved pictures were written ahead of the lists that name them. */
  pluginImages: string[];
  plugins: StagedPluginRestore[];
  /** Every plugin the backup listed, placed or not: what the restored screens may still need. */
  pluginEntries: PluginRestoreEntry[];
  discard(): Promise<void>;
}

/**
 * Stage the source's pictures and plugins. Answers a 400 when the backup
 * cannot be used; on that and on any throw, nothing staged is left behind.
 */
async function stageRestore(source: RestoreSource, pluginStorage: PluginStorageBackup | null): Promise<StagedRestore | NextResponse> {
  const staged: StagedRestore = {
    pictures: null,
    pluginImages: [],
    plugins: [],
    pluginEntries: [],
    async discard() {
      if (this.pictures) await discardPictures(this.pictures.temps);
      for (const id of this.pluginImages) await sweepPluginImages(id).catch(() => {});
      await discardStagedPlugins(this.plugins);
    },
  };
  let ready = false;
  try {
    // The pictures land under temporary names before anything is committed,
    // so a restore that fails from here on leaves no new files behind.
    if (source.archive && source.archive.pictures.length > 0) {
      const result = await stagePictures(source.archive.file, source.archive.pictures, source.archive.skipped);
      if (result instanceof NextResponse) return result;
      staged.pictures = result;
    }
    if (source.archive && pluginStorage) {
      const { file, pluginImages } = source.archive;
      staged.pluginImages = Object.keys(pluginStorage.plugins);
      if (!(await stagePluginImages(file, pluginImages, pluginStorage))) return noRoomForPictures();
    }

    // The plugins' files are extracted and checked before anything is
    // committed too. One that cannot be used here is not a failed restore:
    // it is listed afterwards as a plugin to install again.
    const parsed = source.bundle.plugins === undefined ? [] : parsePluginBackup(source.bundle.plugins);
    if (typeof parsed === 'string') return NextResponse.json({ error: parsed }, { status: 400 });
    for (const entry of parsed) {
      const bytes = pluginArchiveBytes(entry);
      const { archive: _archive, ...plain } = entry;
      staged.pluginEntries.push(plain);
      const placed = bytes ? await stagePluginRestore(plain, bytes) : null;
      if (placed) staged.plugins.push(placed);
    }
    ready = true;
    return staged;
  } finally {
    if (!ready) await staged.discard();
  }
}

/** What the commit decided that the steps after it need. */
interface CommittedRestore {
  credentials: CredentialApplyResult | null;
  bringsFirstPassword: boolean;
  /** The restore brought another password file, so everybody signed in so far is out. */
  endsSignIns: boolean;
  /** The backup carried the family's own icons and they were restored. */
  withIcons: boolean;
  /** The backup carried saved notes and they were added to the hub's. */
  withSavedNotes: boolean;
  /** The backup carried what plugins saved and it was put back. */
  withPluginStorage: boolean;
}

/**
 * Everything after the commit, and the answer. The backup is already
 * restored by now, so nothing here may fail the request: a step that throws
 * is logged, named in `warnings` and skipped, and the restore still answers
 * with what came back. Saying "failed" about a hub that was just rewritten
 * would send the family to restore it again.
 */
async function settleRestore(body: RestoreBundle, staged: StagedRestore, committed: CommittedRestore) {
  const warnings: string[] = [];
  const attempt = async <T>(step: string, fallback: T, run: () => T | Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      log.warn(`Restored the backup but a step after it failed (${step})`, err);
      warnings.push(step);
      return fallback;
    }
  };

  const pictures = staged.pictures;
  if (pictures) {
    await attempt('pictures', undefined, () => placePictures(pictures));
    // Whatever was not renamed into place must not stay under its temporary name.
    if (warnings.includes('pictures')) await discardPictures(pictures.temps);
  }
  const pluginReport = await settlePlugins(staged.plugins, staged.pluginEntries, warnings);
  const credentials = committed.credentials;
  if (credentials) {
    await attempt('audit', undefined, () => audit({ action: 'credential_backup_restore', sections: credentials.applied.length, skipped: credentials.skipped }));
  }
  // A rebuilt hub getting its password back lets its displays back in by
  // themselves for 30 days, as the update did; the walls file is the hub's
  // own and never in a backup.
  if (committed.bringsFirstPassword) {
    await attempt('wallsWindow', undefined, async () => { await startWindowAfterRestoredPassword(); });
  }
  if (committed.endsSignIns) await attempt('phones', undefined, () => removeAllPhones());
  if (committed.withIcons) await sweepCustomIconFiles().catch(() => {});
  if (committed.withSavedNotes) await sweepSavedNoteFiles().catch(() => {});
  for (const id of staged.pluginImages) await sweepPluginImages(id).catch(() => {});
  // Restored meals, chores and screens that point at icons this device does
  // not have show a standard picture; the family is told why. Only a backup
  // made without its icons is to blame: one that carried them restores the
  // library it was made with, and anything else it points at had already
  // been removed on purpose.
  const missingIcons = committed.withIcons ? 0 : await attempt('missingIcons', 0, async () => missingCustomIconIds(
    BACKUP_SECTIONS.map((section) => body[section.key]),
    new Set((await readCustomIcons()).map((icon) => icon.id)),
  ).length);

  return {
    restored: {
      ...Object.fromEntries(BACKUP_SECTIONS.map((section) => [section.key, body[section.key] !== undefined])),
      customIcons: committed.withIcons,
      savedNotes: committed.withSavedNotes,
      pluginStorage: committed.withPluginStorage,
    },
    missingIcons,
    // Screens, day rules and slideshows that point at library files this
    // hub does not hold, whether the backup was a JSON file (which never
    // carries pictures) or a zip that left some out. The Media library
    // page lists them.
    // `picturesNotInBackup` only when the backup replaced the screens.
    ...await pictureOutcome(!!pictures || body.config === undefined),
    ...(pictures ? { pictures: pictures.report } : {}),
    plugins: pluginReportBody(pluginReport),
    // Present only when the bundle carried credentials. The editor needs
    // `applied` to know whether the session it is holding just died (auth),
    // and `skipped` to tell the user what the lockout guard held back.
    ...(credentials ? { credentials } : {}),
    // Present only when a step after the commit failed: its names, for
    // anyone reading the answer. The hub's log has the reasons.
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/**
 * Whether a copy of how things are now was saved, or the refusal when it was
 * not and the family has not yet said to go on without one. Nothing has been
 * replaced yet. Another backup still being written is over by itself in a
 * while, so that one only says to try again; for the rest the same backup
 * posted again with `_withoutCopy` goes ahead.
 */
async function copyOfNow({ keptName, withoutCopy }: RestoreSource): Promise<boolean | NextResponse> {
  if (withoutCopy) return false;
  const outcome = await saveCopyBeforeRestore({ restoring: keptName });
  if (outcome === 'saved') return true;
  if (outcome === 'busy') {
    return NextResponse.json(refusalBody(new RefusalError(409, 'backup.stillSaving', 'A backup is being saved right now. Nothing has been changed. Try again in a moment.')), { status: 409 });
  }
  const response = NextResponse.json(refusalBody(new RefusalError(409, NO_COPY_CODE, 'The backup of how things are now could not be saved, so there would be no way back from this restore. Nothing has been changed.', { extra: { noRoom: outcome === 'no-room' } })), { status: 409 });
  askAgainRefusals.add(response);
  return response;
}

async function restore(request: NextRequest, source: RestoreSource): Promise<NextResponse> {
  const body = source.bundle;
  // New bundle format
  if (body._type === 'home-screens-backup') {
    // Strip the transient passphrase before anything else reads the body, so
    // it can't be snapshotted, logged, or written to disk by accident.
    const passphrase = typeof body._passphrase === 'string' ? body._passphrase : undefined;
    delete body._passphrase;
    delete body._archive;
    delete body._withoutKeys;
    delete body._auto;
    delete body._useSavedPassword;

    // Every section is written whole, and a malformed one would break every
    // read after the restore, so each is held to the rule its own save
    // route applies.
    for (const section of BACKUP_SECTIONS) {
      if (body[section.key] === undefined) continue;
      const error = section.validate(body[section.key]);
      if (error) return NextResponse.json({ error }, { status: 400 });
    }

    // Decrypt before any write: a wrong password must cost nothing, and the
    // client's fallback is to re-post the same bundle with `credentials`
    // stripped, which restores everything except the keys.
    let credentialPayload: CredentialPayload | null = null;
    if (body.credentials !== undefined) {
      const resolved = await resolveCredentials(body.credentials, passphrase);
      if (resolved instanceof NextResponse) return resolved;
      credentialPayload = resolved;
      // Saved keys can bring a whole password file, which a phone's own
      // sign-in may not put in place of the household's.
      await requirePasswordSession(request);
    }

    // A bundle without the section leaves the library alone: a small backup
    // restored on the same device must not cost it its icons.
    const icons = body.customIcons === undefined ? null : await verifyCustomIconBackup(body.customIcons);
    if (typeof icons === 'string') return NextResponse.json({ error: icons }, { status: 400 });

    // A bundle without the section (every backup from before saved notes)
    // leaves Saved exactly as it is.
    const savedNotes = body.savedNotes === undefined ? null : validateSavedNotesSection(body.savedNotes);
    if (typeof savedNotes === 'string') return NextResponse.json({ error: savedNotes }, { status: 400 });

    // A bundle without the section leaves what plugins saved exactly as it is.
    const pluginStorage = body.pluginStorage === undefined ? null : validatePluginStorageSection(body.pluginStorage);
    if (typeof pluginStorage === 'string') return NextResponse.json({ error: pluginStorage }, { status: 400 });

    const staged = await stageRestore(source, pluginStorage);
    if (staged instanceof NextResponse) return staged;

    // Everything that can refuse this backup has had its say, and its
    // pictures are already on disk: from here on the hub's own data goes.
    const copySaved = await copyOfNow(source);
    if (copySaved instanceof NextResponse) {
      await staged.discard();
      return copySaved;
    }

    const clientIp = getClientIP(request);
    let committed: CommittedRestore;
    try {
      committed = await withDataTransaction(async () => {
        // Saved notes are merged, not replaced: the hub's own stay, the
        // backup's are added. The merged list goes through the plan with
        // the rest, so its authors are checked against the restored family.
        const extraFiles = savedNotes ? new Map([[SAVED_NOTES_INDEX_PATH, await planSavedNotesRestore(savedNotes)]]) : undefined;
        const planned = await planFamilyRestore(body, extraFiles);
        let result: CredentialApplyResult | null = null;
        let bringsFirstPassword = false;
        let endsSignIns = false;
        if (credentialPayload) {
          const credentials = await planCredentialRestore(credentialPayload, clientIp, planned.memberIds);
          planned.changes.push(...credentials.changes);
          result = credentials.result;
          bringsFirstPassword = credentials.bringsFirstPassword;
          endsSignIns = credentials.endsSignIns;
        }
        if (icons) {
          const change = await planCustomIconRestore(icons);
          if (change) planned.changes.push(change);
        }
        if (pluginStorage) planned.changes.push(...await planPluginStorageRestore(pluginStorage));
        await commitDataTransaction({ kind: 'backup-restore', changes: planned.changes, evidence: planned.evidence, rollbackOnError: true });
        return { credentials: result, bringsFirstPassword, endsSignIns, withIcons: !!icons, withSavedNotes: !!savedNotes, withPluginStorage: !!pluginStorage };
      });
    } catch (err) {
      await staged.discard();
      // Drawings written ahead of an index that never landed.
      if (savedNotes) await sweepSavedNoteFiles().catch(() => {});
      throw err;
    }
    return NextResponse.json({ ...await settleRestore(body, staged, committed), copySaved });
  }

  // Legacy format: raw ScreenConfiguration object
  if (body.screens && Array.isArray(body.screens) && body.settings) {
    const err = validateConfigForWrite(body) ?? newerSchemaProblem(body);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const copySaved = await copyOfNow(source);
    if (copySaved instanceof NextResponse) return copySaved;
    await withDataTransaction(async () => {
      const planned = await planFamilyRestore({ config: body as unknown as ScreenConfiguration });
      await commitDataTransaction({ kind: 'backup-restore', changes: planned.changes, evidence: planned.evidence, rollbackOnError: true });
    });
    const pluginReport = await settlePlugins([], []);
    return NextResponse.json({ restored: { config: true }, ...await pictureOutcome(false), plugins: pluginReportBody(pluginReport), copySaved });
  }

  return notABackup();
}

/**
 * A file that is not a Home Screens backup. Coded, so the editor and the
 * phone say it in the household's language rather than the hub's English.
 */
function notABackup(): NextResponse {
  return NextResponse.json(refusalBody(new RefusalError(400, 'backup.notABackup', 'Unrecognized backup format')), { status: 400 });
}

/**
 * One automatic backup: build the bundle, write it to `data/auto-backups/`,
 * keep the newest `keep`, then send it to the storage folder (a WebDAV folder
 * or a network share) when one is set up, and locked to Home Screens Plus
 * when that is switched on. Called by the scheduler and by
 * "Back up now".
 *
 * A backup without the keys beats no backup, and so does one without the
 * pictures: either is left out with the reason recorded, never the whole
 * run. Only a backup that cannot be written at all is a failed run.
 */
import { createWriteStream, promises as fs } from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { readConfig } from './config';
import { isAuthEnabled } from './auth';
import { audit } from './audit';
import { logger } from './logger';
import { isUpgradeRunning } from './upgrade';
import { walkLibrary } from './library-files';
import { composeBackupArchive } from './backup-archive';
import { pictureBackupSet, RESTORE_FREE_SPACE_MARGIN } from './backup-pictures';
import { buildBackupBundle } from './backup-compose';
import { pluginImagesInBundle, type PluginImageRef } from './backup-plugin-images';
import { pluginStorageSignature } from './plugin-storage';
import { BACKUP_SECTIONS } from './backup-sections';
import { getDataRoot, withDataTransaction } from './data-transaction';
import { pluginsLeftOut } from './plugin-backup';
import { readAutoBackupSecrets, type StorageDestination } from './auto-backup-secrets';
import {
  readAutoBackupState,
  updateAutoBackupState,
  type AutoBackupErrorCode,
  type AutoBackupState,
  type KeysLeftOutReason,
} from './auto-backup-state';
import {
  autoBackupFileName,
  copiesToRemove,
  countFailedTry,
  resolveAutoBackupSettings,
} from './auto-backup-policy';
import { wallClockMinutes } from './timezone';
import { wallDateKey } from './auto-update-policy';
import { recordBackupDay } from './auto-backup-nights';
import { SAVED_NOTES_INDEX_PATH } from './saved-notes-data';
import {
  PARTIAL_SUFFIX,
  autoBackupFreeBytes,
  autoBackupPath,
  autoBackupRoot,
  listAutoBackups,
  removeAutoBackup,
} from './auto-backup-files';
import { removeFromDestination, sendToDestination } from './offsite-send';
import { sendCopyAway } from './away-backup';

const log = logger('auto-backup');

/**
 * Room a backup without pictures must leave on the card. Smaller than the
 * pictures' margin: a family on a nearly full card still gets its settings
 * saved, while a zip that would fill the card is left for a roomier day.
 */
export const JSON_FREE_SPACE_MARGIN = 32 * 1024 * 1024;

/**
 * The newest copy this process wrote, and where the household's files stood
 * (`householdFingerprint`) when it was read. While they still stand there,
 * the copy holds everything the household has.
 */
interface CopyCover {
  name: string;
  fingerprint: string;
}

interface RunLock {
  /**
   * A backup, or the retry of a send, from start to finish. One at a time,
   * so no two sends ever run together.
   */
  running: boolean;
  /**
   * A copy is being written, by a backup or for a removal or a restore.
   * Apart from `running`, because a backup spends most of its time sending
   * and a restore must be able to save its own copy meanwhile.
   */
  writing: boolean;
  /** The copy being sent, which making room must not delete. */
  sending: string | null;
  cover?: CopyCover | null;
}

// On globalThis for the same reason as the upgrade lock: the scheduler and
// the route that runs "Back up now" can hold separate copies of this module.
const lockKey = Symbol.for('home-screens.auto-backup-run.v1');
const globals = globalThis as typeof globalThis & { [lockKey]?: RunLock };
const lock: RunLock = globals[lockKey] ??= { running: false, writing: false, sending: null, cover: null };

/**
 * Where every file a backup's sections are read from stands on disk: which
 * file, its size and its time. A store saves by writing a new file and
 * renaming it into place, so any save changes the answer, and two answers
 * are compared with each other, never with a clock.
 */
async function householdFingerprint(): Promise<string> {
  const root = getDataRoot();
  // Saved notes ride in every bundle beside the sections, so their index counts too.
  const parts = await Promise.all([...BACKUP_SECTIONS.map((section) => section.path), SAVED_NOTES_INDEX_PATH].map(async (file) => {
    try {
      const stat = await fs.stat(path.join(root, file));
      return `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
    } catch {
      return '-';
    }
  }));
  // What plugins keep rides in every bundle too.
  return [...parts, await pluginStorageSignature()].join('|');
}

export function isAutoBackupRunning(): boolean {
  return lock.running || lock.writing;
}

/** Hold `lock.writing` for `work`, from before its first await. Only for a caller that has just seen it free. */
async function whileWriting<T>(work: () => Promise<T>): Promise<T> {
  lock.writing = true;
  try {
    return await work();
  } finally {
    lock.writing = false;
  }
}

export type RunReason = 'schedule' | 'manual';

export type RunOutcome =
  | { ran: true; ok: boolean; state: AutoBackupState }
  /** Nothing ran: another backup, or an update, is in progress. */
  | { ran: false; reason: 'busy' | 'updating' };

class NoRoomError extends Error {
  constructor(message = 'not enough room for the backup') {
    super(message);
    this.name = 'NoRoomError';
  }
}

function errorCode(err: unknown): AutoBackupErrorCode {
  if (err instanceof NoRoomError) return 'no-room';
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOSPC' ? 'no-room' : 'failed';
}

function errorDetail(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Write a copy under its `.partial` name, flush it, then give it its name. */
async function writeCopy(name: string, json: string, bundle: unknown, pictures: readonly { path: string }[], pluginImages: readonly PluginImageRef[]): Promise<void> {
  const root = autoBackupRoot();
  await fs.mkdir(root, { recursive: true });
  const final = path.join(root, name);
  const partial = final + PARTIAL_SUFFIX;
  try {
    if (pictures.length + pluginImages.length > 0) {
      await pipeline(composeBackupArchive(bundle, pictures, pluginImages), createWriteStream(partial, { mode: 0o600 }));
    } else {
      await fs.writeFile(partial, json, { mode: 0o600 });
    }
    const handle = await fs.open(partial, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(partial, final);
  } catch (err) {
    await fs.rm(partial, { force: true }).catch(() => {});
    throw err;
  }
}

interface WrittenCopy {
  name: string;
  keysLeftOut: KeysLeftOutReason | null;
  picturesLeftOut: AutoBackupState['picturesLeftOut'];
  pictureCount: number;
  pluginsLeftOut: string[];
}

interface CopyRequest {
  now: Date;
  includeKeys: boolean;
  pictureChoice: 'off' | 'used' | 'all';
  keep: number;
  timezone: string | undefined;
  /** Saved just before a removal or a restore: named so, and kept by its own count. */
  beforeRemoval: boolean;
  beforeRestore?: boolean;
  beforeUpdate?: boolean;
  /** A copy retention must leave alone this time: the one being restored. */
  spare?: string;
}

/** Everything up to the copy being in place and the old ones removed. Throws on a failed run. */
async function saveCopy({ now, includeKeys, pictureChoice, keep, timezone, beforeRemoval, beforeRestore, beforeUpdate, spare }: CopyRequest): Promise<WrittenCopy> {
  let passphrase: string | undefined;
  let keysLeftOut: KeysLeftOutReason | null = null;
  if (includeKeys) {
    // The same rule as the keys in a downloaded backup: an install with no
    // editor password cannot tell its owner from anyone else on the network.
    if (!(await isAuthEnabled())) keysLeftOut = 'no-editor-password';
    else {
      const { backupPassword } = await readAutoBackupSecrets();
      if (backupPassword) passphrase = backupPassword;
      else keysLeftOut = 'no-backup-password';
    }
  }

  // Taken before the read: a save landing in between makes the copy look
  // older than it is, never newer.
  const fingerprint = await householdFingerprint();
  const bundle = await buildBackupBundle({ customIcons: true, credentialsPassphrase: passphrase, now });
  const json = JSON.stringify(bundle, null, 2);
  const jsonBytes = Buffer.byteLength(json);

  // Chosen against the bundle's own config, so the pictures match the
  // screens being saved rather than ones edited a second later.
  let pictures: { path: string; bytes: number }[] = [];
  if (pictureChoice !== 'off') {
    const { items } = await walkLibrary();
    pictures = pictureBackupSet(pictureChoice, bundle.config, items);
  }
  let pluginImages = pictureChoice === 'off' ? [] : pluginImagesInBundle(bundle);
  const pictureBytes = [...pictures, ...pluginImages].reduce((sum, picture) => sum + picture.bytes, 0);

  // Never deleted here: the copy being restored, and one on its way out of the house.
  const inUse = (name: string) => name === spare || name === lock.sending;

  const copies = await listAutoBackups();
  // The copies the new one will push out, which count as room it can use.
  // Never the newest of its kind: until the new copy is safely written it is
  // the only good backup, so with "keep the last 1" a run that lacks room
  // makes a smaller backup or says there is no room, rather than deleting it
  // first.
  const incoming = { name: '', bytes: 0, savedAt: now.toISOString(), withKeys: false, withPictures: false, beforeRemoval };
  const newestOfKind = copies.find((copy) => copy.beforeRemoval === beforeRemoval);
  const surplus = copiesToRemove([incoming, ...copies], keep, now)
    .filter((copy) => copy !== incoming && copy !== newestOfKind && !inUse(copy.name));
  const freedBytes = surplus.reduce((sum, copy) => sum + copy.bytes, 0);
  const free = await autoBackupFreeBytes();
  let picturesLeftOut: AutoBackupState['picturesLeftOut'] = null;
  if (free !== undefined) {
    if (pictures.length + pluginImages.length > 0) {
      const needed = jsonBytes + pictureBytes + RESTORE_FREE_SPACE_MARGIN - freedBytes;
      if (needed > free) {
        picturesLeftOut = { neededBytes: needed, freeBytes: free };
        pictures = [];
        pluginImages = [];
      }
    }
    const needed = jsonBytes + (pictures.length + pluginImages.length > 0 ? pictureBytes + RESTORE_FREE_SPACE_MARGIN : JSON_FREE_SPACE_MARGIN);
    if (needed - freedBytes > free) throw new NoRoomError();
    // Only when the room is needed do the old copies go first; otherwise
    // they stay until the new one is safely in place.
    if (needed > free) {
      for (const copy of surplus) await removeAutoBackup(copy.name);
    }
  }

  const pictureCount = pictures.length + pluginImages.length;
  const withPictures = pictureCount > 0;
  const name = autoBackupFileName(
    wallClockMinutes(now, timezone),
    { withKeys: !!passphrase, extension: withPictures ? 'zip' : 'json', beforeRemoval, beforeRestore, beforeUpdate },
    new Set(copies.map((copy) => copy.name)),
  );
  await writeCopy(name, json, bundle, pictures, pluginImages);
  lock.cover = { name, fingerprint };

  for (const copy of copiesToRemove(await listAutoBackups(), keep, now)) {
    if (copy.name !== name && !inUse(copy.name)) await removeAutoBackup(copy.name);
  }
  return { name, keysLeftOut, picturesLeftOut, pictureCount, pluginsLeftOut: pluginsLeftOut(bundle) };
}

/**
 * Send `name` to the folder, then remove what the folder holds past `keep`.
 * Answers the new `offsite` record.
 */
async function sendOffsite(
  dest: StorageDestination,
  name: string,
  keep: number,
  previous: AutoBackupState['offsite'],
  at: string,
): Promise<AutoBackupState['offsite']> {
  const file = autoBackupPath(name);
  const outcome = file ? await sendToDestination(dest, file, name) : { ok: false as const, code: 'refused' as const, detail: 'unknown copy' };
  if (!outcome.ok) {
    log.warn(`Could not send ${name} to the storage folder (${outcome.code}): ${outcome.detail ?? ''}`);
    audit({ action: 'auto_backup_offsite', result: 'failed', code: outcome.code });
    return { ...previous, lastAttemptAt: at, lastError: { code: outcome.code, detail: outcome.detail }, pendingFile: name };
  }
  audit({ action: 'auto_backup_offsite', result: 'ok' });
  const sent = [name, ...previous.remoteFiles.filter((n) => n !== name)];
  const kept = sent.slice(0, keep);
  // A copy the folder would not let go of stays on the list and is tried
  // again after the next upload.
  for (const old of sent.slice(keep)) {
    const removed = await removeFromDestination(dest, old);
    if (!removed.ok) kept.push(old);
  }
  return { ...previous, lastAttemptAt: at, lastOkAt: at, lastError: null, pendingFile: null, remoteFiles: kept };
}

/**
 * The offsite part of a state update: the send's result, but only while the
 * record is still the one the send started from. A storage folder changed
 * mid-send has its own fresh record, which this result says nothing about.
 */
function offsiteIfCurrent(current: AutoBackupState, offsite: AutoBackupState['offsite']): AutoBackupState['offsite'] {
  return current.offsite.revision === offsite.revision ? offsite : current.offsite;
}

/** Run one backup now. Never throws: a failure is recorded and answered as `ok: false`. */
export async function runAutoBackup({ reason, now = new Date() }: { reason: RunReason; now?: Date }): Promise<RunOutcome> {
  if (isAutoBackupRunning()) return { ran: false, reason: 'busy' };
  if (isUpgradeRunning()) return { ran: false, reason: 'updating' };
  lock.running = true;
  try {
    return await runLocked(reason, now);
  } finally {
    lock.sending = null;
    lock.running = false;
  }
}

/** The writing half of a run: the settings it went by, and the copy or why there is none. */
async function writeScheduledCopy(now: Date) {
  const config = await readConfig();
  const timezone = config.settings?.timezone;
  const settings = resolveAutoBackupSettings(config.settings?.autoBackup);
  try {
    const written = await saveCopy({
      now,
      includeKeys: settings.includeKeys,
      pictureChoice: settings.pictures,
      keep: settings.keep,
      timezone,
      beforeRemoval: false,
    });
    // Before the writing lock goes: whoever writes next must already see it.
    lock.sending = written.name;
    return { settings, timezone, written };
  } catch (err) {
    return { settings, timezone, written: null, err };
  }
}

async function runLocked(reason: RunReason, now: Date): Promise<RunOutcome> {
  const at = now.toISOString();
  const { settings, timezone, written, err } = await whileWriting(() => writeScheduledCopy(now));
  if (!written) {
    const code = errorCode(err);
    log.warn(`Automatic backup failed (${code}):`, errorDetail(err));
    audit({ action: 'auto_backup', result: 'failed', reason, code });
    const state = await updateAutoBackupState((current) => ({
      ...current,
      lastAttemptAt: at,
      lastError: { code, detail: errorDetail(err) },
      failedTries: countFailedTry(current.failedTries, wallClockMinutes(now, timezone)),
      days: recordBackupDay(current.days, wallDateKey(wallClockMinutes(now, timezone)), { ok: false, error: code }),
    }));
    return { ran: true, ok: false, state };
  }

  audit({
    action: 'auto_backup',
    result: 'ok',
    reason,
    file: written.name,
    keys: written.keysLeftOut === null && settings.includeKeys,
    pictures: written.pictureCount,
  });
  log.info(`Saved ${written.name}`);

  // The record first, then the folder: a folder changed in between is
  // caught by the revision, never paired with the old folder's file list.
  const previous = (await readAutoBackupState()).offsite;
  const { destination } = await readAutoBackupSecrets();
  const offsite = destination ? await sendOffsite(destination, written.name, settings.keep, previous, at) : null;
  const state = await updateAutoBackupState((current) => ({
    ...current,
    lastAttemptAt: at,
    lastOkAt: at,
    lastError: null,
    lastFile: written.name,
    failedTries: null,
    keysLeftOut: written.keysLeftOut,
    picturesLeftOut: written.picturesLeftOut,
    pluginsLeftOut: written.pluginsLeftOut.length > 0 ? written.pluginsLeftOut : null,
    offsite: offsite ? offsiteIfCurrent(current, offsite) : current.offsite,
    days: recordBackupDay(current.days, wallDateKey(wallClockMinutes(now, timezone)), { ok: true }),
  }));
  if (!(await readAutoBackupSecrets()).sendAway) return { ran: true, ok: true, state };
  // Last, and after the record is written: a backup with pictures can take
  // a long while to leave, and the copy on the hub is already safe.
  const away = await sendCopyAway(written.name, settings.keep, state.away, at);
  return { ran: true, ok: true, state: await updateAutoBackupState((current) => ({ ...current, away })) };
}

/** What a removal that saves a copy first takes away; `notes` is saved notes cleared out. */
export type RemovalKind = 'person' | 'group' | 'list' | 'notes' | 'plugin data';

/**
 * A copy this recent, with nothing but removals saved since it was made,
 * already holds what is about to go, so a second removal a moment later does
 * not write another: clearing out three old lists saves one copy, not three.
 */
export const REMOVAL_COPY_WINDOW_MS = 10 * 60_000;

/**
 * How long a removal or a restore waits for a copy that is being written:
 * seconds, or a minute or so with pictures. Sending it is not waited for.
 */
const REMOVAL_COPY_WAIT_MS = 60_000;
const REMOVAL_COPY_POLL_MS = 250;

/**
 * Whether the newest copy on the hub can stand for one taken now: it is
 * close enough to `now`, this process wrote it, and the household's files
 * stand where they stood when it was read, give or take the removals that
 * followed it. A copy from before a restart is never known to, so the first
 * removal after one saves its own.
 */
async function newestCopyStandsForNow(now: Date): Promise<boolean> {
  const newest = (await listAutoBackups())[0];
  if (!newest || Math.abs(now.getTime() - Date.parse(newest.savedAt)) >= REMOVAL_COPY_WINDOW_MS) return false;
  const cover = lock.cover;
  return !!cover && cover.name === newest.name && cover.fingerprint === await householdFingerprint();
}

/**
 * Save one copy on the hub before a person, a group or a list is removed
 * or several saved notes or what a plugin saved are cleared out,
 * whether or not automatic backups are switched on, so "Removed the wrong
 * one" has a way back, then run `remove`. Settings and family data only: no
 * pictures, and nothing is sent to the storage folder, so the removal does
 * not wait on a slow upload, its own or a running backup's. The schedule's own record is left alone. The
 * copy is named as one saved before a removal and kept by its own count
 * (`copiesToRemove`), so it never pushes a scheduled backup out, and later
 * removals do not push it out for a week.
 *
 * A recent copy is shared only while nothing but removals has been saved
 * since it was made: a list added or an item ticked after it is not in it,
 * so the next removal saves a fresh one. `remove` runs inside the data
 * transaction, so no other save lands beside it, and what it wrote is then
 * counted as covered: it only took things away from what the copy holds.
 *
 * A copy already being written is waited for, not skipped: the removal waits
 * here, so the copy that backup writes holds what is about to go and stands
 * for this one. An update in progress does not stop it either. The copy is
 * written whole or not at all, and the update's own snapshot holds only the
 * settings, so without it a removal during an update would have no copy.
 *
 * Never stops the removal: with no room for a copy, the person still asked
 * for the thing to go. Throws only what `remove` throws.
 */
export async function saveCopyBeforeRemoval<T>(
  what: RemovalKind,
  remove: () => Promise<T>,
  { now = new Date(), waitMs = REMOVAL_COPY_WAIT_MS }: { now?: Date; waitMs?: number } = {},
): Promise<T> {
  await ensureCopyBefore({ reason: 'before-removal', words: `a ${what} was removed`, shareRecent: true }, now, waitMs);
  return withDataTransaction(async () => {
    const cover = lock.cover;
    const covered = !!cover && cover.fingerprint === await householdFingerprint();
    const result = await remove();
    if (covered && lock.cover === cover) lock.cover = { name: cover.name, fingerprint: await householdFingerprint() };
    return result;
  });
}

/**
 * Save one copy on the hub before a restore replaces what is there, so a
 * family that restored the wrong backup can come back. Like the copy before
 * a removal it holds settings and family data, goes nowhere else, and is
 * kept by its own count. `restoring` is the kept copy about to be restored,
 * which making room must not delete.
 *
 * Always a fresh copy: a restore can replace things the shared-copy check
 * does not watch, such as the family's own icons.
 *
 * Never throws: a family with a full or failing card, or with settings too
 * damaged to copy, needs its backup back more than anyone, and is asked
 * whether to go on without one. A copy still being written is waited for;
 * one being sent is not. Answers what became of the copy, because `busy`
 * passes by itself and the rest does not.
 */
export async function saveCopyBeforeRestore(
  { restoring, now = new Date(), waitMs = REMOVAL_COPY_WAIT_MS }: { restoring?: string; now?: Date; waitMs?: number } = {},
): Promise<CopyOutcome> {
  return ensureCopyBefore({ reason: 'before-restore', words: 'a restore', shareRecent: false, spare: restoring }, now, waitMs);
}

/** The same before an update of the Raspberry Pi itself. Never throws. */
export async function saveCopyBeforeUpdate({ now = new Date(), waitMs = REMOVAL_COPY_WAIT_MS }: { now?: Date; waitMs?: number } = {}): Promise<CopyOutcome> {
  return ensureCopyBefore({ reason: 'before-update', words: 'a Raspberry Pi update', shareRecent: false }, now, waitMs);
}

/** `busy`: another backup was still being written when the wait ran out. */
export type CopyOutcome = 'saved' | 'busy' | AutoBackupErrorCode;

interface CopyBefore {
  reason: 'before-removal' | 'before-restore' | 'before-update';
  /** For the log: "before …". */
  words: string;
  /** A copy made moments ago that still holds everything will do. */
  shareRecent: boolean;
  spare?: string;
}

/** Whether there is a copy of how things are now, or why not. Never throws. */
async function ensureCopyBefore({ reason, words, shareRecent, spare }: CopyBefore, now: Date, waitMs: number): Promise<CopyOutcome> {
  const giveUpAt = Date.now() + waitMs;
  while (lock.writing) {
    if (shareRecent && await newestCopyStandsForNow(now)) return 'saved';
    if (Date.now() >= giveUpAt) {
      log.warn(`Could not save a copy before ${words}: another backup was still being written`);
      audit({ action: 'auto_backup', result: 'failed', reason, code: 'busy' });
      return 'busy';
    }
    await new Promise((resolve) => setTimeout(resolve, REMOVAL_COPY_POLL_MS));
  }
  return whileWriting(async () => {
    try {
      if (shareRecent && await newestCopyStandsForNow(now)) return 'saved';
      const config = await readConfig();
      const settings = resolveAutoBackupSettings(config.settings?.autoBackup);
      const written = await saveCopy({
        now,
        includeKeys: settings.includeKeys,
        pictureChoice: 'off',
        keep: settings.keep,
        timezone: config.settings?.timezone,
        beforeRemoval: true,
        beforeRestore: reason === 'before-restore',
        beforeUpdate: reason === 'before-update',
        spare,
      });
      audit({ action: 'auto_backup', result: 'ok', reason, file: written.name });
      log.info(`Saved ${written.name} before ${words}`);
      return 'saved';
    } catch (err) {
      const code = errorCode(err);
      log.warn(`Could not save a copy before ${words} (${code}):`, errorDetail(err));
      audit({ action: 'auto_backup', result: 'failed', reason, code });
      return code;
    }
  });
}

const dueAgain = (lastAttemptAt: string | null, now: Date) =>
  !lastAttemptAt || now.getTime() - Date.parse(lastAttemptAt) >= OFFSITE_RETRY_MINUTES * 60_000;

async function retryOffsite(state: AutoBackupState, newest: string | undefined, keep: number, now: Date): Promise<void> {
  const { pendingFile, lastAttemptAt } = state.offsite;
  if (!pendingFile || !dueAgain(lastAttemptAt, now)) return;
  const { destination } = await readAutoBackupSecrets();
  if (!destination || !newest) {
    await updateAutoBackupState((current) => ({
      ...current,
      offsite: offsiteIfCurrent(current, { ...state.offsite, pendingFile: null }),
    }));
    return;
  }
  const offsite = await sendOffsite(destination, newest, keep, state.offsite, now.toISOString());
  await updateAutoBackupState((current) => ({ ...current, offsite: offsiteIfCurrent(current, offsite) }));
}

/** The same for Home Screens Plus. Switched off since, the copy still to send is forgotten. */
async function retryAway(state: AutoBackupState, newest: string | undefined, keep: number, now: Date): Promise<void> {
  const { pendingFile, lastAttemptAt } = state.away;
  if (!pendingFile || !dueAgain(lastAttemptAt, now)) return;
  const away = (await readAutoBackupSecrets()).sendAway && newest
    ? await sendCopyAway(newest, keep, state.away, now.toISOString())
    : { ...state.away, pendingFile: null };
  await updateAutoBackupState((current) => ({ ...current, away }));
}

/** A failed upload waits this long before the scheduler sends it again. */
const OFFSITE_RETRY_MINUTES = 60;

/**
 * Send the newest copy again after a failed upload, an hour after the last
 * try. The copy that failed may have been pushed out by retention since,
 * and the newest one is the one worth having off the hub anyway. Only a
 * scheduled or "Back up now" copy goes: one saved before a removal never
 * leaves for the storage folder, even when it is the newest.
 */
export async function retryPendingUpload(now: Date = new Date()): Promise<void> {
  if (isAutoBackupRunning() || isUpgradeRunning()) return;
  // Taken before the first await: a "Back up now" pressed while the state
  // is being read must find the lock held, or both would send at once and
  // each write its own idea of the offsite record.
  lock.running = true;
  try {
    const state = await readAutoBackupState();
    if (!state.offsite.pendingFile && !state.away.pendingFile) return;
    const newest = (await listAutoBackups()).find((copy) => !copy.beforeRemoval);
    lock.sending = newest?.name ?? null;
    const settings = resolveAutoBackupSettings((await readConfig()).settings?.autoBackup);
    await retryOffsite(state, newest?.name, settings.keep, now);
    await retryAway(state, newest?.name, settings.keep, now);
  } finally {
    lock.sending = null;
    lock.running = false;
  }
}

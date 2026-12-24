/**
 * Whether the hub can write where it keeps everything.
 *
 * A hub whose data folder cannot be written still starts, still reads its
 * defaults and still looks healthy, while every save fails: a Docker folder
 * owned by someone else, a memory card that went read-only, a full disk. The
 * only word of it used to be in the server log, and the editor said "Try
 * again" about something trying again never fixes.
 *
 * The answer comes from a small file written and removed at boot, and from
 * every real write that fails afterwards (`storageRefusal`). While a problem
 * stands, asking again repeats the test at most twice a minute, so fixing
 * the folder clears the notice without a restart and a healthy hub never
 * writes a test file after boot.
 */
import fs from 'fs/promises';
import { accessSync, constants as fsConstants } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { BACKGROUNDS_DIR } from './constants';
import { getDataRoot } from './data-transaction';
import { diskSpace } from './disk-space';
import { RefusalError } from './refusal';
import { logger } from './logger';
import { getHostCapabilities, getInstallType } from './host-capabilities';
import { getAppDir } from './app-dir';
import { UPDATE_NEEDS_MB } from './upgrade-failure';
import { savedByNewerVersion } from './migrations';

const log = logger('storage');

/** `cannot-write`: the folder refuses (owner, read-only card). `full`: no room left. */
export type StorageProblem = 'cannot-write' | 'full';
/**
 * Things that are wrong with where the data lives while writing still works.
 * `newer-data`: the settings were saved by a newer Home Screens than this one
 * (an older Docker image started over the same folder). `not-kept`: the
 * Docker container was started without a data folder of its own, so
 * everything lives in a volume Docker made up and nobody will find again.
 * `low-space`: less room is left than an update needs, on an install that
 * updates itself. Saving still works; the next update would not.
 */
export type StorageNotice = 'newer-data' | 'not-kept' | 'low-space';
/**
 * `password-unreadable`: the file that keeps the password cannot be opened
 * (a copy owned by another account, or a damaged one). The folder still
 * takes files, but nobody can sign in, and nothing behind a sign-in can be
 * read or saved. `/login` names the same problem and the same fix.
 */
export type PasswordFileProblem = 'password-unreadable';
export type StorageStatus = 'ok' | StorageProblem | PasswordFileProblem | StorageNotice;

const RECHECK_MS = 30_000;

interface StorageState {
  /** Set once at boot; a container's folders do not change while it runs. */
  notKept?: boolean;
  problem: StorageProblem | null;
  checkedAt: number;
  checking: Promise<void> | null;
}

const key = Symbol.for('home-screens.storage-health');
const globals = globalThis as typeof globalThis & { [key]?: StorageState };
const state: StorageState = globals[key] ??= { problem: null, checkedAt: 0, checking: null };

const CANNOT_WRITE = new Set(['EACCES', 'EPERM', 'EROFS']);
const FULL = new Set(['ENOSPC', 'EDQUOT']);

/** The codes a save refused for storage carries; Node's message, as logged, starts with one. */
export const STORAGE_ERROR_CODES: readonly string[] = [...CANNOT_WRITE, ...FULL];

function storageFolders(): string[] {
  const root = getDataRoot();
  return [path.join(root, 'data'), path.join(root, BACKGROUNDS_DIR)];
}

/**
 * What a thrown error says about storage, or null when it is about something
 * else. Only a file under the hub's own folders counts: a command that could
 * not be run answers EACCES too. And a permission code counts only when the
 * folder will not take a new file: the same codes come from opening one file
 * that belongs to another account, to read it or to change it in place,
 * while every save that writes a new file and renames it still works.
 */
export function classifyWriteError(error: unknown): StorageProblem | null {
  if (!error || typeof error !== 'object') return null;
  const { code, path: failedPath } = error as NodeJS.ErrnoException;
  if (typeof code !== 'string' || typeof failedPath !== 'string') return null;
  const problem: StorageProblem | null = CANNOT_WRITE.has(code) ? 'cannot-write' : FULL.has(code) ? 'full' : null;
  if (!problem) return null;
  const resolved = path.resolve(failedPath);
  if (!storageFolders().some((folder) => resolved === folder || resolved.startsWith(folder + path.sep))) return null;
  if (code !== 'EROFS' && problem === 'cannot-write' && folderTakesFiles(path.dirname(resolved))) return null;
  return problem;
}

/**
 * Whether this process may make a file in `folder`. Asked only after a
 * failure, so the one synchronous call costs nothing on a healthy hub.
 */
function folderTakesFiles(folder: string): boolean {
  try {
    accessSync(folder, fsConstants.W_OK | fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function testFolder(folder: string): Promise<StorageProblem | null> {
  const probe = path.join(folder, `.write-test.${process.pid}.${randomUUID()}.tmp`);
  try {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(probe, 'ok', { flag: 'wx' });
    return null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    log.warn(`Cannot write to ${folder}: ${code}`);
    // Anything that stops the test file is a hub that cannot save.
    return FULL.has(code) ? 'full' : 'cannot-write';
  } finally {
    await fs.unlink(probe).catch(() => {});
  }
}

/** Write and remove a test file in each folder, and remember the answer. */
export function checkStorage(): Promise<void> {
  state.checking ??= (async () => {
    try {
      let found: StorageProblem | null = null;
      for (const folder of storageFolders()) found ??= await testFolder(folder);
      state.problem = found;
    } finally {
      state.checkedAt = Date.now();
      state.checking = null;
    }
  })();
  return state.checking;
}

/**
 * Whether a folder inside a container is one Docker made up, going by the
 * kernel's list of what is mounted where (`/proc/self/mountinfo`).
 *
 * A folder given in the compose file is mounted from a named place. With
 * nothing given, the image's `VOLUME` line makes Docker create a volume named
 * by 64 random characters, which a new container never picks up again. No
 * mount at all means the files sit inside the container itself and go with it.
 */
export function isThrowawayMount(mountinfo: string, folder: string): boolean {
  for (const line of mountinfo.split('\n')) {
    const [, , , root, mountPoint] = line.split(' ');
    if (mountPoint !== folder) continue;
    return /\/volumes\/[0-9a-f]{64}(\/_data)?$/.test(root ?? '');
  }
  return true;
}

/** Look once, at boot in the Docker image, at whether the data folder will be kept. */
export async function checkDataIsKept(): Promise<void> {
  if (getInstallType() !== 'docker') return;
  try {
    const mountinfo = await fs.readFile('/proc/self/mountinfo', 'utf8');
    state.notKept = isThrowawayMount(mountinfo, path.join(getDataRoot(), 'data'));
    if (state.notKept) {
      log.warn('No data folder was given to this container. Everything set up now is lost when the container is replaced. See compose.example.yaml.');
    }
  } catch {
    // No such list to read: say nothing rather than guess.
  }
}

/**
 * Whether the file that keeps the password opens. It is read for real each
 * time: a sign-in reads it the same way, and a file put right is seen on the
 * next look.
 */
async function passwordFileOpens(): Promise<boolean> {
  try {
    const { readAuthState } = await import('./auth');
    await readAuthState();
    return true;
  } catch {
    return false;
  }
}

/** Whether the saved settings come from a newer Home Screens than this one. */
async function dataIsNewer(): Promise<boolean> {
  try {
    const { readConfig } = await import('./config');
    return savedByNewerVersion(await readConfig());
  } catch {
    return false;
  }
}

/**
 * Whether less room is left than an update needs, where the app itself is
 * installed: the place `upgrade.sh preflight` measures. Never true on an
 * install that does not update itself, and never when the room cannot be read.
 */
async function lowOnRoom(): Promise<boolean> {
  if (!getHostCapabilities().selfUpdate) return false;
  const space = await diskSpace(getAppDir());
  return space !== null && space.freeBytes < UPDATE_NEEDS_MB * 1024 * 1024;
}

/** The current answer. Tests again only while a problem stands, and not more often than `RECHECK_MS`. */
export async function getStorageStatus(): Promise<StorageStatus> {
  if (state.problem && Date.now() - state.checkedAt >= RECHECK_MS) await checkStorage();
  if (state.problem) return state.problem;
  if (!(await passwordFileOpens())) return 'password-unreadable';
  if (await dataIsNewer()) return 'newer-data';
  if (state.notKept) return 'not-kept';
  return (await lowOnRoom()) ? 'low-space' : 'ok';
}

const REFUSALS: Record<StorageProblem, { code: string; message: string }> = {
  'cannot-write': { code: 'storage.cannotWrite', message: 'Home Screens is not allowed to write to its data folder, so nothing can be saved.' },
  full: { code: 'storage.full', message: 'The storage Home Screens saves to is full, so nothing can be saved.' },
};

/**
 * The refusal for a write that failed because of storage, or null for any
 * other error. Also remembers the problem, so the notice appears on the
 * first failed save and not only after the next restart.
 */
export function storageRefusal(error: unknown): RefusalError | null {
  const problem = classifyWriteError(error);
  if (!problem) return null;
  state.problem = problem;
  state.checkedAt = Date.now();
  const { code, message } = REFUSALS[problem];
  return new RefusalError(507, code, message);
}

/** Test seam. */
export function resetStorageHealthForTests(): void {
  state.problem = null;
  state.notKept = false;
  state.checkedAt = 0;
  state.checking = null;
}

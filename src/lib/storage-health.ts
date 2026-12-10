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
import path from 'path';
import { randomUUID } from 'crypto';
import { BACKGROUNDS_DIR } from './constants';
import { getDataRoot } from './data-transaction';
import { RefusalError } from './refusal';
import { logger } from './logger';

const log = logger('storage');

/** `cannot-write`: the folder refuses (owner, read-only card). `full`: no room left. */
export type StorageProblem = 'cannot-write' | 'full';
export type StorageStatus = 'ok' | StorageProblem;

const RECHECK_MS = 30_000;

interface StorageState {
  problem: StorageProblem | null;
  checkedAt: number;
  checking: Promise<void> | null;
}

const key = Symbol.for('home-screens.storage-health');
const globals = globalThis as typeof globalThis & { [key]?: StorageState };
const state: StorageState = globals[key] ??= { problem: null, checkedAt: 0, checking: null };

const CANNOT_WRITE = new Set(['EACCES', 'EPERM', 'EROFS']);
const FULL = new Set(['ENOSPC', 'EDQUOT']);

function storageFolders(): string[] {
  const root = getDataRoot();
  return [path.join(root, 'data'), path.join(root, BACKGROUNDS_DIR)];
}

/**
 * What a thrown error says about storage, or null when it is about something
 * else. Only a file under the hub's own folders counts: a command that could
 * not be run answers EACCES too.
 */
export function classifyWriteError(error: unknown): StorageProblem | null {
  if (!error || typeof error !== 'object') return null;
  const { code, path: failedPath } = error as NodeJS.ErrnoException;
  if (typeof code !== 'string' || typeof failedPath !== 'string') return null;
  const problem: StorageProblem | null = CANNOT_WRITE.has(code) ? 'cannot-write' : FULL.has(code) ? 'full' : null;
  if (!problem) return null;
  const resolved = path.resolve(failedPath);
  return storageFolders().some((folder) => resolved === folder || resolved.startsWith(folder + path.sep)) ? problem : null;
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

/** The current answer. Tests again only while a problem stands, and not more often than `RECHECK_MS`. */
export async function getStorageStatus(): Promise<StorageStatus> {
  if (state.problem && Date.now() - state.checkedAt >= RECHECK_MS) await checkStorage();
  return state.problem ?? 'ok';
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
  state.checkedAt = 0;
  state.checking = null;
}

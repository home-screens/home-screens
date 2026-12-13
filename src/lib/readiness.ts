/**
 * Whether this release can read what the household has saved.
 *
 * `/api/health` says the app booted. It cannot say more: its reads never
 * throw, so a release that starts but cannot open the settings still answers
 * 200 there, and an update that left it that way used to be kept. These
 * checks are the next question, asked by `GET /api/system/ready` and by the
 * update pipeline before it throws the previous version away.
 *
 * Reading only. Whether the hub can save is `storage` on `/api/health`, and
 * is left out on purpose: a full disk is not a release that failed, and going
 * back a version would not empty it.
 */
import { constants, promises as fs } from 'fs';
import path from 'path';
import { readConfig } from './config';
import { getDataRoot } from './data-transaction';
import { getLatestSchemaVersion } from './migrations';
import { logger } from './logger';

const log = logger('ready');

/**
 * `config`: the saved settings cannot be opened, are not JSON, or did not
 * come up to this release's schema. `data-files`: something in the data
 * folder cannot be read by the account the hub runs as.
 */
export type ReadinessCheck = 'config' | 'data-files';

async function configReads(): Promise<boolean> {
  const file = path.join(getDataRoot(), 'data', 'config.json');
  try {
    JSON.parse(await fs.readFile(file, 'utf-8'));
  } catch (error) {
    // A hub that has never saved has no file yet and starts from defaults.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    log.error('The saved settings cannot be read:', error);
    return false;
  }
  try {
    const config = await readConfig();
    // readConfig keeps going on the saved copy when a migration fails, so
    // the version is the only sign of it. Newer than this release is fine:
    // such settings are shown and never changed.
    if ((config.version ?? 0) < getLatestSchemaVersion()) {
      log.error(`The saved settings are still at schema ${config.version ?? 0}; this release reads ${getLatestSchemaVersion()}.`);
      return false;
    }
    return true;
  } catch (error) {
    log.error('The saved settings cannot be loaded:', error);
    return false;
  }
}

async function dataFilesRead(): Promise<boolean> {
  const folder = path.join(getDataRoot(), 'data');
  let entries: import('fs').Dirent[];
  try {
    entries = await fs.readdir(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    log.error('The data folder cannot be listed:', error);
    return false;
  }
  const refused: string[] = [];
  await Promise.all(entries.map(async (entry) => {
    // Half-written files from a write in flight come and go by themselves.
    if (entry.name.endsWith('.tmp')) return;
    const mode = entry.isDirectory() ? constants.R_OK | constants.X_OK : constants.R_OK;
    try {
      await fs.access(path.join(folder, entry.name), mode);
    } catch (error) {
      // Gone between the listing and the look, or a link to nothing.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      refused.push(entry.name);
    }
  }));
  if (refused.length > 0) {
    // Names stay in the log: the route is open to the whole network.
    log.error(`Cannot read in the data folder: ${refused.sort().join(', ')}`);
    return false;
  }
  return true;
}

/** The checks that fail, in a fixed order; empty when the hub can read everything. */
export async function failedReadinessChecks(): Promise<ReadinessCheck[]> {
  const [config, dataFiles] = await Promise.all([
    configReads().catch(() => false),
    dataFilesRead().catch(() => false),
  ]);
  const failed: ReadinessCheck[] = [];
  if (!config) failed.push('config');
  if (!dataFiles) failed.push('data-files');
  return failed;
}

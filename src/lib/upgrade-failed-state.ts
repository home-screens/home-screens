import { promises as fs } from 'fs';
import path from 'path';
import { getDataRoot } from './data-transaction';

/**
 * Left by `scripts/upgrade.sh finalize-deploy` when a new release never
 * answered, or answered but could not read the saved data, and the previous
 * tree was put back. The System page shows it while the device still runs
 * the version it went back to, until the user dismisses it; the automatic
 * update reads it to settle its last run and to leave that version alone.
 */
export interface FailedUpdate {
  /** GitHub tag of the release that was put back, with its leading "v". */
  tag: string;
  /** `did-not-start` or `could-not-read`; see `rollbackFailure`. */
  reason: string;
  /**
   * The version that was put back, without a "v". Null in a marker from an
   * older script, which did not write it; see `rollbackStillShown`.
   */
  wentBackTo: string | null;
  /** ISO timestamp of the swap back. */
  at: string;
}

function markerPath(): string {
  return path.join(getDataRoot(), 'data', 'upgrade-failed.json');
}

export async function readFailedUpdate(): Promise<FailedUpdate | null> {
  try {
    const raw = JSON.parse(await fs.readFile(markerPath(), 'utf-8')) as Partial<FailedUpdate>;
    if (typeof raw?.tag !== 'string' || typeof raw.at !== 'string') return null;
    return {
      tag: raw.tag,
      reason: typeof raw.reason === 'string' ? raw.reason : 'unknown',
      wentBackTo: typeof raw.wentBackTo === 'string' && raw.wentBackTo !== '' ? raw.wentBackTo : null,
      at: raw.at,
    };
  } catch {
    return null;
  }
}

export async function clearFailedUpdate(): Promise<void> {
  await fs.rm(markerPath(), { force: true });
}

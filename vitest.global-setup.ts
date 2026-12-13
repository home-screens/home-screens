/**
 * One temp folder per test run, holding every test file's sandbox, removed
 * when the run ends.
 *
 * vitest.setup.ts makes a sandbox for each test file. Nothing in a worker can
 * be trusted to remove it: vitest ends its workers without running their exit
 * handlers, and removing it when the file's tests finish would pull the folder
 * out from under a write a test started and did not wait for. macOS empties
 * the temp folder only at startup, so weeks of runs once left enough
 * sandboxes behind that a restart spent twenty minutes deleting them. The
 * run's main process outlives every worker, so it does the removing.
 *
 * Removing a sandbox unlinks its symlinks and never follows them into the
 * repo.
 */
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';

const RUN_PREFIX = 'hs-vitest-run-';
export const SANDBOX_ROOT_ENV = 'HS_VITEST_SANDBOX_ROOT';

/** True for a root this very process made, so a second project reuses it. */
function isOwnRoot(root: string | undefined): root is string {
  return !!root && path.basename(root).startsWith(`${RUN_PREFIX}${process.pid}-`);
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process is there and belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * A run that was stopped part way (Ctrl-C, a timeout, a crash) never reaches
 * its teardown. Its folder names the process that made it, so the next run
 * removes the ones whose process is gone and leaves runs still going alone.
 */
function removeRootsOfEndedRuns(): void {
  let entries: string[];
  try {
    entries = readdirSync(os.tmpdir());
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(RUN_PREFIX)) continue;
    const pid = Number(entry.slice(RUN_PREFIX.length).split('-')[0]);
    if (!Number.isInteger(pid) || pid <= 0 || isRunning(pid)) continue;
    try {
      rmSync(path.join(os.tmpdir(), entry), { recursive: true, force: true });
    } catch { /* another run may be removing it too */ }
  }
}

export default function setup(): (() => void) | undefined {
  // Each project runs this file; the first one makes the root for all.
  if (isOwnRoot(process.env[SANDBOX_ROOT_ENV])) return undefined;

  removeRootsOfEndedRuns();
  const root = mkdtempSync(path.join(os.tmpdir(), `${RUN_PREFIX}${process.pid}-`));
  // Workers start after this and inherit the variable.
  process.env[SANDBOX_ROOT_ENV] = root;

  return () => {
    delete process.env[SANDBOX_ROOT_ENV];
    try {
      rmSync(root, { recursive: true, force: true });
    } catch { /* the next run removes it */ }
  };
}

import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

const REPO_ROOT = path.resolve(__dirname, '..', '..');

/**
 * Mirror the repo into a temp dir via symlinks, except `data/`, which starts
 * as a private directory seeded with the given files. All app data paths
 * resolve through process.cwd() (src/lib/json-store.ts), so a server started
 * with cwd=sandbox reads real source/build files through the symlinks while
 * every data write stays in the sandbox. Same technique as vitest.setup.ts.
 *
 * Keys may be nested paths (e.g. `plugins/foo/dist/bundle.js`): intermediate
 * directories are created automatically. A string value is written verbatim
 * (for non-JSON assets like plugin bundles); any other value is JSON-encoded.
 */
export function createSandbox(dataFiles: Record<string, unknown> = {}): string {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), 'hs-e2e-'));
  // A server that is stopped removes its own sandbox. This catches the ones
  // that are not: a worker that ends without stopping its server would leave
  // the folder until the next restart, and macOS empties the temp folder only
  // then. Removing a sandbox unlinks its symlinks and never follows them.
  process.once('exit', () => removeSandbox(sandbox));
  for (const entry of readdirSync(REPO_ROOT)) {
    if (entry === 'data' || entry === 'public') continue;
    symlinkSync(path.join(REPO_ROOT, entry), path.join(sandbox, entry));
  }
  mkdirSync(path.join(sandbox, 'data'));

  // `public/` gets the same protection as `data/`: user-uploaded media lives
  // in public/backgrounds, and a symlinked public/ would send E2E uploads,
  // folder deletes, and import downloads into the REAL library (2026-07-09
  // incident: a unit test's fs.rm through the vitest twin of this symlink
  // wiped public/backgrounds). Static assets stay readable via per-child
  // symlinks; `backgrounds` starts empty and sandbox-local, with only its
  // git-tracked children linked in.
  mkdirSync(path.join(sandbox, 'public'));
  for (const entry of readdirSync(path.join(REPO_ROOT, 'public'))) {
    if (entry === 'backgrounds') continue;
    symlinkSync(path.join(REPO_ROOT, 'public', entry), path.join(sandbox, 'public', entry));
  }
  mkdirSync(path.join(sandbox, 'public', 'backgrounds'));
  for (const entry of ['default.svg']) {
    try {
      symlinkSync(path.join(REPO_ROOT, 'public', 'backgrounds', entry), path.join(sandbox, 'public', 'backgrounds', entry));
    } catch { /* asset absent in this checkout */ }
  }

  for (const [name, value] of Object.entries(dataFiles)) {
    writeSandboxFile(sandbox, name, value);
  }
  return sandbox;
}

/** Remove a sandbox and everything written into it. Safe to call twice. */
export function removeSandbox(sandbox: string): void {
  try {
    rmSync(sandbox, { recursive: true, force: true });
  } catch { /* the next startup clears what is left */ }
}

/** Write a single data file into an existing sandbox, creating parent dirs. */
export function writeSandboxFile(sandbox: string, relPath: string, value: unknown): void {
  const full = path.join(sandbox, 'data', relPath);
  mkdirSync(path.dirname(full), { recursive: true });
  const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  writeFileSync(full, body);
}

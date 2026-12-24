/**
 * Global data-directory sandbox for the test suite.
 *
 * Every test file runs with its cwd moved into a fresh temp directory that
 * mirrors the repo via symlinks — except `data/`, which starts empty. Code
 * under test resolves paths with `process.cwd()` (see json-store.ts), so all
 * reads of source files, package.json, translations, etc. still work through
 * the symlinks, while every write aimed at `data/` lands in the sandbox.
 *
 * Why per-test cwd overrides aren't enough on their own: fire-and-forget
 * writes (the audit log queue in lib/audit.ts, readConfig's migrate-on-boot
 * persist in lib/config.ts) can execute after a test's afterEach has already
 * restored process.cwd, clobbering the real data/config.json and friends
 * with test fixtures. Chdir-ing the whole worker means late writes still
 * land in the sandbox. Tests that additionally override process.cwd with
 * their own tmpDir keep working unchanged on top of this.
 */
import { afterEach, vi } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, symlinkSync } from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

// getDataRoot() consults HOME_SCREENS_DIR ahead of process.cwd(), so a stray
// export in the developer's shell would send every store write to the real
// data/ while the cwd-based writers stayed in the sandbox. Chdir alone does
// not contain that, so drop the variable before anything resolves a path.
delete process.env.HOME_SCREENS_DIR;

// Derive the repo root from this file's location, NOT process.cwd() — when a
// worker process is reused across test files, cwd is already a sandbox.
const repoRoot = path.dirname(fileURLToPath(import.meta.url));

// Sandboxes go inside the run's own folder, which vitest.global-setup.ts
// makes and removes when the run ends. Nothing here removes a sandbox: the
// worker cannot be trusted to (see that file). Without the run's folder (a
// runner that skips global setup) they fall back to the temp folder itself.
const runRoot = process.env.HS_VITEST_SANDBOX_ROOT;
const sandboxParent = runRoot && existsSync(runRoot) ? runRoot : os.tmpdir();
const sandbox = mkdtempSync(path.join(sandboxParent, 'hs-vitest-'));
for (const entry of readdirSync(repoRoot)) {
  if (entry === 'data' || entry === 'public') continue;
  symlinkSync(path.join(repoRoot, entry), path.join(sandbox, entry));
}
mkdirSync(path.join(sandbox, 'data'));
sandboxPublicDir(repoRoot, sandbox);

/**
 * `public/` gets the same protection as `data/`: user-uploaded media lives in
 * public/backgrounds, so a symlinked public/ lets any test write to — or
 * delete — the REAL library (2026-07-09 incident: a test's beforeEach
 * fs.rm(public/backgrounds) followed the symlink and wiped it, mirroring the
 * 2026-07-07 config.json wipe that created this sandbox). Static assets stay
 * readable through per-child symlinks; `backgrounds` is a real, empty,
 * sandbox-local directory with only its git-tracked children linked in.
 */
function sandboxPublicDir(root: string, box: string): void {
  mkdirSync(path.join(box, 'public'));
  for (const entry of readdirSync(path.join(root, 'public'))) {
    if (entry === 'backgrounds') continue;
    symlinkSync(path.join(root, 'public', entry), path.join(box, 'public', entry));
  }
  mkdirSync(path.join(box, 'public', 'backgrounds'));
  for (const entry of ['default.svg']) {
    try {
      symlinkSync(path.join(root, 'public', 'backgrounds', entry), path.join(box, 'public', 'backgrounds', entry));
    } catch { /* asset absent in this checkout — tests that need it will say so */ }
  }
}

try {
  process.chdir(sandbox);
} catch {
  // chdir is unavailable in worker_threads (pool: 'threads'). Fall back to
  // patching process.cwd — weaker (a test restoring its own override could
  // expose the real cwd again), but still catches import-time path captures.
  process.cwd = () => sandbox;
}

/**
 * No test reaches the network through the address-checked fetch by accident.
 *
 * `addressCheckedFetch` (src/lib/pinned-fetch.ts) is undici's own fetch on
 * its own connections, so a test that stubs the global `fetch` would not
 * catch it: the request would go out for real, to whatever host the test
 * named. Here it hands back the global `fetch` instead, looked up at call
 * time, so the stub a test installs is the one that answers. The one test
 * that needs the real thing, against a server on this machine, asks for it
 * with `vi.unmock('@/lib/pinned-fetch')`.
 */
vi.mock('@/lib/pinned-fetch', () => ({
  addressCheckedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  __closePinnedFetchForTests: async () => {},
}));

// jsdom lays nothing out and leaves this one out altogether, where an element
// answers "no boxes". Text gets the same answer, so a component that measures
// its own words can be rendered in any test.
if (typeof Range !== 'undefined') Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

/**
 * No test leaves a React tree mounted, or React work queued, behind it.
 *
 * Testing Library unmounts by itself only when the runner's `afterEach` is a
 * global, and this suite imports its hooks. So a tree stayed mounted until
 * the next test in the file called `cleanup()`, and the last one in a file
 * stayed mounted for good: a mocked answer landing after it queued a render
 * on React's scheduler, the DOM was taken down first, and the render threw
 * "window is not defined", failing a run in which every test had passed.
 *
 * Unmounting is half of it. A commit made just before the test ended has
 * already queued its effects on the scheduler, and that task reads `window`
 * whether or not anything is left to do, so the scheduler gets one turn of
 * the event loop to run it while the DOM is still there.
 *
 * The wait ends on a timer, not on the turn itself, so the next test begins
 * where tests always did. Testing Library's `findBy*` waits on a zero timer
 * for React to render what arrived meanwhile, and React renders on the
 * loop's next "immediate" turn. A test begun from inside that turn has the
 * timer come round first on a slow machine, and reads the page from before
 * the render.
 *
 * Runs after a file's own `afterEach`, so a test that unmounts for itself
 * is left alone. Files with no DOM skip it. The timers are the ones from
 * before any test could swap in fake timers, or a test that leaves them on
 * would wait here for a turn that never comes.
 */
const realSetImmediate = setImmediate;
const realSetTimeout = setTimeout;
afterEach(async () => {
  if (typeof document === 'undefined') return;
  const { cleanup } = await import('@testing-library/react');
  cleanup();
  await new Promise<void>((resolve) => { realSetImmediate(() => { realSetTimeout(resolve, 0); }); });
});

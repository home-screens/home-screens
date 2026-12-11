import { spawn, type ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { createInterface } from 'readline';
import path from 'path';
import { readConfig, writeConfig } from './config';
import { getAppDir } from './app-dir';
import { withDataTransaction } from './data-transaction';
import { migrateUp, getLatestSchemaVersion } from './migrations';
import { settleLazyMigrations } from './lazy-migrations';
import { assertUpgradePathAllowed, parseReleaseMarkers, UpgradePathError, versionOfTag } from './update-policy';
import { fetchReleaseByTag, getPackageVersion, hasReleaseTarball, GITHUB_REPO, type GitHubRelease } from './version';
import { parseSetupSystemChanges, restartNeededFor } from './restart-needed';
import { parseLastLineObject } from './script-output';

/** Explicit APP_DIR — safe to use after the atomic swap when process.cwd() is stale.
 *  See app-dir.ts for how a non-default install path is found. */
const APP_DIR = getAppDir();

type UpgradeStep =
  | 'idle'
  | 'preflight'
  | 'backup'
  | 'download'
  | 'migrate-remote'
  | 'fetch'
  | 'stash'
  | 'checkout'
  | 'install'
  | 'build'
  | 'migrate'
  | 'deploy'
  | 'setup-system'
  | 'restart'
  | 'cleanup'
  | 'complete'
  | 'error';

interface UpgradeProgress {
  step: UpgradeStep;
  progress: number;
  message: string;
  error?: string;
  /** The preflight found no passwordless sudo; the editor asks for the device password and retries. */
  needsSudoPassword?: boolean;
  /** From setup-system on: the install changed something the wall only picks up after a restart. */
  restartNeeded?: boolean;
}

/** A preflight failure that carries what the editor needs to offer a fix. */
export class PreflightError extends Error {
  needsSudoPassword: boolean;
  constructor(message: string, needsSudoPassword: boolean) {
    super(message);
    this.name = 'PreflightError';
    this.needsSudoPassword = needsSudoPassword;
  }
}

/** Discriminated union for SSE events */
export type UpgradeEvent =
  | ({ type: 'progress' } & UpgradeProgress)
  | { type: 'output'; step: UpgradeStep; line: string };

type EventCallback = (event: UpgradeEvent) => void;

/** Return the last N non-empty lines of text */
function lastLines(text: string, n: number): string {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .slice(-n)
    .join('\n');
}

/**
 * Turn a failed spawn into something the person updating a display can act on.
 *
 * Node reports both "the working directory does not exist" and "bash is not
 * installed" as the same `spawn bash ENOENT`, and that string reached users
 * verbatim ("preflight failed: spawn bash ENOENT"). Which one it is can be
 * told apart here, and either way the answer is not a syscall name.
 */
export function describeSpawnFailure(err: NodeJS.ErrnoException, cwd: string, scriptPath: string): string {
  if (err.code !== 'ENOENT') return err.message;
  if (!existsSync(cwd) || !existsSync(scriptPath)) {
    return `Home Screens could not find its own files. It looked in ${cwd}. `
      + 'If Home Screens is installed somewhere else, start it with HOME_SCREENS_DIR set to that folder, '
      + 'or re-run the installer.';
  }
  return 'This device has no bash shell, which Home Screens needs to install an update.';
}

/**
 * Spawn upgrade.sh with the given action and stream stdout/stderr
 * line-by-line via the onLine callback.
 */
function runUpgradeScript(
  action: string,
  args: string[] = [],
  onLine?: (line: string) => void,
  options?: { cwd?: string },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const cwd = options?.cwd ?? APP_DIR;
    const scriptPath = path.join(cwd, 'scripts', 'upgrade.sh');
    const child = spawn('bash', [scriptPath, action, ...args], { cwd });
    currentUpgrade.childProcess = child;

    let stdout = '';
    let stderr = '';
    let settled = false;

    const settle = () => {
      settled = true;
      currentUpgrade.childProcess = null;
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settle();
        rl.close();
        child.kill();
        reject(new Error(`${action} timed out after 10 minutes`));
      }
    }, 600000);

    // Stream stdout line by line
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      stdout += line + '\n';
      onLine?.(line);
    });

    // Stream stderr line by line
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      for (const line of text.split('\n')) {
        if (line.trim()) onLine?.(line);
      }
    });

    child.on('error', (err) => {
      if (!settled) {
        settle();
        clearTimeout(timer);
        reject(new Error(`${action} failed: ${describeSpawnFailure(err, cwd, scriptPath)}`));
      }
    });

    child.on('close', (code, signal) => {
      rl.close();
      if (!settled) {
        settle();
        clearTimeout(timer);
        if (signal) {
          // Process was killed by a signal (e.g. OOM killer sends SIGKILL)
          reject(
            new Error(
              `${action} was killed by ${signal}${signal === 'SIGKILL' ? ' (possible out-of-memory)' : ''}`,
            ),
          );
        } else if (code !== 0) {
          // A script that gave its own `{"ok":false,"error":...}` answer
          // already said what went wrong in words meant for the person
          // updating; the raw JSON line used to reach them instead. Otherwise
          // the bash script uses `2>&1` so stderr is often empty; the real
          // error text ends up on stdout. Include stdout tail for context.
          const answer = parseLastLineObject(stdout, {});
          const detail = stderr || lastLines(stdout, 10) || `exit code ${code}`;
          reject(new Error(typeof answer.error === 'string' ? answer.error : `${action} failed: ${detail}`));
        } else {
          resolve(stdout.trim());
        }
      }
    });
  });
}

function parseResult(output: string): Record<string, unknown> {
  return parseLastLineObject(output, { ok: false, error: `Unexpected output: ${output}` });
}

interface UpgradeState {
  running: boolean;
  cancelled: boolean;
  childProcess: ChildProcess | null;
  progress: UpgradeProgress;
  listeners: Set<EventCallback>;
  /** True once the deploy step is active — cancel must be blocked */
  deploying: boolean;
  /** The running install's setup-system changed something only a restart picks up. */
  restartNeeded: boolean;
}

// Only one upgrade can run at a time, and that has to hold across the whole
// process. The automatic update scheduler starts from the boot hook, which
// can load its own copy of this module apart from the one the API routes
// use; with the state held per copy, a nightly install would be invisible
// to the Update button and to the progress stream, and both could run.
const upgradeStateKey = Symbol.for('home-screens.upgrade-state.v1');
const upgradeGlobals = globalThis as typeof globalThis & { [upgradeStateKey]?: UpgradeState };
const currentUpgrade: UpgradeState = upgradeGlobals[upgradeStateKey] ??= {
  running: false,
  cancelled: false,
  childProcess: null,
  progress: { step: 'idle', progress: 0, message: 'Idle' },
  listeners: new Set(),
  deploying: false,
  restartNeeded: false,
};

export function isUpgradeRunning(): boolean {
  return currentUpgrade.running;
}

/** Returns true if the deploy step is active and cancel should be blocked */
export function isDeploying(): boolean {
  return currentUpgrade.deploying;
}

export function subscribeToEvents(cb: EventCallback): () => void {
  currentUpgrade.listeners.add(cb);
  // Send current state immediately
  cb({ type: 'progress', ...currentUpgrade.progress });
  return () => {
    currentUpgrade.listeners.delete(cb);
  };
}

function emit(update: UpgradeProgress) {
  // Once setup-system has found that the install owes a restart, every event
  // after it says so, not only the finished one: the editor's connection
  // usually drops while the service restarts, and the last event it heard is
  // all it has to go on.
  const progress: UpgradeProgress = currentUpgrade.restartNeeded && update.step !== 'error'
    ? { ...update, restartNeeded: true }
    : update;
  currentUpgrade.progress = progress;
  for (const cb of currentUpgrade.listeners) {
    try {
      cb({ type: 'progress', ...progress });
    } catch {
      // ignore listener errors
    }
  }
}

function emitOutput(step: UpgradeStep, line: string) {
  for (const cb of currentUpgrade.listeners) {
    try {
      cb({ type: 'output', step, line });
    } catch {
      // ignore listener errors
    }
  }
}

/** Helper: create an onLine callback that emits output for a given step */
function streamTo(step: UpgradeStep) {
  return (line: string) => emitOutput(step, line);
}

interface PipelineStep {
  step: UpgradeStep;
  progress: number;
  message: string;
  run: () => Promise<void>;
}

/** Run an array of pipeline steps sequentially, emitting progress for each */
async function runPipeline(steps: PipelineStep[]): Promise<void> {
  for (const { step, progress, message, run } of steps) {
    emit({ step, progress, message });
    await run();
  }
}

// ─── Step Factories ───

/**
 * Refuse a target the update check would not have offered: one that
 * declares a floor this device has not reached, or a step back whose
 * declared schema cannot read the saved settings. The version history list
 * and the API accept any tag, so the check has to live here as well as in
 * the picker. A release that cannot be fetched, or declares nothing, is
 * let through; the download step reports a missing release on its own.
 */
function pathGuardStep(progress: number, targetTag: string): PipelineStep {
  return {
    step: 'preflight',
    progress,
    message: 'Checking this version can be installed...',
    run: async () => {
      // A missing release (null) declares nothing and is let through: the git
      // path installs tags that never had a release. An unreachable GitHub is
      // different. The tarball check has already fallen back to git by then,
      // and git fetch can still succeed, so a target with an unmet floor
      // would install unchecked. Stop instead.
      let release: GitHubRelease | null;
      try {
        release = await fetchReleaseByTag(targetTag);
      } catch {
        throw new UpgradePathError(
          `Could not check whether ${targetTag} can be installed because the release information could not be fetched. Try again in a few minutes.`,
        );
      }
      if (!release) return;
      const markers = parseReleaseMarkers(release.body);
      const current = await getPackageVersion();
      const localSchema = await readConfig().then((config) => config.version ?? null, () => null);
      assertUpgradePathAllowed(current, localSchema, {
        version: versionOfTag(targetTag),
        requires: markers.requires,
        ...(markers.schema !== null ? { schema: markers.schema } : {}),
      });
    },
  };
}

function preflightStep(
  progress: number,
  onResult?: (result: Record<string, unknown>) => void,
): PipelineStep {
  return {
    step: 'preflight',
    progress,
    message: 'Running pre-flight checks...',
    run: async () => {
      const preflightOut = await runUpgradeScript('preflight', [], streamTo('preflight'));
      const preflight = parseResult(preflightOut);
      if (!preflight.ok) {
        throw new PreflightError(preflight.error as string, preflight.needsSudoPassword === true);
      }
      if (preflight.warning) {
        emitOutput('preflight', `Warning: ${preflight.warning}`);
      }
      onResult?.(preflight);
    },
  };
}

/**
 * Snapshot config before touching anything, while the coordinator excludes
 * concurrent edits and recovers pending transactions. Do not trigger a fresh
 * family migration before preserving this pre-upgrade snapshot. The target tag rides along so
 * the script can also pin a copy when a release build is about to be
 * replaced by a prerelease one: nightlies carry unreleased migrations, and
 * the rotating backups age out inside a week of daily installs.
 */
function backupStep(progress: number, targetTag: string): PipelineStep {
  return {
    step: 'backup',
    progress,
    message: 'Backing up configuration...',
    run: async () => {
      const backupOut = await withDataTransaction(() => runUpgradeScript('backup', [targetTag], streamTo('backup')));
      const backup = parseResult(backupOut);
      if (!backup.ok) {
        throw new Error(`Backup failed: ${backup.error}`);
      }
    },
  };
}

/**
 * Bring every file the host owns up to this release's shape before the new
 * tree takes over. This runs in the old tree, so it is the last chance for
 * this release's migrations to run at all: a release declared as a floor
 * (see update-policy.ts) promises that a device passing through it leaves
 * with migrated data, and a later release may drop the code that did it.
 * The lazy migrations the host runs on first use are settled here through
 * the list in lazy-migrations.ts; a new one joins that list, or that promise
 * stops being true.
 */
function migrateStep(progress: number): PipelineStep {
  return {
    step: 'migrate',
    progress,
    message: 'Migrating configuration...',
    run: () => withDataTransaction(async () => {
      const config = await readConfig();
      const targetSchemaVersion = getLatestSchemaVersion();
      if ((config.version ?? 0) < targetSchemaVersion) {
        const { config: migrated, migrationsRun } = migrateUp(config, targetSchemaVersion);
        await writeConfig(migrated);
        emitOutput('migrate', `Ran ${migrationsRun.length} migration(s): ${migrationsRun.join(', ')}`);
      } else {
        emitOutput('migrate', 'Schema is up to date, no migration needed');
      }
      // Each of these otherwise waits for the first read of its own file,
      // which a device updated twice in a row may never make.
      await settleLazyMigrations((line) => emitOutput('migrate', line));
    }),
  };
}

function setupSystemStep(progress: number): PipelineStep {
  return {
    step: 'setup-system',
    progress,
    message: 'Applying system configuration...',
    run: async () => {
      // After the atomic swap, process.cwd() points to the rollback tree.
      // Use the explicit APP_DIR constant to run setup-system on the new code.
      const output = await runUpgradeScript('setup-system', [], streamTo('setup-system'), { cwd: APP_DIR });
      // Some of what it changed is only read when the kiosk session starts,
      // so the running wall keeps the old version until the device restarts.
      // setup-system itself records that for the System page and the phone
      // (restart-needed-state.ts); this only tells the update window.
      const reasons = restartNeededFor(parseSetupSystemChanges(output));
      if (reasons.length > 0) {
        currentUpgrade.restartNeeded = true;
        emitOutput('setup-system', `A restart is needed to finish (${reasons.join(', ')})`);
      }
    },
  };
}

/**
 * `scheduled`: the install was started by the automatic update, with nobody
 * at the System page. When setup-system then left something only a fresh
 * kiosk session picks up (a replaced Chromium or labwc, a new launcher),
 * the restart script's detached job ends the kiosk session once the new
 * release answers, so the wall comes back on the new programs by itself and
 * the "restart to finish" note goes with it. The device is never restarted.
 * A manual install leaves the note and its Restart now button instead.
 */
function restartStep(progress: number, scheduled = false): PipelineStep {
  return {
    step: 'restart',
    progress,
    message: 'Restarting service...',
    run: async () => {
      const args = scheduled && currentUpgrade.restartNeeded ? ['--restart-kiosk'] : [];
      if (args.length > 0) emitOutput('restart', 'The kiosk session restarts once the new version is up');
      const restartOut = await runUpgradeScript('restart', args, streamTo('restart'), { cwd: APP_DIR });
      const restart = parseResult(restartOut);
      if (restart.method === 'systemctl') {
        emit({ step: 'restart', progress: 95, message: 'Server will restart momentarily...' });
        emitOutput('restart', 'Server restart scheduled, the client will reconnect automatically');
      }
    },
  };
}

function completeStep(message: string): PipelineStep {
  return {
    step: 'complete',
    progress: 100,
    message,
    run: async () => {},
  };
}

// ─── Legacy git step factories (for pre-tarball releases) ───

function installStep(progress: number, message = 'Installing dependencies...'): PipelineStep {
  return {
    step: 'install',
    progress,
    message,
    run: async () => {
      await runUpgradeScript('install', [], streamTo('install'));
    },
  };
}

function buildStep(progress: number, message = 'Building application...'): PipelineStep {
  return {
    step: 'build',
    progress,
    message,
    run: async () => {
      await runUpgradeScript('build', [], streamTo('build'));
    },
  };
}

// ─── Pipeline Guard ───

interface GuardedPipelineOptions {
  steps: PipelineStep[];
  onError?: () => Promise<void>;
}

async function runGuardedPipeline({ steps, onError }: GuardedPipelineOptions): Promise<void> {
  if (currentUpgrade.running) {
    throw new Error('An upgrade is already in progress');
  }
  currentUpgrade.running = true;
  currentUpgrade.cancelled = false;
  currentUpgrade.deploying = false;
  currentUpgrade.restartNeeded = false;

  try {
    await runPipeline(steps);
  } catch (error) {
    // Skip emitting if cancelUpgrade() already emitted the error
    if (!currentUpgrade.cancelled) {
      const message = error instanceof Error ? error.message : String(error);
      const needsSudoPassword = error instanceof PreflightError && error.needsSudoPassword;
      emit({ step: 'error', progress: 0, message, error: message, ...(needsSudoPassword ? { needsSudoPassword } : {}) });
    }

    if (onError) {
      await onError();
    }

    throw error;
  } finally {
    currentUpgrade.running = false;
    currentUpgrade.cancelled = false;
    currentUpgrade.deploying = false;
  }
}

/** Cancel a running upgrade — kills the child process and resets state */
export function cancelUpgrade(): boolean {
  if (!currentUpgrade.running) return false;

  // Block cancel during the atomic deploy swap
  if (currentUpgrade.deploying) return false;

  const child = currentUpgrade.childProcess;
  if (child && !child.killed) {
    child.kill('SIGTERM');
  }

  currentUpgrade.cancelled = true;
  currentUpgrade.childProcess = null;

  emit({
    step: 'error',
    progress: 0,
    message: 'Upgrade cancelled by user',
    error: 'Upgrade cancelled by user',
  });

  // Don't set running = false here — let the pipeline's finally block
  // be the sole owner of that flag to prevent a race where a new upgrade
  // starts while the old pipeline's onError cleanup is still running.

  return true;
}

// ─── Public Pipeline Functions ───

export interface RunUpgradeOptions {
  /** Started by the automatic update rather than a person; see restartStep. */
  scheduled?: boolean;
}

export async function runUpgrade(targetTag: string, options: RunUpgradeOptions = {}): Promise<void> {
  // Determine whether a pre-built tarball is available for this tag
  const useTarball = await hasReleaseTarball(targetTag);

  if (useTarball) {
    await runTarballUpgrade(targetTag, options.scheduled === true);
  } else {
    // For tarball-based installs (no .git), falling through to the git
    // pipeline would produce confusing errors. Surface a clear message.
    const { promises: fsPromises } = await import('fs');
    const isGit = await fsPromises.access(path.join(APP_DIR, '.git')).then(() => true, () => false);
    if (!isGit) {
      throw new Error(
        'No release tarball found for this version and no git repository is available. ' +
        'Check network connectivity or try a different version.',
      );
    }
    await runGitUpgrade(targetTag);
  }
}

/**
 * Recover from an interrupted deploy. Two scenarios:
 *   1. APP_DIR is missing but rollback exists → atomic swap was interrupted,
 *      restore APP_DIR from rollback.
 *   2. APP_DIR is fine but a stale .staging dir exists → a previous deploy
 *      was interrupted before the swap. The staging dir may contain
 *      stranded user data (data/, public/backgrounds/) from the data-move
 *      phase. Move that data back to APP_DIR if missing, then remove staging.
 */
async function recoverFromInterruptedDeploy(): Promise<void> {
  const { promises: fsPromises } = await import('fs');
  const rollbackDir = `${APP_DIR}.rollback`;
  const stagingDir = `${APP_DIR}.staging`;

  // Scenario 1: missing APP_DIR — restore from rollback
  try {
    await fsPromises.access(APP_DIR);
  } catch {
    try {
      await fsPromises.rename(rollbackDir, APP_DIR);
    } catch {
      // No rollback either — nothing to recover
    }
  }

  // Scenario 2: stale staging dir — reconcile any stranded user data
  try {
    await fsPromises.access(stagingDir);
    // staging dir exists; check for stranded data and restore it if APP_DIR
    // is missing the corresponding directories
    for (const rel of ['data', 'public/backgrounds']) {
      const src = `${stagingDir}/${rel}`;
      const dst = `${APP_DIR}/${rel}`;
      try {
        await fsPromises.access(src);
      } catch {
        continue; // staging doesn't have this subdir
      }
      try {
        await fsPromises.access(dst);
        // dst already exists — staging copy is stale, leave it for cleanup
      } catch {
        // dst missing — restore from staging
        try {
          await fsPromises.mkdir(path.dirname(dst), { recursive: true });
          await fsPromises.rename(src, dst);
        } catch {
          // best-effort recovery
        }
      }
    }
    // Remove the (now reconciled) staging directory
    await fsPromises.rm(stagingDir, { recursive: true, force: true });
  } catch {
    // No staging dir — nothing to reconcile
  }
}

/** Tarball-based upgrade: download → migrate → deploy → setup-system → restart */
async function runTarballUpgrade(targetTag: string, scheduled = false): Promise<void> {
  // Recover from a previously interrupted deploy before starting
  await recoverFromInterruptedDeploy();

  const steps: PipelineStep[] = [
    pathGuardStep(2, targetTag),
    preflightStep(5),
    backupStep(10, targetTag),
    {
      step: 'download',
      progress: 20,
      message: 'Downloading update...',
      run: async () => {
        const downloadOut = await runUpgradeScript('download', [targetTag, GITHUB_REPO], streamTo('download'));
        const download = parseResult(downloadOut);
        if (!download.ok) {
          throw new Error(download.error as string);
        }
        emitOutput('download', `Downloaded and extracted ${targetTag}`);
      },
    },
    // Migrate runs BEFORE deploy — process.cwd() is still valid at this point.
    // After the atomic swap, process.cwd() would resolve to the rollback tree.
    migrateStep(50),
    {
      step: 'deploy',
      progress: 60,
      message: 'Installing update...',
      run: async () => {
        // Native/runtime provisioning may take minutes; finish it before
        // excluding normal config and household reads during the short swap.
        const prepared = parseResult(await runUpgradeScript('prepare-deploy', [], streamTo('deploy')));
        if (!prepared.ok) throw new Error(prepared.error as string);
        currentUpgrade.deploying = true;
        try {
          await withDataTransaction(async () => {
            const deploy = parseResult(await runUpgradeScript('deploy', ['--runtime-ready'], streamTo('deploy')));
            if (!deploy.ok) throw new Error(deploy.error as string);
            // getcwd follows the renamed inode. Rejoin the current release
            // before releasing readers that still use relative paths.
            process.chdir(APP_DIR);
          });
        } finally {
          currentUpgrade.deploying = false;
        }
        emitOutput('deploy', 'Atomic swap complete');
      },
    },
    setupSystemStep(75),
    // NOTE: cleanup-rollback is intentionally NOT a separate pipeline step.
    // It would run BEFORE the new release proves it can boot, leaving
    // nothing to recover from if startup fails. Instead, the `restart`
    // action below schedules a detached background job that polls the new
    // server's health and only then removes the rollback directory.
    restartStep(92, scheduled),
    completeStep(`Upgrade to ${targetTag} complete!`),
  ];

  await runGuardedPipeline({
    steps,
    onError: async () => {
      // Clean up staging directory on failure to prevent stranded user data
      try {
        const { promises: fs } = await import('fs');
        await fs.rm(`${APP_DIR}.staging`, { recursive: true, force: true });
      } catch {
        // Staging dir may not exist or already cleaned up
      }
    },
  });
}

/** Legacy git-based upgrade: fetch → checkout → install → build → migrate → restart */
async function runGitUpgrade(targetTag: string): Promise<void> {
  let stashed = false;
  let isDirty = false;

  const steps: PipelineStep[] = [
    pathGuardStep(2, targetTag),
    preflightStep(5, (result) => {
      isDirty = result.dirty as boolean;
    }),
    backupStep(10, targetTag),
    {
      step: 'migrate-remote',
      progress: 15,
      message: 'Checking repository remote...',
      run: async () => {
        await runUpgradeScript('migrate-remote', [], streamTo('migrate-remote'));
      },
    },
    {
      step: 'fetch',
      progress: 20,
      message: 'Fetching latest code...',
      run: async () => {
        await runUpgradeScript('fetch', [], streamTo('fetch'));
      },
    },
    {
      step: 'stash',
      progress: 25,
      message: 'Stashing local changes...',
      run: async () => {
        if (!isDirty) return;
        const stashOut = await runUpgradeScript('stash', [], streamTo('stash'));
        const stashResult = parseResult(stashOut);
        stashed = (stashResult.stashed as boolean) ?? false;
      },
    },
    {
      step: 'checkout',
      progress: 30,
      message: `Checking out ${targetTag}...`,
      run: async () => {
        const checkoutOut = await runUpgradeScript('checkout', [targetTag], streamTo('checkout'));
        const checkout = parseResult(checkoutOut);
        if (!checkout.ok) {
          throw new Error(`Checkout failed: ${checkout.error}`);
        }
      },
    },
    installStep(40),
    buildStep(55, 'Building application (this may take a few minutes)...'),
    migrateStep(80),
    {
      step: 'cleanup',
      progress: 85,
      message: 'Restoring local changes...',
      run: async () => {
        if (!stashed) return;
        await runUpgradeScript('stash-pop', [], streamTo('cleanup'));
      },
    },
    setupSystemStep(88),
    restartStep(92),
    completeStep(`Upgrade to ${targetTag} complete!`),
  ];

  await runGuardedPipeline({
    steps,
    onError: async () => {
      if (stashed) {
        try {
          await runUpgradeScript('stash-pop');
        } catch (stashErr) {
          const stashMsg = stashErr instanceof Error ? stashErr.message : String(stashErr);
          emitOutput(
            currentUpgrade.progress.step,
            `Warning: failed to restore stashed changes: ${stashMsg}`,
          );
          emitOutput(
            currentUpgrade.progress.step,
            'Your local changes are saved in git stash. Run "git stash pop" manually to recover them.',
          );
        }
      }
    },
  });
}

export async function runRollback(targetTag: string): Promise<void> {
  const useTarball = await hasReleaseTarball(targetTag);

  if (useTarball) {
    // Tarball-based rollback — same as upgrade, just a different tag
    await runTarballUpgrade(targetTag);
    return;
  }

  // Legacy git-based rollback
  const steps: PipelineStep[] = [
    pathGuardStep(2, targetTag),
    {
      step: 'backup',
      progress: 10,
      message: 'Backing up current configuration...',
      run: async () => {
        await withDataTransaction(() => runUpgradeScript('backup', [targetTag], streamTo('backup')));
      },
    },
    {
      step: 'checkout',
      progress: 30,
      message: `Rolling back to ${targetTag}...`,
      run: async () => {
        await runUpgradeScript('rollback', [targetTag], streamTo('checkout'));
      },
    },
    installStep(45),
    buildStep(60),
    setupSystemStep(78),
    restartStep(85),
    completeStep(`Rolled back to ${targetTag} successfully!`),
  ];

  await runGuardedPipeline({ steps });
}

/**
 * Updating the Raspberry Pi's own software from Settings. The work is in
 * `scripts/system-update.sh`, which runs apart from the hub; this starts it,
 * looks for updates, and answers the page.
 */
import { execFile } from 'child_process';
import { getAppDir, appScriptPath } from './app-dir';
import { saveCopyBeforeUpdate } from './auto-backup-run';
import { readAutoBackupState } from './auto-backup-state';
import { readConfigCached } from './config-cache';
import { logger } from './logger';
import { parseLastLineObject } from './script-output';
import { ensureSudo } from './sudo-grant';
import {
  checkDue, currentCheck, isRunActive,
  type SystemPackageUpdate, type SystemUpdateAnswer,
} from './system-update-rules';
import {
  canUpdateSystem, isSystemUpdateActive, keepCurrentCheck, readRecord, readSystemUpdateCheck, readSystemUpdateRun, shared, unitActive,
  writeSystemUpdateCheck,
} from './system-update-state';
import { wallClockParts } from './timezone';
import { isUpgradeRunning } from './upgrade';

const log = logger('system-update');

/** Lists (3 min), the two dry runs (2 min each) and waiting a minute for another apt. */
const CHECK_TIMEOUT_MS = 9 * 60_000;

function runScript(action: string, timeout = 30_000): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    execFile('bash', [appScriptPath('system-update.sh'), action], { cwd: getAppDir(), timeout, maxBuffer: 4 * 1024 * 1024 },
      (_err, stdout) => resolve(parseLastLineObject(stdout, { ok: false, reason: 'failed' })));
  });
}

/** Bit 0 is "short of power now", bit 16 "has been since the Pi started". */
function hasLowPower(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('vcgencmd', ['get_throttled'], { timeout: 2_000 }, (err, stdout) => {
      const bits = err ? NaN : parseInt(stdout.split('=')[1] ?? '', 16);
      resolve(Number.isFinite(bits) && (bits & 0x10001) !== 0);
    });
  });
}

/** The later of the two places a backup can go that is not this Pi. */
async function lastBackupElsewhere(): Promise<string | null> {
  const state = await readAutoBackupState().catch(() => null);
  const times = [state?.offsite.lastOkAt, state?.away.lastOkAt, state?.lastPulledAt].filter((at): at is string => !!at);
  return times.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}

export async function describeSystemUpdate(): Promise<SystemUpdateAnswer> {
  if (!canUpdateSystem()) {
    return { supported: false, copying: false, run: null, check: null, lowPower: false, lastBackupElsewhere: null };
  }
  const [run, check, lowPower, elsewhere] = await Promise.all([
    readSystemUpdateRun(), readSystemUpdateCheck(), hasLowPower(), lastBackupElsewhere(),
  ]);
  return { supported: true, copying: shared.copying, run, check: currentCheck(check, run), lowPower, lastBackupElsewhere: elsewhere };
}

function packagesFrom(value: unknown): SystemPackageUpdate[] {
  return Array.isArray(value)
    ? value.filter((p): p is SystemPackageUpdate => typeof p?.name === 'string' && typeof p.from === 'string' && typeof p.to === 'string')
    : [];
}

/** Look for updates now. One look at a time; a second caller waits for the first. False when it could not. */
export function checkForSystemUpdates(): Promise<boolean> {
  return shared.checking ??= (async () => {
    try {
      const answer = await runScript('check', CHECK_TIMEOUT_MS);
      const now = new Date().toISOString();
      if (answer.ok !== true) {
        log.warn(`Could not look for Raspberry Pi updates (${String(answer.reason)})`);
        const before = await readSystemUpdateCheck();
        await writeSystemUpdateCheck({ checkedAt: null, count: 0, bytes: 0, packages: [], ...before, failedAt: now, failedReason: String(answer.reason ?? '') });
        return false;
      }
      await writeSystemUpdateCheck({
        checkedAt: now,
        count: Number(answer.count) || 0,
        bytes: Number(answer.bytes) || 0,
        packages: packagesFrom(answer.packages),
        failedAt: null,
      });
      return true;
    } finally {
      shared.checking = null;
    }
  })();
}

export type StartOutcome = 'started' | 'running' | 'app-update' | 'no-copy' | 'failed';

const HANDOVER_LIMIT_MS = 30_000;
const HANDOVER_POLL_MS = 200;

/**
 * Wait for the script's first word. It answers "started" a moment before it
 * has written anything, and until then the record is the last update's: the
 * page would take that for the answer, and a restart would be let through.
 */
async function waitForFirstWord(before: string | undefined): Promise<void> {
  const giveUpAt = Date.now() + HANDOVER_LIMIT_MS;
  while (Date.now() < giveUpAt) {
    const wasActive = await unitActive();
    if ((await readRecord())?.startedAt !== before) return;
    if (!wasActive) return;
    await new Promise((resolve) => setTimeout(resolve, HANDOVER_POLL_MS));
  }
}

/**
 * Save a copy of the household's data, then hand over to the script. Answers
 * once the script has it. The page promises the copy, so when it could not be
 * saved the person is asked first, and a yes comes back as `withoutCopy`.
 */
export async function startSystemUpdate({ withoutCopy = false }: { withoutCopy?: boolean } = {}): Promise<StartOutcome> {
  if (shared.copying) return 'running';
  // Said before the other updater is looked at, and it does the same the
  // other way round, so the two can never both find the way clear.
  shared.copying = true;
  try {
    if (isUpgradeRunning()) return 'app-update';
    if (isRunActive(await readSystemUpdateRun())) return 'running';
    await shared.checking;
    if (!withoutCopy && await saveCopyBeforeUpdate() !== 'saved') return 'no-copy';
    await keepCurrentCheck();
    const before = (await readRecord())?.startedAt;
    const answer = await runScript('start');
    if (answer.ok === true) {
      await waitForFirstWord(before);
      log.info('Raspberry Pi update started');
      return 'started';
    }
    log.warn(`Raspberry Pi update did not start (${String(answer.reason)})`);
    return answer.reason === 'running' || answer.reason === 'app-update' ? answer.reason : 'failed';
  } finally {
    shared.copying = false;
  }
}

/** False once installing has begun: it cannot be stopped then. */
export async function stopSystemUpdate(): Promise<boolean> {
  return (await runScript('stop')).ok === true;
}

const TICK_MS = 60 * 60_000;
let timer: ReturnType<typeof setInterval> | null = null;

async function checkTick(now: Date = new Date()): Promise<void> {
  try {
    const { settings } = await readConfigCached();
    const hour = Math.floor(wallClockParts(now, settings?.timezone).minuteOfDay / 60);
    const [check, run] = await Promise.all([readSystemUpdateCheck(), readSystemUpdateRun()]);
    if (!checkDue(currentCheck(check, run), now.getTime(), hour)) return;
    if (isUpgradeRunning() || await isSystemUpdateActive()) return;
    // Nobody is there to type a password, so a Pi that needs one waits.
    if (!(await ensureSudo()).ok) return;
    await checkForSystemUpdates();
  } catch (err) {
    log.warn('Could not look for Raspberry Pi updates:', err);
  }
}

/** Called once from the boot hook. */
export function startSystemUpdateChecks(): void {
  if (timer || process.env.NODE_ENV !== 'production' || process.env.HS_DISABLE_AUTO_UPDATE === '1' || !canUpdateSystem()) return;
  timer = setInterval(() => { void checkTick(); }, TICK_MS);
  timer.unref?.();
}

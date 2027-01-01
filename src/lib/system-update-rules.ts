/**
 * What a Raspberry Pi update is doing, and what each way it can end means.
 * Pure, and safe in the browser: the page and the hub read one set of rules.
 *
 * `scripts/system-update.sh` writes the record as it goes, because the hub
 * and the Pi both restart partway through. Nobody is left to write the end of
 * an update the power cut short, so that is worked out here from what the
 * record says and how the Pi is now.
 */

export type SystemUpdateStage = 'prepare' | 'repair' | 'download' | 'install' | 'restart' | 'verify' | 'finished';
export type SystemUpdateResult = '' | 'ok' | 'went-back' | 'failed';

const STAGES: readonly string[] = ['prepare', 'repair', 'download', 'install', 'restart', 'verify', 'finished'];
const RESULTS: readonly string[] = ['', 'ok', 'went-back', 'failed'];

/** `data/system-update.json`, as the script writes it. */
export interface SystemUpdateRun {
  stage: SystemUpdateStage;
  startedAt: string;
  stageAt: string;
  updatedAt: string;
  finishedAt: string;
  /** The start of the Pi the update began in. */
  bootId: string;
  result: SystemUpdateResult;
  reason: string;
  /** Updates a person was told about: installed programs with a newer version. */
  count: number;
  /** Those and the new ones that come with them, which is what installing counts through. */
  total: number;
  done: number;
  percent: number;
  bytes: number;
  needKb: number;
  freeKb: number;
  /** Installing had begun, so something on the Pi has changed. */
  touched: boolean;
  /** This one was to finish an update that had been interrupted. */
  again: boolean;
}

export interface SystemPackageUpdate {
  name: string;
  /** Empty for a program that comes new with the others. */
  from: string;
  to: string;
}

/** `data/system-update-check.json`: the last look for updates. */
export interface SystemUpdateCheck {
  /** When the Pi last found out. */
  checkedAt: string | null;
  count: number;
  bytes: number;
  packages: SystemPackageUpdate[];
  /** The latest look failed, and when. Null once one works. */
  failedAt: string | null;
  /** Why it failed: "offline", "busy" or "source", where the script could tell. */
  failedReason?: string;
}

export interface SystemUpdateAnswer {
  /** Whether this hub can update the computer it runs on. */
  supported: boolean;
  /** A copy of the household's data is being saved, before the script starts. */
  copying: boolean;
  run: SystemUpdateRun | null;
  check: SystemUpdateCheck | null;
  /** The Pi has been short of power since it started. */
  lowPower: boolean;
  /** The last backup that left this Pi, or null when none has. */
  lastBackupElsewhere: string | null;
}

export function parseSystemUpdateRun(raw: unknown): SystemUpdateRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.stage !== 'string' || !STAGES.includes(r.stage)) return null;
  const text = (key: string) => (typeof r[key] === 'string' ? r[key] as string : '');
  const number = (key: string) => (typeof r[key] === 'number' && Number.isFinite(r[key]) ? r[key] as number : 0);
  const result = text('result');
  return {
    stage: r.stage as SystemUpdateStage,
    startedAt: text('startedAt'),
    stageAt: text('stageAt'),
    updatedAt: text('updatedAt'),
    finishedAt: text('finishedAt'),
    bootId: text('bootId'),
    result: RESULTS.includes(result) ? result as SystemUpdateResult : 'failed',
    reason: text('reason'),
    count: number('count'),
    total: number('total'),
    done: number('done'),
    percent: number('percent'),
    bytes: number('bytes'),
    needKb: number('needKb'),
    freeKb: number('freeKb'),
    touched: r.touched === true,
    again: r.again === true,
  };
}

/** How long a record may stand still while its unit starts, or while the Pi is on its way down. */
const HANDOVER_MS = 3 * 60_000;
/** The check after the restart takes five minutes at most, and a second restart comes after it. */
const SETTLE_MS = 15 * 60_000;

/**
 * The record as it really stands. One that says "installing" when nothing is
 * installing was cut short, by the power or by hand.
 */
export function settleRun(
  run: SystemUpdateRun,
  live: { bootId: string; unitActive: boolean; now: number },
): SystemUpdateRun {
  if (run.stage === 'finished') return run;
  const sameStart = live.bootId !== '' && run.bootId === live.bootId;
  const still = live.now - Date.parse(run.updatedAt);
  const cutShort = (): SystemUpdateRun => ({
    ...run,
    stage: 'finished',
    result: 'failed',
    reason: run.touched ? 'interrupted' : 'cut-off',
    finishedAt: run.updatedAt,
  });
  // The Pi has no clock of its own, so the time can jump back at a start.
  const standing = (limit: number) => !Number.isFinite(still) || still > limit;
  if (run.stage === 'restart' || run.stage === 'verify') {
    if (sameStart && live.unitActive) return run;
    return standing(sameStart && run.stage === 'restart' ? HANDOVER_MS : SETTLE_MS) ? cutShort() : run;
  }
  if (!sameStart) return cutShort();
  return live.unitActive || !standing(HANDOVER_MS / 6) ? run : cutShort();
}

/** Nothing else may update, restart or go back a version while this is true. */
export function isRunActive(run: SystemUpdateRun | null): boolean {
  return run !== null && run.stage !== 'finished';
}

/** The wall on this Pi says so from the moment installing begins until the restart. */
export function wallShouldSayUpdating(run: SystemUpdateRun | null): boolean {
  return run !== null && (run.stage === 'repair' || run.stage === 'install' || run.stage === 'restart');
}

/** What the page says about an update that is over. Null when there is nothing to say. */
export type SystemUpdateOutcome =
  | 'updated'
  | 'went-back'
  /** The same, the first time with this kernel: a plug pulled at the restart looks no different. */
  | 'went-back-once'
  | 'interrupted'
  | 'no-space'
  | 'no-boot-space'
  | 'no-connection'
  | 'busy'
  | 'source'
  | 'broken-package'
  | 'restart-first'
  | 'own-setup'
  | 'failed'
  | null;

export function outcomeOf(run: SystemUpdateRun | null): SystemUpdateOutcome {
  if (!run || run.stage !== 'finished') return null;
  if (run.result === 'ok') return run.reason === 'nothing' ? null : 'updated';
  if (run.result === 'went-back') return run.reason === 'once' ? 'went-back-once' : 'went-back';
  // Once installing has begun the way on is always the same: finish it.
  if (run.touched) return 'interrupted';
  switch (run.reason) {
    case 'stopped': return null;
    case 'space': return 'no-space';
    case 'boot-space': return 'no-boot-space';
    case 'offline':
    case 'download': return 'no-connection';
    case 'busy': return 'busy';
    case 'source': return 'source';
    case 'broken-package': return 'broken-package';
    case 'restart-first': return 'restart-first';
    case 'unusual-boot': return 'own-setup';
    default: return 'failed';
  }
}

/** What stands in the way of finishing an interrupted update. Null when pressing Finish is all there is to it. */
export type UnfinishedReason = 'space' | 'boot-space' | 'no-connection' | 'busy' | 'source' | 'restart-first' | 'needs-help' | null;

export function unfinishedReason(run: SystemUpdateRun): UnfinishedReason {
  switch (run.reason) {
    case 'interrupted':
    case 'stopped': return null;
    case 'space':
    case 'boot-space':
    case 'busy':
    case 'source':
    case 'restart-first': return run.reason;
    case 'offline':
    case 'download': return 'no-connection';
    // Trying once more is worth it the first time.
    default: return run.again ? 'needs-help' : null;
  }
}

/**
 * The last look, unless an update has finished since: what it found is
 * installed now, and "112 updates are ready" would be wrong until the next one.
 */
export function currentCheck(check: SystemUpdateCheck | null, run: SystemUpdateRun | null): SystemUpdateCheck | null {
  // It looked, and nothing was waiting: as good as a look of its own.
  if (run?.result === 'ok' && run.reason === 'nothing' && !(Date.parse(check?.checkedAt ?? '') > Date.parse(run.finishedAt))) {
    return { checkedAt: run.finishedAt, count: 0, bytes: 0, packages: [], failedAt: null };
  }
  if (!check?.checkedAt) return check;
  const finished = run?.touched ? run.finishedAt : '';
  return finished && Date.parse(finished) >= Date.parse(check.checkedAt) ? { ...check, checkedAt: null, count: 0, bytes: 0, packages: [] } : check;
}

/** About how many minutes of installing are left, or null while it is too early to tell. */
export function minutesLeft(run: SystemUpdateRun, now: number): number | null {
  const spent = now - Date.parse(run.stageAt);
  if (run.stage !== 'install' || run.percent < 10 || !(spent > 0)) return null;
  return Math.max(1, Math.ceil((spent / run.percent) * (100 - run.percent) / 60_000));
}

const CHECK_EVERY_MS = 7 * 24 * 60 * 60_000;

/** Once a week, at night. After an update, or a look that failed, the next night. */
export function checkDue(check: SystemUpdateCheck | null, now: number, hour: number): boolean {
  if (hour < 2 || hour > 4) return false;
  const last = check?.checkedAt ? Date.parse(check.checkedAt) : NaN;
  const failed = check?.failedAt ? Date.parse(check.failedAt) : NaN;
  if (now - failed < 12 * 60 * 60_000) return false;
  return !(now - last < CHECK_EVERY_MS);
}

/**
 * Why an update stopped, as a code the update window has words for.
 *
 * `scripts/upgrade.sh` answers a failure with an English line (`error`) and,
 * for the ones a household can do something about, a `code` beside it. The
 * line goes to the log and under Details; the code picks the sentence, in
 * the household's language. Nothing here reads a file or a process, so the
 * hub and the window share it.
 */

/** The room an update needs, in MB: the download, the unpacked copy and the version kept to go back to. `upgrade.sh preflight` checks the same number. */
export const UPDATE_NEEDS_MB = 400;

const UPGRADE_FAILURE_CODES = [
  /** Not enough free room; carries `freeMb` and `needMb`. */
  'low-space',
  /** GitHub could not be reached. */
  'offline',
  /** GitHub has no download for this version. */
  'missing',
  /** The download started and did not finish, or GitHub could not send it. */
  'download',
  /** The download did not match what was published. */
  'checksum',
  /** Someone pressed Stop. */
  'cancelled',
] as const;

export type UpgradeFailureCode = (typeof UPGRADE_FAILURE_CODES)[number];

export interface UpgradeFailure {
  code: UpgradeFailureCode;
  freeMb?: number;
  needMb?: number;
}

const wholeNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;

/** The failure a script answer or a stream event names, or undefined when it names none this release knows. */
export function readUpgradeFailure(answer: unknown): UpgradeFailure | undefined {
  if (!answer || typeof answer !== 'object') return undefined;
  const { code, freeMb, needMb } = answer as Record<string, unknown>;
  if (typeof code !== 'string' || !(UPGRADE_FAILURE_CODES as readonly string[]).includes(code)) return undefined;
  if (code !== 'low-space') return { code: code as UpgradeFailureCode };
  // The sentence for this one is made of the two numbers.
  const free = wholeNumber(freeMb);
  const need = wholeNumber(needMb);
  return free !== undefined && need !== undefined ? { code, freeMb: free, needMb: need } : undefined;
}

/**
 * The steps that end before anything of the running version is touched: the
 * checks, the backup (a new file beside the old ones) and the download (a
 * folder of its own, removed on failure). From "Updating your settings" on,
 * something may have changed, so the window stops promising that nothing did.
 */
const UNTOUCHED_STEPS: readonly string[] = ['preflight', 'backup', 'download'];

/** Whether an update that stopped at `step` left the running version exactly as it was. */
export function stoppedBeforeAnyChange(step: string): boolean {
  return UNTOUCHED_STEPS.includes(step);
}

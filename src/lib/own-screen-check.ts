/**
 * What the hub's own screen check last found, for the Status page.
 *
 * scripts/system-files/kiosk-check.sh runs on a Pi every five minutes and
 * writes its answer to a file: whether the computer's own screen is showing
 * Home Screens, and which link in the chain is missing when it is not. The
 * answer carries a short `code:` line, which this turns into something the
 * editor can say in the family's language.
 */

/** Where the check writes. Under /run, so an answer there is from this boot. */
export const OWN_SCREEN_CHECK_FILE = '/run/home-screens-kiosk-check.txt';

/**
 * The answers worth telling a grown-up, by the check's code. Not here on
 * purpose: `ok`, `not-set-up` (a computer that never shows its own screen has
 * nothing wrong with it) and `no-service` (the editor could not be open).
 */
const OWN_SCREEN_PROBLEMS = ['no-sign-in', 'not-signed-in', 'no-desktop', 'no-browser', 'no-screen'] as const;
export type OwnScreenProblem = (typeof OWN_SCREEN_PROBLEMS)[number];

export interface OwnScreenAnswer {
  problem: OwnScreenProblem;
  /** When the check ran, as an ISO time. */
  checkedAt: string;
}

/**
 * The check runs every five minutes. An answer three runs old says the timer
 * itself has stopped, and what it found may no longer be true.
 */
const STALE_AFTER_MS = 15 * 60_000;

/** The problem in the check's file, or null when all is well, the answer is old or it cannot be read. */
export function parseOwnScreenCheck(text: string, nowMs: number): OwnScreenAnswer | null {
  const code = /^code: (\S+)$/m.exec(text)?.[1];
  const problem = OWN_SCREEN_PROBLEMS.find((known) => known === code);
  if (!problem) return null;
  const checked = Date.parse(/^checked: (\S+?),/m.exec(text)?.[1] ?? '');
  if (!Number.isFinite(checked) || nowMs - checked > STALE_AFTER_MS) return null;
  return { problem, checkedAt: new Date(checked).toISOString() };
}

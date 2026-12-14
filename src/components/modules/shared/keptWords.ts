/**
 * Words left unfinished in a wall sheet's box. A sheet that closed with words
 * in it (Close, Escape or Back, a minute nobody touched it, or Space on a
 * Close picked with Tab) hands them back the next time it opens for the same
 * thing, so a slip never costs what a child spent a minute typing. In memory
 * only, one entry per thing (a list), and a reload forgets them.
 */

/** How long unfinished words or an unfinished note wait to be picked up again. */
export const UNFINISHED_WAIT_MS = 10 * 60_000;

const kept = new Map<string, { text: string; at: number }>();

/** Keep what is in the box under `key`; an empty or blank box forgets what was kept. */
export function keepWords(key: string, text: string): void {
  if (text.trim() === '') kept.delete(key);
  else kept.set(key, { text, at: Date.now() });
}

/** The words kept under `key` in the last `UNFINISHED_WAIT_MS`, or an empty string. */
export function keptWords(key: string): string {
  const entry = kept.get(key);
  if (!entry) return '';
  if (Date.now() - entry.at > UNFINISHED_WAIT_MS) {
    kept.delete(key);
    return '';
  }
  return entry.text;
}

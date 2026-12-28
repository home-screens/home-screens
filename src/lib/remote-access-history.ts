/**
 * `data/remote-access-history.log`: what happened to remote access on this
 * hub, a line at a time, for whoever has to find out later why a family
 * could not connect. It goes into the diagnostics bundle.
 *
 * The hub's own log is not enough for that: it keeps the last few hundred
 * lines of everything, and trouble with a connection is often over, or a
 * restart ago, by the time somebody asks. This file is small, is about one
 * thing, and is still there after a restart and after remote access was
 * removed.
 *
 * What it never holds: a key, a pass or anything else long enough to be one,
 * who visited, or from where. A line that keeps coming back is written once
 * and then counted, so a hub that is stuck for days does not wear out its
 * card or push out how it began.
 *
 * Writing never fails a caller and nothing waits for it.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isIP } from 'node:net';
import { getDataRoot } from './data-transaction';

const historyPath = () => path.join(getDataRoot(), 'data', 'remote-access-history.log');
const earlierPath = () => `${historyPath()}.1`;
/** Two files of this size at most. */
const MAX_BYTES = 256 * 1024;
/** The same line again within this long is counted, not written. */
const QUIET_MS = 10 * 60_000;
/** How many different lines are remembered for that. */
const REMEMBERED = 200;
const MAX_LINE = 400;
/** This many lines a minute are written. What is over that is counted. */
const LINES_A_MINUTE = 30;

interface Seen { writtenAt: number; skipped: number }
interface HistoryState { seen: Map<string, Seen>; order: Promise<void>; minute: { from: number; written: number; over: number } }
const key = Symbol.for('home-screens.remote-access-history.v2');
const globals = globalThis as typeof globalThis & { [key]?: HistoryState };
const state: HistoryState = globals[key] ??= { seen: new Map(), order: Promise.resolve(), minute: { from: 0, written: 0, over: 0 } };

/** Anything long enough to be a secret, taken out whatever it is. */
const SECRET_LOOKING = /eyJ[A-Za-z0-9+/_=-]{8,}|\bv1\.[A-Za-z0-9._-]{16,}|[A-Za-z0-9+/_=-]{32,}/g;

function plain(words: string): string {
  // Written on one line, whatever a program or a service sent.
  const line = [...words].map((letter) => (letter < ' ' || letter === '\u007f' ? ' ' : letter)).join('');
  return line.replace(SECRET_LOOKING, '[hidden]').trim().slice(0, MAX_LINE);
}

/** Notes that something happened to `subject` ("service", "relay 203.0.113.1"). */
export function noteRemote(subject: string, words: string): void {
  const line = `${plain(subject)}: ${plain(words)}`;
  const now = Date.now();
  const seen = state.seen.get(line);
  // A clock that was put back must not keep a line quiet for longer.
  if (seen && Math.abs(now - seen.writtenAt) < QUIET_MS) {
    seen.skipped += 1;
    return;
  }
  if (Math.abs(now - state.minute.from) >= 60_000) {
    const { over } = state.minute;
    state.minute = { from: now, written: 0, over: 0 };
    if (over > 0) write(now, tooMany(over));
  }
  if (state.minute.written >= LINES_A_MINUTE) {
    state.minute.over += 1;
    return;
  }
  state.minute.written += 1;
  const again = seen?.skipped ? ` (and ${seen.skipped} more times since ${new Date(seen.writtenAt).toISOString()})` : '';
  state.seen.delete(line);
  state.seen.set(line, { writtenAt: now, skipped: 0 });
  if (state.seen.size > REMEMBERED) state.seen.delete(state.seen.keys().next().value!);
  write(now, `${line}${again}`);
}

const tooMany = (over: number) => `history: ${over} more lines in a minute than are kept`;

function write(at: number, line: string): void {
  state.order = state.order.then(() => append(`${new Date(at).toISOString()} ${line}\n`)).catch(() => {});
}

async function append(text: string): Promise<void> {
  const file = historyPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const size = await fs.stat(file).then((found) => found.size, () => 0);
  if (size + Buffer.byteLength(text) > MAX_BYTES) await fs.rename(file, earlierPath());
  await fs.appendFile(file, text, { mode: 0o600 });
}

/** Everything noted so far, oldest first, or null when nothing ever was. */
export async function readRemoteHistory(): Promise<string | null> {
  await state.order;
  const [earlier, now] = await Promise.all([earlierPath(), historyPath()].map((file) => fs.readFile(file, 'utf8').catch(() => '')));
  const waiting = [...state.seen].filter(([, seen]) => seen.skipped > 0)
    .map(([line, seen]) => `(since ${new Date(seen.writtenAt).toISOString()}, ${seen.skipped} more times) ${line}\n`);
  if (state.minute.over > 0) waiting.push(`${tooMany(state.minute.over)}\n`);
  return earlier || now ? earlier + now + (waiting.length > 0 ? `\nStill coming back:\n${waiting.join('')}` : '') : null;
}

/**
 * A helper's own words without the time and the place in its code it puts in
 * front, which would make every line a new one, and without the addresses in
 * them and their ports, for the same reason and another: a line may be about somebody visiting.
 */
export function helperWords(line: string): string {
  return line
    .replace(/^\d{4}-\d\d-\d\d[T ][\d:.]+Z?\s+/, '')
    .replace(/\[[\w/.-]+\.go:\d+\]\s*/, '')
    .replace(/\[[0-9a-f]{8,}\]\s*/, '')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b(?::\d+)?/g, '[address]')
    .replace(/\[([0-9A-Fa-f:]+)\](?::\d+)?/g, (word, inside) => (isIP(inside) ? '[address]' : word))
    .replace(/[0-9A-Fa-f]*:[0-9A-Fa-f:]*[0-9A-Fa-f]/g, (word) => (isIP(word) ? '[address]' : word));
}

/** Why asking something failed, in the shortest words that still tell one cause from another: the code under the error. */
export function whyItFailed(error: unknown): string {
  let name = '';
  for (let now: unknown = error, depth = 0; now && typeof now === 'object' && depth < 5; depth++) {
    const { code, cause, errors, name: called } = now as { code?: unknown; cause?: unknown; errors?: unknown; name?: unknown };
    if (typeof code === 'string') return code;
    if (called === 'TimeoutError') return 'timed out';
    if (typeof called === 'string') name ||= called;
    // Several addresses were tried, and each failed.
    now = cause ?? (Array.isArray(errors) ? errors[0] : undefined);
  }
  return name || 'unknown';
}

/** @internal Starts the counting again, for the tests. */
export function __forgetRemoteHistoryForTests(): void {
  state.seen.clear();
  state.minute = { from: 0, written: 0, over: 0 };
}

/**
 * The last lines this server printed, kept in memory.
 *
 * On a Pi the downloaded report reads the app's log from the system journal.
 * A container has no journal: the log is whatever Docker caught from the
 * app's output, which only the person at the Docker computer can read. So in
 * Docker the app keeps its own short tail to put in the report.
 */

const MAX_LINES = 500;
/** One runaway line cannot hold the whole budget. */
const MAX_LINE_LENGTH = 2000;

interface Tail { lines: string[]; partial: string }

// On the process, not in this module: the boot hook that starts the tail and
// the route that reads it are built as separate copies of this file.
const KEY = Symbol.for('home-screens.server-log-tail');
const holder = globalThis as { [KEY]?: Tail };

function keep(chunk: unknown): void {
  const tail = holder[KEY];
  if (!tail) return;
  const text = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : '';
  if (!text) return;
  const parts = (tail.partial + text).split('\n');
  tail.partial = (parts.pop() ?? '').slice(0, MAX_LINE_LENGTH);
  for (const part of parts) {
    tail.lines.push(`${new Date().toISOString()} ${part.slice(0, MAX_LINE_LENGTH)}`);
  }
  if (tail.lines.length > MAX_LINES) tail.lines.splice(0, tail.lines.length - MAX_LINES);
}

type Write = typeof process.stdout.write;

/** Start keeping what the server prints. Safe to call twice. */
export function startServerLogTail(): void {
  if (holder[KEY]) return;
  holder[KEY] = { lines: [], partial: '' };
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream) as Write;
    stream.write = ((...args: Parameters<Write>) => {
      // The log is never worth losing a line of real output over.
      try { keep(args[0]); } catch { /* keep printing */ }
      return write(...args);
    }) as Write;
  }
}

/** What was kept, oldest first; null when nothing is keeping it. */
export function serverLogTail(): string | null {
  return holder[KEY] ? holder[KEY].lines.join('\n') : null;
}

/** For tests: feed a chunk as if the server had printed it. */
export function __keepForTests(chunk: unknown): void {
  holder[KEY] ??= { lines: [], partial: '' };
  keep(chunk);
}

export function __resetServerLogTailForTests(): void {
  delete holder[KEY];
}

/**
 * The diagnostics bundle's `errors-summary.txt`, the first file a helper
 * opens.
 *
 * The app's log lines carry no level word: `logger` prints `[tag] message`
 * whatever the level, and the journal (or, in Docker, the app's own copy of
 * what it printed) adds only a time and the process. So lines are picked by
 * what they say: the words a thrown error or a warning prints, the codes a
 * save refused for storage carries (`Failed to write config EACCES:
 * permission denied, ...`, logged as one line with no stack), and anything
 * the storage check itself said. And a hub that cannot save, or cannot open
 * its password file, says so at the top, from the same check `/api/health`
 * makes, however much of the log was kept.
 */
import { STORAGE_ERROR_CODES, type StorageStatus } from './storage-health';

/** What each storage status means, in English, for whoever reads the bundle. */
const STORAGE_STATUS_TEXT: Record<Exclude<StorageStatus, 'ok'>, string> = {
  'cannot-write': 'the data folder will not take new files, so nothing can be saved',
  full: 'the storage it saves to is full, so nothing can be saved',
  'password-unreadable': 'data/auth.json, the file that keeps the password, cannot be opened, so nobody can sign in',
  'newer-data': 'the settings were saved by a newer version, which this one reads but will not change',
  'not-kept': 'the container has no data folder of its own, so everything goes when the container is replaced',
  'low-space': 'less than 400 MB is free, which is what an update needs; saving still works',
};

const PROBLEM_LINE = new RegExp(`\\b(ERROR|WARN|uncaught|unhandled|${STORAGE_ERROR_CODES.join('|')})\\b|\\[storage\\]`, 'i');

/** The newest lines kept, so one noisy failure cannot fill the file. */
const MAX_LINES = 200;

export function summarizeLogErrors(log: string, storage: StorageStatus, entries: number): string {
  const head = storage === 'ok' ? '' : `Storage: ${storage} (${STORAGE_STATUS_TEXT[storage]}).\n\n`;
  const matches = log.split('\n').filter((line) => PROBLEM_LINE.test(line));
  if (matches.length === 0) return `${head}No ERROR/WARN lines in the last ${entries} log entries.\n`;
  return head + matches.slice(-MAX_LINES).join('\n') + '\n';
}

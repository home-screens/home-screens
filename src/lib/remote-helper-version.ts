/**
 * Which version of each remote access helper this computer has. One the hub
 * fetches is the version this release pins, byte for byte. One that is already
 * on the computer (`HS_REMOTE_HELPER_PATH`, `HS_RELAY_HELPER_PATH`) can be any
 * version, so the program itself is asked.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { remoteHelperDir } from './remote-helper-file';
import { helperEnvironment } from './remote-helper-process';
import { relayHelperFor, remoteHelperFor, type RemoteHelper } from './remote-helper-release';

const VERSION_MS = 3_000;
/** How long a program that did not say is left alone: a computer still starting up may only have been slow. */
const ASK_AGAIN_MS = 10 * 60_000;
/** `cloudflared version 2026.12.2 (built …)` and `0.72.1` both hold one. */
const VERSION = /\d+(?:\.\d+){2}/;

/** Everything the program at `path` prints about its version. Rejects when it does not run here. */
export async function helperVersionWords(path: string): Promise<string> {
  const env = helperEnvironment({ home: remoteHelperDir() }, process.env.PATH) as NodeJS.ProcessEnv;
  const { stdout } = await promisify(execFile)(path, ['--version'], { timeout: VERSION_MS, killSignal: 'SIGKILL', env });
  return stdout.trim();
}

const answers = new Map<string, { at: number; version: Promise<string | null> }>();

/** Asked once while the hub runs, or again after a while when it could not say. */
async function versionOf(helper: RemoteHelper | null): Promise<string | null> {
  if (helper?.kind !== 'provided') return helper?.version ?? null;
  const known = answers.get(helper.path);
  if (known && (Date.now() - known.at < ASK_AGAIN_MS || await known.version !== null)) return known.version;
  const version = helperVersionWords(helper.path).then((words) => VERSION.exec(words)?.[0] ?? null, () => null);
  answers.set(helper.path, { at: Date.now(), version });
  return version;
}

/** Null for a helper this computer does not have, or that would not say. */
export const remoteHelperVersion = (): Promise<string | null> => versionOf(remoteHelperFor());
export const relayHelperVersion = (): Promise<string | null> => versionOf(relayHelperFor());

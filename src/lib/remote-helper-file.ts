/**
 * Getting the remote access helper onto the hub and proving, each time
 * before it runs, that it is the real one.
 *
 * The file lives in `data/remote-helper/`, beside the hub's other data so
 * an app update carries it along, and in no backup: a restored hub fetches
 * its own. The folder is the hub's alone (mode 700) and holds the helper
 * (755), the secret it signs in with (600, `remote-helper-secret.ts`) and
 * nothing else.
 *
 * A download goes to a temporary name, is counted and hashed as it arrives,
 * and is moved into place only when both its size and its SHA-256 are the
 * pinned ones. Anything else is deleted. The fetch is handed in, so the
 * tests stand a made-up GitHub behind it.
 */

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { getDataRoot } from './data-transaction';
import { isHelperDownloadAddress, type PinnedHelper } from './remote-helper-release';

export type HelperFetch = (url: string, init: { redirect: 'manual'; signal?: AbortSignal }) => Promise<Response>;

export type HelperFileProblem =
  /** The download did not finish: no answer, a refusal, or the line dropped. */
  | 'download'
  /** What arrived is not the pinned file. It has been deleted. */
  | 'notReal'
  /** The hub could not write the file (a full card, a folder it may not write to). */
  | 'storage';

export type HelperFileResult = { ok: true; path: string } | { ok: false; problem: HelperFileProblem };

/** How many times a download may be sent on to another address. GitHub sends it on once. */
const MAX_REDIRECTS = 3;

export function remoteHelperDir(): string {
  return path.join(getDataRoot(), 'data', 'remote-helper');
}

export function pinnedHelperPath(helper: PinnedHelper): string {
  return path.join(remoteHelperDir(), `${helper.asset}-${helper.version}`);
}

/** The folder, made if need be and kept to the hub alone. */
export async function ensureRemoteHelperDir(): Promise<string> {
  const dir = remoteHelperDir();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  return dir;
}

async function sha256Of(file: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += (chunk as Buffer).length;
    hash.update(chunk as Buffer);
  }
  return { size, sha256: hash.digest('hex') };
}

/**
 * Whether the file on the hub is the pinned helper, byte for byte. Asked
 * straight before every start, so a file changed since it was fetched is
 * never run. One that is not the real one is deleted.
 */
export async function checkPinnedHelper(helper: PinnedHelper): Promise<'real' | 'absent' | 'notReal'> {
  const file = pinnedHelperPath(helper);
  let found: { size: number; sha256: string };
  try {
    found = await sha256Of(file);
  } catch {
    return 'absent';
  }
  if (found.size === helper.size && found.sha256 === helper.sha256) {
    await fs.chmod(file, 0o755).catch(() => {});
    return 'real';
  }
  await fs.rm(file, { force: true }).catch(() => {});
  return 'notReal';
}

/** Follows GitHub's hand-off by hand, so every address on the way is one the helper may come from. */
async function openDownload(helper: PinnedHelper, fetchImpl: HelperFetch, signal?: AbortSignal): Promise<Response | null> {
  let address = helper.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isHelperDownloadAddress(address)) return null;
    const res = await fetchImpl(address, { redirect: 'manual', signal });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!next) return null;
      address = new URL(next, address).toString();
      continue;
    }
    return res.ok && res.body ? res : null;
  }
  return null;
}

/**
 * Fetches the pinned helper and puts it in place. Nothing is left behind
 * when it fails: the temporary file goes whatever happened.
 */
export async function fetchPinnedHelper(helper: PinnedHelper, fetchImpl: HelperFetch, signal?: AbortSignal): Promise<HelperFileResult> {
  let dir: string;
  try {
    dir = await ensureRemoteHelperDir();
  } catch {
    return { ok: false, problem: 'storage' };
  }
  const arriving = path.join(dir, `.arriving-${randomBytes(6).toString('hex')}`);
  let problem: HelperFileProblem = 'download';
  try {
    const res = await openDownload(helper, fetchImpl, signal);
    if (!res?.body) return { ok: false, problem: 'download' };
    // A server that says up front it is sending some other size is not sending the helper.
    const declared = res.headers.get('content-length');
    if (declared !== null && Number(declared) !== helper.size) {
      await res.body.cancel().catch(() => {});
      return { ok: false, problem: 'notReal' };
    }
    const hash = createHash('sha256');
    let size = 0;
    problem = 'storage';
    const file = await fs.open(arriving, 'wx', 0o600);
    try {
      const reader = res.body.getReader();
      for (;;) {
        problem = 'download';
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        // More than the helper is not the helper. Stop before the card fills.
        if (size > helper.size) {
          await reader.cancel().catch(() => {});
          return { ok: false, problem: 'notReal' };
        }
        hash.update(value);
        problem = 'storage';
        await file.write(value);
      }
      problem = 'storage';
      await file.sync();
    } finally {
      await file.close();
    }
    // Short of the whole file is a download that stopped part way, not a fake.
    if (size < helper.size) return { ok: false, problem: 'download' };
    if (hash.digest('hex') !== helper.sha256) return { ok: false, problem: 'notReal' };
    await fs.chmod(arriving, 0o755);
    await fs.rename(arriving, pinnedHelperPath(helper));
    await removeOtherHelpers(helper);
    return { ok: true, path: pinnedHelperPath(helper) };
  } catch {
    return { ok: false, problem };
  } finally {
    await fs.rm(arriving, { force: true }).catch(() => {});
  }
}

/** How old a part-fetched file has to be before it is taken for one a power cut left behind. No download runs this long. */
const LEFT_BEHIND_MS = 60 * 60_000;

/**
 * A helper from an older Home Screens, or a download a power cut left
 * behind. A part-fetched file that is still fresh is left alone: it may be
 * another download that is still going.
 */
async function removeOtherHelpers(keep: PinnedHelper): Promise<void> {
  const dir = remoteHelperDir();
  const wanted = path.basename(pinnedHelperPath(keep));
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  await Promise.all(names.map(async (name) => {
    const file = path.join(dir, name);
    if (name === wanted) return;
    if (name.startsWith('.arriving-')) {
      const changed = await fs.stat(file).then((stat) => stat.mtimeMs, () => null);
      if (changed === null || Date.now() - changed < LEFT_BEHIND_MS) return;
    } else if (!name.startsWith('cloudflared-')) {
      return;
    }
    await fs.rm(file, { force: true }).catch(() => {});
  }));
}

/** Stop and remove: the helper and everything else in its folder go. */
export async function removeRemoteHelperDir(): Promise<void> {
  await fs.rm(remoteHelperDir(), { recursive: true, force: true });
}

/* ─── The secret the helper signs in with ─────── */

/**
 * Where the secret is kept. The helper is handed this path and reads the
 * file itself, so the secret is never on its command line or in its
 * environment, where anyone on the computer could list it.
 */
export function helperSecretPath(): string {
  return path.join(remoteHelperDir(), 'secret');
}

/** Keeps the secret, readable by the hub alone. Written whole or not at all. */
export async function saveHelperSecret(secret: string): Promise<void> {
  const dir = await ensureRemoteHelperDir();
  const arriving = path.join(dir, `.secret-${randomBytes(6).toString('hex')}`);
  try {
    await fs.writeFile(arriving, `${secret}\n`, { mode: 0o600, flag: 'wx' });
    await fs.rename(arriving, helperSecretPath());
  } finally {
    await fs.rm(arriving, { force: true }).catch(() => {});
  }
}

export async function hasHelperSecret(): Promise<boolean> {
  try {
    return (await fs.stat(helperSecretPath())).size > 0;
  } catch {
    return false;
  }
}

export async function removeHelperSecret(): Promise<void> {
  await fs.rm(helperSecretPath(), { force: true });
}

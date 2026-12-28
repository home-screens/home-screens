/**
 * Getting the remote access helper onto the hub and proving, each time
 * before it runs, that it is the real one.
 *
 * The file lives in `data/remote-helper/`, beside the hub's other data so
 * an app update carries it along, and in no backup: a restored hub fetches
 * its own. The folder is the hub's alone (mode 700) and holds the helper
 * (755), the secret it signs in with (600), and on relays the pass, the
 * certificate and its key (600).
 *
 * A download goes to a temporary name, is counted and hashed as it arrives,
 * and is moved into place only when both its size and its SHA-256 are the
 * pinned ones. Anything else is deleted. The fetch is handed in, so the
 * tests stand a made-up GitHub behind it.
 */

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { createGunzip } from 'node:zlib';
import { getDataRoot } from './data-transaction';
import { readConnector, type Connector, type ConnectorKind, type RelayConnector } from './remote-connector';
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

/** Writes what arrives to `to` as it comes, and says whether it is the pinned bytes. */
async function keepIfReal(chunks: AsyncIterable<Uint8Array>, pinned: { size: number; sha256: string }, to: string): Promise<HelperFileProblem | null> {
  const hash = createHash('sha256');
  let size = 0;
  let problem: HelperFileProblem = 'storage';
  try {
    const file = await fs.open(to, 'wx', 0o600);
    try {
      problem = 'download';
      for await (const chunk of chunks) {
        size += chunk.length;
        // More than the helper is not the helper. Stop before the card fills.
        if (size > pinned.size) return 'notReal';
        hash.update(chunk);
        problem = 'storage';
        await file.write(chunk);
        problem = 'download';
      }
      problem = 'storage';
      await file.sync();
    } finally {
      await file.close();
    }
  } catch {
    return problem;
  }
  // Short of the whole file is a download that stopped part way, not a fake.
  if (size < pinned.size) return 'download';
  return hash.digest('hex') === pinned.sha256 ? null : 'notReal';
}

const TAR_BLOCK = 512;

/**
 * The bytes of one file out of a `.tar.gz`, as they are unpacked. The
 * archive has been checked against its own pin before this reads it, so a
 * name or a size in it is what the release says it is.
 */
async function* memberOf(archive: string, member: string): AsyncGenerator<Buffer> {
  let held: Buffer = Buffer.alloc(0);
  let skip = 0;
  let take = 0;
  const source = createReadStream(archive);
  const unpacked = source.pipe(createGunzip());
  source.on('error', (error) => unpacked.destroy(error));
  for await (const chunk of unpacked) {
    held = Buffer.concat([held, chunk as Buffer]);
    for (;;) {
      if (take > 0) {
        const part = held.subarray(0, take);
        take -= part.length;
        held = held.subarray(part.length);
        if (part.length > 0) yield part;
        if (take > 0) break;
        return;
      }
      if (skip > 0) {
        const past = Math.min(skip, held.length);
        skip -= past;
        held = held.subarray(past);
        if (skip > 0) break;
      }
      if (held.length < TAR_BLOCK) break;
      const text = (from: number, length: number) => held.subarray(from, from + length).toString('latin1').replace(/\0.*$/s, '');
      const size = parseInt(text(124, 12).trim() || '0', 8);
      const found = text(0, 100) === member;
      held = held.subarray(TAR_BLOCK);
      if (found) take = size;
      else skip = Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
      if (found && size === 0) return;
    }
  }
}

/**
 * Fetches the pinned helper and puts it in place, out of its archive when
 * the release has it in one. Nothing is left behind when it fails: the
 * temporary files go whatever happened.
 */
export async function fetchPinnedHelper(helper: PinnedHelper, fetchImpl: HelperFetch, signal?: AbortSignal): Promise<HelperFileResult> {
  let dir: string;
  try {
    dir = await ensureRemoteHelperDir();
  } catch {
    return { ok: false, problem: 'storage' };
  }
  const arriving = path.join(dir, `.arriving-${randomBytes(6).toString('hex')}`);
  const unpacking = `${arriving}-out`;
  const wanted = helper.packed ?? helper;
  let problem: HelperFileProblem | null = 'download';
  try {
    const res = await openDownload(helper, fetchImpl, signal);
    if (!res?.body) return { ok: false, problem };
    // A server that says up front it is sending some other size is not sending the helper.
    const declared = res.headers.get('content-length');
    if (declared !== null && Number(declared) !== wanted.size) {
      await res.body.cancel().catch(() => {});
      return { ok: false, problem: 'notReal' };
    }
    problem = await keepIfReal(res.body as unknown as AsyncIterable<Uint8Array>, wanted, arriving);
    if (problem) return { ok: false, problem };
    if (helper.packed) {
      problem = await keepIfReal(memberOf(arriving, helper.packed.member), helper, unpacking);
      // The archive was the real one, so what is wrong here is this computer's storage.
      if (problem) return { ok: false, problem: 'storage' };
    }
    problem = 'storage';
    const ready = helper.packed ? unpacking : arriving;
    await fs.chmod(ready, 0o755);
    await fs.rename(ready, pinnedHelperPath(helper));
    await removeOtherHelpers(helper);
    return { ok: true, path: pinnedHelperPath(helper) };
  } catch {
    return { ok: false, problem: problem ?? 'storage' };
  } finally {
    await Promise.all([arriving, unpacking].map((file) => fs.rm(file, { force: true }).catch(() => {})));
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
  // Only older ones of the same program: a hub may hold both kinds.
  const program = `${keep.asset.split('-')[0]}-`;
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  await Promise.all(names.map(async (name) => {
    const file = path.join(dir, name);
    if (name === wanted) return;
    if (name.startsWith('.arriving-')) {
      const changed = await fs.stat(file).then((stat) => stat.mtimeMs, () => null);
      if (changed === null || Date.now() - changed < LEFT_BEHIND_MS) return;
    } else if (!name.startsWith(program)) {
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

/** Keeps a file in the helper's folder, readable by the hub alone. Written whole or not at all, a power cut included. */
export async function writeHelperFile(to: string, text: string): Promise<void> {
  const arriving = `${to}.${randomBytes(6).toString('hex')}.new`;
  try {
    // On the card before it takes the old one's place, or a power cut could leave an empty file under its name.
    await fs.writeFile(arriving, text, { mode: 0o600, flag: 'wx', flush: true });
    await fs.rename(arriving, to);
  } finally {
    await fs.rm(arriving, { force: true }).catch(() => {});
  }
}

/** What the hub was handed for the relays, pass and all. A hub holds this or the secret above, never both. */
const relayConnectorPath = () => path.join(remoteHelperDir(), 'relay.json');
const RELAY_LINE = /^relay-line-.*\.json$/;
/** The settings of the line to one relay, which hold the pass too. */
export const relayLinePath = (relay: string) => path.join(remoteHelperDir(), `relay-line-${relay}.json`);

/** Keeps what the service handed over to connect with, in place of whatever was there. */
export async function saveConnector(connector: Connector): Promise<void> {
  await ensureRemoteHelperDir();
  if (connector.kind === 'frp') {
    await writeHelperFile(relayConnectorPath(), JSON.stringify(connector));
    await fs.rm(helperSecretPath(), { force: true });
  } else {
    await writeHelperFile(helperSecretPath(), `${connector.token}\n`);
    await fs.rm(relayConnectorPath(), { force: true });
  }
}

export async function savedRelayConnector(): Promise<RelayConnector | null> {
  try {
    const connector = readConnector(JSON.parse(await fs.readFile(relayConnectorPath(), 'utf8')));
    return connector !== null && connector !== 'newer' && connector.kind === 'frp' ? connector : null;
  } catch {
    return null;
  }
}

/** Which kind the hub holds something to connect with for, or null when it holds nothing. */
export async function savedConnectorKind(): Promise<ConnectorKind | null> {
  if (await savedRelayConnector()) return 'frp';
  try {
    return (await fs.stat(helperSecretPath())).size > 0 ? 'cloudflared' : null;
  } catch {
    return null;
  }
}

/** Forgets it. The certificate and its key stay: they open nothing without a pass, and another set-up can use them. */
export async function removeConnector(): Promise<void> {
  const names = await fs.readdir(remoteHelperDir()).catch(() => [] as string[]);
  const lines = names.filter((name) => RELAY_LINE.test(name)).map((name) => path.join(remoteHelperDir(), name));
  await Promise.all([helperSecretPath(), relayConnectorPath(), ...lines].map((file) => fs.rm(file, { force: true })));
}

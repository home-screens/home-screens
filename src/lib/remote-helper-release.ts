/**
 * The remote access helper: the one program that keeps a line open from the
 * hub to the family's address. It is Cloudflare's `cloudflared`, fetched
 * from Cloudflare's own release on GitHub the first time a family turns
 * remote access on, and never before.
 *
 * The version is pinned here with each file's size and SHA-256, as GitHub
 * publishes them for that release. A newer helper arrives with a newer Home
 * Screens and no other way: the helper is told never to update itself, and
 * a file that is not byte for byte one of these is never run.
 *
 * `HS_REMOTE_HELPER_PATH` names a helper that is already on the computer
 * (how a container image carries it). It is then used as it is: nothing is
 * fetched and nothing is compared, since whoever built the image chose it.
 *
 * No imports, so the page's rules, the routes and the tests can all read it.
 */

export interface PinnedHelper {
  kind: 'pinned';
  version: string;
  /** The release file's name, which is also the file's name on the hub once the version is added. */
  asset: string;
  url: string;
  /** Exactly this many bytes. */
  size: number;
  /** Lower-case hex. */
  sha256: string;
  /** When the release file is an archive (`.tar.gz`): what it is pinned to, and the program inside it. Above is the program itself. */
  packed?: { size: number; sha256: string; member: string };
}

export interface ProvidedHelper {
  kind: 'provided';
  path: string;
}

export type RemoteHelper = PinnedHelper | ProvidedHelper;

/** The release every file below is from: https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2 */
const REMOTE_HELPER_VERSION = '2026.12.2';

const RELEASE_URL = `https://github.com/cloudflare/cloudflared/releases/download/${REMOTE_HELPER_VERSION}`;

/**
 * One row per computer a hub runs on, keyed by Node's `platform-arch`.
 * `linux-arm` is the build for 32-bit ARM with no hardware floating point
 * (GOARM=5, statically linked), which runs on every 32-bit Raspberry Pi OS,
 * where the `armhf` build would not start on the oldest boards.
 *
 * Not here on purpose: macOS (its release is an archive to unpack and sign,
 * and no hub is installed on one) and Windows. A hub on either says it
 * cannot run remote access until it is told where both helpers are.
 */
const PINNED: Record<string, { asset: string; size: number; sha256: string }> = {
  'linux-arm64': { asset: 'cloudflared-linux-arm64', size: 38_129_246, sha256: '4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947' },
  'linux-arm': { asset: 'cloudflared-linux-arm', size: 37_518_209, sha256: 'e175a36a85d351d0eb2078bd1f7b7b1ce65330644ab85ce30849244f4eb60010' },
  'linux-x64': { asset: 'cloudflared-linux-amd64', size: 40_733_367, sha256: '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2' },
};

const VERSION = /^\d{4}\.\d{1,2}\.\d{1,4}$/;

/**
 * Whether the helper this computer has is older than `oldest`, the
 * oldest one the service says will keep working. Versions are a year, a
 * month and a count, compared as numbers. A version that does not read as
 * one, or that nobody could find out, is never called too old: a mangled answer must not alarm a family.
 */
export function helperIsOlderThan(oldest: string, version: string | null): boolean {
  if (version === null || !VERSION.test(oldest) || !VERSION.test(version)) return false;
  const ours = version.split('.').map(Number);
  const theirs = oldest.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (ours[i] !== theirs[i]) return ours[i] < theirs[i];
  }
  return false;
}

/** Every pinned file, for the tests that hold the table to its shape. */
export function pinnedHelpers(): PinnedHelper[] {
  return Object.values(PINNED).map((row) => ({ kind: 'pinned', version: REMOTE_HELPER_VERSION, url: `${RELEASE_URL}/${row.asset}`, ...row }));
}

/**
 * The helper this computer runs, or null when there is none for it. A
 * helper named in the environment wins over the table.
 */
export function remoteHelperFor(
  platform: string = process.platform,
  arch: string = process.arch,
  env: Record<string, string | undefined> = process.env,
): RemoteHelper | null {
  const provided = env.HS_REMOTE_HELPER_PATH?.trim();
  // Only a whole path: a bare name would be looked up wherever the hub happens to be standing.
  if (provided) return provided.startsWith('/') ? { kind: 'provided', path: provided } : null;
  const row = PINNED[`${platform}-${arch}`];
  return row ? { kind: 'pinned', version: REMOTE_HELPER_VERSION, url: `${RELEASE_URL}/${row.asset}`, ...row } : null;
}

/**
 * The other helper: `frpc`, which holds the lines to the service's own
 * relays. Fetched only for a hub the service sends there. The version is the
 * relays' own (`relay/frp-version` in the service), and `HS_RELAY_HELPER_PATH`
 * names one that is already on the computer.
 */
const RELAY_HELPER_VERSION = '0.72.1';

const PINNED_RELAY: Record<string, { name: string; size: number; sha256: string; packedSize: number; packedSha256: string }> = {
  'linux-arm64': {
    name: 'linux_arm64', size: 15_532_194, sha256: '2c191a30884ff935a076814e2948b5684d33cdcf0f5d8f5d826b6468c24adb35',
    packedSize: 12_931_461, packedSha256: '3e871c34999cc25a20078fe3ccd3e58c6bdd339abe7a07320c5431cb08f0ce2d',
  },
  'linux-arm': {
    name: 'linux_arm', size: 15_794_338, sha256: '2520ecaa6b6a476afe37bf82837c4249651f35a6a4c22b9d9949897b4c1b1876',
    packedSize: 13_559_961, packedSha256: 'a94b9b2d1fb7e585b02fac06de99c576b54547c3cac0a1494b212fb1f87f17c7',
  },
  'linux-x64': {
    name: 'linux_amd64', size: 17_465_506, sha256: 'ff9b49e525437cd048a449eeb05cceef0e0242048772ce264d96aa71c7049542',
    packedSize: 14_564_462, packedSha256: '2cd1ea94ad059d457d52a74a5346fa7807ed196187405e834f5547df20ee4394',
  },
};

function pinnedRelayHelper({ name, size, sha256, packedSize, packedSha256 }: (typeof PINNED_RELAY)[string]): PinnedHelper {
  const folder = `frp_${RELAY_HELPER_VERSION}_${name}`;
  return {
    kind: 'pinned', version: RELAY_HELPER_VERSION, asset: `frpc-${name.replace('_', '-')}`, size, sha256,
    url: `https://github.com/fatedier/frp/releases/download/v${RELAY_HELPER_VERSION}/${folder}.tar.gz`,
    packed: { size: packedSize, sha256: packedSha256, member: `${folder}/frpc` },
  };
}

/** Every pinned relay helper, for the tests that hold the table to its shape. */
export const pinnedRelayHelpers = (): PinnedHelper[] => Object.values(PINNED_RELAY).map(pinnedRelayHelper);

/** The relay helper this computer runs, or null when there is none for it. */
export function relayHelperFor(
  platform: string = process.platform,
  arch: string = process.arch,
  env: Record<string, string | undefined> = process.env,
): RemoteHelper | null {
  const provided = env.HS_RELAY_HELPER_PATH?.trim();
  if (provided) return provided.startsWith('/') ? { kind: 'provided', path: provided } : null;
  const row = PINNED_RELAY[`${platform}-${arch}`];
  return row ? pinnedRelayHelper(row) : null;
}

/**
 * Whether this computer can run remote access: only with both helpers, since
 * the service may send any hub to Cloudflare or to its own relays, and move it
 * from one to the other later.
 */
export function hasBothHelpers(
  platform: string = process.platform,
  arch: string = process.arch,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return remoteHelperFor(platform, arch, env) !== null && relayHelperFor(platform, arch, env) !== null;
}

/**
 * The only places a helper download may come from: GitHub's release
 * address, and the two hosts GitHub hands a release file's bytes out from.
 */
const DOWNLOAD_HOSTS: ReadonlySet<string> = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);

export function isHelperDownloadAddress(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && url.port === '' && !url.username && !url.password && DOWNLOAD_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

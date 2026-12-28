/**
 * Gathers what the diagnostics bundle says about remote access
 * (`remote-access-report.ts`): from the running hub, from its files, and
 * from trying what a connection depends on. Nothing is asked of anybody by
 * a hub that never used remote access.
 */

import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { randomBytes, X509Certificate } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { ACCESS_OFF, readRemoteAccess } from './remote-access-data';
import { readRemoteHistory, whyItFailed } from './remote-access-history';
import type { AccessFacts } from './remote-access-line';
import { mayTryFamilyAddress, remoteAccessOffered, remoteServiceUrl } from './remote-access-offer';
import { CLOUDFLARE_PORT, hideFromBundle, RELAY_PORT, remoteAccessSummary, type RemoteAccessReport } from './remote-access-report';
import { helperFor, outsideStanding, remoteAccess, remoteAccessInnards } from './remote-access-runtime';
import { remoteAccessBlock } from './remote-access-view';
import { tryFamilyAddress } from './remote-address-try';
import { checkCertificate, checkName, checkPort, networkHere } from './remote-connection-checks';
import { doorIsWhereServiceSends, expectReachCheck, reachCheckArrived, REACH_CHECK_HEADER, remoteDoorFacts, remoteDoorTally } from './remote-door';
import { checkPinnedHelper, helperSecretPath, pinnedHelperPath, remoteHelperDir, savedConnectorKind, savedRelayConnector } from './remote-helper-file';
import { helperEnvironment } from './remote-helper-process';
import { RELAY_HELPER_VERSION, relayHelperFor, REMOTE_HELPER_VERSION, remoteHelperFor } from './remote-helper-release';
import { certificateHeldFor, relayChainPath } from './remote-relay-certificate';

const ADDRESS_MS = 8_000;
const VERSION_MS = 3_000;
/** Where Cloudflare's helper connects to. */
const CLOUDFLARE_EDGES = ['region1.v2.argotunnel.com', 'region2.v2.argotunnel.com'];
const DOWNLOADS = 'github.com';
/** An address on the internet that needs no name looked up. */
const NO_NAME_NEEDED = '1.1.1.1';

/** What goes into the bundle, already safe to hand to a stranger, and `hide`, which makes the rest of the bundle's text safe too. */
export interface CollectedRemoteAccess {
  report: string;
  history: string;
  summary: string;
  hide(text: string): string;
}

const when = (at: number | null | undefined) => (typeof at === 'number' && Number.isFinite(at) ? new Date(at).toISOString() : null);

const NOT_ON: AccessFacts = {
  state: 'off', step: null, problem: null, stopped: null, everOn: false, link: 'notConnected', starting: false, retrying: false,
  linkSince: 0, lastConnectedAt: null, lastOpenedAt: null,
};

/** The tunnel's id out of the secret: what the service finds this hub by. The rest of the secret goes no further. */
async function tunnelOf(): Promise<{ id: string | null; secret: string | null }> {
  const token = await fs.readFile(helperSecretPath(), 'utf8').then((text) => text.trim(), () => null);
  if (!token) return { id: null, secret: null };
  try {
    const { t } = JSON.parse(Buffer.from(token, 'base64').toString('utf8')) as { t?: unknown };
    return { id: typeof t === 'string' && /^[0-9a-f-]{36}$/i.test(t) ? t : null, secret: token };
  } catch {
    return { id: null, secret: token };
  }
}

async function certificateHere(renewAt: number | null): Promise<RemoteAccessReport['certificate']> {
  try {
    const first = new X509Certificate(await fs.readFile(relayChainPath(), 'utf8'));
    return {
      good: await certificateHeldFor(Date.now()) !== null, validTo: when(Date.parse(first.validTo)), issuer: first.issuer.replaceAll('\n', ', '), renewAt: when(renewAt),
    };
  } catch {
    return null;
  }
}

async function filesHere(): Promise<RemoteAccessReport['files']> {
  const names = await fs.readdir(remoteHelperDir()).catch(() => [] as string[]);
  const files = await Promise.all(names.sort().map(async (name) => {
    const found = await fs.stat(path.join(remoteHelperDir(), name)).catch(() => null);
    return found ? [{ name, bytes: found.size, mode: (found.mode & 0o777).toString(8), changedAt: found.mtime.toISOString() }] : [];
  }));
  return files.flat();
}

/** Whether the helper is the real one, and what it calls itself when it is run: a file for another kind of computer shows here. */
async function helperHere(): Promise<{ file: string; version: string | null }> {
  const helper = await helperFor();
  if (!helper) return { file: 'none for this computer', version: null };
  const file = helper.kind === 'pinned' ? await checkPinnedHelper(helper) : 'came with the install';
  if (file === 'absent' || file === 'notReal') return { file, version: null };
  const program = helper.kind === 'pinned' ? pinnedHelperPath(helper) : helper.path;
  const env = helperEnvironment({ home: remoteHelperDir() }, process.env.PATH) as NodeJS.ProcessEnv;
  try {
    // A file for another kind of computer does not call back: it throws here.
    const { stdout } = await promisify(execFile)(program, ['--version'], { timeout: VERSION_MS, killSignal: 'SIGKILL', env });
    return { file, version: stdout.trim().slice(0, 120) };
  } catch (error) {
    return { file, version: `did not run: ${whyItFailed(error)}` };
  }
}

/** Asks for the family's address the way a phone away from home does, and sees whether that arrives here. */
async function askFromOutside(address: string | null, facts: AccessFacts): Promise<RemoteAccessReport['checks']['addressFromOutside']> {
  if (!address) return { tried: false, because: 'there is no address' };
  // Turning on uses the same check. It is not to be disturbed half way.
  if (facts.state !== 'on') return { tried: false, because: 'remote access is not on' };
  if (!mayTryFamilyAddress(address, remoteServiceUrl())) return { tried: false, because: 'this hub may not ask for it' };
  const nonce = randomBytes(24).toString('hex');
  const began = Date.now();
  expectReachCheck(nonce);
  const answer = await tryFamilyAddress(new URL(address).origin, '/api/auth/status', { [REACH_CHECK_HEADER]: nonce }, ADDRESS_MS);
  return { tried: true, arrivedHere: reachCheckArrived(nonce), answer, ms: Date.now() - began };
}

export async function collectRemoteAccess(): Promise<CollectedRemoteAccess | null> {
  if (!remoteAccessOffered()) return null;
  const [file, history] = await Promise.all([readRemoteAccess(), readRemoteHistory()]);
  if (!file.linked && !file.linking && !file.ended && history === null) return null;

  const facts = (await remoteAccess().facts()).linked?.access ?? NOT_ON;
  const [kind, relay, tunnel] = await Promise.all([savedConnectorKind(), savedRelayConnector(), tunnelOf()]);
  const innards = remoteAccessInnards();
  const serviceUrl = remoteServiceUrl();
  const service = serviceUrl ? new URL(serviceUrl) : null;
  const access = file.access ?? ACCESS_OFF;
  const home = access.address ? new URL(access.address).hostname : null;
  const relays = innards.relays.map((line) => line.relay);

  const names: Record<string, string> = {
    ...(service && { service: service.hostname }), 'helper downloads': DOWNLOADS, Cloudflare: CLOUDFLARE_EDGES[0],
    ...(relay && { relays: relay.join }), ...(home && { 'family address': home }),
  };
  const ports: Array<[string, number]> = [
    ...(service ? [[service.hostname, Number(service.port) || (service.protocol === 'http:' ? 80 : 443)] as [string, number]] : []),
    [NO_NAME_NEEDED, 443], [DOWNLOADS, 443], ...CLOUDFLARE_EDGES.map((edge): [string, number] => [edge, CLOUDFLARE_PORT]),
    ...relays.flatMap((one): Array<[string, number]> => [[one, RELAY_PORT], [one, 443]]),
  ];
  const secure = [...(service?.protocol === 'https:' ? [service.hostname] : []), DOWNLOADS, ...(home && access.address?.startsWith('https:') ? [home] : [])];
  const askedAt = Date.now();
  const [standing, namesFound, portsFound, certificates, addressFromOutside, block, helper, certificate, files] = await Promise.all([
    file.linked && innards.service ? innards.service.hubStanding(file.linked.hubKey).then((answer) => ({ answer, ms: Date.now() - askedAt })) : null,
    Promise.all(Object.entries(names).map(async ([name, host]) => [name, await checkName(host)] as const)),
    Promise.all(ports.map(([host, port]) => checkPort(host, port))),
    Promise.all(secure.map((host) => checkCertificate(host))),
    askFromOutside(access.address, facts),
    outsideStanding().then(remoteAccessBlock),
    helperHere(),
    certificateHere(innards.renewCertificateAt),
    filesHere(),
  ]);
  const said = standing?.answer;
  // Read again: asking the service just now has read its clock.
  const { clockAheadMs } = remoteAccessInnards();

  const report: RemoteAccessReport = {
    generatedAt: new Date().toISOString(),
    release: {
      helper: remoteHelperFor() ? REMOTE_HELPER_VERSION : null, relayHelper: relayHelperFor() ? RELAY_HELPER_VERSION : null, computer: `${process.platform}-${process.arch}`,
    },
    linked: file.linked && { since: when(file.linked.linkedAt) ?? 'unknown', keyRefusedSince: when(file.linked.refusedSince) },
    linkEnded: file.ended,
    wanted: access.wanted,
    hasAddress: home !== null,
    cutOffOwed: access.cutOffOwed,
    facts,
    blockedBy: block,
    connector: kind && { kind, id: kind === 'frp' ? relay?.hub ?? null : tunnel.id, join: relay?.join ?? null, passUntil: when(relay?.passUntil) },
    certificate,
    helper: { ...helper, state: innards.helper },
    relays: innards.relays,
    door: { ...remoteDoorFacts(), ...remoteDoorTally(), whereServiceSends: doorIsWhereServiceSends() },
    files,
    // The tunnel is named by an address inside this home, so only that it is.
    settings: Object.fromEntries(['HS_REMOTE_PORT', 'HS_REMOTE_DOOR', 'HS_REMOTE_TUNNEL', 'HS_REMOTE_HELPER_PATH', 'HS_RELAY_HELPER_PATH']
      .flatMap((name) => (process.env[name] ? [[name, name === 'HS_REMOTE_TUNNEL' ? 'set' : process.env[name]]] : []))),
    checks: {
      network: networkHere(),
      clockAheadSeconds: clockAheadMs === null ? null : Math.round(clockAheadMs / 1000),
      service: said ? {
        answer: said.ok ? 'ok' : said.reason === 'refused' ? `refused ${said.status} ${said.code ?? ''}`.trim() : 'not reached',
        setUp: said.ok ? said.setUp : null, subscribed: said.ok ? said.subscribed : null, next: said.ok ? said.next : null, ms: standing.ms,
      } : null,
      names: Object.fromEntries(namesFound),
      ports: portsFound,
      certificates,
      addressFromOutside,
    },
  };

  const hosts = [home, relay?.host, said?.ok && said.address ? new URL(said.address).hostname : null].filter((host): host is string => Boolean(host));
  const secrets = [file.linked?.hubKey, file.linking?.deviceCode, file.linking?.userCode, relay?.pass, tunnel.secret].filter((secret): secret is string => Boolean(secret));
  const hide = (text: string) => hideFromBundle(text, { hosts, secrets });
  return {
    report: hide(JSON.stringify(report, null, 2)),
    history: hide(history ?? 'Nothing has been noted yet.\n'),
    summary: hide(remoteAccessSummary(report)),
    hide,
  };
}

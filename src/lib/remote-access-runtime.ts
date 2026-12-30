import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { promises as fs, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { audit } from './audit';
import { getIpAllowlistConfig, passwordStandingForOutside } from './auth';
import { readConfig } from './config';
import { readRemoteAccess } from './remote-access-data';
import { helperWords, noteRemote, whyItFailed } from './remote-access-history';
import { logger } from './logger';
import { createRemoteAccessController, type RemoteAccessController } from './remote-access-controller';
import { mayTryFamilyAddress, remoteServiceUrl, remoteSiteFallback } from './remote-access-offer';
import { hubName } from './hub-name';
import { remoteAccessBlock, type RemoteAccessStatus } from './remote-access-view';
import { lookUpPublicly, tryFamilyAddress } from './remote-address-try';
import {
  closeRemoteDoorForAccess, expectReachCheck, openRemoteDoorForAccess, doorIsWhereServiceSends, reachCheckArrived, remoteDoorFacts, REACH_CHECK_HEADER,
} from './remote-door';
import {
  checkPinnedHelper, ensureRemoteHelperDir, fetchPinnedHelper, helperSecretPath, pinnedHelperPath, relayLinePath, remoteHelperDir, removeConnector,
  removeRemoteHelperDir, saveConnector, savedConnectorKind, savedRelayConnector, writeHelperFile, type HelperFetch,
} from './remote-helper-file';
import { createHelperSupervisor, HELPER_STOP_MS, type HelperRun, type HelperSpawnOptions, type HelperSupervisor } from './remote-helper-process';
import { hasBothHelpers, relayHelperFor, remoteHelperFor, type RemoteHelper } from './remote-helper-release';
import { certificateHeldFor, obtainCertificate, relayAuthorityPath, relayChainPath, relayKeyPath } from './remote-relay-certificate';
import { remoteHelperVersion } from './remote-helper-version';
import { createRelayLines, MAX_RELAY_LINES, RELAY_PROGRAM, type RelayLine, type RelayLines } from './remote-relay-process';
import { listedRelays, nobodyListed, relayIsServing, relaySettings, relayTookIt, STATUS_USER } from './remote-relay-settings';
import { createRelayUpkeep } from './remote-relay-upkeep';
import { createRemoteService, type RemoteService, type ServiceFetch } from './remote-service';
import { askService } from './remote-service-fetch';

/**
 * The one remote access controller of a running hub, with the real service,
 * the real clock, real timers, the real door and the real helper behind it.
 * Kept on `globalThis` so a module loaded twice (a route and the boot hook)
 * still shares one set of timers and one helper, and never asks the service
 * twice as often as it was told to.
 */

const log = logger('remote-access');

/** How long the hub waits on the service before calling it out of reach. Making and closing a line name a longer wait of their own. */
const SERVICE_TIMEOUT_MS = 8_000;
/** How long the helper's download may take: it is tens of megabytes, sometimes over slow home internet. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
/** How long the hub waits for its own address to answer one try. */
const KNOCK_TIMEOUT_MS = 10_000;
/** How long the helper on the hub itself has to say how it is doing. */
const READY_TIMEOUT_MS = 2_000;
/** How long a hub that is going away waits for the helper to finish what it was doing. */
const EXIT_WAIT_MS = 4_000;

interface RuntimeState {
  controller?: RemoteAccessController;
  helper?: HelperSupervisor;
  relays?: RelayLines;
  /** Both of those as one, as the line sees them. */
  process?: HelperSupervisor;
  /** The process ids of the helpers this hub is running now, by the note each is kept in. */
  running?: Map<string, number>;
  service?: RemoteService | null;
  /** When the service last said this hub's certificate is due. */
  renewCertificateAt?: number | null;
  exitHook?: boolean;
  /** How things last stood, by what they are, so only a change is noted. */
  stood?: Map<string, string>;
  /** How far this computer's clock was ahead of the service's when it last answered. */
  clockAheadMs?: number;
}
const key = Symbol.for('home-screens.remote-access.v1');
const globals = globalThis as typeof globalThis & { [key]?: RuntimeState };
const state: RuntimeState = globals[key] ??= {};

/** What stands between this hub and being open from outside: its password and the network rule. */
export async function outsideStanding(): Promise<Pick<RemoteAccessStatus, 'password' | 'onlyAllowedNetworks'>> {
  const [password, networks] = await Promise.all([passwordStandingForOutside(), getIpAllowlistConfig()]);
  // The gate only turns anyone away once the list has a network on it.
  return { password, onlyAllowedNetworks: networks.restrictAccess && networks.allowlist.length > 0 };
}

/** A port on the hub itself that nothing is using, for the helper to answer how it is doing on. */
function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}

const pidFile = () => path.join(remoteHelperDir(), 'helper.pid');
const relayPidFile = (relay: string) => path.join(remoteHelperDir(), `relay-line-${relay}.pid`);

/** What a process was started with, or null when it cannot be read (it is gone, or not ours to read). */
async function commandLineOf(pid: number): Promise<string | null> {
  try {
    return (await fs.readFile(`/proc/${pid}/cmdline`, 'utf8')).replaceAll('\0', ' ');
  } catch {
    // A computer with no /proc, or a process that has gone.
  }
  return new Promise((resolve) => {
    execFile('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { timeout: 2_000 }, (error, stdout) => resolve(error || !stdout.trim() ? null : stdout));
  });
}

/**
 * A helper left running by a hub that stopped without stopping it (a crash,
 * a power cut that the helper outlived). It is told to stop as the hub
 * starts, before a new one starts, and whenever remote access stops. Only a
 * process still started with this hub's own secret file is touched, so a
 * number that has since been given to something else is left alone, and so
 * is a helper this hub is running right now.
 */
export async function stopStrayHelper(): Promise<void> {
  const notes = (await fs.readdir(remoteHelperDir()).catch(() => [] as string[])).filter((name) => name.endsWith('.pid'));
  await Promise.all(notes.map((name) => stopStray(path.join(remoteHelperDir(), name))));
}

async function stopStray(note: string): Promise<void> {
  const secretFile = note === pidFile() ? helperSecretPath() : note.replace(/\.pid$/, '.json');
  try {
    const pid = Number((await fs.readFile(note, 'utf8')).trim());
    // The note is of the helper that is running. It is not a stray, and its note stays.
    if (pid === state.running?.get(note)) return;
    if (Number.isInteger(pid) && pid > 1 && (await commandLineOf(pid))?.includes(secretFile)) {
      process.kill(pid, 'SIGTERM');
      log.info('A remote access helper left from before was told to stop.');
    }
  } catch {
    // No note of one, or it has gone already.
  }
  await fs.rm(note, { force: true }).catch(() => {});
}

/** Keeps the note of a running helper, for a hub that starts after this one went without stopping it. */
function noteStarted(note: string, pid: number | null): void {
  state.running ??= new Map();
  if (pid === null) {
    state.running.delete(note);
    void fs.rm(note, { force: true }).catch(() => {});
  } else {
    state.running.set(note, pid);
    void fs.writeFile(note, String(pid), { mode: 0o600 }).catch(() => {});
  }
}

/** Where the program is, checked just now, or null when it is not the real one. Every start asks: a file changed since it was fetched is never run. */
async function programPath(helper: RemoteHelper | null): Promise<string | null> {
  if (helper?.kind !== 'pinned') return helper?.path ?? null;
  return await checkPinnedHelper(helper) === 'real' ? pinnedHelperPath(helper) : null;
}

const childDeps = {
  spawn: (command: string, args: string[], options: HelperSpawnOptions) => spawn(command, args, { ...options, env: options.env as NodeJS.ProcessEnv }),
  now: () => Date.now(),
  later,
  path: process.env.PATH,
  log: (line: string) => {
    log.info(line);
    noteRemote('helper', helperWords(line));
  },
};

function helperSupervisor(): HelperSupervisor {
  return state.helper ??= createHelperSupervisor({
    ...childDeps,
    async prepare(): Promise<HelperRun | null> {
      const program = await programPath(remoteHelperFor());
      if (!program) return null;
      const home = await ensureRemoteHelperDir();
      await stopStray(pidFile());
      return { path: program, secretFile: helperSecretPath(), statusPort: await freeLocalPort(), home, doorPort: remoteDoorFacts().port };
    },
    async ready(statusPort) {
      const res = await fetch(`http://127.0.0.1:${statusPort}/ready`, { signal: AbortSignal.timeout(READY_TIMEOUT_MS), cache: 'no-store' });
      const body = await res.json() as { readyConnections?: unknown };
      return typeof body.readyConnections === 'number' ? body.readyConnections : null;
    },
    async routing(statusPort) {
      const res = await fetch(`http://127.0.0.1:${statusPort}/config`, { signal: AbortSignal.timeout(READY_TIMEOUT_MS), cache: 'no-store' });
      if (!res.ok) throw new Error('The helper did not say where it sends visitors.');
      return await res.json() as unknown;
    },
    said: (line) => noteRemote('helper said', helperWords(line)),
    started: (pid) => noteStarted(pidFile(), pid),
  });
}

/** The line to one relay: the same supervisor, running the relay helper on settings written afresh at each start. */
function relayLine(relay: string): RelayLine {
  // It guards how the helper is doing on this computer, and is made up again each time.
  let statusPassword = '';
  let hub = '';
  let port = 0;
  const askHelper = (statusPort: number, what: 'status' | 'reload') => fetch(`http://127.0.0.1:${statusPort}/api/${what}`, {
    signal: AbortSignal.timeout(READY_TIMEOUT_MS), cache: 'no-store',
    headers: { Authorization: `Basic ${Buffer.from(`${STATUS_USER}:${statusPassword}`).toString('base64')}` },
  });
  const supervisor = createHelperSupervisor({
    ...childDeps,
    log(line) {
      log.info(`${line} (relay ${relay})`);
      noteRemote(`relay ${relay}`, helperWords(line));
    },
    said: (line) => noteRemote(`relay ${relay} said`, helperWords(line)),
    program: RELAY_PROGRAM,
    async prepare(): Promise<HelperRun | null> {
      const [program, connector, doorPort] = [await programPath(relayHelperFor()), await savedRelayConnector(), remoteDoorFacts().port];
      if (!program) return null;
      // Being turned off this moment: stopped before anything is written.
      if (!connector || doorPort === null) throw new Error('nothing to connect with');
      // Each relay is shown its own pass and no other. The upkeep asks the service for one, and this is tried again.
      const pass = connector.passes[relay];
      if (!pass) throw new Error('no pass for this relay yet');
      const home = await ensureRemoteHelperDir();
      await stopStray(relayPidFile(relay));
      const statusPort = await freeLocalPort();
      port = statusPort;
      statusPassword = randomBytes(24).toString('hex');
      hub = connector.hub;
      await writeHelperFile(relayAuthorityPath(), connector.relayAuthority);
      await writeHelperFile(relayLinePath(relay), relaySettings({
        connector, pass, relay, doorPort, statusPort, statusPassword, keyPath: relayKeyPath(), chainPath: relayChainPath(), authorityPath: relayAuthorityPath(),
      }));
      return { path: program, secretFile: relayLinePath(relay), statusPort, home, doorPort };
    },
    async ready(statusPort) {
      const serving = relayIsServing(await (await askHelper(statusPort, 'status')).json(), hub);
      return serving === null ? null : Number(serving);
    },
    routing: async () => null,
    started: (pid) => noteStarted(relayPidFile(relay), pid),
  });
  return {
    ...supervisor,
    async takeCertificate() {
      // It reads its settings again, which are as they were, and the certificate they name.
      const took = (await askHelper(port, 'reload')).ok && relayTookIt(await (await askHelper(port, 'status')).json(), hub);
      noteRemote(`relay ${relay}`, took ? 'took up the new certificate' : 'did not take up the new certificate, so it is started again');
      return took;
    },
  };
}

function relayLines(): RelayLines {
  return state.relays ??= createRelayLines({
    now: () => Date.now(),
    later,
    line: relayLine,
    async relays() {
      const connector = await savedRelayConnector();
      if (!connector) throw new Error('nothing to connect with');
      try {
        const listed = await listedRelays(connector.join, lookUpPublicly, (name) => dns.resolve4(name));
        const more = listed.length > MAX_RELAY_LINES ? `${listed.length}, more than the ${MAX_RELAY_LINES} this hub connects to: ` : '';
        noteChange('list of relays', `${more}${listed.join(', ') || 'no address a relay can have'}`);
        return listed;
      } catch (error) {
        noteChange('list of relays', `could not be looked up: ${whyItFailed(error)}`);
        if (nobodyListed(error)) return [];
        throw error;
      }
    },
    upkeep: createRelayUpkeep({
      now: () => Date.now(),
      connector: savedRelayConnector,
      hubKey: async () => (await readRemoteAccess()).linked?.hubKey ?? null,
      service: state.service ?? null,
      save: saveConnector,
      renewCertificateAt: () => state.renewCertificateAt ?? null,
      holdsCertificate: async (host) => (await certificateHeldFor(Date.now()))?.host === host,
      renewCertificate: (hubKey, host) => certificateFrom(hubKey, host, () => true),
    }),
  });
}

function certificateFrom(hubKey: string, host: string, live: () => boolean) {
  return obtainCertificate(host, {
    now: () => Date.now(),
    wait: (ms) => new Promise((resolve) => { later(ms, async () => resolve()); }),
    ask: async (csr) => (state.service ? state.service.certificate(hubKey, csr) : { ok: false, reason: 'unreachable' }),
    live,
  });
}

/** Whichever helper this hub holds something to connect with for, as one. */
function anyHelper(): HelperSupervisor {
  let current: Pick<HelperSupervisor, 'start' | 'stop' | 'state'> = helperSupervisor();
  let run = 0;
  /** Asked to start, and still finding out which. What went wrong last time says nothing about this one. */
  let choosing: number | null = null;
  return {
    start() {
      const mine = ++run;
      choosing = Date.now();
      void savedConnectorKind().then((kind) => {
        if (mine !== run) return;
        choosing = null;
        current = kind === 'frp' ? relayLines() : helperSupervisor();
        current.start();
      });
    },
    async stop() {
      run += 1;
      choosing = null;
      await Promise.all([helperSupervisor().stop(), state.relays?.stop()]);
      await stopStrayHelper();
    },
    stopNow: () => null,
    state: () => (choosing === null
      ? current.state()
      : { running: false, link: 'reconnecting', since: choosing, lastConnectedAt: current.state().lastConnectedAt, lineGone: false, problem: null, failedStarts: 0, trouble: null }),
    whenUnsafe: (listener) => helperSupervisor().whenUnsafe(listener),
  };
}

/** The hub is going away: tell every helper first, and then give them a moment to finish. */
export function stopHelpersAsHubExits(helper: Pick<HelperSupervisor, 'stopNow'> | undefined, relays?: Pick<RelayLines, 'stopNow'>): void {
  const going = [helper?.stopNow() ?? null, ...(relays?.stopNow() ?? [])];
  for (const pid of going) waitUntilGone(pid);
}

/**
 * Waits, without letting anything else run, until a process told to stop has
 * stopped, or the wait is up. Used only as the hub exits, when nothing else
 * can run anyway.
 */
function waitUntilGone(pid: number | null): void {
  if (pid === null) return;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let waited = 0; waited < Math.min(EXIT_WAIT_MS, HELPER_STOP_MS); waited += 50) {
    try {
      // Linux says a process that has finished and not yet been collected is a "Z".
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      if (stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')) return;
    } catch {
      // Gone, or a computer with no /proc, where there is nothing to read: a short wait and done.
      if (waited >= 300 || process.platform === 'linux') return;
    }
    Atomics.wait(pause, 0, 0, 50);
  }
}

function later(ms: number, run: () => Promise<void>): () => void {
  const timer = setTimeout(() => { void run(); }, ms);
  // Waiting must not keep a hub that is shutting down alive.
  timer.unref();
  return () => clearTimeout(timer);
}

/** Notes how something stands only when that is not how it stood before. */
function noteChange(subject: string, words: string): void {
  state.stood ??= new Map();
  if (state.stood.get(subject) === words) return;
  state.stood.set(subject, words);
  noteRemote(subject, words);
}

/** Every ask of the service: how it went is noted when it is not how the last one of its kind went, and its clock is read. */
const askServiceAndNote: ServiceFetch = async (url, { timeoutMs, signal, ...init }) => {
  const asked = `service ${init.method} ${new URL(url).pathname.split('/').slice(0, 5).join('/')}`;
  const began = Date.now();
  try {
    const res = await askService(url, init, timeoutMs ?? SERVICE_TIMEOUT_MS, signal);
    const itsClock = Date.parse(res.headers.get('date') ?? '');
    if (Number.isFinite(itsClock)) state.clockAheadMs = Math.round((began + Date.now()) / 2) - itsClock;
    let why = '';
    if (res.status >= 400) {
      const body = await res.clone().json().catch(() => null) as { error?: { code?: unknown } } | null;
      why = typeof body?.error?.code === 'string' ? ` ${body.error.code}` : '';
    }
    noteChange(asked, `answered ${res.status}${why}`);
    return res;
  } catch (error) {
    if (!signal?.aborted) noteChange(asked, `no answer: ${whyItFailed(error)}`);
    throw error;
  }
};

/** The helper's download, with what stopped it noted. */
const fetchAndNote: HelperFetch = async (url, init) => {
  const from = `download from ${new URL(url).hostname}`;
  try {
    const res = await fetch(url, { ...init, cache: 'no-store' });
    noteRemote(from, `answered ${res.status}`);
    return res;
  } catch (error) {
    noteRemote(from, `no answer: ${whyItFailed(error)}`);
    throw error;
  }
};

export function remoteAccess(): RemoteAccessController {
  const serviceUrl = remoteServiceUrl();
  // One made before this hub knew where the service is can ask nobody. A grown-up may have turned the offer on
  // since (remote-access-kept-offer.ts), so that one, which never asked or started anything, is made again.
  const knowsNoService = state.service === null && serviceUrl !== null;
  if (state.controller && !knowsNoService) return state.controller;
  const helper = hasBothHelpers() ? remoteHelperFor() : null;
  if (!state.exitHook) {
    state.exitHook = true;
    process.once('exit', () => stopHelpersAsHubExits(state.helper, state.relays));
  }
  // A hub that starts with remote access off never starts a helper, so it looks for one left behind here.
  void stopStrayHelper();
  // One try each time: the controller already asks again at the pace the
  // service set, and a retry in between would break that pace. The
  // service never sends the hub elsewhere, so being sent elsewhere is
  // not an answer.
  const service = serviceUrl
    ? createRemoteService(
      serviceUrl,
      askServiceAndNote,
      ['cloudflared', 'frp'],
    )
    : null;
  state.service = service && {
    ...service,
    async hubStanding(hubKey) {
      const answer = await service.hubStanding(hubKey);
      if (answer.ok) state.renewCertificateAt = answer.renewCertificateAt;
      return answer;
    },
  };
  state.controller = createRemoteAccessController({
    service: state.service,
    siteFallback: remoteSiteFallback(),
    now: () => Date.now(),
    later,
    label: async () => hubName(await readConfig()),
    note(event) {
      noteRemote('link', event);
      audit({ action: event === 'linked' ? 'remote_access_linked' : 'remote_access_unlinked_elsewhere' });
    },
    line: {
      helper,
      helperVersion: remoteHelperVersion,
      files: {
        async check() {
          const needed = await helperFor();
          return needed?.kind === 'pinned' ? checkPinnedHelper(needed) : 'real';
        },
        async bring(stop) {
          const needed = await helperFor();
          return needed?.kind === 'pinned'
            ? fetchPinnedHelper(needed, fetchAndNote, AbortSignal.any([stop, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]))
            : { ok: false, problem: 'download' };
        },
        hasSecret: async () => await savedConnectorKind() !== null,
        kind: savedConnectorKind,
        saveSecret: saveConnector,
        removeSecret: removeConnector,
        removeAll: removeRemoteHelperDir,
      },
      door: {
        async open() {
          const opened = await openRemoteDoorForAccess();
          if (!opened.ok) noteRemote('door', `could not open on port ${opened.port}: ${opened.reason}`);
          return opened;
        },
        close: closeRemoteDoorForAccess,
        expect: expectReachCheck,
        arrived: reachCheckArrived,
        lastOpenedAt: () => remoteDoorFacts().lastSignedInAt,
        whereServiceSends: () => doorIsWhereServiceSends(),
      },
      certificate: {
        heldFor: async () => (await certificateHeldFor(Date.now()))?.host ?? null,
        obtain: certificateFrom,
      },
      process: state.process = anyHelper(),
      async knock(address, nonce) {
        if (!mayTryFamilyAddress(address, serviceUrl)) return;
        // The sign-in page's own question, which the door lets anyone ask. The answer is not read:
        // what counts is the number arriving at this hub's door.
        const how = await tryFamilyAddress(new URL(address).origin, '/api/auth/status', { [REACH_CHECK_HEADER]: nonce }, KNOCK_TIMEOUT_MS);
        noteRemote('address from outside', how);
      },
      nonce: () => randomBytes(24).toString('hex'),
      trace: (words) => noteRemote('remote access', words),
      block: async () => remoteAccessBlock(await outsideStanding()),
      note: (event) => audit(event === 'on' ? { action: 'remote_access_on' } : event === 'off' ? { action: 'remote_access_off' } : { action: 'remote_access_stopped', why: event }),
    },
  });
  return state.controller;
}

/** The helper for what the service handed this hub, or null when this computer has none. */
export async function helperFor(): Promise<RemoteHelper | null> {
  return await savedConnectorKind() === 'frp' ? relayHelperFor() : remoteHelperFor();
}

/** How the running parts are doing, for the diagnostics bundle. */
export function remoteAccessInnards() {
  return {
    helper: (state.process ?? helperSupervisor()).state(),
    relays: state.relays?.each() ?? [],
    service: state.service ?? null,
    renewCertificateAt: state.renewCertificateAt ?? null,
    clockAheadMs: state.clockAheadMs ?? null,
  };
}

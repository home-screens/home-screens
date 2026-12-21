import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as fs, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fetchWithTimeout } from './api-utils';
import { audit } from './audit';
import { getIpAllowlistConfig, passwordStandingForOutside } from './auth';
import { readConfig } from './config';
import { logger } from './logger';
import { createRemoteAccessController, type RemoteAccessController } from './remote-access-controller';
import { mayTryFamilyAddress, remoteServiceUrl, remoteSiteFallback } from './remote-access-offer';
import { hubLabel, remoteAccessBlock, type RemoteAccessStatus } from './remote-access-view';
import {
  closeRemoteDoorForAccess, expectReachCheck, openRemoteDoorForAccess, reachCheckArrived, remoteDoorFacts, REACH_CHECK_HEADER,
} from './remote-door';
import {
  checkPinnedHelper, ensureRemoteHelperDir, fetchPinnedHelper, hasHelperSecret, helperSecretPath, pinnedHelperPath,
  remoteHelperDir, removeHelperSecret, removeRemoteHelperDir, saveHelperSecret,
} from './remote-helper-file';
import { createHelperSupervisor, HELPER_STOP_MS, type HelperRun, type HelperSupervisor } from './remote-helper-process';
import { remoteHelperFor } from './remote-helper-release';
import { createRemoteService } from './remote-service';

/**
 * The one remote access controller of a running hub, with the real service,
 * the real clock, real timers, the real door and the real helper behind it.
 * Kept on `globalThis` so a module loaded twice (a route and the boot hook)
 * still shares one set of timers and one helper, and never asks the service
 * twice as often as it was told to.
 */

const log = logger('remote-access');

/** How long the hub waits on the service before calling it out of reach. */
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
  /** The process id of the helper this hub is running now, when it is. */
  helperPid?: number;
  exitHook?: boolean;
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
 * is the helper this hub is running right now.
 */
export async function stopStrayHelper(): Promise<void> {
  try {
    const pid = Number((await fs.readFile(pidFile(), 'utf8')).trim());
    // The note is of the helper that is running. It is not a stray, and its note stays.
    if (pid === state.helperPid) return;
    if (Number.isInteger(pid) && pid > 1 && (await commandLineOf(pid))?.includes(helperSecretPath())) {
      process.kill(pid, 'SIGTERM');
      log.info('A remote access helper left from before was told to stop.');
    }
  } catch {
    // No note of one, or it has gone already.
  }
  await fs.rm(pidFile(), { force: true }).catch(() => {});
}

function helperSupervisor(): HelperSupervisor {
  if (state.helper) return state.helper;
  const helper = remoteHelperFor();
  state.helper = createHelperSupervisor({
    spawn: (command, args, options) => spawn(command, args, { ...options, env: options.env as NodeJS.ProcessEnv }),
    now: () => Date.now(),
    later,
    path: process.env.PATH,
    log: (line) => log.info(line),
    async prepare(): Promise<HelperRun | null> {
      if (!helper) return null;
      // Every start, not only the first: a file changed since it was fetched is never run.
      if (helper.kind === 'pinned' && await checkPinnedHelper(helper) !== 'real') return null;
      const home = await ensureRemoteHelperDir();
      await stopStrayHelper();
      return {
        path: helper.kind === 'pinned' ? pinnedHelperPath(helper) : helper.path,
        secretFile: helperSecretPath(),
        statusPort: await freeLocalPort(),
        home,
        doorPort: remoteDoorFacts().port,
      };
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
    started(pid) {
      state.helperPid = pid ?? undefined;
      if (pid === null) void fs.rm(pidFile(), { force: true }).catch(() => {});
      else void fs.writeFile(pidFile(), String(pid), { mode: 0o600 }).catch(() => {});
    },
  });
  if (!state.exitHook) {
    state.exitHook = true;
    process.once('exit', () => stopHelperAsHubExits(state.helper));
  }
  return state.helper;
}

/** The hub is going away: tell the helper, and give it a moment to finish. */
export function stopHelperAsHubExits(helper: Pick<HelperSupervisor, 'stopNow'> | undefined): void {
  waitUntilGone(helper?.stopNow() ?? null);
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

export function remoteAccess(): RemoteAccessController {
  if (state.controller) return state.controller;
  const serviceUrl = remoteServiceUrl();
  const helper = remoteHelperFor();
  const supervisor = helperSupervisor();
  // A hub that starts with remote access off never starts a helper, so it looks for one left behind here.
  void stopStrayHelper();
  state.controller = createRemoteAccessController({
    service: serviceUrl
      // One try each time: the controller already asks again at the pace the
      // service set, and a retry in between would break that pace. The
      // service never sends the hub elsewhere, so being sent elsewhere is
      // not an answer.
      ? createRemoteService(serviceUrl, (url, init) => fetchWithTimeout(url, { ...init, timeout: SERVICE_TIMEOUT_MS, retries: 0, cache: 'no-store', redirect: 'error' }))
      : null,
    siteFallback: remoteSiteFallback(),
    now: () => Date.now(),
    later,
    label: async () => hubLabel((await readConfig()).displays, os.hostname()),
    note: (event) => audit({ action: event === 'linked' ? 'remote_access_linked' : 'remote_access_unlinked_elsewhere' }),
    line: {
      helper,
      files: {
        check: async () => (helper?.kind === 'pinned' ? checkPinnedHelper(helper) : 'real'),
        bring: async (stop) => (helper?.kind === 'pinned'
          ? fetchPinnedHelper(helper, (url, init) => fetch(url, { ...init, cache: 'no-store' }), AbortSignal.any([stop, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]))
          : { ok: false, problem: 'download' }),
        hasSecret: hasHelperSecret,
        saveSecret: saveHelperSecret,
        removeSecret: removeHelperSecret,
        removeAll: removeRemoteHelperDir,
      },
      door: {
        open: () => openRemoteDoorForAccess(),
        close: closeRemoteDoorForAccess,
        expect: expectReachCheck,
        arrived: reachCheckArrived,
        lastOpenedAt: () => remoteDoorFacts().lastSignedInAt,
      },
      process: {
        start: () => supervisor.start(),
        state: () => supervisor.state(),
        whenUnsafe: (listener) => supervisor.whenUnsafe(listener),
        async stop() {
          await supervisor.stop();
          await stopStrayHelper();
        },
      },
      async knock(address, nonce) {
        if (!mayTryFamilyAddress(address, serviceUrl)) return;
        try {
          // The sign-in page's own question, which the door lets anyone ask. The answer is not read:
          // what counts is the number arriving at this hub's door.
          const res = await fetch(`${new URL(address).origin}/api/auth/status`, {
            headers: { [REACH_CHECK_HEADER]: nonce }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(KNOCK_TIMEOUT_MS),
          });
          await res.body?.cancel().catch(() => {});
        } catch {
          // Not answering yet.
        }
      },
      nonce: () => randomBytes(24).toString('hex'),
      block: async () => remoteAccessBlock(await outsideStanding()),
      note: (event) => audit(event === 'on' ? { action: 'remote_access_on' } : event === 'off' ? { action: 'remote_access_off' } : { action: 'remote_access_stopped', why: event }),
    },
  });
  return state.controller;
}

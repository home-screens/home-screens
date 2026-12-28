import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn, type ChildProcess } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { remoteAccess, stopHelpersAsHubExits, stopStrayHelper } from '../remote-access-runtime';
import { helperSecretPath, remoteHelperDir } from '../remote-helper-file';
import { silenceConsole } from '@/test-utils';

/**
 * The parts of the running hub that only real processes can show: the note
 * of which helper is running, a helper left behind by a hub that died, and
 * the hub telling its helper to stop as it goes away. The processes here are
 * real ones that do nothing but wait.
 */

silenceConsole();

const PID_FILE = () => path.join(remoteHelperDir(), 'helper.pid');
const runtime = () => (globalThis as Record<symbol, { controller?: unknown; helper?: unknown; running?: Map<string, number>; } | undefined>)[Symbol.for('home-screens.remote-access.v1')]!;
const started: ChildProcess[] = [];

/** A process that waits, started with these words after it, as a helper is started with its secret file. */
function waiting(...words: string[]): ChildProcess & { pid: number } {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...words], { stdio: 'ignore' });
  started.push(child);
  return child as ChildProcess & { pid: number };
}

const ended = (child: ChildProcess, withinMs = 5_000) => new Promise<string | number | null>((resolve, reject) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve(child.signalCode ?? child.exitCode);
  const timer = setTimeout(() => reject(new Error('still running')), withinMs);
  child.once('exit', (code, signal) => { clearTimeout(timer); resolve(signal ?? code); });
});

const stillRunning = async (child: ChildProcess) => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return child.exitCode === null && child.signalCode === null;
};

async function noteOf(pid: number | string): Promise<void> {
  await fs.mkdir(remoteHelperDir(), { recursive: true });
  await fs.writeFile(PID_FILE(), String(pid));
}

const noteThere = () => fs.stat(PID_FILE()).then(() => true, () => false);

beforeEach(async () => {
  await fs.rm(remoteHelperDir(), { recursive: true, force: true });
  delete runtime().running;
});

afterEach(async () => {
  for (const child of started.splice(0)) child.kill('SIGKILL');
  delete runtime().controller;
  delete runtime().helper;
  delete runtime().running;
  vi.unstubAllEnvs();
});

describe('a helper left running by a hub that stopped without stopping it', () => {
  it('is told to stop, and the note of it is cleared', async () => {
    const stray = waiting('tunnel', 'run', '--token-file', helperSecretPath());
    await noteOf(stray.pid);
    await stopStrayHelper();
    expect(await ended(stray)).toBe('SIGTERM');
    expect(await noteThere()).toBe(false);
  });

  it('is told to stop when it holds a line to a relay, by that line\'s own settings', async () => {
    const settings = path.join(remoteHelperDir(), 'relay-line-203.0.113.1.json');
    const stray = waiting('-c', settings);
    await fs.mkdir(remoteHelperDir(), { recursive: true });
    await fs.writeFile(settings.replace('.json', '.pid'), String(stray.pid));
    await stopStrayHelper();
    expect(await ended(stray)).toBe('SIGTERM');
    expect(await fs.readdir(remoteHelperDir())).toEqual([]);
  });

  it('leaves alone a process that was not started with this hub\'s own secret file, whatever the note says', async () => {
    const other = waiting('tunnel', 'run', '--token-file', '/somewhere/else/secret');
    await noteOf(other.pid);
    await stopStrayHelper();
    expect(await stillRunning(other)).toBe(true);
    // The number has been given to something else since: the note is out of date and goes.
    expect(await noteThere()).toBe(false);
  });

  it('leaves alone the helper this hub is running now, and keeps the note of it', async () => {
    const mine = waiting('tunnel', 'run', '--token-file', helperSecretPath());
    await noteOf(mine.pid);
    runtime().running = new Map([[path.join(remoteHelperDir(), 'helper.pid'), mine.pid!]]);
    await stopStrayHelper();
    expect(await stillRunning(mine)).toBe(true);
    expect(await noteThere()).toBe(true);
  });

  it.each(['', 'not a number', '0', '1', '-5', '12.5'])('touches nothing for a note that reads "%s"', async (words) => {
    await noteOf(words);
    await expect(stopStrayHelper()).resolves.toBeUndefined();
    expect(await noteThere()).toBe(false);
  });

  it('does nothing, and makes no folder, on a hub that never had a helper', async () => {
    await stopStrayHelper();
    expect(await fs.stat(remoteHelperDir()).catch(() => null)).toBeNull();
  });

  it('is looked for as the hub starts, even with remote access off, when no helper will ever be started', async () => {
    const stray = waiting('tunnel', 'run', '--token-file', helperSecretPath());
    await noteOf(stray.pid);
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    vi.stubEnv('HS_REMOTE_HELPER_PATH', '/opt/home-screens/remote-helper');
    vi.stubEnv('HS_RELAY_HELPER_PATH', '/opt/home-screens/relay-helper');
    delete runtime().controller;
    delete runtime().helper;
    // The hub's start: the controller is made, and nothing is turned on.
    remoteAccess();
    expect(await ended(stray)).toBe('SIGTERM');
  });
});

describe('the hub going away', () => {
  it('tells the helper to stop and waits a moment for it, without waiting for ever', async () => {
    const helper = waiting('tunnel', 'run');
    const began = Date.now();
    stopHelpersAsHubExits({
      stopNow() {
        helper.kill('SIGTERM');
        return helper.pid;
      },
    });
    expect(Date.now() - began).toBeLessThan(4_500);
    expect(await ended(helper)).toBe('SIGTERM');
  });

  it('has nothing to wait for when no helper is running, or none was ever made', () => {
    const began = Date.now();
    stopHelpersAsHubExits({ stopNow: () => null });
    stopHelpersAsHubExits(undefined);
    expect(Date.now() - began).toBeLessThan(100);
  });

  it('is hooked to the hub\'s own exit once, however many times the controller is made', () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    vi.stubEnv('HS_REMOTE_HELPER_PATH', '/opt/home-screens/remote-helper');
    vi.stubEnv('HS_RELAY_HELPER_PATH', '/opt/home-screens/relay-helper');
    remoteAccess();
    const hooked = process.listenerCount('exit');
    delete runtime().controller;
    delete runtime().helper;
    remoteAccess();
    expect(process.listenerCount('exit')).toBe(hooked);
    expect(hooked).toBeGreaterThan(0);
  });
});

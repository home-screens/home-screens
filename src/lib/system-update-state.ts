/**
 * Reading where a Raspberry Pi update stands. Apart from `system-update.ts`,
 * which starts one, so the Home Screens updater can ask without the two
 * importing each other.
 */
import { execFile } from 'child_process';
import { existsSync, promises as fs, readFileSync } from 'fs';
import path from 'path';
import { getDataRoot } from './data-transaction';
import { getHostCapabilities, type HostCapabilities } from './host-capabilities';
import { createJsonStore } from './json-store';
import {
  currentCheck, isRunActive, parseSystemUpdateRun, settleRun, wallShouldSayUpdating,
  type SystemUpdateCheck, type SystemUpdateRun,
} from './system-update-rules';

const UNIT = 'home-screens-system-update';

/** The `code` of a 409 while the Raspberry Pi is being updated; `refusals.system.updating` has the words. */
export const SYSTEM_UPDATING_CODE = 'system.updating';

interface Shared {
  copying: boolean;
  checking: Promise<boolean> | null;
}

// On globalThis for the same reason as the upgrade lock: the boot hook and the
// routes can hold separate copies of this module.
const key = Symbol.for('home-screens.system-update.v1');
const globals = globalThis as typeof globalThis & { [key]?: Shared };
export const shared: Shared = globals[key] ??= { copying: false, checking: null };

let isPi: boolean | null = null;

/**
 * A Raspberry Pi with apt and systemd, not Docker. Other computers are left
 * out on purpose: the way back from a bad kernel is the Pi's own.
 */
export function canUpdateSystem(): boolean {
  if (!getHostCapabilities().systemSettings) return false;
  if (isPi === null) {
    try {
      isPi = readFileSync('/proc/device-tree/model', 'utf8').includes('Raspberry Pi')
        && existsSync('/usr/bin/apt-get') && existsSync('/usr/bin/systemd-run');
    } catch {
      isPi = false;
    }
  }
  return isPi;
}

/** `getHostCapabilities` with what only a look at the computer can tell. */
export function hostCapabilitiesHere(): HostCapabilities {
  return { ...getHostCapabilities(), systemUpdates: canUpdateSystem() };
}

const dataFile = (name: string) => path.join(getDataRoot(), 'data', name);

/** The record as it is written, without asking whether it is still true. */
export async function readRecord(): Promise<SystemUpdateRun | null> {
  try {
    return parseSystemUpdateRun(JSON.parse(await fs.readFile(dataFile('system-update.json'), 'utf8')));
  } catch {
    return null;
  }
}

export function unitActive(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('systemctl', ['is-active', '--quiet', UNIT], { timeout: 5_000 }, (err) => resolve(!err));
  });
}

async function currentBootId(): Promise<string> {
  return fs.readFile(process.env.HS_BOOT_ID_PATH || '/proc/sys/kernel/random/boot_id', 'utf8').then((id) => id.trim(), () => '');
}

export async function readSystemUpdateRun(now: number = Date.now()): Promise<SystemUpdateRun | null> {
  const run = await readRecord();
  if (!run || !isRunActive(run)) return run;
  const [bootId, active] = await Promise.all([currentBootId(), unitActive()]);
  return settleRun(run, { bootId, unitActive: active, now });
}

export async function isSystemUpdateActive(): Promise<boolean> {
  if (shared.copying || isRunActive(await readSystemUpdateRun())) return true;
  // The script is at work before its first word is in the record.
  return canUpdateSystem() && await unitActive();
}

/**
 * For the heartbeat, every 3 s from the one wall this is about: a file read,
 * and no more unless an update is running. Then it also leaves word that this
 * screen checked in, which is how the script knows the wall is back.
 */
export async function noteOwnScreen(): Promise<boolean> {
  const run = await readRecord();
  if (!isRunActive(run)) return false;
  await fs.writeFile(dataFile('system-update-wall'), '').catch(() => {});
  return wallShouldSayUpdating(run) && wallShouldSayUpdating(await readSystemUpdateRun());
}

/**
 * Write down what the last look amounts to now. What an update changed about
 * it is known only from that update's record, which is about to go.
 */
export async function keepCurrentCheck(): Promise<void> {
  const check = await readSystemUpdateCheck();
  const current = currentCheck(check, await readSystemUpdateRun());
  if (current && current !== check) await writeSystemUpdateCheck(current);
}

export async function forgetSystemUpdateRun(): Promise<void> {
  await keepCurrentCheck();
  await fs.rm(dataFile('system-update.json'), { force: true });
}

/** The end of the log, for "Show details" and the diagnostics download. */
export async function readSystemUpdateLog(maxBytes: number): Promise<string> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(dataFile('system-update.log'));
    const { size } = await handle.stat();
    const length = Math.min(size, maxBytes);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.toString('utf8');
  } catch {
    return '';
  } finally {
    await handle?.close();
  }
}

const checkStore = createJsonStore<SystemUpdateCheck | null>({
  path: 'data/system-update-check.json',
  defaultValue: null,
  transient: true,
});

export async function readSystemUpdateCheck(): Promise<SystemUpdateCheck | null> {
  const value = await checkStore.read();
  return value && Array.isArray(value.packages) ? value : null;
}

export function writeSystemUpdateCheck(check: SystemUpdateCheck): Promise<void> {
  return checkStore.write(check);
}

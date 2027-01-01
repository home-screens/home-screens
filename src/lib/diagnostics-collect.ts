/**
 * Gathers everything a developer typically needs to triage a Home Screens
 * install into one ZIP: redacted config, secrets presence map, system stats
 * snapshot, per-display status/hw/browser/console, last journalctl slice,
 * installed plugin manifests, recent telemetry metadata, and a grepped error
 * summary. Used by the download (`/api/system/diagnostics`) and by "Send to
 * support" (`/api/remote-access/support`), which leaves the family's setup out.
 *
 * Flow:
 *   1. Broadcast `dump-console-log` to every known display.
 *   2. Poll `getConsoleLog` every 500 ms for up to 5 s so displays that are
 *      actually online have a chance to upload their buffer.
 *   3. Gather all other inputs in parallel.
 *   4. Hand everything to `composeDiagnosticsBundle`.
 */

import type { NextRequest } from 'next/server';
import { spawn } from 'child_process';
import os from 'os';
import { promises as fs } from 'fs';
import type { Readable } from 'stream';
import { getHostCapabilities, getInstallType } from '@/lib/host-capabilities';
import { serverLogTail } from '@/lib/server-log-tail';
import { readConfig } from '@/lib/config';
import { MAIN_DISPLAY_ID } from '@/lib/display-filter';
import { OWN_SCREEN_CHECK_FILE } from '@/lib/own-screen-check';
import { getSecretStatus, readSecrets } from '@/lib/secrets';
import { readTelemetryData } from '@/lib/telemetry';
import { getInstalledPlugins } from '@/lib/plugins';
import { privateValuesIn, redactConfig } from '@/lib/config-redactor';
import { getLocalHardwareStats } from '@/lib/hardware-stats-server';
import { getPackageVersion } from '@/lib/version';
import { readBuildInfo } from '@/lib/build-info';
import { readSystemUpdateCheck, readSystemUpdateLog, readSystemUpdateRun } from './system-update-state';
import { readAutoUpdateState } from '@/lib/auto-update-state';
import { readAutoBackupState } from '@/lib/auto-backup-state';
import { readAutoBackupSecrets } from '@/lib/auto-backup-secrets';
import { readFailedUpdate } from '@/lib/upgrade-failed-state';
import { getStorageStatus, type StorageStatus } from '@/lib/storage-health';
import { summarizeLogErrors } from '@/lib/diagnostics-errors';
import { logger } from '@/lib/logger';
import { collectRemoteAccess } from '@/lib/remote-access-collect';
import { checkedUpdateChannel, classifyVersion, parseUpdateChannel } from '@/lib/semver';
import {
  clearConsoleLog,
  enqueueCommand,
  getAllDisplayStatuses,
  getConsoleLog,
  type DisplayStatus,
} from '@/lib/display-commands';
import {
  composeDiagnosticsBundle,
  type BundleDisplayEntry,
  type BundlePlugin,
} from '@/lib/diagnostics-bundle';

const log = logger('diagnostics');

const CONSOLE_LOG_WAIT_MS = 5_000;
const CONSOLE_LOG_POLL_MS = 500;
const JOURNAL_LINES = 500;
/** Defensive upper bound for the journal text carried in the bundle. */
const JOURNAL_MAX_BYTES = 1_000_000;

/**
 * Runs `journalctl -u home-screens` and captures the last N lines. Always
 * resolves with a string: on missing binary / non-zero exit, we embed a
 * short diagnostic (plus a hint for the systemd-journal group fix) in
 * place of the log so the bundle is still useful on non-systemd hosts.
 */
function runJournalctl(): Promise<string> {
  // Docker keeps the app's log, not a journal; the app's own tail of it is
  // the same lines `docker logs` shows.
  if (getInstallType() === 'docker') {
    const tail = serverLogTail();
    return Promise.resolve(
      'Home Screens runs in Docker here. These are the lines it printed since it last started ' +
        '(the newest 500). The full log: run "docker compose logs" on the computer running Docker.\n\n' +
        (tail || '(nothing printed yet)'),
    );
  }
  return journalctl(['-u', 'home-screens', '--no-pager', '-n', String(JOURNAL_LINES)]);
}

/**
 * The journal tags the kiosk's own scripts write under. None of them is a
 * unit, so `-u home-screens` never shows them, and they are where a screen
 * that stays black, sideways or dark explains itself.
 */
const KIOSK_JOURNAL_TAGS = [
  'home-screens-kiosk-check',
  'home-screens-outputs',
  'home-screens-kanshi',
  'home-screens-power',
  'home-screens-kiosk-update',
];
const KIOSK_JOURNAL_LINES = 300;
const KIOSK_CHECK_FILE = OWN_SCREEN_CHECK_FILE;

function runKioskJournal(): Promise<string> {
  if (getInstallType() === 'docker') {
    return Promise.resolve('Home Screens runs in Docker here and shows nothing on this computer\'s own screen.\n');
  }
  return journalctl([
    ...KIOSK_JOURNAL_TAGS.flatMap((tag) => ['-t', tag]),
    '--no-pager',
    '-n',
    String(KIOSK_JOURNAL_LINES),
  ]);
}

/** What the kiosk check last wrote (scripts/system-files/kiosk-check.sh), or why there is nothing. */
async function readKioskCheck(): Promise<string> {
  if (getInstallType() === 'docker') {
    return 'Home Screens runs in Docker here and shows nothing on this computer\'s own screen.\n';
  }
  try {
    return await fs.readFile(KIOSK_CHECK_FILE, 'utf-8');
  } catch {
    return (
      `No check has run since this computer started (${KIOSK_CHECK_FILE} is not there).\n` +
      'It first runs 90 seconds after start, on a Raspberry Pi set up by the installer. ' +
      'A laptop or a server running Home Screens has no such check.\n'
    );
  }
}

function journalctl(args: string[]): Promise<string> {
  return new Promise((resolve) => {
    let proc;
    try {
      proc = spawn('journalctl', args);
    } catch (err) {
      resolve(
        `journalctl is not available: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    proc.stdout?.on('data', (c: Buffer) => out.push(c));
    proc.stderr?.on('data', (c: Buffer) => err.push(c));
    proc.on('error', (e) => {
      resolve(`journalctl is not installed or not on PATH: ${e.message}`);
    });
    proc.on('close', (code: number | null) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8'));
      } else {
        const stderr = Buffer.concat(err).toString('utf8').slice(0, 500);
        resolve(
          `journalctl unavailable (exit ${code}).\n` +
            `stderr: ${stderr}\n\n` +
            'Fix: update Home Screens, which lets the service read the system log, or run this as the account ' +
            'Home Screens runs as: sudo usermod -aG systemd-journal "$USER" && sudo systemctl restart home-screens',
        );
      }
    });
  });
}

/**
 * Map installed plugins into the bundle's BundlePlugin shape. We keep only
 * the InstalledPlugin metadata (id/version/source) plus a manifest excerpt
 * with any *Url fields stripped, since URLs can carry tokens or hostnames
 * users would rather not ship to a stranger.
 */
async function loadPlugins(): Promise<BundlePlugin[]> {
  const installed = await getInstalledPlugins().catch(() => null);
  if (!installed?.plugins) return [];

  return installed.plugins.map((p) => ({
    id: p.id,
    version: p.version ?? 'unknown',
    // InstalledPlugin doesn't carry the full manifest: emit the metadata we
    // do have, with any *url fields dropped (the externalUrl can contain
    // the tarball host). Authors with sensitive install URLs get redaction
    // without a second code path.
    manifestExcerpt: Object.fromEntries(
      Object.entries({
        id: p.id,
        version: p.version,
        moduleType: p.moduleType,
        enabled: p.enabled,
        installedAt: p.installedAt,
        source: p.source,
      }).filter(([k, v]) => v !== undefined && !/url$/i.test(k)),
    ),
  }));
}

/**
 * Fan `dump-console-log` out to each configured display's own queue and poll
 * the shared `consoleLogMap` every 500 ms for up to 5 s. Returns a record
 * keyed by display ID where each value is the uploaded entries (or `null`
 * when the display did not respond in time: the composer renders that as a
 * "[timeout]" note in the bundle).
 *
 * We enqueue per-ID instead of using the `'all'` broadcast because broadcast
 * only reaches displays already tracked in `knownDisplays` (those that have
 * polled since the last hub restart). A display adopted in config but offline
 * or freshly-booted would miss the solicit under the broadcast path, and the
 * diagnostics bundle would silently drop its console log.
 */
async function solicitConsoleLogs(
  displayIds: string[],
): Promise<Record<string, ReturnType<typeof getConsoleLog>>> {
  const result: Record<string, ReturnType<typeof getConsoleLog>> = {};
  if (displayIds.length === 0) return result;

  for (const id of displayIds) {
    result[id] = null;
    // Evict any previous bundle's cached log BEFORE enqueueing the dump;
    // otherwise the poll loop below returns the stale entries instantly
    // and never waits for the fresh upload this bundle is soliciting.
    clearConsoleLog(id);
    enqueueCommand(id, 'dump-console-log');
  }
  // Single-display clients poll without a ?display= parameter and
  // drain the __default__ queue, so also push there when we fell back to
  // the conventional main ID. This is the one case where a single
  // solicit must land in two queues.
  if (displayIds.length === 1 && displayIds[0] === MAIN_DISPLAY_ID) {
    enqueueCommand(undefined, 'dump-console-log');
  }

  const deadline = Date.now() + CONSOLE_LOG_WAIT_MS;
  while (Date.now() < deadline) {
    let pending = false;
    for (const id of displayIds) {
      if (result[id]) continue;
      const logs = getConsoleLog(id);
      if (logs) {
        result[id] = logs;
      } else {
        pending = true;
      }
    }
    if (!pending) break;
    await new Promise((r) => setTimeout(r, CONSOLE_LOG_POLL_MS));
  }
  return result;
}

/**
 * The ZIP as a stream. `request` is the signed-in one being answered: the
 * stats route is asked with it. With `forSupport` the family's setup stays
 * at home, and so does every password, key and private address the hub knows,
 * wherever a log repeats it.
 */
export async function collectDiagnostics(request: NextRequest, { forSupport = false }: { forSupport?: boolean } = {}): Promise<Readable> {
  const config = await readConfig();
  // Multi-display installs enumerate the registry; single-display
  // installs fall back to the conventional main ID so we still dump
  // whatever status/console data the lone display has posted.
  const displayIds =
    config.displays && config.displays.length > 0
      ? config.displays.map((d) => d.id)
      : [MAIN_DISPLAY_ID];

  const [
    statuses,
    consoleLogs,
    secretsStatus,
    secretsResolved,
    systemStatsJson,
    telemetryRecent,
    journal,
    plugins,
    hubHardware,
    packageVersion,
    buildInfo,
    autoUpdate,
    failedUpdate,
    autoBackup,
    autoBackupDestination,
    kioskCheckText,
    kioskJournal,
    remote,
    systemUpdate,
    systemUpdateCheck,
    systemUpdateLog,
  ] = await Promise.all([
    Promise.resolve(getAllDisplayStatuses()),
    solicitConsoleLogs(displayIds),
    getSecretStatus().catch(() => ({} as Record<string, boolean>)),
    readSecrets().catch(() => ({} as Record<string, string>)),
    // Invoke the stats route handler directly so we don't pay for an HTTP
    // round-trip (or need a base URL) just to embed the JSON.
    import('@/app/api/system/stats/route')
      .then(async (m) => {
        const res = await m.GET(request);
        return res.json();
      })
      .catch(() => null),
    readTelemetryData().catch(() => null),
    runJournalctl(),
    loadPlugins(),
    getLocalHardwareStats().catch(() => null),
    getPackageVersion().catch(() => process.env.npm_package_version ?? 'unknown'),
    readBuildInfo(),
    readAutoUpdateState().catch(() => null),
    readFailedUpdate(),
    readAutoBackupState().catch(() => null),
    // Only the kind of storage folder: its address and sign-in stay on the hub.
    readAutoBackupSecrets().then((secrets) => secrets.destination?.kind ?? null).catch(() => null),
    readKioskCheck(),
    runKioskJournal(),
    // A bundle without it is still worth having, and says why it is missing.
    collectRemoteAccess().catch((error: unknown) => {
      log.error('Remote access could not be looked at for the diagnostics bundle.', error);
      return 'failed' as const;
    }),
    readSystemUpdateRun().catch(() => null),
    readSystemUpdateCheck().catch(() => null),
    readSystemUpdateLog(JOURNAL_MAX_BYTES / 2),
  ]);
  const remoteAccess = remote === 'failed' ? null : remote;

  const knownSecretValues = Object.values(secretsResolved).filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  const redactedConfig = redactConfig(config, { knownSecretValues });

  // The first display (or "main" in single-display mode) typically runs on the hub
  // itself, so fall back to the in-process hub hardware snapshot when its
  // reporter hasn't posted. Remote display-only Pis keep strict reporter-or-
  // null semantics: we can't read their /proc from here.
  const hubDisplayId = displayIds[0];
  const displays: BundleDisplayEntry[] = displayIds.map((id) => {
    const status: DisplayStatus | null = statuses.get(id) ?? null;
    const log = consoleLogs[id];
    const hwStats =
      status?.hwStats ?? (id === hubDisplayId ? hubHardware : null);
    return {
      id,
      status,
      hwStats,
      browserStats: status?.browserStats ?? null,
      consoleLog: log ?? null,
      consoleLogNote: log ? null : '[timeout] Display did not respond within 5s',
    };
  });

  // Clamp the journal to 1 MB so a noisy host can't dominate the archive.
  // Per-display console buffers and the redacted config carry their own
  // intrinsic caps (MAX_ENTRIES in the console-log route, redacted secret
  // values stripped from config). The result is a bundle that's comfortably
  // under the low megabytes in the common case without needing a mid-stream
  // abort or a cumulative size accumulator here.
  const journalTruncated = journal.length > JOURNAL_MAX_BYTES;
  const journalKept = journalTruncated
    ? journal.slice(-JOURNAL_MAX_BYTES)
    : journal;
  const journalText = remoteAccess ? remoteAccess.hide(journalKept) : journalKept;

  const capabilities = getHostCapabilities();
  // Stated in the summary whatever the log kept: the same check /api/health makes.
  const storage = await getStorageStatus().catch((): StorageStatus => 'ok');
  return composeDiagnosticsBundle({
    ...(forSupport ? { forSupport: { hide: [...knownSecretValues, ...privateValuesIn(config)].sort((a, b) => b.length - a.length) } } : {}),
    meta: {
      version: packageVersion,
      // A report from a test build reads differently from one on a release,
      // and the reporter's channel says whether they chose to be there.
      buildChannel: classifyVersion(packageVersion),
      // The channel the update check really looks in, as Settings shows it:
      // an install that cannot update itself follows its image's own kind,
      // whatever a restored setting says.
      updateChannel: checkedUpdateChannel(
        parseUpdateChannel(config.settings?.updateChannel),
        packageVersion,
        capabilities.selfUpdate,
      ),
      install: capabilities.install,
      selfUpdate: capabilities.selfUpdate,
      build: buildInfo,
      generatedAt: new Date().toISOString(),
      node: process.version,
      timeZoneData: process.versions.tz ?? null,
      platform: `${os.platform()}-${os.arch()}`,
      truncated: journalTruncated ? ['logs/journalctl-home-screens.log'] : undefined,
    },
    redactedConfig,
    secretsStatus,
    systemStats: systemStatsJson,
    displays,
    journalctlText: journalText,
    kioskCheckText,
    kioskJournalText: kioskJournal.slice(-JOURNAL_MAX_BYTES),
    plugins,
    telemetryRecent,
    // "Why did my wall not update overnight" is answered here.
    // "Why did my backup not run" too. The record holds no password.
    updates: { autoUpdate, failedUpdate, autoBackup, autoBackupDestination, systemUpdate, systemUpdateCheck },
    errorsSummary: (remote === 'failed' ? 'Remote access: could not be looked at.\n\n' : remoteAccess ? `${remoteAccess.summary}\n` : '')
      + summarizeLogErrors(journalText, storage, JOURNAL_LINES),
    remoteAccess,
    systemUpdateLog,
  });
}

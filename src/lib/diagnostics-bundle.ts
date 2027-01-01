/**
 * Streams a diagnostics bundle as a ZIP. Pure composer: takes an already-
 * gathered input shape and returns a Readable stream of ZIP bytes. The
 * endpoint layer (src/app/api/system/diagnostics/route.ts) is responsible
 * for gathering the input (reading config, journalctl, plugins, etc.).
 */

import type { SystemUpdateCheck, SystemUpdateRun } from './system-update-rules';
import type { StorageKind } from './storage-destination';
import { ZipArchive } from 'archiver';
import { Readable } from 'stream';
import type { ScreenConfiguration } from '@/types/config';
import type { DisplayStatus } from '@/lib/display-commands';
import type { HardwareStats, BrowserStats, ConsoleLogEntry } from '@/lib/hardware-stats';
import type { UpdateChannel } from '@/lib/semver';
import type { InstallType } from '@/lib/host-capabilities';
import type { BuildInfo } from '@/lib/build-info';
import type { AutoUpdateState } from '@/lib/auto-update-policy';
import type { AutoBackupState } from './auto-backup-state';
import type { FailedUpdate } from '@/lib/upgrade-failed-state';
import { hideFromBundle } from '@/lib/remote-access-report';

export interface BundleMeta {
  version: string;
  /** Which channel the running build belongs to, by version shape. */
  buildChannel: UpdateChannel;
  /** The channel the update check looks in (`checkedUpdateChannel`). */
  updateChannel: UpdateChannel;
  /** A Pi (or other device install) or the Docker image. */
  install: InstallType;
  /** False when updates are done outside the app (a Docker image is pulled anew). */
  selfUpdate: boolean;
  /** Provenance stamped into the tarball by CI; null on git checkouts. */
  build: BuildInfo | null;
  generatedAt: string;
  node: string;
  /** The time zone data release Node carries ("2026e"); null when it says none. */
  timeZoneData: string | null;
  platform: string;
  /**
   * Non-empty when one or more inputs were truncated by a per-input cap
   * (currently only the journalctl text is capped, at 1 MB). Surfaces in
   * the UI and in the bundle README.
   */
  truncated?: string[];
}

export interface BundleDisplayEntry {
  id: string;
  status: DisplayStatus | null;
  hwStats: HardwareStats | null;
  browserStats: BrowserStats | null;
  consoleLog: ConsoleLogEntry[] | null;
  /** When console log is null, a short note for console.log (e.g. "[timeout]"). */
  consoleLogNote: string | null;
}

export interface BundlePlugin {
  id: string;
  version: string;
  manifestExcerpt: Record<string, unknown>;
}

export interface BundleInput {
  /**
   * Set for a bundle that is sent to Home Screens support, which people there
   * read: the family's setup (config, which services are connected, telemetry
   * id, screen names) is left out, and each of `hide` is taken out of every file, in this order: the longest first,
   * so one inside another is not left half there.
   */
  forSupport?: { hide: string[] };
  meta: BundleMeta;
  redactedConfig: ScreenConfiguration;
  secretsStatus: Record<string, boolean>;
  systemStats: unknown;
  displays: BundleDisplayEntry[];
  journalctlText: string;
  /**
   * What scripts/system-files/kiosk-check.sh last found about this computer's
   * own screen, or a line saying why there is nothing to show.
   */
  kioskCheckText: string;
  /** The journal lines the kiosk's own scripts wrote (screen settings, panel power, display updates, the kiosk check). */
  kioskJournalText: string;
  plugins: BundlePlugin[];
  telemetryRecent: unknown;
  /** The last automatic update run, the last update that was undone, the automatic backup record, and the kind of storage folder backups go to. */
  updates: {
    autoUpdate: AutoUpdateState | null;
    failedUpdate: FailedUpdate | null;
    autoBackup?: AutoBackupState | null;
    autoBackupDestination?: StorageKind | null;
    systemUpdate?: SystemUpdateRun | null;
    systemUpdateCheck?: SystemUpdateCheck | null;
  };
  /** The end of the last Raspberry Pi update's log; empty when there has been none. */
  systemUpdateLog?: string;
  errorsSummary: string;
  /** How remote access is doing and what happened to it, already safe to share. Null on a hub that never used it. */
  remoteAccess: { report: string; history: string } | null;
}

const REMOTE_ACCESS_FILES = `- \`remote-access.json\`: how remote access is doing, and how everything it depends on answered when this bundle was made (names, ports, certificates, the clock, the service, the family's address asked for from outside). The address, keys and passes are left out; \`connector.id\` is what the service knows this hub by
- \`logs/remote-access-history.log\`: what happened to remote access, across restarts
`;

const SETUP_FILES = `- \`config-redacted.json\`: user's configuration with secrets removed
- \`secrets-status.json\`: which integration keys are configured (booleans only)
`;

/** The stats with what describes the family's setup taken out: what is on their screens, and the id telemetry knows them by. */
function statsForSupport(stats: unknown): unknown {
  if (!stats || typeof stats !== 'object') return stats;
  const { app, telemetry: _telemetry, ...running } = stats as Record<string, unknown>;
  // What the hub's modules file turns off says nothing about the family, and
  // is the first thing to know about a module that "is missing".
  const moduleOffer = (app as { moduleOffer?: unknown } | undefined)?.moduleOffer;
  return moduleOffer ? { ...running, moduleOffer } : running;
}

/** A display's status without the names the family gave its screens and profiles. */
function statusForSupport(status: DisplayStatus | null): unknown {
  if (!status) return null;
  const { activeProfile: _profile, currentScreen, ...running } = status;
  return { ...running, currentScreen: { index: currentScreen?.index } };
}

function renderReadme(input: BundleInput): string {
  const displays = input.displays.map((d) => `- **${d.id}**`).join('\n');
  const { buildChannel, updateChannel } = input.meta;
  const updates = input.meta.selfUpdate
    ? `updates from the ${updateChannel} channel`
    : `does not update itself, checks the ${updateChannel} channel`;
  const appLog = input.meta.install === 'docker'
    ? 'the last 500 lines Home Screens printed since it started (Docker keeps no journal; the full log is `docker compose logs`)'
    : 'last 500 systemd journal lines';
  return `# Home Screens diagnostics bundle

Generated: ${input.meta.generatedAt}
Version:   ${input.meta.version} (${buildChannel} build, ${updates})
Build:     ${input.meta.build ? `${input.meta.build.sha.slice(0, 12)} at ${input.meta.build.builtAt}` : 'no build-info.json (git checkout or pre-stamp tarball)'}
Platform:  ${input.meta.platform} (node ${input.meta.node}${input.meta.timeZoneData ? `, time zone data ${input.meta.timeZoneData}` : ''})

## Contents

- \`meta.json\`: bundle version, timestamp, truncation notes
${input.forSupport ? '' : SETUP_FILES}- \`system-stats.json\`: snapshot from GET /api/system/stats
- \`displays/<id>/\`: per-display status, hw stats, browser stats, console log
- \`logs/journalctl-home-screens.log\`: ${appLog}
- \`logs/kiosk-check.txt\`: whether this computer's own screen is showing Home Screens, and which part is missing when it is not. Read this first for a black screen: the service can be healthy while the screen shows nothing
- \`logs/journalctl-kiosk.log\`: what the screen's own scripts logged (screen settings, panel power, display updates, the kiosk check)
- \`plugins.json\`: installed plugin manifests
${input.forSupport ? '' : '- `telemetry-recent.json`: recent anonymous telemetry\n'}- \`updates.json\`: last automatic update run, the last update that was undone, the automatic backup record, and the kind of storage folder it sends to (never its address or sign-in). On a Raspberry Pi also the last update of its own software and what the last look found
${input.systemUpdateLog ? '- `logs/system-update.log`: what the last update of the Raspberry Pi itself did\n' : ''}${input.remoteAccess ? REMOTE_ACCESS_FILES : ''}- \`errors-summary.txt\`: how remote access is doing and what stands out, when it is used, then any storage problem first (a data folder that refuses, a full disk, a password file that will not open), then the ERROR/WARN lines and refused saves from \`logs/journalctl-home-screens.log\`

Displays included:
${displays}

${input.meta.truncated?.length ? `## Truncated\n\n${input.meta.truncated.map((t) => `- ${t}`).join('\n')}\n` : ''}`;
}

export function composeDiagnosticsBundle(input: BundleInput): Readable {
  const archive = new ZipArchive({ zlib: { level: 9 } });

  // Archiver emits `error` for unrecoverable failures (back-pressure,
  // underlying stream death). Without a handler Node treats it as an
  // unhandledError event and can terminate the Next.js worker. We destroy
  // the stream with the error so the HTTP response aborts cleanly instead
  // of the route hanging forever.
  archive.on('error', (err) => {
    archive.destroy(err);
  });

  // `warning` fires for non-fatal conditions (e.g. file read soft-errors).
  // Swallow them: the in-memory inputs here don't generate real warnings,
  // but we don't want an unhandled listener either.
  archive.on('warning', () => {});

  const { forSupport } = input;
  const add = (text: string, name: string) => {
    archive.append(forSupport ? hideFromBundle(text, { hosts: [], secrets: forSupport.hide }) : text, { name });
  };

  add(JSON.stringify(input.meta, null, 2), 'meta.json');
  if (!forSupport) {
    add(JSON.stringify(input.redactedConfig, null, 2), 'config-redacted.json');
    add(JSON.stringify(input.secretsStatus, null, 2), 'secrets-status.json');
    add(JSON.stringify(input.telemetryRecent, null, 2), 'telemetry-recent.json');
  }
  add(JSON.stringify(forSupport ? statsForSupport(input.systemStats) : input.systemStats, null, 2), 'system-stats.json');

  for (const d of input.displays) {
    // Render missing values as an empty object rather than the literal
    // string "null": easier to scan when triaging a bundle and preserves
    // a valid JSON shape if a recipient parses the files programmatically.
    add(JSON.stringify((forSupport ? statusForSupport(d.status) : d.status) ?? {}, null, 2), `displays/${d.id}/status.json`);
    add(JSON.stringify(d.hwStats ?? {}, null, 2), `displays/${d.id}/hw-stats.json`);
    add(JSON.stringify(d.browserStats ?? {}, null, 2), `displays/${d.id}/browser-stats.json`);
    const consoleText = d.consoleLog
      ? d.consoleLog.map((e) =>
          `${new Date(e.timestamp).toISOString()} [${e.level}] ${e.message}`,
        ).join('\n')
      : d.consoleLogNote ?? '[no console data]';
    add(consoleText, `displays/${d.id}/console.log`);
  }

  add(input.journalctlText, 'logs/journalctl-home-screens.log');
  add(input.kioskCheckText, 'logs/kiosk-check.txt');
  add(input.kioskJournalText, 'logs/journalctl-kiosk.log');
  if (input.systemUpdateLog) add(input.systemUpdateLog, 'logs/system-update.log');
  add(JSON.stringify(input.plugins, null, 2), 'plugins.json');
  add(JSON.stringify(input.updates, null, 2), 'updates.json');
  add(input.errorsSummary, 'errors-summary.txt');
  if (input.remoteAccess) {
    add(input.remoteAccess.report, 'remote-access.json');
    add(input.remoteAccess.history, 'logs/remote-access-history.log');
  }
  add(renderReadme(input), 'README.md');

  archive.finalize();
  return archive as unknown as Readable;
}

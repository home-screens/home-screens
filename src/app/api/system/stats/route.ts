import { moduleOfferFacts } from '@/lib/module-offer-facts';
import { getHostCapabilities } from '@/lib/host-capabilities';
import { NextResponse } from 'next/server';
import os from 'os';
import { promises as fs } from 'fs';
import path from 'path';
import { withAuth } from '@/lib/api-utils';
import { readConfig } from '@/lib/config';
import { getAllProfiles, getAllScreens } from '@/lib/display-filter';
import { getSecretStatus } from '@/lib/secrets';
import { getGoogleAppsStatus } from '@/lib/google-token-stores';
import { readTelemetryData } from '@/lib/telemetry';
import { getLocalHardwareStats } from '@/lib/hardware-stats-server';
import { readRestartNeeded } from '@/lib/restart-needed-state';
import { servicesNeedingAttention } from '@/lib/service-attention';
import { BACKGROUNDS_DIR } from '@/lib/constants';
import { diskSpace } from '@/lib/disk-space';
import type { SystemStats } from '@/lib/system-stats-types';
import { OWN_SCREEN_CHECK_FILE, parseOwnScreenCheck } from '@/lib/own-screen-check';

export const dynamic = 'force-dynamic';

/** Recursively sum file sizes in a directory. Returns 0 if directory doesn't exist. */
async function dirSize(dir: string): Promise<number> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += await dirSize(fullPath);
      } else if (entry.isFile()) {
        const stat = await fs.stat(fullPath);
        total += stat.size;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

/** Get the size of a single file. Returns 0 if it doesn't exist. */
async function fileSize(filePath: string): Promise<number> {
  try {
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch {
    return 0;
  }
}

/** What the hub's own screen check found wrong, or null: nothing wrong, or no check on this computer. */
async function readOwnScreen() {
  try {
    const text = await fs.readFile(OWN_SCREEN_CHECK_FILE, 'utf-8');
    return typeof text === 'string' ? parseOwnScreenCheck(text, Date.now()) : null;
  } catch {
    return null;
  }
}

export const GET = withAuth(async () => {
  const cwd = process.cwd();
  const dataDir = path.join(cwd, 'data');
  const backgroundsDir = path.join(cwd, BACKGROUNDS_DIR);

  // Gather all stats in parallel
  const [
    configSize,
    backupsSize,
    backgroundsSize,
    diskStats,
    config,
    secretStatus,
    googleApps,
    telemetryData,
    hardware,
    restartNeeded,
    attention,
  ] = await Promise.all([
    fileSize(path.join(dataDir, 'config.json')),
    dirSize(path.join(dataDir, 'backups')),
    dirSize(backgroundsDir),
    getDiskStats(cwd),
    readConfig().catch(() => null),
    getSecretStatus().catch(() => ({} as Record<string, boolean>)),
    getGoogleAppsStatus().catch(() => null),
    readTelemetryData().catch(() => null),
    getLocalHardwareStats().catch(() => null),
    readRestartNeeded().catch(() => null),
    servicesNeedingAttention().catch(() => ({})),
  ]);

  // Count modules across all screens on every display. Reading
  // `config.screens` directly would report a frozen snapshot in
  // multi-display mode, so stats would stop moving as the user edits.
  const screens = config ? getAllScreens(config) : [];
  const moduleTypeCounts: Record<string, number> = {};
  let totalModules = 0;
  for (const screen of screens) {
    for (const mod of screen.modules) {
      totalModules++;
      moduleTypeCounts[mod.type] = (moduleTypeCounts[mod.type] ?? 0) + 1;
    }
  }

  // Determine configured integrations
  const configuredSecrets = Object.entries(secretStatus)
    .filter(([, configured]) => configured)
    .map(([key]) => key);

  const dataDirTotal = configSize + backupsSize + backgroundsSize;

  const payload: SystemStats = {
    capabilities: getHostCapabilities(),
    // No file means no check: a laptop, a server or Docker, which have no screen of their own to answer for.
    ownScreen: await readOwnScreen(),
    disk: {
      total: diskStats.total,
      used: diskStats.used,
      free: diskStats.free,
      dataDir: {
        config: configSize,
        backups: backupsSize,
        backgrounds: backgroundsSize,
        total: dataDirTotal,
      },
    },
    os: {
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      uptime: os.uptime(),
      nodeVersion: process.version,
      timeZoneData: process.versions.tz ?? null,
    },
    memory: (() => {
      const total = os.totalmem();
      const free = os.freemem();
      return { total, free, used: total - free };
    })(),
    app: {
      screens: screens.length,
      modules: totalModules,
      moduleTypes: moduleTypeCounts,
      profiles: config ? getAllProfiles(config).length : 0,
      ...moduleOfferFacts(),
      configuredSecrets,
      googleApps,
      attention,
      configSize,
    },
    telemetry: {
      installId: telemetryData?.installId
        ? telemetryData.installId.slice(0, 8) + '...'
        : null,
      lastBeaconAt: telemetryData?.lastBeaconAt ?? null,
      enabled: config?.settings?.telemetryEnabled !== false,
    },
    hardware,
    restartNeeded,
  };
  return NextResponse.json(payload);
}, 'Failed to gather system stats');

/** Room on the disk `dir` is on, or zeroes when it cannot say. */
async function getDiskStats(dir: string): Promise<{ total: number; used: number; free: number }> {
  const space = await diskSpace(dir);
  if (!space) return { total: 0, used: 0, free: 0 };
  return { total: space.totalBytes, used: space.totalBytes - space.freeBytes, free: space.freeBytes };
}

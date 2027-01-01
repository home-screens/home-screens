import type { HostCapabilities } from './host-capabilities';
/**
 * Wire-format types for `/api/system/stats`. Shared between the server route
 * and its consumers (editor StatsSection, /remote SettingsSheet) so a field
 * added on one side doesn't go silently unconsumed on the other.
 */

import type { HardwareStats } from '@/lib/hardware-stats';
import type { GoogleAppsStatus } from '@/lib/google-apps';
import type { RestartNeeded } from '@/lib/restart-needed-state';
import type { ServiceAttention } from '@/lib/service-attention';
import type { OwnScreenAnswer } from '@/lib/own-screen-check';

export interface DiskInfo {
  total: number;
  used: number;
  free: number;
  dataDir: {
    config: number;
    backups: number;
    backgrounds: number;
    total: number;
  };
}

export interface SystemStats {
  /** What this install can do to the computer it runs on. */
  capabilities: HostCapabilities;
  /** What is wrong with this computer's own screen, when its check found something; null otherwise. */
  ownScreen: OwnScreenAnswer | null;
  disk: DiskInfo;
  os: {
    hostname: string;
    platform: string;
    arch: string;
    uptime: number;
    nodeVersion: string;
    /**
     * The time zone data release this Node carries (`process.versions.tz`,
     * "2026e"). Every event time the hub works out goes through it, so a
     * stale copy is an hour off wherever a zone changed its rules since.
     */
    timeZoneData: string | null;
  };
  memory: {
    total: number;
    free: number;
    used: number;
  };
  app: {
    screens: number;
    modules: number;
    moduleTypes: Record<string, number>;
    profiles: number;
    /**
     * Present only while a modules file is in force or could not be read
     * (`module-manifest-file.ts`): where it is, what it turns off, the names
     * in it this release does not know, and why it could not be used.
     */
    moduleOffer?: {
      from: 'operator' | 'data';
      modulesOff: string[];
      sourcesOff: string[];
      unknown: string[];
      error: string | null;
    };
    configuredSecrets: string[];
    /** Which Google app Calendar and Photos sign in with; null when it couldn't be read. */
    googleApps: GoogleAppsStatus | null;
    /** Set-up services that are not working right now, by service id (`service-attention.ts`). */
    attention?: Partial<Record<string, ServiceAttention>>;
    configSize: number;
  };
  telemetry?: {
    installId: string | null;
    lastBeaconAt: string | null;
    enabled: boolean;
  };
  /** Hub's own in-process hardware snapshot. Falls back to this when the
   * selected display hasn't reported via the bash reporter. */
  hardware?: HardwareStats | null;
  /** An update this boot installed that the wall only picks up after a
   * restart. The phone's Settings sheet offers the restart. */
  restartNeeded?: RestartNeeded | null;
}

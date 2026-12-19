// @vitest-environment jsdom

/**
 * Settings > Status as a parent sees it: the diagnostics download is there
 * without the advanced options, a display whose wall has not checked in says
 * so in words, and every number follows the household's formatting locale.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import { useEditorStore } from '@/stores/editor-store';
import type { ScreenConfiguration } from '@/types/config';
import type { DisplayStatus } from '@/lib/display-commands';
import type { HardwareStats } from '@/lib/hardware-stats';
import type { SystemStats } from '@/lib/system-stats-types';
import StatsSection from '../StatsSection';

const GB = 1024 ** 3;

const hardware: HardwareStats = {
  piModel: 'Raspberry Pi 4 Model B',
  cpuModel: 'Cortex-A72',
  cpuCores: 4,
  cpuTempC: 48.25,
  load1: 0.52,
  load5: 0.4,
  load15: 0.31,
  throttled: null,
  memoryTotal: 4 * GB,
  memoryFree: 2 * GB,
  diskTotal: 32 * GB,
  diskFree: 16 * GB,
  uptimeSeconds: 86_400,
  kioskUpdater: false,
  kioskVersion: null,
  packages: null,
  packagesCheckedAt: null,
  reportedAt: '2026-12-13T12:00:00.000Z',
} as HardwareStats;

const stats = {
  capabilities: { install: 'device', selfUpdate: true, restartApp: true, restartDevice: true, systemSettings: true, hubScreen: true },
  disk: { total: 29 * GB, used: 27.1 * GB, free: 1.9 * GB, dataDir: { config: 40_000, backups: 1_700_000, backgrounds: 0, total: 1.6 * 1024 ** 2 } },
  os: { hostname: 'kitchen-pi', platform: 'linux', arch: 'arm64', uptime: 3_600, nodeVersion: 'v22.0.0', timeZoneData: '2026e' },
  memory: { total: 3.7 * GB, used: 1.8 * GB, free: 1.9 * GB },
  app: { screens: 2, modules: 5, moduleTypes: { clock: 2, weather: 3 }, profiles: 0, configuredSecrets: [], googleApps: null, configSize: 4_000 },
  telemetry: { installId: null, lastBeaconAt: null, enabled: true },
  hardware,
} as unknown as SystemStats;

let displayStatus: DisplayStatus | null = null;

vi.mock('../StatsSection/fetchers', () => ({
  fetchStats: async () => ({ ok: true, stats }),
  fetchDisplayStatus: async () => displayStatus,
  generateBundle: vi.fn(async () => {}),
}));

function wrapper(formattingLocale?: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <I18nProvider locale="en-US" formattingLocale={formattingLocale} blob={{ core, editor }}>{children}</I18nProvider>;
  };
}

function setConfig(advancedMode: boolean, displays?: ScreenConfiguration['displays']) {
  useEditorStore.setState({
    config: {
      screens: [],
      settings: { timezone: 'America/Chicago', timeFormat: '12h', advancedMode },
      ...(displays ? { displays } : {}),
    } as unknown as ScreenConfiguration,
    selectedDisplayId: displays ? displays[0].id : null,
  });
}

beforeEach(() => {
  displayStatus = null;
  setConfig(false);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ config: null, selectedDisplayId: null });
});

describe('Status diagnostics download', () => {
  it('is there without the advanced options, and the technical readings are not', async () => {
    render(<StatsSection />, { wrapper: wrapper() });
    expect(await screen.findByRole('button', { name: 'Diagnostics bundle' })).toBeTruthy();
    expect(screen.getByText('Getting help')).toBeTruthy();
    expect(screen.queryByText('Server')).toBeNull();
    expect(screen.queryByText('kitchen-pi')).toBeNull();
  });

  it('keeps the technical readings with the advanced options on, and shows the download once', async () => {
    setConfig(true);
    render(<StatsSection />, { wrapper: wrapper() });
    expect(await screen.findByText('Server')).toBeTruthy();
    expect(screen.getByText('kitchen-pi')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Diagnostics bundle' })).toHaveLength(1);
  });
});

describe('Status display line', () => {
  const kitchen = [{ id: 'kitchen', name: 'Kitchen', screens: [] }] as unknown as ScreenConfiguration['displays'];

  it('says a display has not checked in yet when only its Pi reporter has', async () => {
    setConfig(false, kitchen);
    // What the hub keeps for a Pi whose reporter posts while its browser has
    // not reported: no time of the wall's own and no screen.
    displayStatus = {
      currentScreen: { index: 0, id: '', name: '' },
      screenCount: 0,
      activeProfile: null,
      displayState: 'active',
      timestamp: 0,
      lastSeen: Date.now(),
      hwStats: hardware,
    };
    render(<StatsSection />, { wrapper: wrapper() });
    const line = await screen.findByTestId('display-not-heard');
    expect(line.textContent).toBe("This display hasn't checked in yet. Check that the wall is switched on and showing Home Screens.");
    expect(screen.queryByTestId('display-last-seen')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d+h \d+m ago/);
  });

  it('never prints an empty screen name for a wall last seen a while ago', async () => {
    setConfig(false, kitchen);
    displayStatus = {
      currentScreen: { index: 0, id: '', name: '' },
      screenCount: 0,
      activeProfile: null,
      displayState: 'active',
      timestamp: Date.now() - 5 * 60_000,
      browserSeen: Date.now() - 5 * 60_000,
    };
    render(<StatsSection />, { wrapper: wrapper() });
    const line = await screen.findByTestId('display-last-seen');
    expect(line.textContent).toMatch(/^Last seen 5 minutes ago\. Check that the wall/);
    expect(line.textContent).not.toContain(', on');
  });

  it('reads a running wall with no screens as none yet, not "1 of 0"', async () => {
    setConfig(false, kitchen);
    displayStatus = {
      currentScreen: { index: 0, id: '', name: '' },
      screenCount: 0,
      activeProfile: null,
      displayState: 'active',
      timestamp: 0,
      browserSeen: Date.now(),
    };
    render(<StatsSection />, { wrapper: wrapper() });
    expect(await screen.findByText('None yet')).toBeTruthy();
    expect(screen.queryByText('1 of 0')).toBeNull();
  });
});

describe('Status numbers', () => {
  it("follow the formatting locale's decimal mark", async () => {
    render(<StatsSection />, { wrapper: wrapper('de-DE') });
    expect(await screen.findByText('0,52 / 0,40 / 0,31')).toBeTruthy();
    expect(screen.getByText('48,3')).toBeTruthy();
    // Memory in use, its unit, and what is free.
    expect(screen.getByText('1,8 / 3,7')).toBeTruthy();
    expect(screen.getAllByText('1,9 GB').length).toBeGreaterThan(0);
    // Total app data.
    expect(screen.getAllByText('1,6 MB').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/\d\.\d/);
  });

  it('give the core count alone when the CPU model is not known', async () => {
    stats.hardware = { ...hardware, cpuModel: null };
    try {
      render(<StatsSection />, { wrapper: wrapper() });
      expect(await screen.findByText('4 cores')).toBeTruthy();
      expect(screen.queryByText(/unknown ·/i)).toBeNull();
    } finally {
      stats.hardware = hardware;
    }
  });

  it('keep the decimal point in English', async () => {
    render(<StatsSection />, { wrapper: wrapper('en-US') });
    expect(await screen.findByText('0.52 / 0.40 / 0.31')).toBeTruthy();
    expect(screen.getByText('48.3')).toBeTruthy();
  });

  it('give the amount in use its own unit when it is smaller than the total\'s', async () => {
    const before = { memory: stats.memory, disk: stats.disk };
    stats.memory = { total: 1.9 * GB, used: 900 * 1024 ** 2, free: 1 * GB };
    stats.disk = { ...stats.disk, total: 1.9 * GB, used: 0, free: 1.9 * GB };
    try {
      render(<StatsSection />, { wrapper: wrapper('de-DE') });
      // Memory: "900 MB / 1,9 GB", never "900 / 1,9 GB".
      const memory = (await screen.findByText('MB')).parentElement!;
      expect(memory.textContent).toBe('900 MB / 1,9');
      expect(memory.nextElementSibling?.textContent).toBe('GB');
      // Storage with nothing used needs no unit of its own.
      expect(screen.getByText('0 / 1,9')).toBeTruthy();
    } finally {
      stats.memory = before.memory;
      stats.disk = before.disk;
    }
  });
});

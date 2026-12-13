import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/auth', () => ({
  requireDisplayAuth: vi.fn(),
  requireSession: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

vi.mock('@/lib/config', () => ({
  readConfig: vi.fn(),
}));

vi.mock('@/lib/hardware-stats-server', () => ({
  getLocalHealthStats: vi.fn(),
}));

import { GET } from '@/app/api/display/health/route';
import { requireDisplayAuth } from '@/lib/auth';
import { readConfig } from '@/lib/config';
import { getLocalHealthStats } from '@/lib/hardware-stats-server';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';
import { __resetForTests as resetDisplayCommands, setDisplayStatus } from '@/lib/display-commands';
import { __resetHealthHistoryForTests } from '@/lib/system-health-history';
import { __resetHealthSamplerForTests } from '@/lib/system-health-server';
import type { HealthAnswer } from '@/lib/system-health';
import type { HardwareStats } from '@/lib/hardware-stats';

const GB = 1024 ** 3;

const hubStats = {
  piModel: 'Raspberry Pi 5 Model B Rev 1.0',
  cpuCores: 4,
  cpuTempC: 55.2,
  load1: 0.28,
  throttled: { raw: '0x0', active: false, underVoltage: false, previouslyThrottled: false },
  memoryTotal: 4 * GB,
  memoryFree: 3 * GB,
  diskTotal: 58 * GB,
  diskFree: 41 * GB,
  uptimeSeconds: 1_209_600,
  reportedAt: new Date().toISOString(),
};

function hallwayReport(over: Partial<HardwareStats> = {}): HardwareStats {
  return {
    ...hubStats,
    piModel: 'Raspberry Pi 3 Model B Plus Rev 1.3',
    cpuModel: 'ARMv7 Processor rev 4 (v7l)',
    cpuTempC: 73.4,
    load5: 0, load15: 0,
    throttled: { raw: '0x50005', active: true, underVoltage: true, previouslyThrottled: true },
    kioskUpdater: false,
    kioskVersion: null,
    packages: null,
    packagesCheckedAt: null,
    reportedAt: new Date().toISOString(),
    ...over,
  } as HardwareStats;
}

function report(displayId: string, hwStats: HardwareStats) {
  setDisplayStatus({
    currentScreen: { index: 0, id: '', name: '' }, screenCount: 0, activeProfile: null,
    displayState: 'active', timestamp: Date.now(), hwStats,
  } as never, displayId);
}

async function get(query = ''): Promise<{ status: number; body: HealthAnswer & { error?: string } }> {
  const res = await GET(new NextRequest(`http://localhost/api/display/health${query}`));
  return { status: res.status, body: await res.json() };
}

const DISPLAYS = {
  displays: [
    { id: 'kitchen', name: 'Kitchen', screens: [] },
    { id: 'hallway', name: 'Hallway', screens: [] },
    { id: 'bedroom', name: 'Bedroom', screens: [] },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetConfigReadCacheForTests();
  resetDisplayCommands();
  __resetHealthHistoryForTests();
  __resetHealthSamplerForTests();
  vi.mocked(getLocalHealthStats).mockResolvedValue({ ...hubStats, reportedAt: new Date().toISOString() });
});

describe('GET /api/display/health', () => {
  it('asks for wall access, so a stranger on the network is turned away', async () => {
    vi.mocked(requireDisplayAuth).mockRejectedValueOnce(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
    vi.mocked(readConfig).mockResolvedValue({} as never);
    const { status } = await get();
    expect(status).toBe(401);
    expect(getLocalHealthStats).not.toHaveBeenCalled();
  });

  it('answers the hub itself when no displays are set up, whatever was asked', async () => {
    vi.mocked(readConfig).mockResolvedValue({} as never);
    const { status, body } = await get('?computer=hub');
    expect(status).toBe(200);
    expect(body.computer).toMatchObject({ id: 'hub', name: null, isHub: true, freshness: 'live' });
    expect(body.computer.readings).toMatchObject({ tempC: 55.2, busy: 7, model: 'Raspberry Pi 5', powerWeak: false });
    expect((await get('?display=kitchen')).body.computer.isHub).toBe(true);
  });

  it('answers a display-only Pi from its own report, and the hub for the hub\'s screen', async () => {
    vi.mocked(readConfig).mockResolvedValue(DISPLAYS as never);
    report('hallway', hallwayReport());
    const hallway = (await get('?display=hallway')).body.computer;
    expect(hallway).toMatchObject({ id: 'hallway', name: 'Hallway', isHub: false, freshness: 'live' });
    expect(hallway.readings).toMatchObject({ tempC: 73.4, powerWeak: true, model: 'Raspberry Pi 3 B+' });

    const kitchen = (await get('?display=kitchen')).body.computer;
    expect(kitchen).toMatchObject({ id: 'kitchen', name: 'Kitchen', isHub: true });
  });

  it('says a display that never reports cannot share readings, and one that stopped is not answering', async () => {
    vi.mocked(readConfig).mockResolvedValue(DISPLAYS as never);
    expect((await get('?display=bedroom')).body.computer).toMatchObject({ freshness: 'none', readings: null });

    report('hallway', hallwayReport({ reportedAt: new Date(Date.now() - 10 * 60_000).toISOString() }));
    expect((await get('?computer=display&id=hallway')).body.computer.freshness).toBe('stale');
  });

  it('shows the hub on any display when the card asks for it', async () => {
    vi.mocked(readConfig).mockResolvedValue(DISPLAYS as never);
    const { body } = await get('?display=bedroom&computer=hub');
    expect(body.computer).toMatchObject({ id: 'kitchen', isHub: true, freshness: 'live' });
  });

  it('adds the trend and every display only when asked, the ones that need a look first', async () => {
    vi.mocked(readConfig).mockResolvedValue(DISPLAYS as never);
    report('hallway', hallwayReport());
    expect((await get()).body).not.toHaveProperty('history');
    expect((await get()).body).not.toHaveProperty('displays');

    const { body } = await get('?history=6&all=1');
    expect(body.history?.length).toBeGreaterThan(0);
    expect(body.displays?.map((d) => d.id)).toEqual(['hallway', 'kitchen', 'bedroom']);
  });

  it('refuses what it cannot answer', async () => {
    vi.mocked(readConfig).mockResolvedValue(DISPLAYS as never);
    expect((await get('?history=12')).status).toBe(400);
    expect((await get('?computer=everything')).status).toBe(400);
    expect((await get('?computer=display')).status).toBe(400);
    expect((await get('?display=../etc')).status).toBe(400);
  });

  it('never names the computer on the network', async () => {
    vi.mocked(readConfig).mockResolvedValue(DISPLAYS as never);
    report('hallway', hallwayReport({ hostname: 'hallway-pi.local', ip: '192.168.1.40' } as never));
    const text = JSON.stringify((await get('?all=1&history=24')).body);
    expect(text).not.toMatch(/hostname|hallway-pi|192\.168|cpuModel|packages/);
  });
});

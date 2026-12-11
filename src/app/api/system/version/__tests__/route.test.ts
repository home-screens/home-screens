/**
 * Route-level tests for `GET /api/system/version`.
 *
 * Mocks `@/lib/version` (info + tags) and `isUpgradeRunning`. Covers the
 * assembled response shape, the tags-slice cap, the `check=true` force
 * plumbing, and the 500 the real `withAuth` wrapper produces when version
 * lookup throws. Auth stubbed at `requireSession`.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {}),
  requireDisplayAuth: vi.fn(async () => {}),
}));

vi.mock('@/lib/version', () => ({
  getVersionInfo: vi.fn(),
  getVersionTags: vi.fn(),
  getPackageVersion: vi.fn(async () => '1.17.0-beta.1'),
}));

vi.mock('@/lib/upgrade', () => ({
  isUpgradeRunning: vi.fn(() => false),
}));

vi.mock('@/lib/config', () => ({
  readConfig: vi.fn(async () => ({
    version: 13,
    settings: { timezone: 'UTC', autoUpdate: { enabled: true, time: '03:15' } },
  })),
}));

vi.mock('@/lib/auto-update-state', () => ({
  readAutoUpdateState: vi.fn(async () => null),
}));

vi.mock('@/lib/upgrade-failed-state', () => ({
  readFailedUpdate: vi.fn(async () => ({ tag: 'v2.0.0', reason: 'did-not-start', at: '2026-09-18T10:00:00Z' })),
}));

vi.mock('@/lib/restart-needed-state', () => ({
  readRestartNeeded: vi.fn(async () => null),
}));

import { NextRequest } from 'next/server';
import { GET } from '../route';
import { getPackageVersion, getVersionInfo, getVersionTags } from '@/lib/version';
import { isUpgradeRunning } from '@/lib/upgrade';
import { readAutoUpdateState } from '@/lib/auto-update-state';
import { readRestartNeeded } from '@/lib/restart-needed-state';

const mockInfo = vi.mocked(getVersionInfo);
const mockTags = vi.mocked(getVersionTags);
const mockRunning = vi.mocked(isUpgradeRunning);

function getRequest(query = ''): NextRequest {
  return new NextRequest(`http://localhost/api/system/version${query}`, { method: 'GET' });
}

const INFO = {
  current: '1.0.0',
  currentCommit: 'abc1234',
  latest: '1.1.0',
  latestCommit: 'def5678',
  updateAvailable: true,
  installedVia: 'git',
  branch: 'main',
} as never;

describe('GET /api/system/version', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInfo.mockResolvedValue(INFO);
    mockTags.mockResolvedValue([]);
    mockRunning.mockReturnValue(false);
  });

  it('returns version info with tags and the upgrade-running flag', async () => {
    mockTags.mockResolvedValue([{ version: '1.1.0', commit: 'def5678' }] as never);
    mockRunning.mockReturnValue(true);
    const res = await GET(getRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.current).toBe('1.0.0');
    expect(body.updateAvailable).toBe(true);
    expect(body.tags).toHaveLength(1);
    expect(body.upgradeRunning).toBe(true);
    expect(body.lastFailedUpdate).toEqual({ tag: 'v2.0.0', reason: 'did-not-start', at: '2026-09-18T10:00:00Z' });
  });

  it('says when an update this boot installed still needs a restart', async () => {
    expect((await (await GET(getRequest())).json()).restartNeeded).toBeNull();

    const owed = { reasons: ['launcher', 'session-packages'], tag: 'v1.1.0', at: '2026-09-27T12:00:00Z' };
    vi.mocked(readRestartNeeded).mockResolvedValueOnce(owed);
    expect((await (await GET(getRequest())).json()).restartNeeded).toEqual(owed);
  });

  it('caps the returned tag list at 20', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ version: `1.0.${i}`, commit: `c${i}` }));
    mockTags.mockResolvedValue(many as never);
    const res = await GET(getRequest());
    const body = await res.json();
    expect(body.tags).toHaveLength(20);
  });

  it('passes force + channel through on check=true&channel=nightly', async () => {
    await GET(getRequest('?check=true&channel=nightly'));
    expect(mockInfo).toHaveBeenCalledWith({ force: true, channel: 'nightly', localSchema: 13 });
    expect(mockTags).toHaveBeenCalledWith({ force: true, channel: 'nightly' });
  });

  it('maps unknown channel values to stable', async () => {
    await GET(getRequest('?channel=dev'));
    expect(mockInfo).toHaveBeenCalledWith({ force: false, channel: 'stable', localSchema: 13 });
    await GET(getRequest('?channel=canary'));
    expect(mockInfo).toHaveBeenLastCalledWith({ force: false, channel: 'stable', localSchema: 13 });
  });

  it('checks the kind of version a Docker image runs, whatever channel was saved', async () => {
    vi.stubEnv('HS_INSTALL_TYPE', 'docker');
    try {
      await GET(getRequest('?channel=stable'));
      expect(mockInfo).toHaveBeenLastCalledWith({ force: false, channel: 'beta', localSchema: 13 });
      expect(mockTags).toHaveBeenLastCalledWith({ force: false, channel: 'beta' });
      vi.mocked(getPackageVersion).mockResolvedValueOnce('1.17.0');
      await GET(getRequest('?channel=nightly'));
      expect(mockInfo).toHaveBeenLastCalledWith({ force: false, channel: 'stable', localSchema: 13 });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reports the automatic update setting and last run, without the raw error', async () => {
    vi.mocked(readAutoUpdateState).mockResolvedValue({
      runDate: '2026-09-22',
      at: '2026-09-22T03:20:00Z',
      result: 'failed',
      tag: 'v1.1.0',
      failure: 'error',
      error: 'download failed: /home/hs/home-screens.staging: No space left on device',
    });
    const body = await (await GET(getRequest())).json();
    expect(body.autoUpdate).toMatchObject({
      enabled: true,
      lastRun: { runDate: '2026-09-22', at: '2026-09-22T03:20:00Z', result: 'failed', tag: 'v1.1.0', failure: 'error' },
    });
    expect(body.autoUpdate.lastRun).not.toHaveProperty('error');
    expect(body.autoUpdate.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // No scheduler runs inside a test process, so no run is promised.
    expect(body.autoUpdate.nextRun).toBeNull();
  });

  it('returns 500 when version lookup throws', async () => {
    mockInfo.mockRejectedValue(new Error('git not found'));
    const res = await GET(getRequest());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/Failed to get version info/);
  });
});

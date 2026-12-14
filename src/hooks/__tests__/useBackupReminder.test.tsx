// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeLocalStorage } from '@/test-utils';
import { renderHook, act, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  attachCustomIcons: vi.fn(),
  downloadBlob: vi.fn(),
}));
vi.mock('@/lib/custom-icon-backup', () => ({ attachCustomIcons: mocks.attachCustomIcons }));
vi.mock('@/lib/download', () => ({ downloadBlob: mocks.downloadBlob }));

import { useBackupReminder } from '../useBackupReminder';

/** A backup date the reminder treats as stale: 30 days before whatever `Date.now()` says when called. */
function staleBackupDate(): string {
  return new Date(Date.now() - 30 * 86_400_000).toISOString();
}

/** A hub whose last backup is `lastBackupDate`, read when the hook asks, so a frozen clock is honoured. */
function fetchFnWith(lastBackupDate: () => string) {
  return function fetchFn(url: string): Promise<Response> {
    if (url === '/api/backup/reminder') {
      return Promise.resolve(new Response(JSON.stringify({ lastBackupDate: lastBackupDate(), lastDismissedDate: null })));
    }
    return Promise.resolve(new Response(JSON.stringify({ _type: 'home-screens-backup' })));
  };
}

const fetchFn = fetchFnWith(staleBackupDate);

beforeEach(() => {
  mocks.attachCustomIcons.mockReset();
  mocks.downloadBlob.mockReset();
  vi.stubGlobal('localStorage', makeLocalStorage());
});

async function mounted() {
  const hook = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn }));
  await waitFor(() => expect(hook.result.current.shouldShow).toBe(true));
  return hook;
}

describe('useBackupReminder with the family icons', () => {
  it('saves the rest but keeps the reminder up when the icons could not be added', async () => {
    mocks.attachCustomIcons.mockRejectedValue(new Error('HTTP 500'));
    const { result } = await mounted();
    let ok = false;
    await act(async () => { ok = await result.current.handleBackup(); });
    expect(ok).toBe(true);
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
    expect(result.current.iconsLeftOut).toBe(true);
    expect(result.current.shouldShow).toBe(true);

    // A retry that carries them clears it.
    mocks.attachCustomIcons.mockImplementation(async (bundle: object) => ({ ...bundle, customIcons: { icons: [], files: {} } }));
    await act(async () => { await result.current.handleBackup(); });
    expect(result.current.iconsLeftOut).toBe(false);
    expect(result.current.shouldShow).toBe(false);
  });

  it('dismisses as before when the icons made it in', async () => {
    mocks.attachCustomIcons.mockImplementation(async (bundle: object) => bundle);
    const { result } = await mounted();
    await act(async () => { await result.current.handleBackup(); });
    expect(result.current.iconsLeftOut).toBe(false);
    expect(result.current.shouldShow).toBe(false);
  });
});

describe('useBackupReminder file name', () => {
  afterEach(() => { vi.useRealTimers(); });

  async function backUpInChicago() {
    // 8 pm on Tuesday 22 September in Chicago is already the 23rd in UTC.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-23T01:00:00Z'));
    mocks.attachCustomIcons.mockImplementation(async (bundle: object) => bundle);
    const hook = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn, timezone: 'America/Chicago' }));
    await waitFor(() => expect(hook.result.current.shouldShow).toBe(true));
    await act(async () => { await hook.result.current.handleBackup(); });
    return hook;
  }

  it("dates the file with the household's day, not the UTC one", async () => {
    window.localStorage.setItem('hs-backup-pictures', 'off');
    await backUpInChicago();
    expect(mocks.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'home-screens-backup-2026-09-22.json');
  });

  it('saves a zip when the remembered choice carries pictures (the default)', async () => {
    const hook = await backUpInChicago();
    // The archive comes back through Response.blob(), whose Blob is Node's
    // own class rather than jsdom's on Node 22, so the check is on the
    // bytes the hub streamed, not on the Blob's realm.
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
    const [blob, filename] = mocks.downloadBlob.mock.calls[0] as [Blob, string];
    expect(filename).toBe('home-screens-backup-2026-09-22.zip');
    expect(await blob.text()).toBe(JSON.stringify({ _type: 'home-screens-backup' }));
    expect(hook.result.current.picturesLeftOut).toBe(false);
  });

  it('falls back to the JSON file and keeps the reminder up when the zip could not be made', async () => {
    const failingArchive = (url: string): Promise<Response> => url === '/api/backup/archive'
      ? Promise.resolve(new Response('no', { status: 500 }))
      : fetchFn(url);
    mocks.attachCustomIcons.mockImplementation(async (bundle: object) => bundle);
    const hook = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn: failingArchive }));
    await waitFor(() => expect(hook.result.current.shouldShow).toBe(true));
    await act(async () => { await hook.result.current.handleBackup(); });
    expect(mocks.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/\.json$/));
    expect(hook.result.current.picturesLeftOut).toBe(true);
    expect(hook.result.current.shouldShow).toBe(true);
  });
});

describe('useBackupReminder with automatic backups', () => {
  const recent = () => new Date(Date.now() - 86_400_000).toISOString();
  /** A hub answering the reminder with an `auto` block. */
  function hubWith(state: Record<string, unknown>) {
    return vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/backup/reminder' && !init?.method) return Promise.resolve(new Response(JSON.stringify(state)));
      return Promise.resolve(new Response(JSON.stringify(state)));
    });
  }

  it('says the automatic backup failed even with the reminder switched off', async () => {
    const fetchFn = hubWith({
      lastBackupDate: recent(),
      lastDismissedDate: null,
      auto: { enabled: true, failed: 'backup', failedAt: new Date().toISOString(), offsiteAt: null },
    });
    const { result } = renderHook(() => useBackupReminder({ enabled: false, intervalDays: 7, fetchFn, autoBackupEnabled: true }));
    await waitFor(() => expect(result.current.shouldShow).toBe(true));
    expect(result.current.autoFailed).toBe('backup');
  });

  it('stays quiet about a failure that was dismissed after it happened', async () => {
    const failedAt = new Date(Date.now() - 3_600_000).toISOString();
    const fetchFn = hubWith({
      lastBackupDate: recent(),
      lastDismissedDate: new Date().toISOString(),
      auto: { enabled: true, failed: 'offsite', failedAt, offsiteAt: null },
    });
    const { result } = renderHook(() => useBackupReminder({ enabled: false, intervalDays: 7, fetchFn, autoBackupEnabled: true }));
    await waitFor(() => expect(fetchFn).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.autoFailed).toBeNull();
    expect(result.current.shouldShow).toBe(false);
  });

  it('counts a copy that left the hub by itself as a backup', async () => {
    const fetchFn = hubWith({
      lastBackupDate: staleBackupDate(),
      lastDismissedDate: null,
      auto: { enabled: true, failed: null, failedAt: null, offsiteAt: recent() },
    });
    const { result } = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn, autoBackupEnabled: true }));
    await waitFor(() => expect(fetchFn).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.shouldShow).toBe(false);
    expect(result.current.daysSinceBackup).toBe(1);
  });

  it('asks for a copy somewhere else when the automatic ones never leave the hub', async () => {
    const fetchFn = hubWith({
      lastBackupDate: staleBackupDate(),
      lastDismissedDate: null,
      auto: { enabled: true, failed: null, failedAt: null, offsiteAt: null },
    });
    const { result } = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn, autoBackupEnabled: true }));
    await waitFor(() => expect(result.current.shouldShow).toBe(true));
    expect(result.current.autoLocalOnly).toBe(true);
    expect(result.current.autoFailed).toBeNull();
  });

  it('ignores the automatic block when the switch is off on this surface', async () => {
    const fetchFn = hubWith({
      lastBackupDate: recent(),
      lastDismissedDate: null,
      auto: { enabled: true, failed: 'backup', failedAt: new Date().toISOString(), offsiteAt: null },
    });
    const { result } = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn }));
    await waitFor(() => expect(fetchFn).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.autoFailed).toBeNull();
    expect(result.current.shouldShow).toBe(false);
  });
});

describe('useBackupReminder on a hub with no backup yet', () => {
  /** A hub that answers the reminder's posts the way the route does. */
  function freshHub(state: Record<string, unknown>) {
    return vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/backup/reminder' && init?.method === 'POST') {
        const { action } = JSON.parse(String(init.body));
        if (action === 'start-counting' && !state.lastBackupDate && !state.reminderStartedDate) {
          state = { ...state, reminderStartedDate: new Date().toISOString() };
        }
        return Promise.resolve(new Response(JSON.stringify(state)));
      }
      return Promise.resolve(new Response(JSON.stringify(state)));
    });
  }

  it('starts counting rather than recording a backup, and stays quiet', async () => {
    const fetchFn = freshHub({ lastBackupDate: null, lastDismissedDate: null });
    const { result } = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn }));
    await waitFor(() => expect(fetchFn).toHaveBeenCalledWith('/api/backup/reminder', expect.objectContaining({ method: 'POST' })));
    const posted = fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init!.body)).action);
    expect(posted).toEqual(['start-counting']);
    await act(async () => {});
    expect(result.current.shouldShow).toBe(false);
  });

  it('reminds once the interval has passed since it began counting', async () => {
    const fetchFn = freshHub({ lastBackupDate: null, lastDismissedDate: null, reminderStartedDate: staleBackupDate() });
    const { result } = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn }));
    await waitFor(() => expect(result.current.shouldShow).toBe(true));
    expect(result.current.daysSinceBackup).toBe(30);
    expect(fetchFn.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});

describe('useBackupReminder when a backup is saved elsewhere on the page', () => {
  it('goes at once, rather than at its next hourly look', async () => {
    let last = staleBackupDate();
    const hub = fetchFnWith(() => last);
    const hook = renderHook(() => useBackupReminder({ enabled: true, intervalDays: 7, fetchFn: hub, pollIntervalMs: 3_600_000 }));
    await waitFor(() => expect(hook.result.current.shouldShow).toBe(true));
    // Settings > Backups & data saved one: the hub now has today's date.
    last = new Date().toISOString();
    const { announceBackupSaved } = await import('@/lib/backup-reminder');
    act(() => announceBackupSaved());
    await waitFor(() => expect(hook.result.current.shouldShow).toBe(false));
  });
});

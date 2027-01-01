import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  upgradeRunning: false,
  copy: vi.fn(async () => 'saved'),
  unitActive: false,
  script: vi.fn((_action: string) => '{"ok":true}'),
}));
vi.mock('../upgrade', () => ({ isUpgradeRunning: () => m.upgradeRunning }));
vi.mock('../auto-backup-run', () => ({ saveCopyBeforeUpdate: m.copy }));
vi.mock('child_process', async (real) => ({
  ...await real<typeof import('child_process')>(),
  execFile: (_cmd: string, args: string[], _opts: unknown, done: (e: Error | null, out: string) => void) => {
    if (_cmd === 'bash') done(null, m.script(args[1]));
    else done(m.unitActive ? null : new Error('inactive'), '');
  },
}));

import { checkForSystemUpdates, startSystemUpdate } from '../system-update';
import { forgetSystemUpdateRun, isSystemUpdateActive, noteOwnScreen, readSystemUpdateCheck } from '../system-update-state';

beforeEach(() => {
  m.upgradeRunning = false;
  m.unitActive = false;
  rmSync('data', { recursive: true, force: true });
  mkdirSync('data');
  m.copy.mockClear();
  m.script.mockReset().mockReturnValue('{"ok":true}');
});

describe('startSystemUpdate', () => {
  it('saves a copy first, then hands over to the script', async () => {
    m.script.mockImplementation(() => { expect(m.copy).toHaveBeenCalledOnce(); return '{"ok":true}'; });
    expect(await startSystemUpdate()).toBe('started');
    expect(m.script).toHaveBeenCalledWith('start');
  });

  it('does not start during a Home Screens update', async () => {
    m.upgradeRunning = true;
    expect(await startSystemUpdate()).toBe('app-update');
    expect(m.script).not.toHaveBeenCalled();
  });

  it('counts as running from the first moment, and starts once for two presses', async () => {
    let saved = (_: string) => {};
    m.copy.mockImplementationOnce(() => new Promise<string>((resolve) => { saved = resolve; }));
    const first = startSystemUpdate();
    await vi.waitFor(() => expect(m.copy).toHaveBeenCalled());
    expect(await isSystemUpdateActive()).toBe(true);
    expect(await startSystemUpdate()).toBe('running');
    saved('saved');
    expect(await first).toBe('started');
    expect(await isSystemUpdateActive()).toBe(false);
  });
});

it('keeps what the last good look found when a later one fails', async () => {
  m.script.mockReturnValue('{"ok":true,"count":2,"bytes":9,"packages":[{"name":"a","from":"1","to":"2"}]}');
  expect(await checkForSystemUpdates()).toBe(true);
  m.script.mockReturnValue('{"ok":false,"reason":"offline"}');
  expect(await checkForSystemUpdates()).toBe(false);
  expect(await readSystemUpdateCheck()).toMatchObject({ count: 2, checkedAt: expect.any(String), failedAt: expect.any(String) });
});

const record = (over: object) => writeFileSync('data/system-update.json', JSON.stringify({
  stage: 'finished', startedAt: '2027-01-01T10:00:00Z', finishedAt: '2027-01-01T10:10:00Z', result: 'ok', touched: true, ...over,
}));

it('counts as running until the script has written its own first word, not the last update\'s', async () => {
  record({});
  m.unitActive = true;
  const started = startSystemUpdate();
  await vi.waitFor(() => expect(m.script).toHaveBeenCalledWith('start'));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await isSystemUpdateActive()).toBe(true);
  expect(await Promise.race([started, Promise.resolve('waiting')])).toBe('waiting');
  record({ stage: 'prepare', startedAt: '2027-01-02T10:00:00Z', finishedAt: '', result: '' });
  expect(await started).toBe('started');
});

it('asks before going on without a copy', async () => {
  m.copy.mockResolvedValueOnce('no-room');
  expect(await startSystemUpdate()).toBe('no-copy');
  expect(m.script).not.toHaveBeenCalled();
  m.copy.mockClear();
  expect(await startSystemUpdate({ withoutCopy: true })).toBe('started');
  expect(m.copy).not.toHaveBeenCalled();
});

it('does not bring the old count back once the finished update is put away', async () => {
  writeFileSync('data/system-update-check.json', JSON.stringify({ checkedAt: '2027-01-01T09:00:00Z', count: 112, bytes: 9, packages: [], failedAt: null }));
  record({});
  await forgetSystemUpdateRun();
  expect(existsSync('data/system-update.json')).toBe(false);
  expect(await readSystemUpdateCheck()).toMatchObject({ count: 0, checkedAt: null });
});

it('leaves word of the hub\'s own screen only while an update runs', async () => {
  record({});
  expect(await noteOwnScreen()).toBe(false);
  expect(existsSync('data/system-update-wall')).toBe(false);
  record({ stage: 'verify', updatedAt: new Date().toISOString() });
  expect(await noteOwnScreen()).toBe(false);
  expect(existsSync('data/system-update-wall')).toBe(true);
});

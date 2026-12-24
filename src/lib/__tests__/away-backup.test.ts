import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const mocks = vi.hoisted(() => ({ isAuthEnabled: vi.fn() }));
vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  isAuthEnabled: mocks.isAuthEnabled,
}));

import { fetchAwayBackup, awayOverview, prepareAwayBackups, standInAwayService, turnOffAwayBackups, turnOnAwayBackups } from '../away-backup';
import { retryPendingUpload, runAutoBackup } from '../auto-backup-run';
import { EMPTY_AUTO_BACKUP_STATE, readAutoBackupState, updateAutoBackupState } from '../auto-backup-state';
import { readAutoBackupStatus } from '../auto-backup-status';
import { autoBackupSecretsStore, readAutoBackupSecrets, updateAutoBackupSecrets } from '../auto-backup-secrets';
import { autoBackupRoot } from '../auto-backup-files';
import { inspectRestoreArchive, stagedArchivePath } from '../backup-archive';
import { MAX_RESTORE_BYTES } from '../backup-limits';
import { writeConfig } from '../config';
import { getLatestSchemaVersion } from '../migrations';
import { forgetHubLink, saveHubLink } from '../remote-access-data';
import type { ScreenConfiguration } from '@/types/config';
import { STAND_IN_HUB_KEY, STAND_IN_URL, standInBackupService, type StandInBackupService } from './helpers/stand-in-backup-service';

const PASSWORD = 'correct horse battery staple';
let plus: StandInBackupService;

async function configure(keep: number, screenName = 'Kitchen', schedule: Record<string, unknown> = {}): Promise<void> {
  await writeConfig({
    version: getLatestSchemaVersion(),
    screens: [{ id: 's1', name: screenName, modules: [], backgroundImage: '' }],
    settings: { rotationIntervalMs: 30000, displayWidth: 1080, displayHeight: 1920, timezone: 'America/Chicago', autoBackup: { enabled: true, keep, ...schedule } },
  } as unknown as ScreenConfiguration);
}

const day = (n: number) => new Date(`2026-11-${String(n).padStart(2, '0')}T09:00:00Z`);

beforeAll(() => {
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', STAND_IN_URL);
});
afterAll(() => {
  vi.unstubAllEnvs();
  standInAwayService();
});

beforeEach(async () => {
  mocks.isAuthEnabled.mockResolvedValue(true);
  plus = standInBackupService();
  standInAwayService({ fetch: plus.fetch, wait: async () => {} });
  await fs.rm(autoBackupRoot(), { recursive: true, force: true });
  await updateAutoBackupState(() => structuredClone(EMPTY_AUTO_BACKUP_STATE));
  await autoBackupSecretsStore.write({ backupPassword: PASSWORD });
  await saveHubLink({ hubKey: STAND_IN_HUB_KEY, label: 'Kitchen', linkedAt: 1 });
  await configure(2);
});

describe('switching it on', () => {
  it('makes the recovery code once and hands it out only then', async () => {
    const first = await turnOnAwayBackups();
    expect(first).toMatchObject({ ok: true, recoveryCode: expect.stringMatching(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/) });
    expect(await readAutoBackupSecrets()).toMatchObject({ sendAway: true, recoveryCode: (first as { recoveryCode: string }).recoveryCode });

    await turnOffAwayBackups();
    expect((await readAutoBackupSecrets()).sendAway).toBeUndefined();
    expect(await turnOnAwayBackups()).toEqual({ ok: true });
    expect((await readAutoBackupSecrets()).recoveryCode).toBe((first as { recoveryCode: string }).recoveryCode);
  });

  it('shows the code before anything is switched on, and never again once it has been', async () => {
    const ready = await prepareAwayBackups();
    expect(ready).toMatchObject({ ok: true, recoveryCode: expect.stringMatching(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/) });
    expect((await readAutoBackupSecrets()).sendAway).toBeUndefined();
    // Closing the window and coming back shows the same code.
    expect(await prepareAwayBackups()).toEqual(ready);
    expect(await turnOnAwayBackups()).toEqual(ready);
    expect((await readAutoBackupSecrets()).sendAway).toBe(true);

    await turnOffAwayBackups();
    expect(await prepareAwayBackups()).toEqual({ ok: true });
  });

  it('says what is in the way and switches nothing on', async () => {
    await autoBackupSecretsStore.write({});
    expect(await turnOnAwayBackups()).toEqual({ ok: false, problem: 'no-password' });
    mocks.isAuthEnabled.mockResolvedValue(false);
    expect(await turnOnAwayBackups()).toEqual({ ok: false, problem: 'no-editor-password' });
    plus.subscribed = false;
    expect(await turnOnAwayBackups()).toEqual({ ok: false, problem: 'plus-needed' });
    plus.down = true;
    expect(await turnOnAwayBackups()).toEqual({ ok: false, problem: 'unreachable' });
    await forgetHubLink(STAND_IN_HUB_KEY, null);
    expect(await turnOnAwayBackups()).toEqual({ ok: false, problem: 'not-linked' });
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    expect(await turnOnAwayBackups()).toEqual({ ok: false, problem: 'not-offered' });
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    expect(await readAutoBackupSecrets()).toEqual({});
  });
});

describe('a backup that is also kept away from home', () => {
  beforeEach(async () => {
    await turnOnAwayBackups();
    plus.calls.length = 0;
  });

  it('is not sent until sending is switched on', async () => {
    await turnOffAwayBackups();
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    expect(plus.calls).toEqual([]);
    expect((await readAutoBackupState()).away.lastAttemptAt).toBeNull();
  });

  it('is sent after each run, marked on the hub, and this hub keeps only its newest there', async () => {
    const other = plus.keepFromAnotherHub(new Uint8Array(10), day(1).getTime());
    for (const n of [14, 15, 16]) await runAutoBackup({ reason: 'schedule', now: day(n) });

    const kept = plus.kept();
    expect(kept.filter((backup) => backup.mine)).toHaveLength(2);
    expect(kept.some((backup) => backup.id === other)).toBe(true);
    const status = await readAutoBackupStatus();
    expect(status.away).toMatchObject({ on: true, lastError: null, pending: false });
    expect(status.away.lastOkAt).toBe(day(16).toISOString());
    expect(status.copies.map((copy) => copy.away)).toEqual([true, true]);
  });

  it('says how often backups come, and that they do not when the schedule is off', async () => {
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    expect(plus.everyDays).toBe(1);
    await configure(2, 'Kitchen', { every: 'week' });
    await runAutoBackup({ reason: 'manual', now: day(15) });
    expect(plus.everyDays).toBe(7);
    await configure(2, 'Kitchen', { enabled: false });
    await runAutoBackup({ reason: 'manual', now: day(16) });
    expect(plus.everyDays).toBeNull();
  });

  it('makes room with its own oldest when the account is full, and never with its last one', async () => {
    await configure(5);
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    await runAutoBackup({ reason: 'schedule', now: day(15) });
    const [newest] = plus.kept();
    // Room for two and a bit, so a third needs the oldest gone.
    plus.limit = newest.size * 2 + 100;
    await runAutoBackup({ reason: 'schedule', now: day(16) });
    expect(plus.kept()).toHaveLength(2);
    expect(plus.kept().map((backup) => backup.madeAt).every((at) => at > 0)).toBe(true);
    expect((await readAutoBackupState()).away.lastError).toBeNull();

    plus.limit = newest.size + 100;
    await runAutoBackup({ reason: 'schedule', now: day(17) });
    const { away, lastOkAt } = await readAutoBackupState();
    expect(away).toMatchObject({ lastError: { code: 'no-room' }, pendingFile: 'home-screens-auto-backup-2026-11-17-0300.json' });
    // The backup on the hub is still a good backup.
    expect(lastOkAt).toBe(day(17).toISOString());
    expect(plus.kept().length).toBeGreaterThanOrEqual(1);
  });

  it('deletes nothing when the service says room is on its way, and leaves it to the next backup', async () => {
    await configure(5);
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    await runAutoBackup({ reason: 'schedule', now: day(15) });
    const before = plus.kept().map((backup) => backup.id);
    plus.limit = plus.kept()[0].size * 2 + 100;
    plus.roomOnItsWay = true;
    plus.calls.length = 0;
    await runAutoBackup({ reason: 'schedule', now: day(16) });
    expect(plus.kept().map((backup) => backup.id)).toEqual(before);
    expect(plus.calls.filter((call) => call.startsWith('DELETE'))).toEqual([]);
    const { away, lastOkAt } = await readAutoBackupState();
    expect(away).toMatchObject({ lastError: { code: 'wait-for-room' }, pendingFile: null });
    expect(lastOkAt).toBe(day(16).toISOString());
    // Not asked again within the hour, as a send that failed is: the next backup tries when its turn comes.
    plus.calls.length = 0;
    await retryPendingUpload(new Date(day(16).getTime() + 61 * 60_000));
    expect(plus.calls).toEqual([]);
    plus.roomOnItsWay = false;
    plus.limit = 64 * 1024 * 1024;
    await runAutoBackup({ reason: 'schedule', now: day(17) });
    expect((await readAutoBackupState()).away).toMatchObject({ lastError: null, pendingFile: null });
  });

  it('stops making room after three backups in one run', async () => {
    await configure(9);
    for (const n of [8, 9, 10, 11, 12, 13]) await runAutoBackup({ reason: 'schedule', now: day(n) });
    expect(plus.kept()).toHaveLength(6);
    plus.neverRoom = true;
    plus.calls.length = 0;
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    expect(plus.calls.filter((call) => call.startsWith('DELETE'))).toHaveLength(3);
    expect(plus.kept()).toHaveLength(3);
    expect((await readAutoBackupState()).away.lastError).toMatchObject({ code: 'no-room' });
  });

  it('tries again an hour after a send that failed, with the newest copy', async () => {
    plus.down = true;
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    expect((await readAutoBackupState()).away).toMatchObject({ lastError: { code: 'unreachable' }, pendingFile: 'home-screens-auto-backup-2026-11-14-0300.json' });

    plus.down = false;
    await retryPendingUpload(new Date(day(14).getTime() + 30 * 60_000));
    expect(plus.kept()).toHaveLength(0);
    await retryPendingUpload(new Date(day(14).getTime() + 61 * 60_000));
    expect(plus.kept()).toHaveLength(1);
    expect((await readAutoBackupState()).away).toMatchObject({ lastError: null, pendingFile: null });
  });

  it('says a hub that was unlinked has nowhere to send to', async () => {
    await forgetHubLink(STAND_IN_HUB_KEY, null);
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    expect((await readAutoBackupState()).away.lastError).toMatchObject({ code: 'not-linked' });
  });

  it('comes back, opened with the password, the code or what the hub has saved, staged for a restore', async () => {
    await configure(2, 'Hallway');
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    const { id } = plus.kept()[0];
    const { recoveryCode } = await readAutoBackupSecrets();

    for (const openWith of [[{ password: PASSWORD }], [{ recoveryCode: recoveryCode!.toLowerCase().replace(/-/g, ' ') }], [{ password: 'wrong' }, { recoveryCode: recoveryCode! }]]) {
      const fetched = await fetchAwayBackup(id, openWith);
      expect(fetched.ok).toBe(true);
      const inspected = await inspectRestoreArchive(stagedArchivePath((fetched as { id: string }).id)!, MAX_RESTORE_BYTES);
      expect(JSON.parse(inspected!.bundleText).config.screens[0].name).toBe('Hallway');
    }
  });

  it('refuses a wrong password before fetching the file, and says when a backup is gone', async () => {
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    const { id } = plus.kept()[0];
    plus.calls.length = 0;
    expect(await fetchAwayBackup(id, [{ password: 'not it' }])).toEqual({ ok: false, problem: 'wrong-secret' });
    expect(await fetchAwayBackup(id, [])).toEqual({ ok: false, problem: 'wrong-secret' });
    // Only the first bytes were asked for, twice.
    expect(plus.calls).toHaveLength(2);
    expect(await fetchAwayBackup('00000000-0000-4000-8000-999999999999', [{ password: PASSWORD }])).toEqual({ ok: false, problem: 'not-found' });
  });

  it('can bring back a backup another hub of the account sent', async () => {
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    const other = plus.keepFromAnotherHub(plus.kept()[0].file, day(2).getTime());
    expect((await fetchAwayBackup(other, [{ password: PASSWORD }])).ok).toBe(true);
  });

  it('tells the page what the account keeps', async () => {
    await runAutoBackup({ reason: 'schedule', now: day(14) });
    const overview = await awayOverview();
    expect(overview).toMatchObject({ offered: true, linked: true, subscribed: true, on: true, hasBackupPassword: true, hasRecoveryCode: true, problem: null });
    expect(overview.kept).toMatchObject({ used: plus.kept()[0].size, backups: [{ mine: true, label: 'Kitchen' }] });
    expect(JSON.stringify(overview)).not.toContain(PASSWORD);

    plus.down = true;
    expect(await awayOverview()).toMatchObject({ linked: true, subscribed: null, kept: null, problem: 'unreachable' });
    await forgetHubLink(STAND_IN_HUB_KEY, null);
    expect(await awayOverview()).toMatchObject({ offered: true, linked: false, kept: null });
  });
});

describe('the recovery code and the switch in a backup\'s locked keys', () => {
  it('travel with the backup password', async () => {
    await turnOnAwayBackups();
    const { collectCredentials } = await import('../backup-credentials');
    const payload = await collectCredentials();
    const saved = await readAutoBackupSecrets();
    expect(payload.autoBackup).toMatchObject({ backupPassword: PASSWORD, recoveryCode: saved.recoveryCode, sendAway: true });
    await updateAutoBackupSecrets(() => ({}));
  });
});

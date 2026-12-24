import { describe, it, expect, beforeEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const mocks = vi.hoisted(() => ({
  isAuthEnabled: vi.fn(),
  isUpgradeRunning: vi.fn(),
  freeBytes: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  breakArchive: { value: false },
  heldArchive: { value: null as Readable | null },
}));

vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  isAuthEnabled: mocks.isAuthEnabled,
}));
vi.mock('@/lib/upgrade', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/upgrade')>()),
  isUpgradeRunning: mocks.isUpgradeRunning,
}));
vi.mock('@/lib/auto-backup-files', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auto-backup-files')>()),
  autoBackupFreeBytes: mocks.freeBytes,
}));
vi.mock('@/lib/offsite-send', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/offsite-send')>()),
  sendToDestination: mocks.uploadFile,
  removeFromDestination: mocks.deleteFile,
}));
// A zip that breaks halfway through, to prove a half-written copy never stays.
vi.mock('@/lib/backup-archive', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/backup-archive')>();
  return {
    ...actual,
    composeBackupArchive: (bundle: unknown, pictures: readonly { path: string }[]) => {
      const held = mocks.heldArchive.value;
      mocks.heldArchive.value = null;
      if (held) return held;
      if (!mocks.breakArchive.value) return actual.composeBackupArchive(bundle, pictures);
      return new Readable({
        read() {
          this.push(Buffer.from('PK partial bytes'));
          this.destroy(new Error('disk went away'));
        },
      });
    },
  };
});

import { JSON_FREE_SPACE_MARGIN, REMOVAL_COPY_WINDOW_MS, isAutoBackupRunning, retryPendingUpload, runAutoBackup, saveCopyBeforeRemoval, saveCopyBeforeRestore } from '../auto-backup-run';
import { RESTORE_FREE_SPACE_MARGIN } from '../backup-pictures';
import { readAutoBackupState, startOffsiteRecord, updateAutoBackupState, EMPTY_AUTO_BACKUP_STATE } from '../auto-backup-state';
import { autoBackupSecretsStore, updateAutoBackupSecrets } from '../auto-backup-secrets';
import { autoBackupRoot, listAutoBackups } from '../auto-backup-files';
import { readConfig, writeConfig } from '../config';
import { decryptCredentials } from '../backup-crypto';
import { inspectRestoreArchive } from '../backup-archive';
import { getLatestSchemaVersion } from '../migrations';
import { readTodoData, updateTodoData } from '../todo-data';
import { createList, deleteList } from '../todo-actions';
import type { AutoBackupSettings, ScreenConfiguration } from '@/types/config';

const GB = 1024 ** 3;

async function configure(autoBackup: Partial<AutoBackupSettings>): Promise<void> {
  const config: ScreenConfiguration = {
    version: getLatestSchemaVersion(),
    screens: [{ id: 's1', name: 'Screen 1', modules: [], backgroundImage: '/backgrounds/beach.jpg' }],
    settings: {
      rotationIntervalMs: 30000,
      displayWidth: 1080,
      displayHeight: 1920,
      timezone: 'America/Chicago',
      autoBackup: { enabled: true, ...autoBackup },
    },
  } as unknown as ScreenConfiguration;
  await writeConfig(config);
}

async function readCopy(name: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(path.join(autoBackupRoot(), name), 'utf8'));
}

async function folderNames(): Promise<string[]> {
  try {
    return (await fs.readdir(autoBackupRoot())).sort();
  } catch {
    return [];
  }
}

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.isAuthEnabled.mockResolvedValue(false);
  mocks.isUpgradeRunning.mockReturnValue(false);
  mocks.freeBytes.mockResolvedValue(10 * GB);
  mocks.uploadFile.mockResolvedValue({ ok: true });
  mocks.deleteFile.mockResolvedValue({ ok: true });
  mocks.breakArchive.value = false;
  await fs.rm(autoBackupRoot(), { recursive: true, force: true });
  await fs.rm(path.join(process.cwd(), 'public', 'backgrounds', 'beach.jpg'), { force: true });
  await updateAutoBackupState(() => structuredClone(EMPTY_AUTO_BACKUP_STATE));
  await autoBackupSecretsStore.write({});
  await configure({});
});

describe('runAutoBackup', () => {
  it('writes a whole JSON copy named on the household clock and records it', async () => {
    const outcome = await runAutoBackup({ reason: 'manual', now: new Date('2026-11-16T09:00:00Z') });
    expect(outcome).toMatchObject({ ran: true, ok: true });
    expect(await folderNames()).toEqual(['home-screens-auto-backup-2026-11-16-0300.json']);
    const bundle = await readCopy('home-screens-auto-backup-2026-11-16-0300.json');
    expect(bundle._type).toBe('home-screens-backup');
    expect((bundle.config as ScreenConfiguration).screens[0].id).toBe('s1');
    expect(bundle.credentials).toBeUndefined();
    const state = await readAutoBackupState();
    expect(state).toMatchObject({
      lastOkAt: '2026-11-16T09:00:00.000Z',
      lastAttemptAt: '2026-11-16T09:00:00.000Z',
      lastError: null,
      lastFile: 'home-screens-auto-backup-2026-11-16-0300.json',
      keysLeftOut: null,
    });
  });

  it('leaves the keys out, and says why, while there is no editor password', async () => {
    await configure({ includeKeys: true });
    await updateAutoBackupSecrets(() => ({ backupPassword: 'correct horse' }));
    await runAutoBackup({ reason: 'schedule' });
    const [name] = await folderNames();
    expect(name).not.toContain('with-keys');
    expect((await readCopy(name)).credentials).toBeUndefined();
    expect((await readAutoBackupState()).keysLeftOut).toBe('no-editor-password');
  });

  it('leaves the keys out, and says why, until a backup password is chosen', async () => {
    mocks.isAuthEnabled.mockResolvedValue(true);
    await configure({ includeKeys: true });
    await runAutoBackup({ reason: 'schedule' });
    expect((await readAutoBackupState()).keysLeftOut).toBe('no-backup-password');
    expect((await readCopy((await folderNames())[0])).credentials).toBeUndefined();
  });

  it('locks the keys with the saved password, never plain', async () => {
    mocks.isAuthEnabled.mockResolvedValue(true);
    await configure({ includeKeys: true });
    await updateAutoBackupSecrets(() => ({ backupPassword: 'correct horse', destination: { kind: 'webdav', url: 'https://nas.example/dav/', username: 'taylor', password: 'nas-pass' } }));
    mocks.uploadFile.mockResolvedValue({ ok: true });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    const [name] = await folderNames();
    expect(name).toBe('home-screens-auto-backup-with-keys-2026-11-16-0300.json');
    const bundle = await readCopy(name);
    expect((bundle.credentials as { encrypted: boolean }).encrypted).toBe(true);
    const payload = await decryptCredentials(bundle.credentials as never, 'correct horse');
    // The folder travels in the keys, so a restored hub keeps sending.
    expect(payload.autoBackup).toEqual({ backupPassword: 'correct horse', destination: { kind: 'webdav', url: 'https://nas.example/dav/', username: 'taylor', password: 'nas-pass' } });
    expect(JSON.stringify(bundle)).not.toContain('nas-pass');
    expect((await readAutoBackupState()).keysLeftOut).toBeNull();
  });

  it('carries the pictures in a zip when there is room', async () => {
    await fs.writeFile(path.join(process.cwd(), 'public', 'backgrounds', 'beach.jpg'), Buffer.alloc(2048, 7));
    await configure({ pictures: 'used' });
    await runAutoBackup({ reason: 'manual', now: new Date('2026-11-16T09:00:00Z') });
    const [name] = await folderNames();
    expect(name).toBe('home-screens-auto-backup-2026-11-16-0300.zip');
    const inspected = await inspectRestoreArchive(path.join(autoBackupRoot(), name), 100 * 1024 * 1024);
    expect(inspected?.pictures.map((p) => p.libraryPath)).toEqual(['beach.jpg']);
    expect((await readAutoBackupState()).picturesLeftOut).toBeNull();
  });

  it('saves without the pictures, and says how much room they needed, when they do not fit', async () => {
    await fs.writeFile(path.join(process.cwd(), 'public', 'backgrounds', 'beach.jpg'), Buffer.alloc(2048, 7));
    await configure({ pictures: 'all' });
    mocks.freeBytes.mockResolvedValue(64 * 1024 * 1024);
    const outcome = await runAutoBackup({ reason: 'schedule' });
    expect(outcome).toMatchObject({ ran: true, ok: true });
    const [name] = await folderNames();
    expect(name.endsWith('.json')).toBe(true);
    const { picturesLeftOut } = await readAutoBackupState();
    expect(picturesLeftOut?.freeBytes).toBe(64 * 1024 * 1024);
    expect(picturesLeftOut!.neededBytes).toBeGreaterThan(64 * 1024 * 1024);
  });

  it('fails the run and writes nothing when even the settings do not fit', async () => {
    mocks.freeBytes.mockResolvedValue(1024);
    const outcome = await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    expect(outcome).toMatchObject({ ran: true, ok: false });
    expect(await folderNames()).toEqual([]);
    expect(await readAutoBackupState()).toMatchObject({
      lastError: { code: 'no-room' },
      lastOkAt: null,
      failedTries: { day: '2026-11-16', count: 1 },
    });
  });

  it('keeps only the newest copies, and removes old ones only once the new one is in place', async () => {
    await configure({ keep: 2 });
    for (const at of ['2026-11-14T09:00:00Z', '2026-11-15T09:00:00Z', '2026-11-16T09:00:00Z']) {
      await runAutoBackup({ reason: 'schedule', now: new Date(at) });
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    expect((await listAutoBackups()).map((c) => c.name)).toEqual([
      'home-screens-auto-backup-2026-11-16-0300.json',
      'home-screens-auto-backup-2026-11-15-0300.json',
    ]);
  });

  it('never leaves a half-written copy, and keeps the old ones, when the write breaks', async () => {
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-15T09:00:00Z') });
    await fs.writeFile(path.join(process.cwd(), 'public', 'backgrounds', 'beach.jpg'), Buffer.alloc(2048, 7));
    await configure({ pictures: 'used', keep: 1 });
    mocks.breakArchive.value = true;
    const outcome = await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    expect(outcome).toMatchObject({ ran: true, ok: false });
    expect(await folderNames()).toEqual(['home-screens-auto-backup-2026-11-15-0300.json']);
    expect((await readAutoBackupState()).lastError?.code).toBe('failed');
  });

  it('with "keep the last 1", says there is no room rather than deleting the only backup to make some', async () => {
    await configure({ keep: 1 });
    const old = 'home-screens-auto-backup-2026-11-15-0300.json';
    await fs.mkdir(autoBackupRoot(), { recursive: true });
    await fs.writeFile(path.join(autoBackupRoot(), old), Buffer.alloc(5 * 1024 * 1024, 32));
    // Room for the new copy only if the old one went first.
    mocks.freeBytes.mockResolvedValue(JSON_FREE_SPACE_MARGIN + 1024);
    const outcome = await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    expect(outcome).toMatchObject({ ran: true, ok: false });
    expect(await folderNames()).toEqual([old]);
    expect((await readAutoBackupState()).lastError?.code).toBe('no-room');
  });

  it('with "keep the last 1", keeps the only backup until a replacement is written, falling back to one without pictures', async () => {
    await configure({ keep: 1, pictures: 'used' });
    await fs.writeFile(path.join(process.cwd(), 'public', 'backgrounds', 'beach.jpg'), Buffer.alloc(2048, 7));
    const old = 'home-screens-auto-backup-2026-11-15-0300.zip';
    await fs.mkdir(autoBackupRoot(), { recursive: true });
    await fs.writeFile(path.join(autoBackupRoot(), old), Buffer.alloc(5 * 1024 * 1024, 32));
    // The pictures fit only if the old copy went first, and that zip breaks.
    mocks.freeBytes.mockResolvedValue(RESTORE_FREE_SPACE_MARGIN + 1024);
    mocks.breakArchive.value = true;
    const outcome = await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    expect(outcome).toMatchObject({ ran: true, ok: true });
    expect(await folderNames()).toEqual(['home-screens-auto-backup-2026-11-16-0300.json']);
    expect((await readAutoBackupState()).picturesLeftOut).not.toBeNull();
  });

  it('does nothing while an update is being installed', async () => {
    mocks.isUpgradeRunning.mockReturnValue(true);
    expect(await runAutoBackup({ reason: 'schedule' })).toEqual({ ran: false, reason: 'updating' });
    expect(await folderNames()).toEqual([]);
  });

  it('runs one backup at a time', async () => {
    const [first, second] = await Promise.all([
      runAutoBackup({ reason: 'manual', now: new Date('2026-11-16T09:00:00Z') }),
      runAutoBackup({ reason: 'manual', now: new Date('2026-11-16T09:00:00Z') }),
    ]);
    expect([first.ran, second.ran].sort()).toEqual([false, true]);
  });
});

/** The next send stays under way until the answer it returns is called. */
function holdNextSend(): (outcome: unknown) => void {
  let finish: (outcome: unknown) => void = () => {};
  mocks.uploadFile.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  return (outcome) => finish(outcome);
}

/** The next copy with pictures stays half written until the answer it returns is called. */
function holdNextArchive(): () => void {
  const hold = new Readable({ read() {} });
  mocks.heldArchive.value = hold;
  return () => { hold.push(Buffer.from('PK')); hold.push(null); };
}

describe('sending a copy to the storage folder', () => {
  const folder = { kind: 'smb' as const, host: 'nas.local', share: 'Backups', folder: 'home-screens', username: 'taylor', password: 'nas-pass' };

  beforeEach(async () => {
    await updateAutoBackupSecrets(() => ({ destination: folder }));
  });

  it('sends each copy and keeps only the newest there too', async () => {
    await configure({ keep: 2 });
    for (const at of ['2026-11-14T09:00:00Z', '2026-11-15T09:00:00Z', '2026-11-16T09:00:00Z']) {
      await runAutoBackup({ reason: 'schedule', now: new Date(at) });
    }
    expect(mocks.uploadFile).toHaveBeenCalledTimes(3);
    expect(mocks.uploadFile.mock.calls[2][2]).toBe('home-screens-auto-backup-2026-11-16-0300.json');
    expect(mocks.deleteFile).toHaveBeenCalledTimes(1);
    expect(mocks.deleteFile).toHaveBeenCalledWith(folder, 'home-screens-auto-backup-2026-11-14-0300.json');
    const { offsite } = await readAutoBackupState();
    expect(offsite).toMatchObject({
      lastOkAt: '2026-11-16T09:00:00.000Z',
      lastError: null,
      pendingFile: null,
      remoteFiles: ['home-screens-auto-backup-2026-11-16-0300.json', 'home-screens-auto-backup-2026-11-15-0300.json'],
    });
  });

  it('keeps the local copy and marks the upload to try again when sending fails', async () => {
    mocks.uploadFile.mockResolvedValue({ ok: false, code: 'sign-in', detail: 'HTTP 401' });
    const outcome = await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    expect(outcome).toMatchObject({ ran: true, ok: true });
    expect(await folderNames()).toHaveLength(1);
    const state = await readAutoBackupState();
    expect(state.lastError).toBeNull();
    expect(state.offsite).toMatchObject({
      lastError: { code: 'sign-in' },
      pendingFile: 'home-screens-auto-backup-2026-11-16-0300.json',
      lastOkAt: null,
    });
  });

  it('sends the newest copy again an hour after a failed upload, not sooner', async () => {
    mocks.uploadFile.mockResolvedValueOnce({ ok: false, code: 'unreachable', detail: 'ECONNREFUSED' });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    await retryPendingUpload(new Date('2026-11-16T09:30:00Z'));
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    await retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    expect(mocks.uploadFile).toHaveBeenCalledTimes(2);
    expect((await readAutoBackupState()).offsite).toMatchObject({ pendingFile: null, lastError: null, lastOkAt: '2026-11-16T10:00:00.000Z' });
  });

  it('sends a scheduled copy again, never a newer one saved before a removal', async () => {
    mocks.uploadFile.mockResolvedValueOnce({ ok: false, code: 'unreachable', detail: 'ECONNREFUSED' });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    const [scheduled] = await folderNames();
    const earlier = new Date(Date.now() - 60_000);
    await fs.utimes(path.join(autoBackupRoot(), scheduled), earlier, earlier);
    await saveCopyBeforeRemoval('list', removeNothing, { now: new Date('2026-11-16T09:30:00Z') });
    expect((await listAutoBackups())[0]).toMatchObject({ beforeRemoval: true });
    await retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    expect(mocks.uploadFile).toHaveBeenCalledTimes(2);
    expect(mocks.uploadFile.mock.calls[1][2]).toBe(scheduled);
    expect((await readAutoBackupState()).offsite).toMatchObject({ pendingFile: null, lastError: null, remoteFiles: [scheduled] });
  });

  it('stops trying when only copies saved before a removal are left', async () => {
    mocks.uploadFile.mockResolvedValueOnce({ ok: false, code: 'unreachable', detail: 'ECONNREFUSED' });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    const [scheduled] = await folderNames();
    await fs.rm(path.join(autoBackupRoot(), scheduled));
    await saveCopyBeforeRemoval('list', removeNothing, { now: new Date('2026-11-16T09:30:00Z') });
    await retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    expect((await readAutoBackupState()).offsite.pendingFile).toBeNull();
  });

  it('drops a send\'s result when the storage folder changed while it was being sent', async () => {
    let finish: (outcome: unknown) => void = () => {};
    mocks.uploadFile.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const run = runAutoBackup({ reason: 'manual', now: new Date('2026-11-16T09:00:00Z') });
    await vi.waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(1));
    // What the secrets route does when the folder moves somewhere else.
    await updateAutoBackupSecrets(() => ({ destination: { ...folder, host: 'backup-pc' } }));
    await startOffsiteRecord();
    finish({ ok: true });
    expect(await run).toMatchObject({ ran: true, ok: true });
    const state = await readAutoBackupState();
    // The backup on the hub still counts; only the old folder's result is dropped.
    expect(state.lastOkAt).toBe('2026-11-16T09:00:00.000Z');
    expect(state.offsite).toEqual({ ...EMPTY_AUTO_BACKUP_STATE.offsite, revision: 1 });
  });

  it('drops a retry\'s result when the storage folder changed while it was being sent', async () => {
    mocks.uploadFile.mockResolvedValueOnce({ ok: false, code: 'unreachable', detail: 'ECONNREFUSED' });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    let finish: (outcome: unknown) => void = () => {};
    mocks.uploadFile.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const retry = retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    await vi.waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(2));
    await startOffsiteRecord();
    finish({ ok: true });
    await retry;
    expect((await readAutoBackupState()).offsite).toEqual({ ...EMPTY_AUTO_BACKUP_STATE.offsite, revision: 1 });
  });

  it('holds the lock from the first moment of a retry, so "Back up now" waits its turn', async () => {
    mocks.uploadFile.mockResolvedValueOnce({ ok: false, code: 'unreachable', detail: 'ECONNREFUSED' });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    const retry = retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    const manual = runAutoBackup({ reason: 'manual', now: new Date('2026-11-16T10:00:00Z') });
    expect(await manual).toEqual({ ran: false, reason: 'busy' });
    await retry;
    expect(mocks.uploadFile).toHaveBeenCalledTimes(2);
    expect(isAutoBackupRunning()).toBe(false);
  });

  it('saves a copy for a removal and a restore while a failed send is tried again', async () => {
    mocks.uploadFile.mockResolvedValueOnce({ ok: false, code: 'unreachable', detail: 'ECONNREFUSED' });
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
    const finish = holdNextSend();
    const retry = retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    await vi.waitFor(() => expect(mocks.uploadFile).toHaveBeenCalledTimes(2));
    await updateTodoData((data) => createList(data, { name: 'Late list' }).data);
    await saveCopyBeforeRemoval('person', removeNothing, { waitMs: 0 });
    expect(await saveCopyBeforeRestore({ waitMs: 0 })).toBe('saved');
    expect((await listAutoBackups()).map((copy) => [copy.beforeRemoval, !!copy.beforeRestore]).sort()).toEqual([[false, false], [true, false], [true, true]]);
    // Still sending, so nothing else may start sending.
    expect(await runAutoBackup({ reason: 'manual' })).toEqual({ ran: false, reason: 'busy' });
    finish({ ok: true });
    await retry;
    expect((await readAutoBackupState()).offsite).toMatchObject({ pendingFile: null, lastError: null });
    expect(isAutoBackupRunning()).toBe(false);
  });

  it('lets the lock go when a retry finds nothing to send', async () => {
    await retryPendingUpload(new Date('2026-11-16T10:00:00Z'));
    expect(isAutoBackupRunning()).toBe(false);
    expect(await runAutoBackup({ reason: 'manual' })).toMatchObject({ ran: true });
  });

  it('leaves the reminder\'s off-site date alone when nothing has been sent', async () => {
    await fs.rm(autoBackupRoot(), { recursive: true, force: true });
    await autoBackupSecretsStore.write({});
    await runAutoBackup({ reason: 'schedule' });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect((await readAutoBackupState()).offsite.lastOkAt).toBeNull();
    expect((await readConfig()).settings.autoBackup?.enabled).toBe(true);
  });
});

/** A removal that finds nothing to remove. */
async function removeNothing(): Promise<void> {}

describe('saveCopyBeforeRestore', () => {
  const beforeRestore = async () => (await listAutoBackups()).filter((copy) => copy.beforeRestore).length;

  it('saves its own copy even right after another one of the same setup', async () => {
    await runAutoBackup({ reason: 'manual' });
    expect(await saveCopyBeforeRestore()).toBe('saved');
    expect(await folderNames()).toHaveLength(2);
    expect(await beforeRestore()).toBe(1);
  });

  /** A backup with its copy written and the send of it under way. */
  async function sendingBackup() {
    await updateAutoBackupSecrets(() => ({ destination: { kind: 'webdav', url: 'https://nas.example/dav/', username: 'taylor', password: 'nas-pass' } }));
    const finish = holdNextSend();
    const run = runAutoBackup({ reason: 'manual' });
    await vi.waitFor(() => expect(mocks.uploadFile).toHaveBeenCalled());
    return { run, finish };
  }

  it('does not wait for a backup that is being sent, and holds what changed since that one was written', async () => {
    const { run, finish } = await sendingBackup();
    await updateTodoData((data) => createList(data, { name: 'Late list' }).data);

    expect(await saveCopyBeforeRestore({ waitMs: 0 })).toBe('saved');
    const [copy] = (await listAutoBackups()).filter((c) => c.beforeRestore);
    expect(JSON.stringify(await readCopy(copy.name))).toContain('Late list');

    // The send is not over: a second one may not start, by hand or as a retry.
    expect(isAutoBackupRunning()).toBe(true);
    expect(await runAutoBackup({ reason: 'manual' })).toEqual({ ran: false, reason: 'busy' });
    await retryPendingUpload();
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    expect(await run).toMatchObject({ ran: true, ok: true });
    expect(isAutoBackupRunning()).toBe(false);
  });

  it('never deletes the copy being sent to make room for its own', async () => {
    await configure({ keep: 1 });
    const { run, finish } = await sendingBackup();
    const [sending] = await folderNames();
    // A newer scheduled copy, as after the clock was put right, makes the one being sent the surplus.
    const newer = path.join(autoBackupRoot(), 'home-screens-auto-backup-2099-01-01-0300.json');
    await fs.writeFile(newer, '{}');
    await fs.utimes(newer, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
    expect(await saveCopyBeforeRestore()).toBe('saved');
    expect(await folderNames()).toContain(sending);
    finish({ ok: true });
    await run;
  });

  it('waits for a copy still being written, then still saves its own', async () => {
    await fs.writeFile(path.join(process.cwd(), 'public', 'backgrounds', 'beach.jpg'), Buffer.alloc(2048, 7));
    await configure({ pictures: 'used' });
    const release = holdNextArchive();
    const run = runAutoBackup({ reason: 'manual' });
    await vi.waitFor(() => expect(mocks.heldArchive.value).toBeNull());
    expect(await saveCopyBeforeRestore({ waitMs: 0 })).toBe('busy');
    const saving = saveCopyBeforeRestore();
    release();
    expect(await saving).toBe('saved');
    await run;
    expect(await folderNames()).toHaveLength(2);
    expect(await beforeRestore()).toBe(1);
  });
});

describe('saveCopyBeforeRemoval', () => {
  /** Make every copy on the hub look `ms` old. */
  async function age(ms: number): Promise<void> {
    const then = new Date(Date.now() - ms);
    for (const name of await folderNames()) await fs.utimes(path.join(autoBackupRoot(), name), then, then);
  }

  it('saves a copy with automatic backups off, and leaves the schedule record alone', async () => {
    await configure({ enabled: false, pictures: 'all' });
    await saveCopyBeforeRemoval('person', removeNothing);
    const names = await folderNames();
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/\.json$/);
    expect((await readCopy(names[0]))._type).toBe('home-screens-backup');
    expect(await readAutoBackupState()).toMatchObject({ lastOkAt: null, lastAttemptAt: null, lastFile: null });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(isAutoBackupRunning()).toBe(false);
  });

  it('lets a second removal a moment later share the first copy', async () => {
    await saveCopyBeforeRemoval('list', removeNothing);
    await saveCopyBeforeRemoval('list', removeNothing);
    expect(await folderNames()).toHaveLength(1);
  });

  it('runs the removal and answers what it answers, copy or not', async () => {
    await expect(saveCopyBeforeRemoval('list', async () => 'removed')).resolves.toBe('removed');
    mocks.freeBytes.mockResolvedValue(1024);
    await expect(saveCopyBeforeRemoval('list', async () => 'removed anyway')).resolves.toBe('removed anyway');
    await expect(saveCopyBeforeRemoval('list', async () => { throw new Error('no such list'); })).rejects.toThrow('no such list');
  });

  describe('sharing a recent copy', () => {
    async function addList(name: string): Promise<string> {
      let id = '';
      await updateTodoData((data) => {
        const made = createList(data, { name });
        id = made.list.id;
        return made.data;
      });
      return id;
    }
    const removeList = (id: string) => () => updateTodoData((data) => deleteList(data, id));
    const listNames = async (name: string) => ((await readCopy(name)).todos as { lists: { name: string }[] }).lists.map((list) => list.name).sort();

    beforeEach(async () => {
      await updateTodoData(() => ({ lists: [], migratedFromConfig: true }));
    });

    it('lets removals that follow one another share the copy the first one saved', async () => {
      const camping = await addList('Camping');
      const party = await addList('Party');
      await saveCopyBeforeRemoval('list', removeList(camping));
      await saveCopyBeforeRemoval('list', removeList(party));
      const names = await folderNames();
      expect(names).toHaveLength(1);
      expect(await listNames(names[0])).toEqual(['Camping', 'Party']);
      expect((await readTodoData()).lists).toEqual([]);
    });

    it('saves a fresh copy when something was added after the recent one, so the copy holds what goes', async () => {
      await saveCopyBeforeRemoval('person', removeNothing);
      const [first] = await folderNames();
      const camping = await addList('Camping trip');
      await saveCopyBeforeRemoval('list', removeList(camping));
      const names = await folderNames();
      expect(names).toHaveLength(2);
      const fresh = names.find((name) => name !== first)!;
      expect(await listNames(fresh)).toEqual(['Camping trip']);
      expect(await listNames(first)).toEqual([]);
    });

    it('saves a fresh copy when a scheduled backup is followed by a change', async () => {
      await runAutoBackup({ reason: 'schedule' });
      const tent = await addList('Tent');
      await saveCopyBeforeRemoval('list', removeList(tent));
      expect(await folderNames()).toHaveLength(2);
    });

    it('keeps the copy holding an earlier removal while later removals save their own, and never pushes the daily ones out', async () => {
      await configure({ keep: 3 });
      for (const day of ['2026-11-13', '2026-11-14', '2026-11-15']) {
        await runAutoBackup({ reason: 'schedule', now: new Date(`${day}T09:00:00Z`) });
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      const daily = await folderNames();
      const theo = await addList('Theo');
      await saveCopyBeforeRemoval('list', removeList(theo));
      const first = (await listAutoBackups())[0];
      expect(first.beforeRemoval).toBe(true);
      // An evening of tidying: change something, remove something, seven times.
      for (let i = 0; i < 7; i++) {
        const id = await addList(`Garage ${i}`);
        await saveCopyBeforeRemoval('list', removeList(id));
      }
      const copies = await listAutoBackups();
      expect(copies.filter((copy) => copy.beforeRemoval)).toHaveLength(8);
      expect(copies.map((copy) => copy.name)).toEqual(expect.arrayContaining([...daily, first.name]));
      expect(await listNames(first.name)).toEqual(['Theo']);
      // The next scheduled backup still keeps three of its own.
      await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-16T09:00:00Z') });
      const after = await listAutoBackups();
      expect(after.filter((copy) => !copy.beforeRemoval)).toHaveLength(3);
      expect(after.filter((copy) => copy.beforeRemoval)).toHaveLength(8);
    });

    it('saves a fresh copy for a copy it did not see written, as after a restart', async () => {
      await saveCopyBeforeRemoval('person', removeNothing);
      const [first] = await folderNames();
      // The same copy, as a hub that has just started finds it.
      const renamed = first.replace('.json', '-2.json');
      await fs.rename(path.join(autoBackupRoot(), first), path.join(autoBackupRoot(), renamed));
      expect((await listAutoBackups())[0].name).toBe(renamed);
      await saveCopyBeforeRemoval('person', removeNothing);
      expect(await folderNames()).toHaveLength(2);
    });
  });

  it('saves another once the last copy is older than the window, and keeps both even past "Keep the last"', async () => {
    await configure({ keep: 1 });
    await saveCopyBeforeRemoval('group', removeNothing, { now: new Date('2026-11-16T09:00:00Z') });
    const [first] = await folderNames();
    await age(REMOVAL_COPY_WINDOW_MS + 60_000);
    await saveCopyBeforeRemoval('group', removeNothing);
    const names = await folderNames();
    expect(names).toHaveLength(2);
    expect(names).toContain(first);
  });

  it('names its copy as one saved before a removal', async () => {
    await saveCopyBeforeRemoval('person', removeNothing, { now: new Date('2026-11-16T20:31:00Z') });
    expect(await folderNames()).toEqual(['home-screens-auto-backup-before-removal-2026-11-16-1431.json']);
    expect((await listAutoBackups())[0]).toMatchObject({ beforeRemoval: true, withPictures: false });
  });

  it('lets a copy saved before a removal go after a week, once there are more than "Keep the last"', async () => {
    await configure({ keep: 1 });
    await saveCopyBeforeRemoval('person', removeNothing);
    const [old] = await folderNames();
    await age(8 * 24 * 60 * 60_000);
    await saveCopyBeforeRemoval('person', removeNothing);
    const names = await folderNames();
    expect(names).toHaveLength(1);
    expect(names[0]).not.toBe(old);
  });

  it('never makes room for itself by deleting a scheduled backup', async () => {
    await configure({ keep: 2 });
    const daily = ['home-screens-auto-backup-2026-11-14-0300.json', 'home-screens-auto-backup-2026-11-15-0300.json'];
    await fs.mkdir(autoBackupRoot(), { recursive: true });
    for (const name of daily) {
      await fs.writeFile(path.join(autoBackupRoot(), name), Buffer.alloc(5 * 1024 * 1024, 32));
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    // Room for the removal copy only if the older daily one went first.
    mocks.freeBytes.mockResolvedValue(JSON_FREE_SPACE_MARGIN + 1024);
    await saveCopyBeforeRemoval('person', removeNothing);
    expect(await folderNames()).toEqual(daily);
  });

  it('never throws when there is no room, so the removal still happens', async () => {
    mocks.freeBytes.mockResolvedValue(1024);
    await expect(saveCopyBeforeRemoval('person', removeNothing)).resolves.toBeUndefined();
    expect(await folderNames()).toEqual([]);
    expect((await readAutoBackupState()).lastError).toBeNull();
    expect(isAutoBackupRunning()).toBe(false);
  });

  it('still saves a copy while an update is being installed', async () => {
    mocks.isUpgradeRunning.mockReturnValue(true);
    await saveCopyBeforeRemoval('person', removeNothing);
    expect(await folderNames()).toHaveLength(1);
    expect(isAutoBackupRunning()).toBe(false);
  });

  it('waits for a backup already running and lets its copy stand for this one', async () => {
    await configure({ pictures: 'off' });
    const run = runAutoBackup({ reason: 'manual' });
    expect(isAutoBackupRunning()).toBe(true);
    await saveCopyBeforeRemoval('person', removeNothing);
    expect(await folderNames()).toHaveLength(1);
    expect(await run).toMatchObject({ ran: true, ok: true });
    expect(await folderNames()).toHaveLength(1);
  });

  it('saves its own copy when the backup it waited for wrote none', async () => {
    mocks.freeBytes.mockResolvedValueOnce(1024);
    const run = runAutoBackup({ reason: 'manual' });
    await saveCopyBeforeRemoval('list', removeNothing);
    expect(await run).toMatchObject({ ran: true, ok: false });
    expect(await folderNames()).toHaveLength(1);
  });
});

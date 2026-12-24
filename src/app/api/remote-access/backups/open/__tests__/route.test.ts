import { describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(true),
}));

import { PUT } from '@/app/api/remote-access/backups/route';
import { POST as UPLOAD } from '@/app/api/backup/upload/route';
import { POST as OPEN } from '@/app/api/remote-access/backups/open/route';
import { POST as RESTORE } from '@/app/api/backup/route';
import { runAutoBackup } from '@/lib/auto-backup-run';
import { autoBackupSecretsStore } from '@/lib/auto-backup-secrets';
import { readConfig } from '@/lib/config';
import { BASE, PASSWORD, configure, send, setUpAwayHub } from '../../__tests__/away-hub';

const hub = setUpAwayHub();

describe('a locked backup chosen under Restore from a file', () => {
  const upload = (bytes: Uint8Array) => new NextRequest('http://localhost/api/backup/upload', {
    method: 'POST',
    headers: { 'Content-Length': String(bytes.byteLength) },
    body: Readable.toWeb(Readable.from([Buffer.from(bytes)])) as ReadableStream,
    duplex: 'half',
  } as ConstructorParameters<typeof NextRequest>[1]);
  const open = (body: unknown) => OPEN(send(`${BASE}/open`, 'POST', body));

  it('is staged locked, kept through a wrong password, and opened with the code', async () => {
    const { recoveryCode } = await (await PUT(send(BASE, 'PUT', { on: true }))).json();
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-14T09:00:00Z') });
    const locked = hub().kept()[0].file;
    // A new hub: nothing saved, nothing linked.
    await autoBackupSecretsStore.write({});
    await configure('Brand new');

    const staged = await (await UPLOAD(upload(locked))).json();
    expect(staged).toEqual({ id: expect.any(String), locked: true });

    expect((await (await open({ id: staged.id, useSaved: true })).json()).code).toBe('backup.wrongSecret');
    expect((await (await open({ id: staged.id, password: 'not it' })).json()).code).toBe('backup.wrongSecret');
    const opened = await open({ id: staged.id, recoveryCode });
    expect(opened.status).toBe(200);
    const ready = await opened.json();
    expect(ready.id).not.toBe(staged.id);

    // The locked file went once it was opened.
    expect((await open({ id: staged.id, recoveryCode })).status).toBe(404);
    expect((await RESTORE(send('http://localhost/api/backup', 'POST', { _archive: ready.id }))).status).toBe(200);
    expect((await readConfig()).screens[0].name).toBe('Kitchen');
  });

  /** A backup with its keys, taken to a new hub and opened there with `secret`. */
  async function openedOnANewHub(secret: (recoveryCode: string) => Record<string, string>) {
    await configure('Kitchen', { includeKeys: true });
    const { recoveryCode } = await (await PUT(send(BASE, 'PUT', { on: true }))).json();
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-14T09:00:00Z') });
    const locked = hub().kept()[0].file;
    await autoBackupSecretsStore.write({});
    await configure('Brand new');
    const staged = await (await UPLOAD(upload(locked))).json();
    const answer = await open({ id: staged.id, ...secret(recoveryCode) });
    return { recoveryCode, answer, text: await answer.text() };
  }

  it.each([
    ['recovery code', (recoveryCode: string) => ({ recoveryCode })],
    ['backup password', () => ({ password: PASSWORD })],
  ] as const)('gives the keys back with the %s alone, asking for nothing more', async (_name, secret) => {
    const { answer, text } = await openedOnANewHub(secret);
    expect(answer.status).toBe(200);
    const ready = JSON.parse(text);
    expect(ready).toMatchObject({ hasCredentials: true, credentialsEncrypted: true, keysUnlocked: true });
    // The hub remembers what opens the keys; the browser is never told.
    expect(text).not.toContain(PASSWORD);

    const restored = await RESTORE(send('http://localhost/api/backup', 'POST', { _archive: ready.id }));
    expect(restored.status).toBe(200);
    expect((await restored.json()).credentials.applied).toContain('autoBackup');
    expect((await autoBackupSecretsStore.read()).backupPassword).toBe(PASSWORD);
  });

  it('says a locked file cut short is damaged, and a plain zip is not a locked backup', async () => {
    await PUT(send(BASE, 'PUT', { on: true }));
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-14T09:00:00Z') });
    const locked = hub().kept()[0].file;
    const staged = await (await UPLOAD(upload(locked.slice(0, locked.byteLength - 40)))).json();
    const damaged = await open({ id: staged.id, password: PASSWORD });
    expect(damaged.status).toBe(400);
    expect((await damaged.json()).code).toBe('backup.damaged');
    expect((await open({ id: '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b', password: PASSWORD })).status).toBe(404);
  });
});

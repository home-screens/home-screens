import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(true),
}));

import { DELETE, PUT } from '@/app/api/remote-access/backups/route';
import { POST as FETCH } from '@/app/api/remote-access/backups/fetch/route';
import { POST as RESTORE } from '@/app/api/backup/route';
import { runAutoBackup } from '@/lib/auto-backup-run';
import { readConfig } from '@/lib/config';
import { BASE, configure, send, setUpAwayHub } from '../../__tests__/away-hub';

const hub = setUpAwayHub();

describe('/api/remote-access/backups/fetch', () => {
  it('is not there on a hub that does not offer remote access', async () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    expect((await FETCH(send(`${BASE}/fetch`, 'POST', { id: 'x' }))).status).toBe(404);
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
  });

  it('brings a backup back and restores it, and deletes one this hub sent', async () => {
    await PUT(send(BASE, 'PUT', { on: true }));
    await runAutoBackup({ reason: 'schedule', now: new Date('2026-11-14T09:00:00Z') });
    const { id } = hub().kept()[0];
    await configure('Changed since');

    const wrong = await FETCH(send(`${BASE}/fetch`, 'POST', { id, password: 'not it' }));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).code).toBe('backup.wrongSecret');

    const fetched = await FETCH(send(`${BASE}/fetch`, 'POST', { id, useSaved: true }));
    expect(fetched.status).toBe(200);
    const staged = await fetched.json();
    expect(staged).toMatchObject({ id: expect.any(String), hasCredentials: false });

    const restored = await RESTORE(send('http://localhost/api/backup', 'POST', { _archive: staged.id }));
    expect(restored.status).toBe(200);
    expect((await readConfig()).screens[0].name).toBe('Kitchen');

    expect((await DELETE(send(`${BASE}?id=${id}`, 'DELETE'))).status).toBe(200);
    expect(hub().kept()).toHaveLength(0);
    expect((await DELETE(send(`${BASE}?id=${id}`, 'DELETE'))).status).toBe(404);
    expect((await DELETE(send(`${BASE}?id=../../etc`, 'DELETE'))).status).toBe(404);
  });
});

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(true),
}));

import { GET, PUT } from '@/app/api/remote-access/backups/route';
import { autoBackupSecretsStore, readAutoBackupSecrets } from '@/lib/auto-backup-secrets';
import { BASE, send, setUpAwayHub } from './away-hub';

const hub = setUpAwayHub();

describe('/api/remote-access/backups', () => {
  it('is not there on a hub that does not offer remote access', async () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    expect((await GET(send(BASE, 'GET'))).status).toBe(404);
    expect((await PUT(send(BASE, 'PUT', { on: true }))).status).toBe(404);
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
  });

  it('switches sending on with the recovery code handed out once, and off again', async () => {
    const on = await PUT(send(BASE, 'PUT', { on: true }));
    expect(on.status).toBe(200);
    const { recoveryCode } = await on.json();
    expect(recoveryCode).toMatch(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/);
    expect(await (await PUT(send(BASE, 'PUT', { on: true }))).json()).toEqual({ on: true });

    const overview = await (await GET(send(BASE, 'GET'))).json();
    expect(overview).toMatchObject({ on: true, linked: true, subscribed: true, hasRecoveryCode: true });
    expect(JSON.stringify(overview)).not.toContain(recoveryCode);

    expect(await (await PUT(send(BASE, 'PUT', { on: false }))).json()).toEqual({ on: false });
    expect((await readAutoBackupSecrets()).sendAway).toBeUndefined();
  });

  it('refuses to switch on without a subscription or a backup password, in words a page can translate', async () => {
    hub().subscribed = false;
    const noPlan = await PUT(send(BASE, 'PUT', { on: true }));
    expect(noPlan.status).toBe(409);
    expect((await noPlan.json()).code).toBe('awayBackup.plusNeeded');
    hub().subscribed = true;
    await autoBackupSecretsStore.write({});
    expect((await (await PUT(send(BASE, 'PUT', { on: true }))).json()).code).toBe('awayBackup.noPassword');
    // Good enough for a backup that stays at home, not for one that leaves it.
    await autoBackupSecretsStore.write({ backupPassword: 'summer24' });
    for (const body of [{ prepare: true }, { on: true }]) {
      const weak = await PUT(send(BASE, 'PUT', body));
      expect(weak.status).toBe(409);
      expect((await weak.json()).code).toBe('awayBackup.weakPassword');
    }
    expect((await (await GET(send(BASE, 'GET'))).json())).toMatchObject({ on: false, hasBackupPassword: true, backupPasswordFit: false });
  });

  it('says the page is open from outside, where none of this can be changed', async () => {
    expect((await (await GET(send(BASE, 'GET'))).json()).fromOutside).toBe(false);
    const outside = send(BASE, 'GET');
    outside.headers.set('x-hs-remote', '1');
    expect((await (await GET(outside)).json()).fromOutside).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { clearAuthCache, clearPassword, createSessionCookie, readAuthState, setPassword } from '@/lib/auth';
import { sessionCookieName } from '@/lib/session-cookie';
import { autoBackupSecretsStore } from '@/lib/auto-backup-secrets';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { silenceConsole } from '@/test-utils';
import { BASE, PASSWORD, setUpAwayHub } from '../../__tests__/away-hub';
import { POST } from '../route';

/** The address the home has on the internet: a sign-in made through the remote door is good there and nowhere else. */
const OUTSIDE = 'smith.example';

silenceConsole();
setUpAwayHub();

const EDITOR_PASSWORD = 'the kettle is blue';
const CODE = 'B84QD-42NPQ-TPFKP-D8GQR-0C5HN';

async function ask(password: unknown, opts: { signedIn?: boolean; remote?: boolean; from?: string } = {}): Promise<Response> {
  const headers = new Headers({ 'content-type': 'application/json', [CLIENT_IP_HEADER]: opts.from ?? '192.168.1.20' });
  if (opts.remote) {
    headers.set('x-hs-remote', '1');
    headers.set('host', OUTSIDE);
  }
  if (opts.signedIn !== false) {
    const state = await readAuthState();
    if (state.cookieSecret) headers.set('cookie', `${sessionCookieName(opts.remote ? 'remote' : 'home')}=${createSessionCookie(state.cookieSecret, false, state.sessionEpoch, opts.remote ? OUTSIDE : undefined)}`);
  }
  return POST(new NextRequest(`${BASE}/code`, { method: 'POST', headers, body: JSON.stringify({ password }) }));
}

async function hubWithCode(): Promise<void> {
  await setPassword(EDITOR_PASSWORD);
  clearAuthCache();
  await autoBackupSecretsStore.write({ backupPassword: PASSWORD, recoveryCode: CODE, sendAway: true, recoveryCodeKept: true });
}

describe('POST /api/remote-access/backups/code', () => {
  it('answers the code to somebody signed in who types the sign-in password again', async () => {
    await hubWithCode();
    const res = await ask(EDITOR_PASSWORD, { from: '192.168.1.21' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recoveryCode: CODE });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('says a wrong password is wrong with a 400, and never the code', async () => {
    await hubWithCode();
    for (const wrong of ['not it', PASSWORD, '', 7, undefined]) {
      const res = await ask(wrong, { from: '192.168.1.22' });
      expect(res.status).toBe(res.status === 429 ? 429 : 400);
      expect(JSON.stringify(await res.json())).not.toContain(CODE);
    }
  });

  it('stops after five wrong tries from one place, right password or not', async () => {
    await hubWithCode();
    for (let i = 0; i < 5; i += 1) expect((await ask('wrong', { from: '192.168.1.23' })).status).toBe(400);
    const res = await ask(EDITOR_PASSWORD, { from: '192.168.1.23' });
    expect(res.status).toBe(429);
    expect((await res.json()).retryAfterMinutes).toBeGreaterThan(0);
  });

  it('needs the sign-in itself, and is never answered through the remote door', async () => {
    await hubWithCode();
    expect((await ask(EDITOR_PASSWORD, { signedIn: false, from: '192.168.1.24' })).status).toBe(401);
    const outside = await ask(EDITOR_PASSWORD, { remote: true, from: '192.168.1.25' });
    expect(outside.status).toBe(403);
    expect(JSON.stringify(await outside.json())).not.toContain(CODE);
  });

  it('refuses on a hub with no password to type, and on one with no code yet', async () => {
    await clearPassword();
    clearAuthCache();
    await autoBackupSecretsStore.write({ backupPassword: PASSWORD, recoveryCode: CODE });
    expect((await ask('anything', { from: '192.168.1.26' })).status).toBe(403);
    await setPassword(EDITOR_PASSWORD);
    clearAuthCache();
    await autoBackupSecretsStore.write({ backupPassword: PASSWORD });
    const res = await ask(EDITOR_PASSWORD, { from: '192.168.1.27' });
    expect([res.status, (await res.json()).code]).toEqual([404, 'awayBackup.noRecoveryCode']);
  });
});

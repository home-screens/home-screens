import { beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { clearAuthCache, createSessionCookie, readAuthState, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { sessionCookieName } from '@/lib/session-cookie';
import { silenceConsole } from '@/test-utils';
import { POST } from '../route';

silenceConsole();

const AUTH_FILE = () => path.join(process.cwd(), 'data', 'auth.json');
const LONG = 'the kettle is blue';
const SHORT = 'mypassword8';

beforeEach(async () => {
  await fs.mkdir(path.dirname(AUTH_FILE()), { recursive: true });
  await Promise.all(['auth.json', 'remote-access.json'].map((name) => fs.rm(path.join(path.dirname(AUTH_FILE()), name), { force: true })));
  clearAuthCache();
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', 'https://api.remote.test');
  vi.stubEnv('HS_REMOTE_HELPER_PATH', '/opt/home-screens/remote-helper');
  vi.stubEnv('HS_RELAY_HELPER_PATH', '/opt/home-screens/relay-helper');
});

/** A hub whose password was set before it kept a note of whether the password is fit for remote access. */
async function hubThatNeverSawItsPassword(password: string): Promise<void> {
  await setPassword(password);
  const state = JSON.parse(await fs.readFile(AUTH_FILE(), 'utf8'));
  delete state.fitForOutside;
  delete state.unfitForOutside;
  await fs.writeFile(AUTH_FILE(), JSON.stringify(state));
  clearAuthCache();
}

async function ask(password: unknown, opts: { signedIn?: boolean; remote?: boolean; from?: string } = {}): Promise<Response> {
  const headers = new Headers({ 'content-type': 'application/json', [CLIENT_IP_HEADER]: opts.from ?? '192.168.1.40' });
  // A sign-in from outside is good only at the address it names, so it is asked for at that one.
  const outside = opts.remote ? 'smith.homescreens.test' : undefined;
  if (outside) {
    headers.set('x-hs-remote', '1');
    headers.set('host', outside);
  }
  if (opts.signedIn !== false) {
    const state = await readAuthState();
    if (state.cookieSecret) headers.set('cookie', `${sessionCookieName(opts.remote ? 'remote' : 'home')}=${createSessionCookie(state.cookieSecret, false, state.sessionEpoch, outside)}`);
  }
  return POST(new NextRequest('http://localhost/api/remote-access/password', { method: 'POST', headers, body: JSON.stringify({ password }) }));
}

describe('POST /api/remote-access/password', () => {
  it.each([
    [LONG, 'ok'],
    [SHORT, 'short'],
    ['password1234', 'common'],
  ])('learns from the password typed once that it is %s: %s', async (password, standing) => {
    await hubThatNeverSawItsPassword(password);
    const res = await ask(password, { from: '192.168.1.41' });
    expect(res.status).toBe(200);
    expect((await res.json()).password).toBe(standing);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('says a wrong password is wrong with a 400 and learns nothing from it', async () => {
    await hubThatNeverSawItsPassword(LONG);
    for (const wrong of ['not the password', '', 7, undefined]) {
      expect((await ask(wrong, { from: '192.168.1.42' })).status).toBe(400);
    }
    const state = JSON.parse(await fs.readFile(AUTH_FILE(), 'utf8'));
    expect(state.fitForOutside).toBeUndefined();
    expect(state.unfitForOutside).toBeUndefined();
  });

  it('stops after five wrong tries from one place, right password or not', async () => {
    await hubThatNeverSawItsPassword(LONG);
    for (let i = 0; i < 5; i += 1) expect((await ask('wrong', { from: '192.168.1.43' })).status).toBe(400);
    const res = await ask(LONG, { from: '192.168.1.43' });
    expect(res.status).toBe(429);
    expect((await res.json()).retryAfterMinutes).toBeGreaterThan(0);
  });

  it('needs the sign-in itself, and is never answered through the remote door', async () => {
    await hubThatNeverSawItsPassword(LONG);
    expect((await ask(LONG, { signedIn: false, from: '192.168.1.44' })).status).toBe(401);
    expect((await ask(LONG, { remote: true, from: '192.168.1.45' })).status).toBe(403);
  });

  it('is not there on a hub that does not offer remote access', async () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    await hubThatNeverSawItsPassword(LONG);
    expect((await ask(LONG, { from: '192.168.1.46' })).status).toBe(404);
  });
});

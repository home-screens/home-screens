import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import {
  readAuthState,
  isAuthEnabled,
  verifyPassword,
  signSession,
  setPassword,
  clearPassword,
  requireSession,
  requireDisplayAuth,
  getDisplayToken,
  regenerateDisplayToken,
  createSessionCookie,
  buildSessionCookie,
  buildClearCookie,
  clearAuthCache,
  revokeAllSessions,
  getIpAllowlistConfig,
  setIpAllowlistConfig,
  carriesDisplayKey,
  hasEditorSession,
  wallFromCookies,
  passwordForOutside,
  passwordStandingForOutside,
  sessionIn,
  setKidPin,
} from '../auth';
import { readSession, sessionCookieIn } from '../session-cookie';
import { __resetWallsForTests, createWall, letWallIn, removeWall } from '../display-walls';
import { __resetRefusedKeyForTests, lastRefusedKey } from '../display-key-refusals';

// Per-test filesystem isolation: each test gets its own tmp cwd so writes to
// data/auth.json never touch the real project directory. This is safe under
// parallel test runs and survives test failures without leaving corrupt state.
const sessionPayload = (cookie: string, secret: string, epoch?: number) => readSession(cookie, { host: 'localhost', door: 'home' }, secret, epoch)?.payload ?? null;

const origCwd = process.cwd();
let tmpCwd: string;

beforeEach(async () => {
  tmpCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-auth-cwd-'));
  await fs.mkdir(path.join(tmpCwd, 'data'), { recursive: true });
  process.chdir(tmpCwd);
  clearAuthCache();
  __resetWallsForTests();
});

afterEach(async () => {
  process.chdir(origCwd);
  clearAuthCache();
  await fs.rm(tmpCwd, { recursive: true, force: true });
});

describe('readAuthState', () => {
  it('returns disabled state when file does not exist', async () => {
    const state = await readAuthState();
    expect(state).toEqual({ passwordHash: null, salt: null, cookieSecret: null, displayToken: null });
  });

  it('reads valid auth state', async () => {
    const data = { passwordHash: 'hash', salt: 'salt', cookieSecret: 'secret' };
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify(data));
    const state = await readAuthState();
    expect(state).toEqual(data);
  });

  it('throws on corrupt JSON (fail closed)', async () => {
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), 'not json!!!');
    await expect(readAuthState()).rejects.toThrow();
  });

  it('refuses a file it cannot open, and every check that reads it, without saying where it sits', async () => {
    const file = path.join(tmpCwd, 'data', 'auth.json');
    await fs.writeFile(file, JSON.stringify({ passwordHash: 'hash', salt: 'salt', cookieSecret: 'secret', displayToken: 'key' }));
    await fs.chmod(file, 0o000);
    try {
      const refusal = { status: 503, code: 'auth.passwordUnreadable' };
      await expect(readAuthState()).rejects.toMatchObject(refusal);
      await expect(readAuthState()).rejects.toThrow(/data\/auth\.json \(EACCES\)/);
      await expect(readAuthState()).rejects.not.toThrow(tmpCwd);
      // Fail closed: nothing that reads it lets anyone through.
      await expect(isAuthEnabled()).rejects.toMatchObject(refusal);
      await expect(verifyPassword('anything')).rejects.toMatchObject(refusal);
      await expect(requireSession(new Request('http://localhost/api/config'))).rejects.toMatchObject(refusal);
      await expect(requireDisplayAuth(new Request('http://localhost/api/config'), '192.168.1.40')).rejects.toMatchObject(refusal);
    } finally {
      await fs.chmod(file, 0o600);
    }
  });

  it('names a damaged file as damaged', async () => {
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), '{"passwordHash": "h", "sa');
    await expect(readAuthState()).rejects.toMatchObject({ status: 503, code: 'auth.passwordUnreadable' });
    await expect(readAuthState()).rejects.toThrow('(damaged)');
  });

  it('returns empty allowlist fields on default state', async () => {
    const state = await readAuthState();
    expect(state.ipAllowlist).toBeUndefined();
    expect(state.ipBypassAuth).toBeUndefined();
    expect(state.ipRestrictAccess).toBeUndefined();
  });
});

describe('isAuthEnabled', () => {
  it('returns false when no auth file exists', async () => {
    expect(await isAuthEnabled()).toBe(false);
  });

  it('returns true after setting a password', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    expect(await isAuthEnabled()).toBe(true);
  });

  it('returns false after clearing password', async () => {
    await setPassword('testpassword123');
    await clearPassword();
    clearAuthCache();
    expect(await isAuthEnabled()).toBe(false);
  });
});

describe('password hashing', () => {
  it('verifyPassword returns true for correct password', async () => {
    await setPassword('correcthorse');
    clearAuthCache();
    expect(await verifyPassword('correcthorse')).toBe(true);
  });

  it('verifyPassword returns false for wrong password', async () => {
    await setPassword('correcthorse');
    clearAuthCache();
    expect(await verifyPassword('wrongpassword')).toBe(false);
  });

  it('verifyPassword returns false when auth is disabled', async () => {
    expect(await verifyPassword('anything')).toBe(false);
  });
});

describe('session signing', () => {
  const secret = 'a'.repeat(64);

  it('signs and verifies a valid session', () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = { iat: now, exp: now + 3600 };
    const cookie = signSession(payload, secret);
    expect(cookie).toContain('.');

    const result = sessionPayload(cookie, secret);
    expect(result).not.toBeNull();
    expect(result!.iat).toBe(now);
    expect(result!.exp).toBe(now + 3600);
  });

  it('rejects expired sessions', () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    const payload = { iat: past - 3600, exp: past };
    const cookie = signSession(payload, secret);
    expect(sessionPayload(cookie, secret)).toBeNull();
  });

  it('rejects tampered cookies', () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = { iat: now, exp: now + 3600 };
    const cookie = signSession(payload, secret);
    // Flip a character in the middle of the signature (not the tail,
    // where base64url padding bits can absorb small changes).
    const dotIdx = cookie.indexOf('.');
    const midSig = dotIdx + Math.floor((cookie.length - dotIdx) / 2);
    const flipped = cookie[midSig] === 'A' ? 'B' : 'A';
    const tampered = cookie.slice(0, midSig) + flipped + cookie.slice(midSig + 1);
    expect(sessionPayload(tampered, secret)).toBeNull();
  });

  it('rejects cookies signed with a different secret', () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = { iat: now, exp: now + 3600 };
    const cookie = signSession(payload, secret);
    expect(sessionPayload(cookie, 'b'.repeat(64))).toBeNull();
  });

  it('rejects malformed cookies', () => {
    expect(sessionPayload('notacookie', secret)).toBeNull();
    expect(sessionPayload('', secret)).toBeNull();
    expect(sessionPayload('a.b.c', secret)).toBeNull();
  });
});

describe('sessionCookieIn', () => {
  it('finds the sign-in among other cookies, and only by its whole name', () => {
    expect(sessionCookieIn('other=xyz; hs-session=good.token; another=123', 'home')).toBe('good.token');
    expect(sessionCookieIn('hs-session=good.token', 'home')).toBe('good.token');
    for (const header of ['', 'other-cookie=abc; foo=bar', 'my-hs-session=x', 'hs-session=']) expect(sessionCookieIn(header, 'home'), header).toBeNull();
  });
});

describe('setPassword / clearPassword', () => {
  it('setPassword returns a valid session cookie', async () => {
    const token = await setPassword('mypassword8');
    expect(token).toContain('.');

    const state = await readAuthState();
    expect(state.passwordHash).toBeTruthy();
    expect(state.salt).toBeTruthy();
    expect(state.cookieSecret).toBeTruthy();

    const result = sessionPayload(token, state.cookieSecret!);
    expect(result).not.toBeNull();
  });

  it('clearPassword clears the password but keeps the display key', async () => {
    await setPassword('mypassword8');
    const key = (await readAuthState()).displayToken;
    await clearPassword();
    const state = await readAuthState();
    expect(state.passwordHash).toBeNull();
    expect(state.salt).toBeNull();
    expect(state.cookieSecret).toBeNull();
    // Home Assistant holds it; turning the password off for a guest must not break it.
    expect(state.displayToken).toBe(key);
  });

  it('turning the password off and on again keeps the same display key', async () => {
    await setPassword('first-password');
    const key = await getDisplayToken();
    await clearPassword();
    await setPassword('second-password');
    clearAuthCache();
    expect(await getDisplayToken()).toBe(key);
    const request = new Request('http://localhost/api/test', { headers: { authorization: `Bearer ${key}` } });
    await expect(requireDisplayAuth(request)).resolves.toBeUndefined();
  });

  it('changing password invalidates old sessions', async () => {
    const oldToken = await setPassword('password1!');
    const oldState = await readAuthState();

    const newToken = await setPassword('password2!');
    const newState = await readAuthState();

    // Old cookie secret is different from new one
    expect(oldState.cookieSecret).not.toBe(newState.cookieSecret);

    // Old token is invalid with new secret
    expect(sessionPayload(oldToken, newState.cookieSecret!)).toBeNull();
    // New token is valid
    expect(sessionPayload(newToken, newState.cookieSecret!)).not.toBeNull();
  });
});

describe('whether the password lets the hub be reached from outside', () => {
  it('says none, weak or ok', async () => {
    expect(await passwordForOutside()).toBe('none');
    await setPassword('mypassword8');
    expect(await passwordForOutside()).toBe('weak');
    await setPassword('the kettle is blue');
    expect(await passwordForOutside()).toBe('ok');
    await setPassword('password1234');
    expect(await passwordForOutside()).toBe('weak');
    await clearPassword();
    expect(await passwordForOutside()).toBe('none');
  });

  it('learns it at the next sign-in when the password was set before this was kept', async () => {
    await setPassword('the kettle is blue');
    const { fitForOutside: _dropped, ...before } = await readAuthState();
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify(before));
    clearAuthCache();
    expect(await passwordForOutside()).toBe('weak');

    expect(await verifyPassword('not the kettle at all')).toBe(false);
    clearAuthCache();
    expect(await passwordForOutside()).toBe('weak');

    expect(await verifyPassword('the kettle is blue')).toBe(true);
    clearAuthCache();
    expect(await passwordForOutside()).toBe('ok');
    // Nothing else in the file moved, so nobody was signed out.
    const { fitForOutside, ...after } = await readAuthState();
    expect(after).toEqual(before);
    expect(fitForOutside).toBe(before.salt);
  });

  it('says which of the four ways a password falls short, and keeps nothing of the password to do it', async () => {
    expect(await passwordStandingForOutside()).toBe('none');
    await setPassword('mypassword8');
    expect(await passwordStandingForOutside()).toBe('short');
    await setPassword('password1234');
    expect(await passwordStandingForOutside()).toBe('common');
    // The note is the reason and the salt it was seen on, nothing else.
    const state = await readAuthState();
    expect(state.unfitForOutside).toEqual({ salt: state.salt, why: 'common' });
    expect(state.fitForOutside).toBeUndefined();
    expect(JSON.stringify(state)).not.toContain('password1234');

    await setPassword('the kettle is blue');
    expect(await passwordStandingForOutside()).toBe('ok');
    expect((await readAuthState()).unfitForOutside).toBeUndefined();
  });

  it('does not know about a password set before either note was kept, and learns why at the next sign-in', async () => {
    await setPassword('mypassword8');
    const { unfitForOutside: _dropped, ...before } = await readAuthState();
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify(before));
    clearAuthCache();
    expect(await passwordStandingForOutside()).toBe('unknown');
    // The door reads all three the same way: not open.
    expect(await passwordForOutside()).toBe('weak');

    expect(await verifyPassword('not the password')).toBe(false);
    clearAuthCache();
    expect(await passwordStandingForOutside()).toBe('unknown');

    expect(await verifyPassword('mypassword8')).toBe(true);
    clearAuthCache();
    expect(await passwordStandingForOutside()).toBe('short');
    const { unfitForOutside, ...after } = await readAuthState();
    expect(after).toEqual(before);
    expect(unfitForOutside).toEqual({ salt: before.salt, why: 'short' });

    // Signing in again learns nothing new, so nothing is written.
    const written = (await fs.stat(path.join(tmpCwd, 'data', 'auth.json'))).mtimeMs;
    expect(await verifyPassword('mypassword8')).toBe(true);
    expect((await fs.stat(path.join(tmpCwd, 'data', 'auth.json'))).mtimeMs).toBe(written);
  });

  it('does not carry a reason over to a password put in place some other way', async () => {
    await setPassword('mypassword8');
    const state = await readAuthState();
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify({ ...state, salt: 'ab'.repeat(32) }));
    clearAuthCache();
    expect(await passwordStandingForOutside()).toBe('unknown');
  });

  it('does not carry over to a password put in place some other way', async () => {
    await setPassword('the kettle is blue');
    const state = await readAuthState();
    // A hand-edited or restored file with another password's salt and this one's note.
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify({ ...state, salt: 'ab'.repeat(32) }));
    clearAuthCache();
    expect(await passwordForOutside()).toBe('weak');
  });
});

describe('requireSession', () => {
  it('is a no-op when auth is disabled', async () => {
    const request = new Request('http://localhost/api/test');
    await expect(requireSession(request)).resolves.toBeUndefined();
  });

  it('throws 401 when auth is enabled and no cookie', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    const request = new Request('http://localhost/api/test');
    try {
      await requireSession(request);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
      const res = err as Response;
      expect(res.status).toBe(401);
    }
  });

  it('passes when auth is enabled and valid cookie is present', async () => {
    const token = await setPassword('testpassword123');
    clearAuthCache();
    const request = new Request('http://localhost/api/test', {
      headers: { cookie: `hs-session=${token}` },
    });
    await expect(requireSession(request)).resolves.toBeUndefined();
  });

  it('takes the cookie only under the name it has at the door the request came through', async () => {
    const ADDRESS = 'smith.example';
    // Made through the remote door, as changing the password from outside answers it.
    const token = await setPassword('testpassword123', new Request('http://localhost/api/test', { headers: { 'x-hs-remote': '1', host: ADDRESS } }));
    clearAuthCache();
    const ask = (cookie: string, remote: boolean, host = ADDRESS) => new Request('http://localhost/api/test', { headers: { cookie, host, 'x-hs-remote': remote ? '1' : '0' } });
    // From outside, a plain `hs-session` may have been set from another address under the same parent.
    await expect(requireSession(ask(`hs-session=${token}`, true))).rejects.toMatchObject({ status: 401 });
    await expect(requireSession(ask(`__Host-hs-session=${token}`, true))).resolves.toBeUndefined();
    await expect(requireSession(ask(`hs-session=planted; __Host-hs-session=${token}`, true))).resolves.toBeUndefined();
    await expect(requireSession(ask(`__Host-hs-session=${token}`, false))).rejects.toMatchObject({ status: 401 });
    expect(await sessionIn(new Headers({ cookie: `hs-session=${token}`, host: ADDRESS }), 'remote')).toBeNull();
    expect((await sessionIn(new Headers({ cookie: `__Host-hs-session=${token}`, host: ADDRESS }), 'remote'))?.kind).toBe('password');
  });

  it('takes a sign-in made with the password from outside only at the address it was made at', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    const state = await readAuthState();
    const secret = state.cookieSecret!;
    const outside = (cookie: string, host: string) => requireSession(new Request('http://localhost/api/test', { headers: { cookie: `__Host-hs-session=${cookie}`, host, 'x-hs-remote': '1' } }));
    const atHome = (cookie: string, host: string) => requireSession(new Request('http://localhost/api/test', { headers: { cookie: `hs-session=${cookie}`, host } }));

    const madeOutside = createSessionCookie(secret, true, state.sessionEpoch, 'smith.example');
    await expect(outside(madeOutside, 'smith.example')).resolves.toBeUndefined();
    // The family has another address now, and somebody else holds the one a browser is still signed in at.
    await expect(outside(madeOutside, 'smiths.example')).rejects.toMatchObject({ status: 401 });
    await expect(outside(madeOutside, '')).rejects.toMatchObject({ status: 401 });

    // One made at home names no address, and never arrives from outside by itself.
    const madeAtHome = createSessionCookie(secret, true, state.sessionEpoch);
    await expect(outside(madeAtHome, 'smith.example')).rejects.toMatchObject({ status: 401 });
    // At home it is good under whatever name the hub was asked by, as it always was.
    for (const host of ['192.168.1.20:3000', 'homescreens.local:3000', 'localhost:3000']) await expect(atHome(madeAtHome, host)).resolves.toBeUndefined();

    // The ten minutes the app has to make its key are tied the same way.
    const now = Math.floor(Date.now() / 1000);
    const setup = (host?: string) => signSession({ iat: now, exp: now + 600, epoch: state.sessionEpoch, setup: true, ...(host === undefined ? {} : { host }) }, secret);
    expect((await sessionIn(new Headers({ cookie: `__Host-hs-session=${setup('smith.example')}`, host: 'smith.example' }), 'remote'))?.kind).toBe('setup');
    expect(await sessionIn(new Headers({ cookie: `__Host-hs-session=${setup('smith.example')}`, host: 'smiths.example' }), 'remote')).toBeNull();
    expect(await sessionIn(new Headers({ cookie: `__Host-hs-session=${setup()}`, host: 'smith.example' }), 'remote')).toBeNull();
  });

  it('throws 401 when cookie is invalid', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    const request = new Request('http://localhost/api/test', {
      headers: { cookie: 'hs-session=invalid.token' },
    });
    try {
      await requireSession(request);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
    }
  });
});

describe('cookie helpers', () => {
  it('buildSessionCookie includes required flags', () => {
    const request = new Request('http://localhost/api/test');
    const cookie = buildSessionCookie('token123', request);
    expect(cookie).toContain('hs-session=token123');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=2592000');
    expect(cookie).not.toContain('Secure');
  });

  it('buildSessionCookie includes Secure for HTTPS', () => {
    const request = new Request('https://example.com/api/test');
    const cookie = buildSessionCookie('token123', request);
    expect(cookie).toContain('Secure');
  });

  it('buildSessionCookie gives a request from outside the home the name no other address can set', () => {
    const request = new Request('http://localhost/api/test', { headers: { 'x-hs-remote': '1' } });
    expect(buildSessionCookie('token123', request)).toBe('__Host-hs-session=token123; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure');
    expect(buildSessionCookie('token123', request)).not.toMatch(/domain/i);
  });

  it('buildClearCookie takes away the cookie of the door the request came through', () => {
    expect(buildClearCookie(new Request('http://localhost/api/test'))).toBe('hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    expect(buildClearCookie(new Request('http://localhost/api/test', { headers: { 'x-hs-remote': '1' } }))).toBe('__Host-hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure');
  });

  it('buildClearCookie sets Max-Age=0', () => {
    const request = new Request('http://localhost/api/test');
    const cookie = buildClearCookie(request);
    expect(cookie).toContain('Max-Age=0');
  });

  it('createSessionCookie creates a valid token', async () => {
    const secret = 'a'.repeat(64);
    const token = createSessionCookie(secret);
    const result = sessionPayload(token, secret);
    expect(result).not.toBeNull();
    expect(result!.exp - result!.iat).toBe(30 * 24 * 60 * 60);
  });
});

describe('display token', () => {
  it('setPassword auto-generates a display token', async () => {
    await setPassword('testpassword123');
    const state = await readAuthState();
    expect(state.displayToken).toBeTruthy();
    expect(state.displayToken!.length).toBe(64); // 32 bytes hex
  });

  it('setPassword preserves existing display token on password change', async () => {
    await setPassword('password1');
    const firstToken = (await readAuthState()).displayToken;

    await setPassword('password2');
    const secondToken = (await readAuthState()).displayToken;

    expect(secondToken).toBe(firstToken);
  });

  it('getDisplayToken returns the token when set', async () => {
    await setPassword('testpassword123');
    const token = await getDisplayToken();
    expect(token).toBeTruthy();
    expect(token!.length).toBe(64);
  });

  it('getDisplayToken makes a key with no password, and setting one keeps it', async () => {
    const token = await getDisplayToken();
    expect(token).toHaveLength(64);
    expect(await isAuthEnabled()).toBe(false);
    expect(await getDisplayToken()).toBe(token);

    await setPassword('testpassword123');
    expect((await readAuthState()).displayToken).toBe(token);
  });

  it('regenerateDisplayToken creates a new token', async () => {
    await setPassword('testpassword123');
    const originalToken = await getDisplayToken();

    const newToken = await regenerateDisplayToken();
    expect(newToken).not.toBe(originalToken);
    expect(newToken.length).toBe(64);

    // The new token should be persisted
    const stored = await getDisplayToken();
    expect(stored).toBe(newToken);
  });

  it('regenerateDisplayToken preserves other auth state', async () => {
    await setPassword('testpassword123');
    const stateBefore = await readAuthState();

    await regenerateDisplayToken();
    const stateAfter = await readAuthState();

    expect(stateAfter.passwordHash).toBe(stateBefore.passwordHash);
    expect(stateAfter.salt).toBe(stateBefore.salt);
    expect(stateAfter.cookieSecret).toBe(stateBefore.cookieSecret);
  });

  it('getDisplayToken auto-generates token for pre-display-token auth.json (upgrade path)', async () => {
    // Simulate an auth.json from before the display token feature was added
    await fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify({
      passwordHash: 'abc',
      salt: 'def',
      cookieSecret: 'ghi',
      // no displayToken field: this is the upgrade scenario
    }));
    clearAuthCache();

    const token = await getDisplayToken();
    expect(token).toBeTruthy();
    expect(token!.length).toBe(64);

    // Token should now be persisted in auth.json
    const state = await readAuthState();
    expect(state.displayToken).toBe(token);
    // Other auth state should be preserved
    expect(state.passwordHash).toBe('abc');
    expect(state.salt).toBe('def');
    expect(state.cookieSecret).toBe('ghi');
  });
});

describe('requireDisplayAuth', () => {
  describe('remembers a refused key for Settings > Security', () => {
    beforeEach(() => __resetRefusedKeyForTests());

    it('records the time and address of a key that does not match', async () => {
      await setPassword('testpassword123');
      clearAuthCache();
      const request = new Request('http://localhost/api/test', { headers: { authorization: 'Bearer old-key' } });
      await expect(requireDisplayAuth(request, '192.168.1.40')).rejects.toMatchObject({ status: 401 });
      expect(lastRefusedKey()).toMatchObject({ address: '192.168.1.40', at: expect.any(Number) });
    });

    it('records a bookmark link carrying an old key', async () => {
      await setPassword('testpassword123');
      clearAuthCache();
      await expect(requireDisplayAuth(new Request('http://localhost/api/display/wake?token=old-key'))).rejects.toMatchObject({ status: 401 });
      expect(lastRefusedKey()).toMatchObject({ address: null });
    });

    it('records nothing for a request with no key, a right key, or no password', async () => {
      await expect(requireDisplayAuth(new Request('http://localhost/api/test', { headers: { authorization: 'Bearer old-key' } }))).resolves.toBeUndefined();
      await setPassword('testpassword123');
      clearAuthCache();
      await expect(requireDisplayAuth(new Request('http://localhost/api/test'), '192.168.1.40')).rejects.toMatchObject({ status: 401 });
      const key = await getDisplayToken();
      await requireDisplayAuth(new Request('http://localhost/api/test', { headers: { authorization: `Bearer ${key}` } }), '192.168.1.40');
      expect(lastRefusedKey()).toBeNull();
    });

    it('records nothing when a signed-in session lets the request in anyway', async () => {
      const session = await setPassword('testpassword123');
      clearAuthCache();
      await requireDisplayAuth(new Request('http://localhost/api/test', {
        headers: { authorization: 'Bearer old-key', cookie: `hs-session=${session}` },
      }), '192.168.1.40');
      expect(lastRefusedKey()).toBeNull();
    });
  });

  it('is a no-op when auth is disabled', async () => {
    const request = new Request('http://localhost/api/test');
    await expect(requireDisplayAuth(request)).resolves.toBeUndefined();
  });

  it('accepts a valid Bearer token', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    const token = await getDisplayToken();

    const request = new Request('http://localhost/api/test', {
      headers: { authorization: `Bearer ${token}` },
    });
    await expect(requireDisplayAuth(request)).resolves.toBeUndefined();
  });

  it('accepts a valid query param token', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    const token = await getDisplayToken();

    // Query param token is only accepted on /api/display/* paths
    const request = new Request(`http://localhost/api/display/wake?token=${token}`);
    await expect(requireDisplayAuth(request)).resolves.toBeUndefined();
  });

  it('rejects a valid query param token on a non-display path', async () => {
    await setPassword('testpassword123');
    clearAuthCache();
    const token = await getDisplayToken();

    // Valid token, but path is not /api/display/*; should be rejected
    const request = new Request(`http://localhost/api/weather?token=${token}`);
    try {
      await requireDisplayAuth(request);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
      expect((err as Response).status).toBe(401);
    }
  });

  it('accepts a valid session cookie', async () => {
    const sessionToken = await setPassword('testpassword123');
    clearAuthCache();

    const request = new Request('http://localhost/api/test', {
      headers: { cookie: `hs-session=${sessionToken}` },
    });
    await expect(requireDisplayAuth(request)).resolves.toBeUndefined();
  });

  it('throws 401 when auth is enabled and no credentials provided', async () => {
    await setPassword('testpassword123');
    clearAuthCache();

    const request = new Request('http://localhost/api/test');
    try {
      await requireDisplayAuth(request);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
      expect((err as Response).status).toBe(401);
    }
  });

  it('throws 401 for an invalid Bearer token', async () => {
    await setPassword('testpassword123');
    clearAuthCache();

    const request = new Request('http://localhost/api/test', {
      headers: { authorization: 'Bearer invalidtoken' },
    });
    try {
      await requireDisplayAuth(request);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
      expect((err as Response).status).toBe(401);
    }
  });

  it('throws 401 for an invalid query param token', async () => {
    await setPassword('testpassword123');
    clearAuthCache();

    const request = new Request('http://localhost/api/test?token=wrongtoken');
    try {
      await requireDisplayAuth(request);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
      expect((err as Response).status).toBe(401);
    }
  });
});

describe('requireDisplayAuth with a wall cookie', () => {
  const newWall = (status: 'in' | 'waiting') =>
    createWall({
      status,
      ...(status === 'in' ? { admittedBy: 'let-in' as const } : {}),
      displayId: 'kitchen',
      address: '192.168.1.50',
      userAgent: 'Chromium on a Pi',
      passwordSet: true,
    });
  const asWall = (value: string, url = 'http://localhost/api/config') => new Request(url, { headers: { cookie: `hs-display=${value}` } });

  it('accepts a wall that has been let in', async () => {
    await setPassword('testpassword123');
    const made = (await newWall('in'))!;
    await expect(requireDisplayAuth(asWall(made.cookieValue))).resolves.toBeUndefined();
  });

  it('refuses a wall that is still waiting, and accepts it once let in', async () => {
    await setPassword('testpassword123');
    const made = (await newWall('waiting'))!;
    await expect(requireDisplayAuth(asWall(made.cookieValue))).rejects.toBeInstanceOf(Response);
    await letWallIn(made.entry.id, 'let-in');
    await expect(requireDisplayAuth(asWall(made.cookieValue))).resolves.toBeUndefined();
  });

  it('refuses a removed wall on its next request', async () => {
    await setPassword('testpassword123');
    const made = (await newWall('in'))!;
    await removeWall(made.entry.id);
    await expect(requireDisplayAuth(asWall(made.cookieValue))).rejects.toBeInstanceOf(Response);
  });

  it('refuses a made-up cookie', async () => {
    await setPassword('testpassword123');
    await newWall('in');
    await expect(requireDisplayAuth(asWall('garbage'))).rejects.toBeInstanceOf(Response);
    await expect(requireDisplayAuth(asWall('abc.def'))).rejects.toBeInstanceOf(Response);
  });

  it('is not an editor session: a wall cannot do what only the editor may', async () => {
    await setPassword('testpassword123');
    const made = (await newWall('in'))!;
    expect(await hasEditorSession(asWall(made.cookieValue))).toBe(false);
    await expect(requireSession(asWall(made.cookieValue))).rejects.toBeInstanceOf(Response);
  });

  it('survives a new display key and a changed password', async () => {
    await setPassword('testpassword123');
    const made = (await newWall('in'))!;
    await regenerateDisplayToken();
    await setPassword('anotherpassword456');
    clearAuthCache();
    await expect(requireDisplayAuth(asWall(made.cookieValue))).resolves.toBeUndefined();
  });

  it('finds no wall for a request with no wall cookie', async () => {
    await setPassword('testpassword123');
    expect(await wallFromCookies('hs-session=abc')).toBeNull();
  });
});

describe('carriesDisplayKey', () => {
  it('is true for the key in the Authorization header', async () => {
    await setPassword('testpassword123');
    const key = (await getDisplayToken())!;
    expect(await carriesDisplayKey(new Request('http://localhost/api/display/commands', { headers: { authorization: `Bearer ${key}` } }))).toBe(true);
  });

  it('is true for the key in the query of a display route, and nowhere else', async () => {
    await setPassword('testpassword123');
    const key = (await getDisplayToken())!;
    expect(await carriesDisplayKey(new Request(`http://localhost/api/display/commands?token=${key}`))).toBe(true);
    expect(await carriesDisplayKey(new Request(`http://localhost/api/config?token=${key}`))).toBe(false);
  });

  it('is false for a wrong key, a session, or nothing', async () => {
    await setPassword('testpassword123');
    expect(await carriesDisplayKey(new Request('http://localhost/api/display/commands', { headers: { authorization: 'Bearer nope' } }))).toBe(false);
    expect(await carriesDisplayKey(new Request('http://localhost/api/display/commands'))).toBe(false);
  });

  it('is false when no password is set: there is no key to carry', async () => {
    expect(await carriesDisplayKey(new Request('http://localhost/api/display/commands', { headers: { authorization: 'Bearer anything' } }))).toBe(false);
  });
});

describe('remember me sessions', () => {


  it('createSessionCookie creates a 30-day session by default', () => {
    const secret = 'a'.repeat(64);
    const token = createSessionCookie(secret);
    const result = sessionPayload(token, secret);
    expect(result).not.toBeNull();
    expect(result!.exp - result!.iat).toBe(30 * 24 * 60 * 60);
  });

  it('createSessionCookie creates a 90-day session with rememberMe', () => {
    const secret = 'a'.repeat(64);
    const token = createSessionCookie(secret, true);
    const result = sessionPayload(token, secret);
    expect(result).not.toBeNull();
    expect(result!.exp - result!.iat).toBe(90 * 24 * 60 * 60);
  });

  it('buildSessionCookie uses correct Max-Age for rememberMe', () => {
    const request = new Request('http://localhost/api/test');
    const cookie = buildSessionCookie('token', request, 90 * 24 * 60 * 60);
    expect(cookie).toContain(`Max-Age=${90 * 24 * 60 * 60}`);
  });
});

describe('session epoch revocation', () => {
  it('sessions without epoch pass when no epoch is set', async () => {
    const secret = 'a'.repeat(64);
    const token = createSessionCookie(secret);
    const result = sessionPayload(token, secret);
    expect(result).not.toBeNull();
  });

  it('sessions with matching epoch pass', () => {
    const secret = 'a'.repeat(64);
    const epoch = Math.floor(Date.now() / 1000);
    const token = createSessionCookie(secret, false, epoch);
    const result = sessionPayload(token, secret, epoch);
    expect(result).not.toBeNull();
  });

  it('sessions with epoch newer than required pass', () => {
    const secret = 'a'.repeat(64);
    const oldEpoch = Math.floor(Date.now() / 1000) - 1000;
    const newEpoch = Math.floor(Date.now() / 1000);
    const token = createSessionCookie(secret, false, newEpoch);
    const result = sessionPayload(token, secret, oldEpoch);
    expect(result).not.toBeNull();
  });

  it('rejects sessions with epoch older than required', () => {
    const secret = 'a'.repeat(64);
    const oldEpoch = Math.floor(Date.now() / 1000) - 1000;
    const newEpoch = Math.floor(Date.now() / 1000);
    const token = createSessionCookie(secret, false, oldEpoch);
    const result = sessionPayload(token, secret, newEpoch);
    expect(result).toBeNull();
  });

  it('rejects sessions without epoch when epoch is required', () => {
    const secret = 'a'.repeat(64);
    const epoch = Math.floor(Date.now() / 1000);
    const token = createSessionCookie(secret); // no epoch
    const result = sessionPayload(token, secret, epoch);
    expect(result).toBeNull();
  });

  it('revokeAllSessions bumps the epoch in auth state', async () => {
    await setPassword('testpassword123');
    clearAuthCache();

    const stateBefore = await readAuthState();
    expect(stateBefore.sessionEpoch).toBeUndefined();

    await revokeAllSessions();
    clearAuthCache();

    const stateAfter = await readAuthState();
    expect(stateAfter.sessionEpoch).toBeDefined();
    expect(stateAfter.sessionEpoch).toBeGreaterThan(0);
    // Other state should be preserved
    expect(stateAfter.passwordHash).toBe(stateBefore.passwordHash);
    expect(stateAfter.cookieSecret).toBe(stateBefore.cookieSecret);
    expect(stateAfter.displayToken).toBe(stateBefore.displayToken);
  });

  it('revokeAllSessions invalidates existing sessions via requireSession', async () => {
    const sessionToken = await setPassword('testpassword123');
    clearAuthCache();

    // Session should work before revocation
    const request1 = new Request('http://localhost/api/test', {
      headers: { cookie: `hs-session=${sessionToken}` },
    });
    await expect(requireSession(request1)).resolves.toBeUndefined();

    // Revoke all sessions
    await revokeAllSessions();
    clearAuthCache();

    // Same session should now be rejected
    const request2 = new Request('http://localhost/api/test', {
      headers: { cookie: `hs-session=${sessionToken}` },
    });
    try {
      await requireSession(request2);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(Response);
      expect((err as Response).status).toBe(401);
    }
  });

  it('setPassword preserves sessionEpoch', async () => {
    await setPassword('password1');
    await revokeAllSessions();
    clearAuthCache();

    const epochBefore = (await readAuthState()).sessionEpoch;
    expect(epochBefore).toBeDefined();

    await setPassword('password2');
    clearAuthCache();

    const epochAfter = (await readAuthState()).sessionEpoch;
    expect(epochAfter).toBe(epochBefore);
  });
});

describe('requireDisplayAuth with IP bypass', () => {
  it('bypasses auth for allowlisted IP when ipBypassAuth is true', async () => {
    await setPassword('testpassword123');
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24'],
      bypassAuth: true,
      restrictAccess: false,
    });

    // Request from allowlisted IP with no credentials should succeed
    const request = new Request('http://localhost/api/config', {
      headers: {},
    });
    // Should not throw
    await expect(requireDisplayAuth(request, '192.168.1.50')).resolves.toBeUndefined();
  });

  it('still requires auth for non-allowlisted IP', async () => {
    await setPassword('testpassword123');
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24'],
      bypassAuth: true,
      restrictAccess: false,
    });

    const request = new Request('http://localhost/api/config', {
      headers: {},
    });
    await expect(requireDisplayAuth(request, '10.0.0.1')).rejects.toBeInstanceOf(Response);
  });

  it('does not bypass when ipBypassAuth is false', async () => {
    await setPassword('testpassword123');
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24'],
      bypassAuth: false,
      restrictAccess: false,
    });

    const request = new Request('http://localhost/api/config', {
      headers: {},
    });
    await expect(requireDisplayAuth(request, '192.168.1.50')).rejects.toBeInstanceOf(Response);
  });

  it('does not bypass when allowlist is empty', async () => {
    await setPassword('testpassword123');
    await setIpAllowlistConfig({
      allowlist: [],
      bypassAuth: true,
      restrictAccess: false,
    });

    const request = new Request('http://localhost/api/config', {
      headers: {},
    });
    await expect(requireDisplayAuth(request, '192.168.1.50')).rejects.toBeInstanceOf(Response);
  });
});

describe('getIpAllowlistConfig', () => {
  it('returns empty defaults when no config exists', async () => {
    const config = await getIpAllowlistConfig();
    expect(config).toEqual({ allowlist: [], bypassAuth: false, restrictAccess: false });
  });

  it('persists allowlist config and reads it back', async () => {
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24', '10.0.0.0/8'],
      bypassAuth: true,
      restrictAccess: false,
    });
    const config = await getIpAllowlistConfig();
    expect(config).toEqual({
      allowlist: ['192.168.1.0/24', '10.0.0.0/8'],
      bypassAuth: true,
      restrictAccess: false,
    });
  });

  it('preserves existing auth state when setting allowlist', async () => {
    await setPassword('testpassword123');
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24'],
      bypassAuth: true,
      restrictAccess: true,
    });
    // Verify auth state still works
    expect(await isAuthEnabled()).toBe(true);
    expect(await verifyPassword('testpassword123')).toBe(true);
    // Verify allowlist was saved
    const config = await getIpAllowlistConfig();
    expect(config.allowlist).toEqual(['192.168.1.0/24']);
  });

  it('preserves IP allowlist across password changes', async () => {
    // Set up: password + allowlist config
    await setPassword('original-password');
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24', '10.0.0.0/8'],
      bypassAuth: true,
      restrictAccess: true,
    });

    // Change password
    await setPassword('new-password');

    // Allowlist config must survive the password change
    const config = await getIpAllowlistConfig();
    expect(config).toEqual({
      allowlist: ['192.168.1.0/24', '10.0.0.0/8'],
      bypassAuth: true,
      restrictAccess: true,
    });
  });

  it('preserves IP allowlist across clearPassword', async () => {
    // Set up: password + allowlist config
    await setPassword('original-password');
    await setIpAllowlistConfig({
      allowlist: ['192.168.1.0/24'],
      bypassAuth: true,
      restrictAccess: true,
    });

    // Disable auth (someone clicks "Turn the password off")
    await clearPassword();

    // Password state cleared
    expect(await isAuthEnabled()).toBe(false);

    // But IP allowlist config must survive: "no password, LAN-only" is a valid mode
    const config = await getIpAllowlistConfig();
    expect(config).toEqual({
      allowlist: ['192.168.1.0/24'],
      bypassAuth: true,
      restrictAccess: true,
    });
  });
});

describe('the password rule shared with the request gate', () => {
  const write = (state: unknown) => fs.writeFile(path.join(tmpCwd, 'data', 'auth.json'), JSON.stringify(state));
  const request = () => new Request('http://localhost/api/config');

  // The same table as src/__tests__/proxy.test.ts: the gate and these guards
  // used to answer differently for each of the first two rows.
  it.each([
    ['no passwordHash key', {}],
    ['an empty-string hash', { passwordHash: '', salt: '' }],
    ['a null hash', { passwordHash: null, salt: null, cookieSecret: null }],
  ])('%s is no password, for the status check and both guards', async (_name, state) => {
    await write(state);
    expect(await isAuthEnabled()).toBe(false);
    await expect(requireSession(request())).resolves.toBeUndefined();
    await expect(requireDisplayAuth(request())).resolves.toBeUndefined();
    // A key is still made, ready for the day a password is set; nothing checks it yet.
    expect(await carriesDisplayKey(new Request('http://localhost/api/test', {
      headers: { authorization: `Bearer ${await getDisplayToken()}` },
    }))).toBe(false);
  });

  it('a hash that is not text is locked: the guards ask for a session and no password opens it', async () => {
    await write({ passwordHash: 5, salt: 's', cookieSecret: 'c', displayToken: 't' });
    expect(await isAuthEnabled()).toBe(true);
    await expect(requireSession(request())).rejects.toMatchObject({ status: 401 });
    await expect(requireDisplayAuth(request())).rejects.toMatchObject({ status: 401 });
    expect(await verifyPassword('anything')).toBe(false);
  });

  it('a stored hash of another length is a wrong password, not a crash', async () => {
    await write({ passwordHash: 'abcd', salt: 'salt', cookieSecret: 'c' });
    expect(await verifyPassword('anything')).toBe(false);
  });

  it('drops allowlist entries that are not text instead of failing on them', async () => {
    await write({ passwordHash: null, ipAllowlist: ['10.0.0.0/8', 7], ipBypassAuth: true });
    expect(await getIpAllowlistConfig()).toEqual({ allowlist: ['10.0.0.0/8'], bypassAuth: true, restrictAccess: false });
  });
});

describe('a change to one part of the password file', () => {
  const file = () => path.join(tmpCwd, 'data', 'auth.json');

  /**
   * Runs `change` so that one of its readings of the file (the `held`th) is
   * handed over only after `meanwhile` has saved something else: the order in
   * which a change worked out from that reading would undo the other.
   */
  async function withAnotherChangeMeanwhile(change: () => Promise<unknown>, meanwhile: () => Promise<unknown>, held = 1): Promise<void> {
    const real = fs.readFile.bind(fs) as (...args: unknown[]) => Promise<unknown>;
    let reads = 0;
    let holding = false;
    const spy = vi.spyOn(fs, 'readFile').mockImplementation((async (...args: unknown[]) => {
      const text = await real(...args);
      if (holding || !String(args[0]).endsWith(path.join('data', 'auth.json')) || ++reads !== held) return text;
      holding = true;
      await meanwhile();
      return text;
    }) as never);
    try {
      await change();
    } finally {
      spy.mockRestore();
    }
    expect(holding).toBe(true);
  }

  it.each([
    ['saving the allowed networks', () => setIpAllowlistConfig({ allowlist: ['10.0.0.0/8'], bypassAuth: false, restrictAccess: false })],
    ['making a new display key', () => regenerateDisplayToken()],
    ['signing everyone out', () => revokeAllSessions()],
  ])('%s keeps a kid view PIN set in the same moment', async (_name, change) => {
    await fs.writeFile(file(), JSON.stringify({ passwordHash: null, salt: null, cookieSecret: null, openSecret: 'kept' }));

    await withAnotherChangeMeanwhile(change, () => setKidPin('2468'));

    const after = await readAuthState();
    expect(after.kidPin).toBeDefined();
    expect(after.openSecret).toBe('kept');
  });

  it('the note about the password made at a sign-in keeps what was saved while it was being worked out', async () => {
    await setPassword('correct horse battery');
    const { fitForOutside: _fit, unfitForOutside: _unfit, ...unnoted } = await readAuthState();
    await fs.writeFile(file(), JSON.stringify(unnoted));
    clearAuthCache();

    // The first reading checks the password; the second is the one the note is written from.
    await withAnotherChangeMeanwhile(
      () => verifyPassword('correct horse battery'),
      () => setIpAllowlistConfig({ allowlist: ['10.0.0.0/8'], bypassAuth: true, restrictAccess: false }),
      2,
    );

    const after = await readAuthState();
    expect(after.fitForOutside).toBe(after.salt);
    expect(after.ipAllowlist).toEqual(['10.0.0.0/8']);
  });
});

/**
 * Phones, from signing in to being removed, through the real routes, the real
 * password and phones files, the real page gate and the real remote door.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import * as password from '@/app/api/auth/password/route';
import * as login from '@/app/api/auth/login/route';
import * as logout from '@/app/api/auth/logout/route';
import * as revoke from '@/app/api/auth/revoke-sessions/route';
import * as status from '@/app/api/auth/status/route';
import * as displayToken from '@/app/api/auth/display-token/route';
import * as backup from '@/app/api/backup/route';
import * as backupKeys from '@/app/api/backup/credentials/route';
import * as backupLink from '@/app/api/backup/auto/link/route';
import * as backupSecrets from '@/app/api/backup/auto/secrets/route';
import * as keepWall from '@/app/api/display/walls/keep/route';
import * as config from '@/app/api/config/route';
import * as hello from '../hello/route';
import * as keys from '../keys/route';
import * as me from '../me/route';
import * as push from '../push/route';
import * as session from '../session/route';
import * as phones from '../../phones/route';
import * as onePhone from '../../phones/[id]/route';
import { clearAuthCache, headersHoldSignIn, getDisplayToken, passwordForOutside, sessionIn, setIpAllowlistConfig, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { withDataTransaction } from '@/lib/data-transaction';
import { createWall } from '@/lib/display-walls';
import { readFamilyData, replaceFamilyMembers } from '@/lib/family-data';
import { checkPhoneKey } from '@/lib/phone-auth';
import { __resetPhoneKeysForTests, phoneKeysFile } from '@/lib/phone-keys-file';
import { createRemoteDoor } from '@/lib/remote-door';
import { DOOR_SECRET_HEADER } from '@/lib/remote-request';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';
const FILE = () => path.join(process.cwd(), 'data', 'phone-keys.json');
const saved = async () => JSON.parse(await fs.readFile(FILE(), 'utf8')) as { signedInWith: string | null; phones: Array<Record<string, unknown>> };

let visitor = 0;
/** A request as the hub's own port gets it. Every test has an address of its own, so wrong tries never add up. */
function ask(url: string, init: { method?: string; key?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? 'GET',
    headers: {
      [CLIENT_IP_HEADER]: `192.168.1.${visitor}`,
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

async function signIn(): Promise<string> {
  const res = await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD, rememberMe: false } }));
  expect(res.status).toBe(200);
  return cookieOf(res);
}

interface Made { id: string; key: string; sealKey: string; hubName: string }
async function addPhone(name = 'Test iPhone', cookie?: string): Promise<Made> {
  const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: cookie ?? await signIn(), body: { name, platform: 'ios' } }));
  expect(res.status).toBe(200);
  return await res.json() as Made;
}
/** A phone that signed in through the remote door, whose key is good there and nowhere else. */
const FROM_OUTSIDE = { 'x-hs-remote': '1' };
async function addOutsidePhone(name = 'Test iPhone'): Promise<Made> {
  const typed = await login.POST(ask('/api/auth/login', { method: 'POST', headers: FROM_OUTSIDE, body: { password: PASSWORD, rememberMe: false } }));
  const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', headers: FROM_OUTSIDE, cookie: cookieOf(typed), body: { name, platform: 'ios' } }));
  expect(res.status).toBe(200);
  return await res.json() as Made;
}
const phoneCookie = async (key: string) => cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key })));
const sessionKind = async (cookie: string, host?: string) => (await sessionIn(new Headers({ cookie, ...(host ? { host } : {}) })))?.kind ?? null;
const getMe = (key: string) => me.GET(ask('/api/phone/me', { key }));
const removeOne = (id: string, cookie: string) => onePhone.DELETE(ask(`/api/phones/${id}`, { method: 'DELETE', cookie }), { params: Promise.resolve({ id }) });
const isRefused = async (res: Response, code = 'phone.unknown', at = 401) => {
  expect(res.status).toBe(at);
  expect(await res.json()).toMatchObject({ code, error: expect.any(String) });
};

beforeEach(async () => {
  visitor += 1;
  await fs.rm(FILE(), { recursive: true, force: true });
  await fs.rm(path.join(process.cwd(), 'data', 'auth.json'), { force: true });
  await seedDataFile('data/family.json', { members: [
    { id: 'm1', name: 'Dana', color: '#22c55e', emoji: '⚽', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'm2', name: 'Noah', color: '#60a5fa', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  ], migrated: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  await setPassword(PASSWORD);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('signing a phone in', () => {
  it('says only that this hub knows the app, to anybody from outside, and at home whether it has a password', async () => {
    expect(await (await hello.GET(ask('/api/phone/hello', { headers: FROM_OUTSIDE }))).json()).toEqual({ app: 1 });
    expect(await (await hello.GET(ask('/api/phone/hello'))).json()).toEqual({ app: 1, password: true, name: expect.any(String) });
  });

  it('gives a key once, keeps only its hash, and ends the password sign-in', async () => {
    const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: { name: '  Dana\u0000 iPhone ', platform: 'ios' } }));
    const made = await res.json() as Made;
    expect(made.key).toMatch(new RegExp(`^hsp_${made.id}_[0-9a-f]{64}$`));
    expect(Buffer.from(made.sealKey, 'base64')).toHaveLength(32);
    expect(made.hubName).toEqual(expect.any(String));
    expect(res.headers.get('set-cookie')).toMatch(/^hs-session=;.*Max-Age=0/);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const file = await fs.readFile(FILE(), 'utf8');
    expect(file).not.toContain(made.key.split('_')[2]);
    expect((await saved()).phones).toMatchObject([{ name: 'Dana iPhone', sealKey: made.sealKey }]);
    expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
  });

  it('takes the place of the entry the same copy of the app made before, whose answer may never have arrived', async () => {
    const again = (installId: unknown, name = 'Dana iPhone') => async () => keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: { name, platform: 'ios', installId } }));
    const lost = await (await again('install-0001')()).json() as Made;
    await addPhone('Another phone');
    const other = await (await again('install-0002', 'Sam iPhone')()).json() as Made;
    const kept = await (await again('install-0001', 'Dana again')()).json() as Made;
    expect(kept.id).not.toBe(lost.id);
    expect((await saved()).phones.map(({ name }) => name)).toEqual(['Another phone', 'Sam iPhone', 'Dana again']);
    // The entry nobody held is gone, key and all. The others are as they were.
    await isRefused(await getMe(lost.key));
    for (const { key } of [other, kept]) expect((await getMe(key)).status).toBe(200);
    // What the app calls itself is kept, and never answered.
    expect((await saved()).phones.map(({ installId }) => installId)).toEqual([null, 'install-0002', 'install-0001']);
    expect(JSON.stringify([kept, await (await getMe(kept.key)).json(), await (await phones.GET(ask('/api/phones', { cookie: await signIn() }))).json()])).not.toContain('install-');
  });

  it('makes room on a full list for the entry it replaces, and refuses a name for the app that is not one', async () => {
    const cookie = await signIn();
    const body = (installId: unknown) => ({ name: 'Dana iPhone', platform: 'ios', installId });
    const first = await (await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: body('install-0001') }))).json() as Made;
    for (let i = 0; i < 49; i += 1) await addPhone(`P${i}`, cookie);
    await isRefused(await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: body('install-0002') })), 'phone.tooMany', 409);
    const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: body('install-0001') }));
    expect(res.status).toBe(200);
    expect((await saved()).phones).toHaveLength(50);
    await isRefused(await getMe(first.key));
    for (const installId of ['short', 'x'.repeat(65), 'has space in it', 7, {}, '']) {
      await isRefused(await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: body(installId) })), 'phone.badRequest', 400);
    }
  });

  it('brings the replaced entry back when the new one could not be saved', async () => {
    const body = { name: 'Dana iPhone', platform: 'ios', installId: 'install-0001' };
    const first = await (await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body }))).json() as Made;
    const cookie = await signIn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const open = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    expect((await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body }))).status).toBeGreaterThanOrEqual(500);
    open.mockRestore();
    expect((await getMe(first.key)).status).toBe(200);
  });

  it('needs the password sign-in: not a key, a wall, the display key, or nothing', async () => {
    const { key } = await addPhone();
    const wall = await createWall({ status: 'in', admittedBy: 'let-in', displayId: null, address: 'x', userAgent: 'x', passwordSet: true });
    const body = { name: 'Another', platform: 'ios' };
    for (const held of [{}, { key }, { key: await getDisplayToken() }, { cookie: `hs-display=${wall!.cookieValue}` }]) {
      expect((await keys.POST(ask('/api/phone/keys', { method: 'POST', body, ...held }))).status).toBe(401);
    }
    expect((await saved()).phones).toHaveLength(1);
  });

  it('gives no key to a sign-in that ended while its request was still being sent', async () => {
    const cookie = await signIn();
    // Let in with the old password, holding back the body until there is a new one.
    let finish = () => {};
    const slow = new ReadableStream<Uint8Array>({
      start(controller) {
        finish = () => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ name: 'Thief', platform: 'ios' })));
          controller.close();
        };
      },
    });
    const answer = keys.POST(new NextRequest('http://localhost/api/phone/keys', { method: 'POST', headers: { cookie }, body: slow, duplex: 'half' } as ConstructorParameters<typeof NextRequest>[1]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await setPassword('the-owners-new-password');
    finish();
    expect((await answer).status).toBe(401);
    expect(await (await phones.GET(ask('/api/phones', { cookie: await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: 'the-owners-new-password' } })).then(cookieOf) }))).json()).toEqual({ phones: [] });
  });

  it('is refused plainly from outside on a hub with no password', async () => {
    await password.POST(ask('/api/auth/password', { method: 'POST', cookie: await signIn(), body: { action: 'disable', currentPassword: PASSWORD } }));
    await isRefused(await keys.POST(ask('/api/phone/keys', { method: 'POST', headers: FROM_OUTSIDE, body: { name: 'Phone', platform: 'ios' } })), 'phone.noPassword', 409);
  });

  it('is told a password is missing, not wrong, on a hub with no password', async () => {
    await password.POST(ask('/api/auth/password', { method: 'POST', cookie: await signIn(), body: { action: 'disable', currentPassword: PASSWORD } }));
    // More often than wrong tries are allowed: none of these is one.
    for (let i = 0; i < 12; i++) {
      await isRefused(await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD } })), 'phone.noPassword', 409);
    }
  });

  it('takes an Android phone too, and still knows it as one after a restart', async () => {
    const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: { name: 'Dana\'s phone', platform: 'android' } }));
    expect(res.status).toBe(200);
    expect((await getMe((await res.json() as Made).key)).status).toBe(200);
    expect((await saved()).phones).toMatchObject([{ name: 'Dana\'s phone', platform: 'android' }]);
  });

  it('is never kept as a wall from outside the home', async () => {
    const cookie = await signIn();
    const keep = (headers: Record<string, string>, sent = cookie) => keepWall.POST(ask('/api/display/walls/keep', { method: 'POST', cookie: sent, body: {}, headers }));
    // Signed in from outside, where the cookie has its other name.
    const fromOutside = cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', headers: FROM_OUTSIDE, body: { password: PASSWORD, rememberMe: false } })));
    expect(fromOutside).toMatch(/^__Host-hs-session=/);
    const outside = await keep({ 'x-hs-remote': '1' }, fromOutside);
    expect(outside.status).toBe(403);
    expect(outside.headers.get('set-cookie')).toBeNull();
    expect((await keep({})).status).toBe(200);
  });

  it('refuses a phone with no name or of another kind', async () => {
    const cookie = await signIn();
    const add = (body: unknown) => keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body }));
    await isRefused(await add({ platform: 'ios', name: ' ' }), 'phone.nameMissing', 400);
    await isRefused(await add({ platform: 'ios', name: 7 }), 'phone.nameMissing', 400);
    await isRefused(await add({ platform: 'toaster', name: 'x' }), 'phone.badRequest', 400);
    await isRefused(await add(null), 'phone.badRequest', 400);
  });

  it('cuts a name too long for the list where the account cuts it, and never refuses it', async () => {
    const made = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: { platform: 'ios', name: `${'x'.repeat(59)}\u{1F600} and more` } }));
    expect(made.status).toBe(200);
    const { key } = await made.json() as Made;
    // Sixty would end in half of the face, so it ends before it.
    expect((await (await getMe(key)).json()).name).toBe('x'.repeat(59));
    const renamed = await me.PUT(ask('/api/phone/me', { method: 'PUT', key, body: { name: `  ${'y'.repeat(70)}  ` } }));
    expect([renamed.status, (await renamed.json()).name]).toEqual([200, 'y'.repeat(60)]);
  });

  it('keeps every phone when several sign in at the same moment, and stops at fifty', async () => {
    const cookie = await signIn();
    await Promise.all(Array.from({ length: 50 }, (_, i) => addPhone(`Phone ${i}`, cookie)));
    expect((await saved()).phones).toHaveLength(50);
    await isRefused(await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: { name: 'One more', platform: 'ios' } })), 'phone.tooMany', 409);
  });

  it('hands out no key it could not save', async () => {
    const cookie = await signIn();
    const write = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: { name: 'Phone', platform: 'ios' } }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    write.mockRestore();
    expect(await (await phones.GET(ask('/api/phones', { cookie }))).json()).toEqual({ phones: [] });
  });
});

describe('what a key opens', () => {
  it('opens the phone\'s own routes, in the header only', async () => {
    const { key, id } = await addPhone();
    expect(await (await getMe(key)).json()).toEqual({
      id, name: 'Test iPhone', memberId: null, quiet: null, view: { kind: 'grownUp' },
      summary: null, reminders: null, calendars: [],
      people: [{ id: 'm1', name: 'Dana', emoji: '⚽' }, { id: 'm2', name: 'Noah', emoji: null }],
      choices: { rewards: false, allDone: false, notes: false, timers: false },
      push: { on: false, can: false },
      kidLock: 'password',
      // Whatever this computer is called on its network: `home-as-well.test.ts` holds the list to what the hub knows.
      home: expect.any(Array),
    });
    await isRefused(await me.GET(ask(`/api/phone/me?token=${key}&key=${key}&authorization=Bearer%20${key}`)));
    await isRefused(await me.GET(ask('/api/phone/me', { cookie: `hs-session=${key}; hs-display=${key}` })));
  });

  it('opens nothing else: not the config, the list of phones or the pages', async () => {
    const { key, id } = await addPhone();
    expect((await config.GET(ask('/api/config', { key }))).status).toBe(401);
    expect((await phones.GET(ask('/api/phones', { key }))).status).toBe(401);
    expect((await onePhone.DELETE(ask(`/api/phones/${id}`, { method: 'DELETE', key }), { params: Promise.resolve({ id }) })).status).toBe(401);
    expect((proxy(ask('/remote', { key })) as Response).headers.get('location')).toContain('/login');
  });

  it('is not replaced by anything else that signs somebody in', async () => {
    await addPhone();
    const wall = await createWall({ status: 'in', admittedBy: 'let-in', displayId: null, address: 'x', userAgent: 'x', passwordSet: true });
    await setIpAllowlistConfig({ allowlist: ['192.168.1.0/24'], bypassAuth: true, restrictAccess: false });
    const wallSecret = wall!.cookieValue.replace('.', '_');
    for (const held of [
      { cookie: await signIn() },
      { cookie: `hs-display=${wall!.cookieValue}` },
      { key: await getDisplayToken() },
      { key: `hsp_${wallSecret}` },
    ]) await isRefused(await me.GET(ask('/api/phone/me', held)));
  });

  it('is refused with a wrong secret, another phone\'s secret or a changed shape', async () => {
    const [one, two] = [await addPhone('One'), await addPhone('Two')];
    const secret = one.key.split('_')[2];
    for (const key of [`hsp_${two.id}_${secret}`, `${one.key}0`, one.key.toUpperCase(), one.key.slice(0, -1), `hsp_${one.id}_`, `hsp__${secret}`]) {
      await isRefused(await getMe(key));
    }
  });

  it('makes somebody guessing wait, and never the phone beside them', async () => {
    const { key, id } = await addPhone();
    for (let i = 0; i < 10; i += 1) await isRefused(await getMe(`hsp_${id}_${'0'.repeat(63)}${i.toString(16)}`));
    const res = await getMe(`hsp_${id}_${'f'.repeat(64)}`);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await getMe(key)).status).toBe(200);
  });
});

describe('a phone\'s sign-in on the family pages', () => {
  it('lasts a day and is good for the family\'s pages alone', async () => {
    const { key } = await addPhone();
    const res = await session.POST(ask('/api/phone/session', { method: 'POST', key }));
    expect(res.headers.get('set-cookie')).toMatch(/^hs-session=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=86400/);
    const cookie = cookieOf(res);
    expect((proxy(ask('/remote', { cookie })) as Response).headers.get('location')).toBeNull();
    expect(await sessionKind(cookie)).toBe('phone');
    await isRefused(await config.GET(ask('/api/config', { cookie })), 'auth.passwordSignInNeeded', 403);
    // A page outside its own ones (the editor's) does not take it for a sign-in.
    expect(await headersHoldSignIn(new Headers({ cookie }))).toBe(false);
    expect(await (await status.GET(ask('/api/auth/status', { cookie }))).json()).toMatchObject({ authenticated: true, byPhoneKey: true });
  });

  it('is good only at the address it was made for, with the password typed on it too', async () => {
    const { key } = await addPhone();
    const OURS = 'new.homescreens.link';
    const OLD = 'old.homescreens.link';
    const cookie = cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key, headers: { host: OLD } })));
    const typed = cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', cookie, headers: { host: OLD }, body: { password: PASSWORD, rememberMe: false } })));
    expect([await sessionKind(cookie, OLD), await sessionKind(typed, OLD.toUpperCase())]).toEqual(['phone', 'password']);
    for (const held of [cookie, typed]) {
      for (const host of [OURS, 'localhost:3000', undefined]) expect(await sessionKind(held, host), host).toBeNull();
      const at = (host: string) => (proxy(ask('/remote', { cookie: held, headers: { host } })) as Response).headers.get('location');
      expect(at(OLD)).toBeNull();
      expect(at(OURS)).toContain('/login');
      expect((await phones.GET(ask('/api/phones', { cookie: held, headers: { host: OURS } }))).status).toBe(401);
    }
    // A browser's sign-in is not a phone's, and home has more than one address.
    expect(await sessionKind(await signIn(), OURS)).toBe('password');
  });

  it('stops everywhere the moment the phone is removed', async () => {
    const { key, id } = await addPhone();
    const other = await addPhone('Other');
    const cookie = await phoneCookie(key);
    const otherCookie = await phoneCookie(other.key);
    const grownUp = await signIn();
    expect((proxy(ask('/remote', { cookie })) as Response).headers.get('location')).toBeNull();

    // Not even awaited: nothing may still be let in while the removal is being saved.
    const removing = removeOne(id, grownUp);
    await vi.waitFor(() => { expect((proxy(ask('/remote', { cookie })) as Response).headers.get('location')).toContain('/login'); }, { interval: 0 });
    await isRefused(await getMe(key));
    expect((await removing).status).toBe(200);

    expect((await config.GET(ask('/api/config', { cookie }))).status).toBe(401);
    expect((await phones.GET(ask('/api/phones', { cookie }))).status).toBe(401);
    expect(await sessionKind(cookie)).toBeNull();
    expect(await (await status.GET(ask('/api/auth/status', { cookie }))).json()).toMatchObject({ authenticated: false });
    await isRefused(await session.POST(ask('/api/phone/session', { method: 'POST', key })));
    // The other phone and the grown-up are where they were.
    expect((await getMe(other.key)).status).toBe(200);
    expect(await sessionKind(otherCookie)).toBe('phone');
    expect(await headersHoldSignIn(new Headers({ cookie: grownUp }))).toBe(true);
    // And it is not back after a restart.
    __resetPhoneKeysForTests();
    await isRefused(await getMe(key));
    expect(await sessionKind(cookie)).toBeNull();
  });

  it('cannot be turned into something that outlives the phone', async () => {
    const { key } = await addPhone();
    const cookie = await phoneCookie(key);
    const post = (url: string, body: unknown = {}, method = 'POST') => ask(url, { method, cookie, body });
    const answers = {
      key: await keys.POST(post('/api/phone/keys', { name: 'Second', platform: 'ios' })),
      signingSecret: await backupKeys.POST(post('/api/backup/credentials')),
      displayKey: await displayToken.GET(ask('/api/auth/display-token', { cookie })),
      newDisplayKey: await displayToken.POST(post('/api/auth/display-token')),
      wall: await keepWall.POST(post('/api/display/walls/keep')),
      backupLink: await backupLink.GET(ask('/api/backup/auto/link', { cookie })),
      newBackupLink: await backupLink.POST(post('/api/backup/auto/link')),
      backupPassword: await backupSecrets.PUT(post('/api/backup/auto/secrets', { backupPassword: 'known-to-the-thief' }, 'PUT')),
      passwordFile: await backup.POST(post('/api/backup', { _type: 'home-screens-backup', _version: 2, credentials: { encrypted: false, data: { auth: { passwordHash: 'x', salt: 'y', cookieSecret: 'z' } } } })),
    };
    for (const [what, res] of Object.entries(answers)) {
      expect(res.status, what).toBe(403);
      expect(await res.json(), what).toMatchObject({ code: 'auth.passwordSignInNeeded' });
    }
    expect((await saved()).phones).toHaveLength(1);
    // The password's own sign-in still may.
    expect((await displayToken.GET(ask('/api/auth/display-token', { cookie: await signIn() }))).status).toBe(200);
  });
});

describe('the sign-in cookie from outside the home', () => {
  // As the hub's own port sees a request the remote door let through.
  const OUTSIDE = { 'x-hs-remote': '1', host: 'smith.homescreens.link' };
  const REMOTE_COOKIE = (maxAge: number) => new RegExp(`^__Host-hs-session=[^;]+; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}; Secure$`);

  it('is set under the name no other address can set, by the password and by a phone\'s key', async () => {
    const typed = await login.POST(ask('/api/auth/login', { method: 'POST', headers: OUTSIDE, body: { password: PASSWORD, rememberMe: false } }));
    expect(typed.headers.get('set-cookie')).toMatch(REMOTE_COOKIE(2592000));
    expect(typed.headers.get('set-cookie')).not.toMatch(/domain/i);

    const { key } = await addOutsidePhone();
    const traded = await session.POST(ask('/api/phone/session', { method: 'POST', key, headers: OUTSIDE }));
    expect(traded.headers.get('set-cookie')).toMatch(REMOTE_COOKIE(86400));

    for (const cookie of [cookieOf(typed), cookieOf(traded)]) {
      expect((proxy(ask('/remote', { cookie, headers: OUTSIDE })) as Response).headers.get('location')).toBeNull();
      expect((await status.GET(ask('/api/auth/status', { cookie, headers: OUTSIDE }))).status).toBe(200);
      expect(await (await status.GET(ask('/api/auth/status', { cookie, headers: OUTSIDE }))).json()).toMatchObject({ authenticated: true });
    }
  });

  it('made with the password is good from outside at the address it was made at, and nowhere else', async () => {
    const at = (host: string) => ({ ...OUTSIDE, host });
    const signedInAt = async (cookie: string, headers: Record<string, string>) => (await (await status.GET(ask('/api/auth/status', { cookie, headers }))).json() as { authenticated: boolean }).authenticated;
    const typed = cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', headers: at('smith.example'), body: { password: PASSWORD, rememberMe: true } })));
    expect(await signedInAt(typed, at('smith.example'))).toBe(true);
    expect((await phones.GET(ask('/api/phones', { cookie: typed, headers: at('smith.example') }))).status).toBe(200);
    // The family moved to another address, and whoever has the old one now was sent this cookie by a browser still signed in.
    expect(await signedInAt(typed, at('smiths.example'))).toBe(false);
    expect((await phones.GET(ask('/api/phones', { cookie: typed, headers: at('smiths.example') }))).status).toBe(401);
    expect((proxy(ask('/remote', { cookie: typed, headers: at('smiths.example') })) as Response).headers.get('location')).toContain('/login');

    // One made at home is nobody from outside, under either name.
    const atHome = await signIn();
    expect(await signedInAt(atHome, {})).toBe(true);
    for (const cookie of [atHome, `__Host-${atHome}`]) expect(await signedInAt(cookie, at('smith.example'))).toBe(false);

    // The password typed into the app: its ten minutes make a key at that address, and at no other.
    const app = { 'user-agent': 'HomeScreensApp/1.0' };
    const setup = cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', headers: { ...at('smith.example'), ...app }, body: { password: PASSWORD } })));
    const makeKey = (host: string) => keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: setup, headers: { ...at(host), ...app }, body: { name: 'Dana iPhone', platform: 'ios' } }));
    expect((await makeKey('smiths.example')).status).toBe(401);
    expect((await makeKey('smith.example')).status).toBe(200);
  });

  it('is nobody under the plain name, which another address under the same parent could have set', async () => {
    const good = cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', headers: OUTSIDE, body: { password: PASSWORD, rememberMe: false } })));
    const plain = good.replace('__Host-', '');
    expect(plain).toMatch(/^hs-session=/);
    expect((proxy(ask('/remote', { cookie: plain, headers: OUTSIDE })) as Response).headers.get('location')).toContain('/login');
    expect(await (await status.GET(ask('/api/auth/status', { cookie: plain, headers: OUTSIDE }))).json()).toMatchObject({ authenticated: false });
    expect((await phones.GET(ask('/api/phones', { cookie: plain, headers: OUTSIDE }))).status).toBe(401);
    // A planted one beside the real one changes nothing.
    expect((await phones.GET(ask('/api/phones', { cookie: `hs-session=planted; ${good}`, headers: OUTSIDE }))).status).toBe(200);
    // And the outside name is nobody at home.
    expect((await phones.GET(ask('/api/phones', { cookie: good }))).status).toBe(401);
  });

  it('is taken away under the same name at sign-out, and the home one is as it was', async () => {
    expect((await logout.POST(ask('/api/auth/logout', { method: 'POST', headers: OUTSIDE }))).headers.get('set-cookie')).toBe('__Host-hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure');
    expect((await logout.POST(ask('/api/auth/logout', { method: 'POST' }))).headers.get('set-cookie')).toBe('hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    const atHome = await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD, rememberMe: false } }));
    expect(atHome.headers.get('set-cookie')).toMatch(/^hs-session=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/);
  });
});

describe('what ends every phone at once', () => {
  const ways: Record<string, () => Promise<unknown>> = {
    'a new password': async () => password.POST(ask('/api/auth/password', { method: 'POST', cookie: await signIn(), body: { currentPassword: PASSWORD, newPassword: 'another-long-password' } })),
    'the same password set again': async () => password.POST(ask('/api/auth/password', { method: 'POST', cookie: await signIn(), body: { currentPassword: PASSWORD, newPassword: PASSWORD } })),
    'no password': async () => password.POST(ask('/api/auth/password', { method: 'POST', cookie: await signIn(), body: { action: 'disable', currentPassword: PASSWORD } })),
    'sign everyone out': async () => revoke.POST(ask('/api/auth/revoke-sessions', { method: 'POST', cookie: await signIn() })),
  };
  for (const [what, doIt] of Object.entries(ways)) {
    it(`${what}, with the entries gone from the file`, async () => {
      const [one, two] = [await addPhone('One'), await addPhone('Two')];
      const cookie = await phoneCookie(one.key);
      const before = await fs.readFile(path.join(process.cwd(), 'data', 'auth.json'), 'utf8');
      expect((await doIt() as Response).status).toBe(200);
      await isRefused(await getMe(one.key));
      await isRefused(await getMe(two.key));
      expect(await sessionKind(cookie)).toBeNull();
      expect((await saved()).phones).toEqual([]);
      // Even with the old password file put back, as a restore does.
      await fs.writeFile(path.join(process.cwd(), 'data', 'auth.json'), before);
      clearAuthCache();
      await isRefused(await getMe(one.key));
      expect(await sessionKind(cookie)).toBeNull();
    });
  }

  it('the reset script, which changes the password file behind the hub\'s back', async () => {
    const { key } = await addPhone();
    await fs.writeFile(path.join(process.cwd(), 'data', 'auth.json'), JSON.stringify({ passwordHash: null, salt: null, cookieSecret: null }));
    await isRefused(await getMe(key));
    await setPassword(PASSWORD);
    await isRefused(await getMe(key));
  });

  it('another password file put in place by hand, with the old entries still in the phones file', async () => {
    const { key } = await addPhone();
    const cookie = await phoneCookie(key);
    const file = path.join(process.cwd(), 'data', 'auth.json');
    const auth = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
    await fs.writeFile(file, JSON.stringify({ ...auth, cookieSecret: 'f'.repeat(64) }));
    clearAuthCache();
    await isRefused(await getMe(key));
    expect(await sessionKind(cookie)).toBeNull();
    expect((await saved()).phones).toHaveLength(1);
  });

  it('a new password whose clearing of the phones never reached the file, after a restart', async () => {
    const { key } = await addPhone();
    const open = fs.open.bind(fs);
    const write = vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      if (String(args[0]).includes('phone-keys')) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      return open(...args);
    });
    await setPassword('another-long-password');
    write.mockRestore();
    expect((await saved()).phones).toHaveLength(1);
    __resetPhoneKeysForTests();
    await isRefused(await getMe(key));
  });
});

describe('a restore', () => {
  const bundle = (data: unknown) => ({ _type: 'home-screens-backup', _version: 2, credentials: { encrypted: false, data } });
  const restore = async (data: unknown) => backup.POST(ask('/api/backup', { method: 'POST', cookie: await signIn(), body: bundle(data) }));

  it('puts no phone in a backup', async () => {
    const { key, sealKey, id } = await addPhone();
    const cookie = await signIn();
    const everything = JSON.stringify([
      await (await backup.GET(ask('/api/backup', { cookie }))).json(),
      await (await backupKeys.POST(ask('/api/backup/credentials', { method: 'POST', cookie, body: {} }))).json(),
    ]);
    // The keys are in it, without the secret that signs sign-ins.
    expect(everything).toContain('passwordHash');
    expect(everything).not.toContain('cookieSecret');
    for (const secret of [key, sealKey, id]) expect(everything).not.toContain(secret);
  });

  it('keeps the phones when it brings the same password, and brings none back with an older one', async () => {
    const { key } = await addPhone();
    const auth = JSON.parse(await fs.readFile(path.join(process.cwd(), 'data', 'auth.json'), 'utf8')) as unknown;
    expect((await restore({ auth })).status).toBe(200);
    expect((await getMe(key)).status).toBe(200);

    // The password was taken off behind the hub's back, so the entry is
    // still in the file, and then the backup from before comes back.
    await fs.writeFile(path.join(process.cwd(), 'data', 'auth.json'), JSON.stringify({ passwordHash: null, salt: null, cookieSecret: null }));
    clearAuthCache();
    expect((await saved()).phones).toHaveLength(1);
    const res = await backup.POST(ask('/api/backup', { method: 'POST', body: bundle({ auth }) }));
    expect(res.status).toBe(200);
    await isRefused(await getMe(key));
    expect((await saved()).phones).toEqual([]);
  });

  it('stops saying whose a phone is when that person is not in the restored family, and the file stays private', async () => {
    const { key } = await addPhone();
    await me.PUT(ask('/api/phone/me', { method: 'PUT', key, body: { memberId: 'm1' } }));
    const family = await readFamilyData();
    const res = await backup.POST(ask('/api/backup', { method: 'POST', cookie: await signIn(), body: { _type: 'home-screens-backup', _version: 2, family: { ...family, members: family.members.filter((m) => m.id !== 'm1') } } }));
    expect(res.status).toBe(200);
    expect(await (await getMe(key)).json()).toMatchObject({ memberId: null });
    expect((await saved()).phones).toMatchObject([{ memberId: null }]);
    expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
  });
});

describe('what a phone says about itself', () => {
  const put = (key: string, body: unknown) => me.PUT(ask('/api/phone/me', { method: 'PUT', key, body }));

  it('changes what it names and leaves the rest', async () => {
    const { key } = await addPhone();
    await put(key, { memberId: 'm2', choices: { rewards: true, allDone: true, notes: true, timers: false } });
    const res = await put(key, { name: 'Kitchen phone', quiet: { from: '21:00', to: '07:00' }, choices: { timers: true } });
    expect(await res.json()).toMatchObject({
      name: 'Kitchen phone', memberId: 'm2', quiet: { from: '21:00', to: '07:00' }, choices: { rewards: true, allDone: true, notes: true, timers: true },
    });
    expect(await (await put(key, { quiet: null, memberId: null })).json()).toMatchObject({ quiet: null, memberId: null, name: 'Kitchen phone' });
  });

  it('refuses what makes no sense and changes nothing', async () => {
    const { key } = await addPhone();
    await isRefused(await put(key, { name: 'New', memberId: 'nobody' }), 'phone.personUnknown', 400);
    for (const body of [[], 'x', { choices: { rewards: 'yes' } }, { choices: [] }, { quiet: { from: '25:00', to: '07:00' } }, { quiet: { from: '21:00' } }, { quiet: { from: '21:00', to: '21:00' } }]) {
      await isRefused(await put(key, body), 'phone.badRequest', 400);
    }
    expect(await (await getMe(key)).json()).toMatchObject({ name: 'Test iPhone', memberId: null, quiet: null });
  });

  it('forgets a person who leaves the family, on the page and in the file', async () => {
    const { key } = await addPhone();
    await put(key, { memberId: 'm1' });
    const { familyRevision } = await import('@/lib/family-data');
    const family = await readFamilyData();
    await replaceFamilyMembers({ members: family.members.filter((m) => m.id !== 'm1'), revision: familyRevision(family), removedIds: ['m1'] });
    expect((await saved()).phones).toMatchObject([{ memberId: null }]);
    expect(await (await getMe(key)).json()).toMatchObject({ memberId: null });
  });

  it('keeps where Apple finds the phone, once, and never answers it', async () => {
    const [old, again] = [await addPhone('Old'), await addPhone('Again')];
    const token = 'AB'.repeat(32);
    const where = (key: string, body: unknown) => push.PUT(ask('/api/phone/push', { method: 'PUT', key, body }));
    expect(await (await where(old.key, { token, environment: 'sandbox' })).json()).toEqual({ ok: true });
    expect((await where(again.key, { token, environment: 'production' })).status).toBe(200);
    expect((await saved()).phones.map((phone) => phone.push)).toEqual([null, { token: token.toLowerCase(), environment: 'production' }]);
    for (const body of [{ token: 'zz', environment: 'sandbox' }, { token, environment: 'moon' }, {}]) await isRefused(await where(old.key, body), 'phone.badRequest', 400);

    await put(again.key, { choices: { notes: true } });
    const list = await (await phones.GET(ask('/api/phones', { cookie: await signIn() }))).json() as { phones: Array<Record<string, unknown>> };
    expect(list.phones.map((phone) => phone.notifications)).toEqual([false, true]);
    expect(Object.keys(list.phones[0]).sort()).toEqual(['createdAt', 'id', 'lastSeenAt', 'memberId', 'name', 'notifications', 'view']);
    expect(await (await getMe(again.key)).text()).not.toContain(token.toLowerCase());
  });

  it('keeps where Google finds an Android phone exactly as it came, through a restart too', async () => {
    const { key } = await addPhone('Pixel');
    const token = `fGh_K-9:APA91b${'xY-Z_0'.repeat(20)}`;
    const where = (body: unknown) => push.PUT(ask('/api/phone/push', { method: 'PUT', key, body }));
    expect((await where({ token, environment: 'android' })).status).toBe(200);
    __resetPhoneKeysForTests();
    expect(phoneKeysFile().phones[0].push).toEqual({ token, environment: 'android' });
    // Whether its widgets show this home comes with it, and goes when it is left out.
    await where({ token, environment: 'android', widgets: true });
    expect(phoneKeysFile().phones[0].push).toEqual({ token, environment: 'android', widgets: true });
    expect((await where({ token, environment: 'android', widgets: 'yes' })).status).toBe(400);
    await where({ token, environment: 'android', widgets: false });
    expect(phoneKeysFile().phones[0].push).toEqual({ token, environment: 'android' });
    // Neither company's token goes with the other's name, and nothing that could be part of an address elsewhere.
    for (const body of [
      { token, environment: 'production' }, { token: 'x'.repeat(19), environment: 'android' }, { token: 'x'.repeat(4097), environment: 'android' },
      { token: `${token}/..`, environment: 'android' }, { token: `${token}\n`, environment: 'android' },
    ]) await isRefused(await where(body), 'phone.badRequest', 400);
    expect((await where({ token: 'x'.repeat(4096), environment: 'android' })).status).toBe(200);
  });

  it('signs itself out', async () => {
    const { key } = await addPhone();
    const cookie = await phoneCookie(key);
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key }))).status).toBe(200);
    await isRefused(await getMe(key));
    expect(await sessionKind(cookie)).toBeNull();
  });

  it('loses a change that arrives just after it was removed', async () => {
    const { key, id } = await addPhone();
    const grownUp = await signIn();
    // The change is let in and then waits for the family file while the phone is removed.
    let release = () => {};
    const held = withDataTransaction(() => new Promise<void>((resolve) => { release = resolve; }));
    const changing = put(key, { name: 'Too late' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const removing = removeOne(id, grownUp);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await held;
    await isRefused(await changing);
    expect((await removing).status).toBe(200);
    expect((await saved()).phones).toEqual([]);
  });
});

describe('when the file is not what it should be', () => {
  it('knows no phone while the file cannot be read, and writes nothing over it', async () => {
    const { key } = await addPhone();
    const good = await fs.readFile(FILE(), 'utf8');
    const cookie = await phoneCookie(key);
    const grownUp = await signIn();
    await fs.writeFile(FILE(), '{ broken');
    // Not "unknown": the app throws its key away on that, and the key is still good.
    await isRefused(await getMe(key), 'phone.unreadable', 503);
    expect(await sessionKind(cookie)).toBeNull();
    // The grown-up's own sign-in does not hang on it.
    expect(await headersHoldSignIn(new Headers({ cookie: grownUp }))).toBe(true);
    await isRefused(await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: grownUp, body: { name: 'New', platform: 'ios' } })), 'phone.unreadable', 503);
    expect(await fs.readFile(FILE(), 'utf8')).toBe('{ broken');
    await fs.writeFile(FILE(), good);
    expect((await getMe(key)).status).toBe(200);
  });

  it('counts nothing as a wrong key while the file cannot be read', async () => {
    await addPhone();
    const good = await fs.readFile(FILE(), 'utf8');
    const guess = `hsp_${'2'.repeat(24)}_${'2'.repeat(64)}`;
    await fs.writeFile(FILE(), '{ broken');
    for (let i = 0; i < 12; i += 1) await isRefused(await getMe(guess), 'phone.unreadable', 503);
    expect(await checkPhoneKey(`Bearer ${guess}`, 'somebody', 'home')).toEqual({ ok: false, waitMs: 0, unreadable: true });
    // Something that is not shaped like a key was never one, whatever the file says.
    expect(await checkPhoneKey('Bearer nonsense', 'somebody', 'home')).toEqual({ ok: false, waitMs: 0 });
    await fs.writeFile(FILE(), good);
    // Readable again, a wrong key is a wrong key, and the first one at that.
    await isRefused(await getMe(guess));
  });

  it('reads the file again after a while when it could not, though nothing about the file looks changed', async () => {
    const { key } = await addPhone();
    const before = await fs.stat(FILE());
    await fs.chmod(FILE(), 0o000);
    try {
      __resetPhoneKeysForTests();
      await isRefused(await getMe(key), 'phone.unreadable', 503);
    } finally {
      await fs.chmod(FILE(), 0o600);
    }
    const after = await fs.stat(FILE());
    expect([after.ino, after.size, after.mtimeMs]).toEqual([before.ino, before.size, before.mtimeMs]);
    // Too soon to have looked again.
    await isRefused(await getMe(key), 'phone.unreadable', 503);
    const later = Date.now() + 11_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      expect((await getMe(key)).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it('says so when a removal could not be saved, keeps the phone out, and saves it when asked again', async () => {
    const { key, id } = await addPhone();
    const grownUp = await signIn();
    const write = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    expect((await removeOne(id, grownUp)).status).toBeGreaterThanOrEqual(500);
    await isRefused(await getMe(key));
    write.mockRestore();
    expect((await saved()).phones).toHaveLength(1);
    expect((await removeOne(id, grownUp)).status).toBe(200);
    expect((await saved()).phones).toEqual([]);
    await isRefused(await removeOne(id, grownUp), 'phone.notFound', 404);
  });
});

describe('through the remote door', () => {
  let hub: http.Server;
  let door: http.Server;
  let port = 0;
  const reached: string[] = [];
  const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

  /** The same request as an app makes it, from an address of its own. */
  function knock(method: string, url: string, init: { key?: string; cookie?: string; body?: Buffer; from?: string; chunked?: boolean } = {}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port, path: url, method, agent: false,
        headers: {
          'x-forwarded-for': init.from ?? `203.0.113.${visitor}`,
          ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
          ...(init.cookie ? { cookie: init.cookie } : {}),
          ...(init.body && !init.chunked ? { 'content-length': String(init.body.length) } : {}),
        },
      }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      });
      req.on('error', reject);
      req.end(init.body);
    });
  }

  beforeAll(async () => {
    hub = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        reached.push(`${req.method} ${req.url} ${req.headers[DOOR_SECRET_HEADER] === 's' ? 'marked' : 'unmarked'}`);
        res.end('{}');
      });
    });
    // What a running hub gives its door, over the real files.
    door = createRemoteDoor({ appPort: await listen(hub), secret: 's', password: passwordForOutside, signedIn: async (headers) => (await sessionIn(headers, 'remote'))?.kind ?? null, phoneKey: (authorization, guesser) => checkPhoneKey(authorization, guesser, 'remote') });
    port = await listen(door);
  });
  afterAll(async () => {
    door.closeAllConnections();
    hub.closeAllConnections();
    await Promise.all([new Promise((r) => door.close(r)), new Promise((r) => hub.close(r))]);
  });
  beforeEach(() => { reached.length = 0; });

  it('lets a key through to its own routes and to nothing else', async () => {
    const { key } = await addOutsidePhone();
    expect((await knock('GET', '/api/phone/hello')).status).toBe(200);
    expect((await knock('GET', '/api/phone/me', { key })).status).toBe(200);
    expect((await knock('POST', '/api/phone/shopping/i1', { key })).status).toBe(200);
    expect(reached).toEqual(['GET /api/phone/hello marked', 'GET /api/phone/me marked', 'POST /api/phone/shopping/i1 marked']);
    reached.length = 0;
    for (const [method, url] of [
      ['GET', '/api/config'], ['GET', '/api/phones'], ['POST', '/api/phone/keys'], ['GET', '/remote'], ['GET', '/api/chores'], ['POST', '/api/backgrounds'],
      ['POST', '/api/phone/me'], ['GET', '/api/phone/session'], ['GET', '/api/phone'], ['GET', '/api/phone/me/'], ['GET', '/api/phone/me/more'],
      ['POST', '/api/phone/shopping/'], ['POST', '/api/phone/shopping/a/b'], ['POST', '/api/phone/shopping/..%2f..%2fconfig'], ['POST', '/api/phone/shopping/../../config'], ['GET', '/api//phone/me'],
    ]) {
      const answer = await knock(method, url, { key });
      expect(answer.status, `${method} ${url}`).toBe(401);
      // Not told apart from any other stranger: the key is not even looked at there. Under the app's
      // own routes the answer carries a code, as every answer to the app does, and it is the stranger's too.
      const stranger = await knock(method, url);
      expect(answer.body, `${method} ${url}`).toBe(stranger.body);
      expect(answer.body, `${method} ${url}`).toBe(new URL(url, 'http://hub').pathname.startsWith('/api/phone/') ? '{"error":"Authentication required","code":"auth.signInNeeded"}' : '{"error":"Authentication required"}');
    }
    expect((await knock('GET', `/api/phone/me?token=${key}`)).status).toBe(401);
    expect(reached).toEqual([]);
  });

  it('turns a removed phone away at once, its key and its sign-in, and says so in words the app knows', async () => {
    const { key, id } = await addOutsidePhone();
    // Asked for through the door, as the app does from outside, so it carries the door's own name.
    const cookie = cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key, headers: { host: `127.0.0.1:${port}`, 'x-hs-remote': '1' } })));
    expect(cookie).toMatch(/^__Host-hs-session=/);
    expect((await knock('GET', '/remote', { cookie })).status).toBe(200);
    // The same sign-in under the plain name is nobody at the door.
    expect((await knock('GET', '/remote', { cookie: cookie.replace('__Host-', '') })).status).toBe(401);
    await removeOne(id, await signIn());
    reached.length = 0;
    const answer = await knock('GET', '/api/phone/me', { key, cookie });
    expect([answer.status, JSON.parse(answer.body)]).toEqual([401, { code: 'phone.unknown', error: expect.any(String) }]);
    expect((await knock('GET', '/remote', { cookie })).status).toBe(401);
    expect((await knock('GET', '/api/config', { cookie })).status).toBe(401);
    expect(reached).toEqual([]);
  });

  it('lets a sign-in made with the password in only at the address it was made at', async () => {
    const typedAt = async (host: string) => cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', headers: { 'x-hs-remote': '1', host }, body: { password: PASSWORD, rememberMe: true } })));
    expect((await knock('GET', '/api/config', { cookie: await typedAt(`127.0.0.1:${port}`) })).status).toBe(200);
    // Typed at an address the family had before, and sent on by whoever has it now.
    expect((await knock('GET', '/api/config', { cookie: await typedAt('old-name.homescreens.link') })).status).toBe(401);
    // Typed at home, and sent under the door's name.
    expect((await knock('GET', '/api/config', { cookie: `__Host-${await signIn()}` })).status).toBe(401);
    expect(reached).toEqual(['GET /api/config marked']);
  });

  it('tells a phone that the list cannot be read, never that it is unknown, and counts no wrong key', async () => {
    const { key } = await addOutsidePhone();
    const good = await fs.readFile(FILE(), 'utf8');
    await fs.writeFile(FILE(), '{ broken');
    for (let i = 0; i < 12; i += 1) {
      const answer = await knock('GET', '/api/phone/me', { key, from: '198.51.100.20' });
      expect([answer.status, JSON.parse(answer.body)]).toEqual([503, { code: 'phone.unreadable', error: expect.any(String) }]);
    }
    expect(reached).toEqual([]);
    await fs.writeFile(FILE(), good);
    expect((await knock('GET', '/api/phone/me', { key, from: '198.51.100.20' })).status).toBe(200);
    // A wrong key from there is the first wrong one.
    expect((await knock('GET', '/api/phone/me', { key: `hsp_${'3'.repeat(24)}_${'3'.repeat(64)}`, from: '198.51.100.20' })).status).toBe(401);
  });

  it('takes a picture of ten megabytes from a phone, and more than a few words nowhere else', async () => {
    const { key } = await addOutsidePhone();
    const mb = 1024 * 1024;
    expect((await knock('POST', '/api/phone/photos', { key, body: Buffer.alloc(10 * mb + 4096) })).status).toBe(200);
    reached.length = 0;
    expect((await knock('PUT', '/api/phone/me', { key, body: Buffer.alloc(9 * 1024) })).status).toBe(413);
    expect((await knock('PUT', '/api/phone/me', { key, body: Buffer.alloc(9 * 1024), chunked: true })).status).toBe(413);
    expect((await knock('POST', '/api/phone/photos', { key: `hsp_${'0'.repeat(24)}_${'0'.repeat(64)}`, body: Buffer.alloc(9 * 1024) })).status).toBe(401);
    expect(reached).toEqual([]);
  });

  it('refuses a picture over the limit', async () => {
    const { key } = await addOutsidePhone();
    // Stopped while it is still being sent, so the sender may see the answer or a closed line.
    const outcome = await knock('POST', '/api/phone/photos', { key, body: Buffer.alloc(12 * 1024 * 1024) }).then((answer) => answer.status, () => 413);
    expect(outcome).toBe(413);
    expect(reached).toEqual([]);
  });

  it('makes a visitor who keeps guessing wait, and not a phone somewhere else', async () => {
    const { key } = await addOutsidePhone();
    const guess = `hsp_${'1'.repeat(24)}_${'1'.repeat(64)}`;
    for (let i = 0; i < 10; i += 1) expect((await knock('GET', '/api/phone/me', { key: guess, from: '198.51.100.7' })).status).toBe(401);
    const waiting = await knock('GET', '/api/phone/me', { key: guess, from: '198.51.100.7' });
    expect([waiting.status, JSON.parse(waiting.body).code, Number(waiting.headers['retry-after']) > 0]).toEqual([429, 'rate_limited', true]);
    expect((await knock('GET', '/api/phone/me', { key: guess, from: '198.51.100.8' })).status).toBe(401);
    expect((await knock('GET', '/api/phone/me', { key, from: '198.51.100.7' })).status).toBe(200);
  });

  it('is closed to a phone too when the password is not fit for outside', async () => {
    await setPassword('short-pw1');
    const res = await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: 'short-pw1' } }));
    const { key } = await addPhone('Phone', cookieOf(res));
    expect((await getMe(key)).status).toBe(200);
    expect((await knock('GET', '/api/phone/me', { key })).status).toBe(403);
    expect(reached).toEqual([]);
  });
});

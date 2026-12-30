/**
 * A phone on the home network, with no address on the internet between it and
 * the hub: the proof made for home, keys that are good at one door, what is
 * kept of a phone that was taken off the list, and a hub with no password.
 * Through the real routes, the real files and the real page gate. The app's
 * side is `docs/CONTRACT.md` in home-screens-app, "At home".
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import * as login from '@/app/api/auth/login/route';
import * as config from '@/app/api/config/route';
import * as onePhone from '@/app/api/phones/[id]/route';
import * as phones from '@/app/api/phones/route';
import * as hello from '../hello/route';
import * as keys from '../keys/route';
import * as kidPin from '../kid-pin/route';
import * as me from '../me/route';
import * as session from '../session/route';
import * as view from '../view/route';
import { clearAuthCache, clearPassword, hasEditorSession, kidLock, revokeAllSessions, sessionIn, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';
import { guessKey } from '@/lib/guess-key';
import { hubName } from '@/lib/hub-name';
import { PHONE_HELLO } from '@/lib/phone-contract';
import { checkPhoneKey } from '@/lib/phone-auth';
import { GONE_PHONE_LIFE_MS, HUB_ID, MAX_GONE_PHONES, __resetPhoneKeysForTests } from '@/lib/phone-keys-file';
import { GONE_USE, HOME_PROOF_USE, goneAnswer, goneKeyOf, proofForPhone } from '@/lib/phone-proof';
import { DOOR_SECRET_HEADER, REMOTE_HEADER, setDoorSecret } from '@/lib/remote-request';
import { installClientIpStamping } from '@/lib/server-ip-patch';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';
const NONCE = Buffer.from([...Array(32).keys()]).toString('base64');
const HOME = '192.168.1.20:3000';
const data = (name: string) => path.join(process.cwd(), 'data', name);
const saved = async <T = Record<string, unknown>>(name: string) => JSON.parse(await fs.readFile(data(name), 'utf8')) as T;
interface PhonesFile { hubId: string | null; phones: Array<Record<string, unknown>>; gone: Array<Record<string, unknown>> }

const OUTSIDE = { [REMOTE_HEADER]: '1', host: 'smith.homescreens.link' };

let visitor = 0;
/** A request as the hub's own port gets it, at home unless `headers` say it came through the remote door. Every test has an address of its own. */
function ask(url: string, init: { method?: string; key?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}): NextRequest {
  return new NextRequest(`http://${HOME}${url}`, {
    method: init.method ?? 'GET',
    headers: {
      host: HOME,
      [CLIENT_IP_HEADER]: `192.168.7.${visitor}`,
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const said = async (res: Response) => [res.status, (await res.json() as { code?: string }).code];

interface Made { id: string; key: string; sealKey: string; hubName: string; hub: string; view?: unknown }

/** Types the password, as the app does, at home or through the remote door. */
async function signIn(headers: Record<string, string> = {}): Promise<string> {
  const res = await login.POST(ask('/api/auth/login', { method: 'POST', headers: { 'user-agent': 'HomeScreensApp/1 (test)', ...headers }, body: { password: PASSWORD, rememberMe: false } }));
  expect(res.status).toBe(200);
  return cookieOf(res);
}

/** Joins with the password, at the door `headers` say. */
async function join(name = 'Dana iPhone', headers: Record<string, string> = {}, installId?: string): Promise<Made> {
  const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(headers), headers, body: { name, platform: 'ios', installId } }));
  expect(res.status).toBe(200);
  return await res.json() as Made;
}

/** Joins a hub with no password: no sign-in, at home. */
const joinOpen = (installId?: string, headers: Record<string, string> = {}) =>
  keys.POST(ask('/api/phone/keys', { method: 'POST', headers, body: { name: 'Kid tablet', platform: 'android', installId } }));

const getMe = (key: string, headers: Record<string, string> = {}) => me.GET(ask('/api/phone/me', { key, headers }));
const askHello = (id: string, headers: Record<string, string> = {}, nonce = NONCE) => hello.POST(ask('/api/phone/hello', { method: 'POST', headers, body: { phone: id, nonce } }));
const changeInSettings = (id: string, to: unknown, cookie?: string) => onePhone.PUT(ask(`/api/phones/${id}`, { method: 'PUT', cookie, body: { view: to } }), { params: Promise.resolve({ id }) });
const remove = (id: string, cookie?: string) => onePhone.DELETE(ask(`/api/phones/${id}`, { method: 'DELETE', cookie }), { params: Promise.resolve({ id }) });
const setView = (key: string, body: unknown, headers: Record<string, string> = {}) => view.PUT(ask('/api/phone/view', { method: 'PUT', key, headers, body }));
const setPin = (key: string, pin: unknown, headers: Record<string, string> = {}) => kidPin.PUT(ask('/api/phone/kid-pin', { method: 'PUT', key, headers, body: { pin } }));
/** The password typed in a browser, for what only a grown-up at the hub's own settings does. */
const browserSignIn = async () => cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD } })));

const KID = { kind: 'kid', memberId: 'm1' };
const KID_VIEW = { kind: 'kid', memberId: 'm1', everybody: false };
const GROWN_UP = { kind: 'grownUp' };

beforeEach(async () => {
  visitor += 1;
  for (const name of ['auth.json', 'phone-keys.json', 'remote-access.json', 'config.json']) await fs.rm(data(name), { force: true });
  __resetConfigReadCacheForTests();
  await seedDataFile('data/family.json', { members: [
    { id: 'm1', name: 'Dana', color: '#22c55e', emoji: '⚽', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'm2', name: 'Noah', color: '#60a5fa', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  ], migrated: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  await setPassword(PASSWORD);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('the examples the apps are held to (docs/vectors/hello.json, "home")', () => {
  const phone = { id: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64') };

  it('works out the proof for home', () => {
    expect(HOME_PROOF_USE).toBe('home-screens/hello-home/1');
    expect(proofForPhone(phone, NONCE, '192.168.1.20:3000', HOME_PROOF_USE)).toBe('Z9/jnE6EPmgaQI1/q/1Im+9yR8VdAbqfQQFmZe7BYHo=');
    expect(proofForPhone(phone, NONCE, 'kitchen.local:3000', HOME_PROOF_USE)).toBe('wlZBLOG0doKn57MrbGm8NfQvBMwIGijWCihvvzx2u6I=');
    expect(proofForPhone(phone, NONCE, '192.168.1.20', HOME_PROOF_USE)).toBe('Km74pFmQOTJ0mfeE5cd1jTaCrEbrptcDvx7w8QGu1T0=');
    expect(proofForPhone(phone, NONCE, '192.168.1.21:3000', HOME_PROOF_USE)).toBe('fb1sDqfrqj6eU+gXbybdcoBi0d+B3bxSQ0PT5TOhKW8=');
    expect(proofForPhone(phone, 'fXecMmkbwS/JRMZkP76h9mvjk+y+moPy3AH+7CPXgBs=', '192.168.1.20:3000', HOME_PROOF_USE)).toBe('uowscPaJcJe7uTFN3G/4lkNcgNnGXLS/ILWCI+1dctY=');
    expect(proofForPhone({ ...phone, id: 'fedcba9876543210fedcba98' }, NONCE, '192.168.1.20:3000', HOME_PROOF_USE)).toBe('8E98alg7qHnZWsksJI1vcFcF9RQwSDAWuaTInOEgxG8=');
    expect(proofForPhone({ ...phone, sealKey: 'nwgrtYXDb21m2aKSa9KzzuAuhRRG8ClndNuHRXQ/Wak=' }, NONCE, '192.168.1.20:3000', HOME_PROOF_USE)).toBe('RX3C+n5s9OGQ+e3694aYciaQj7DbWk7NNWEzshVX1Hg=');
  });

  it('works out what is kept of a phone that was taken off the list, and what it is answered with', () => {
    expect(GONE_USE).toBe('home-screens/gone-home/1');
    expect(goneKeyOf(phone.sealKey)).toBe('tOTBiYwHV2L4HJVEtssZqixWu3B9czIQFkBMcOVFk4Y=');
    expect(goneAnswer(goneKeyOf(phone.sealKey), phone.id, NONCE, '192.168.1.20:3000')).toBe('Or6zEYrwTPXyLXHEEUC0dKCUvlpoTAij933JC+VRRh8=');
    // Never a proof: made for another use, it is not what either proof is.
    expect(goneAnswer(goneKeyOf(phone.sealKey), phone.id, NONCE, '192.168.1.20:3000')).not.toBe(proofForPhone(phone, NONCE, '192.168.1.20:3000', HOME_PROOF_USE));
  });
});

describe('the proof at home', () => {
  it('is made for home at home and for outside through the remote door, by the door and by nothing the request says', async () => {
    const phone = await join();
    const atHome = await askHello(phone.id);
    expect(atHome.headers.get('cache-control')).toBe('no-store');
    expect(await atHome.json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOME, HOME_PROOF_USE) });
    // The same question through the door, naming the same address, gets the other proof.
    const outside = await askHello(phone.id, { [REMOTE_HEADER]: '1' });
    expect(await outside.json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOME) });
    // Whatever address a request at home names, the proof is still the one for home.
    const named = await askHello(phone.id, { host: 'smith.homescreens.link', 'x-forwarded-host': 'smith.homescreens.link' });
    expect(await named.json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, 'smith.homescreens.link', HOME_PROOF_USE) });
  });

  it('says at home whether the hub has a password and what the household calls it, and neither through the remote door', async () => {
    // With no wall named, the name is the computer's, as beside a new key.
    const computer = hubName({ displays: [] });
    expect(await (await hello.GET(ask('/api/phone/hello'))).json()).toEqual({ app: 1, password: true, name: computer });
    expect(await (await hello.GET(ask('/api/phone/hello', { headers: OUTSIDE }))).json()).toEqual({ app: 1 });
    await clearPassword();
    expect(await (await hello.GET(ask('/api/phone/hello'))).json()).toEqual({ app: 1, password: false, name: computer });
    expect(await (await hello.GET(ask('/api/phone/hello', { headers: OUTSIDE }))).json()).toEqual({ app: 1 });
  });

  it('says the name of the main wall, the same one a new key comes with, and only at home', async () => {
    await seedDataFile('data/config.json', { version: 1, screens: [], settings: { calendar: {} }, displays: [{ id: 'main', name: 'Kitchen' }, { id: 'den', name: 'Den' }] });
    __resetConfigReadCacheForTests();
    const atHome = await (await hello.GET(ask('/api/phone/hello'))).json();
    expect(atHome).toEqual({ app: 1, password: true, name: 'Kitchen' });
    expect((await join()).hubName).toBe(atHome.name);
    // Exactly the parts the contract lists, at each door.
    expect(Object.keys(atHome).sort()).toEqual([...PHONE_HELLO.everywhere, ...PHONE_HELLO.atHomeOnly].sort());
    const outside = await (await hello.GET(ask('/api/phone/hello', { headers: OUTSIDE }))).json();
    expect(Object.keys(outside)).toEqual([...PHONE_HELLO.everywhere]);
    expect(JSON.stringify(outside)).not.toContain('Kitchen');
  });

  it('says whether a display has the name that is asked for, and only at home', async () => {
    const taken = async (name: string, init = {}) => {
      const res = await hello.GET(ask(`/api/phone/hello?display=${encodeURIComponent(name)}`, init));
      return (await res.json() as { displayTaken?: boolean }).displayTaken;
    };
    await seedDataFile('data/config.json', { version: 1, screens: [], settings: { calendar: {} }, displays: [{ id: 'main', name: 'Kitchen' }, { id: 'living-room-tv', name: 'Living room TV' }] });
    __resetConfigReadCacheForTests();
    expect(await taken('living-room-tv')).toBe(true);
    expect(await taken('den')).toBe(false);
    // No name a display can have.
    for (const name of ['', 'all', 'Living room TV', '../x']) expect(await taken(name), name).toBeUndefined();
    expect(await taken('living-room-tv', { headers: OUTSIDE })).toBeUndefined();
    const all = await (await hello.GET(ask('/api/phone/hello?display=den'))).json();
    expect(Object.keys(all).sort()).toEqual([...PHONE_HELLO.everywhere, ...PHONE_HELLO.atHomeOnly, ...PHONE_HELLO.whenAskedAtHome].sort());
    // A home with one display has no list of them.
    await seedDataFile('data/config.json', { version: 1, screens: [], settings: { calendar: {} } });
    __resetConfigReadCacheForTests();
    expect([await taken('main'), await taken('den')]).toEqual([true, false]);
  });

  it('takes nothing but an id and 32 random bytes at home either', async () => {
    const { id } = await join();
    for (const body of [null, {}, { phone: id }, { phone: 7, nonce: NONCE }, { phone: id, nonce: 'AAEC' }]) {
      expect(await said(await hello.POST(ask('/api/phone/hello', { method: 'POST', body }))), JSON.stringify(body)).toEqual([400, 'phone.badRequest']);
    }
  });
});

describe('a key is good at one door', () => {
  it('takes a key made at home only at home', async () => {
    const phone = await join();
    expect((await getMe(phone.key)).status).toBe(200);
    expect(await said(await getMe(phone.key, OUTSIDE))).toEqual([401, 'phone.unknown']);
    expect(await said(await session.POST(ask('/api/phone/session', { method: 'POST', key: phone.key, headers: OUTSIDE })))).toEqual([401, 'phone.unknown']);
    // What the remote door asks before it lets a request anywhere near the hub.
    expect(await checkPhoneKey(`Bearer ${phone.key}`, 'remote:203.0.113.9', 'remote')).toMatchObject({ ok: false });
    expect(await checkPhoneKey(`Bearer ${phone.key}`, '192.168.7.200', 'home')).toMatchObject({ ok: true });
    // Refused outside, it is as good as ever at home.
    expect((await getMe(phone.key)).status).toBe(200);
    expect((await saved<PhonesFile>('phone-keys.json')).phones).toMatchObject([{ id: phone.id, keys: { home: expect.any(String), remote: null } }]);
  });

  it('takes a key made through the remote door only there', async () => {
    const phone = await join('Away iPhone', OUTSIDE);
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
    expect(await said(await session.POST(ask('/api/phone/session', { method: 'POST', key: phone.key })))).toEqual([401, 'phone.unknown']);
    expect((await saved<PhonesFile>('phone-keys.json')).phones).toMatchObject([{ id: phone.id, keys: { home: null, remote: expect.any(String) } }]);
    // The proof is by the phone's seal key, whichever key it holds: at home it is still shown whose hub this is.
    expect(await (await askHello(phone.id)).json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOME, HOME_PROOF_USE) });
  });

  it('takes a key only at the door the file says it is for, and reads an entry with no key for either door as nobody', async () => {
    const phone = await join();
    const file = await saved<PhonesFile>('phone-keys.json');
    const { home } = file.phones[0].keys as { home: string };
    // The same key, written down as one for outside: no good at home any more.
    file.phones[0].keys = { home: null, remote: home };
    await fs.writeFile(data('phone-keys.json'), JSON.stringify(file));
    __resetPhoneKeysForTests();
    expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    // Nothing that says which door: not a phone at all.
    for (const keys of [undefined, {}, { home: null, remote: null }, { home: 7 }]) {
      file.phones[0].keys = keys;
      await fs.writeFile(data('phone-keys.json'), JSON.stringify(file));
      __resetPhoneKeysForTests();
      expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
      expect(await said(await getMe(phone.key, OUTSIDE))).toEqual([401, 'phone.unknown']);
    }
  });

  it('keeps a phone that was written down before a phone could hold two keys, at the door its key was made at', async () => {
    const atHome = await join('Joined at home');
    const outside = await join('Away iPhone', OUTSIDE);
    const veryOld = await join('From before doors', OUTSIDE);
    const file = await saved<PhonesFile>('phone-keys.json');
    // As a hub from before wrote them: one key, the door it was made at, or no door at all.
    const [home, away, old] = file.phones.map((phone) => phone.keys as { home: string | null; remote: string | null });
    const since = Date.now();
    file.phones = file.phones.map(({ keys: _keys, ...rest }) => rest);
    Object.assign(file.phones[0], { secretHash: home.home, door: 'home' });
    Object.assign(file.phones[1], { secretHash: away.remote, door: 'remote', previous: { secretHash: 'a'.repeat(64), sealKey: outside.sealKey, since } });
    Object.assign(file.phones[2], { secretHash: old.remote });
    await fs.writeFile(data('phone-keys.json'), JSON.stringify(file));
    __resetPhoneKeysForTests();

    // The next save writes them in the shape of today, the earlier key with its door.
    expect((await setView(atHome.key, { view: KID })).status).toBe(200);
    const now = await saved<PhonesFile>('phone-keys.json');
    expect(now.phones).toMatchObject([
      { id: atHome.id, view: KID_VIEW, keys: { home: home.home, remote: null } },
      { id: outside.id, keys: { home: null, remote: away.remote }, previous: { secretHash: 'a'.repeat(64), since, door: 'remote' } },
      { id: veryOld.id, keys: { home: null, remote: old.remote } },
    ]);
    // A key for outside is written once more where a release from before looks for it. A key for home never is.
    expect(now.phones.map((phone) => phone.secretHash)).toEqual([undefined, away.remote, old.remote]);
    for (const phone of now.phones) expect(phone).not.toHaveProperty('door');
    __resetPhoneKeysForTests();
    // Each is still signed in, where it was.
    expect(await (await getMe(atHome.key)).json()).toMatchObject({ id: atHome.id, name: 'Joined at home' });
    expect(await said(await getMe(atHome.key, OUTSIDE))).toEqual([401, 'phone.unknown']);
    for (const phone of [outside, veryOld]) {
      expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ id: phone.id });
      expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
    }
    expect((await getMe(veryOld.key, OUTSIDE)).status).toBe(200);
  });

  it('ties the sign-in on the pages to the door and the address it was asked at', async () => {
    const phone = await join();
    const res = await session.POST(ask('/api/phone/session', { method: 'POST', key: phone.key }));
    expect(res.headers.get('set-cookie')).toMatch(/^hs-session=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=86400$/);
    const cookie = cookieOf(res);
    expect((await sessionIn(new Headers({ cookie, host: HOME })))?.kind).toBe('phone');
    expect(await sessionIn(new Headers({ cookie, host: '192.168.1.21:3000' }))).toBeNull();
    // Through the remote door the home name is as if it was not there, under either spelling.
    expect(await sessionIn(new Headers({ cookie, host: HOME }), 'remote')).toBeNull();
    expect(await sessionIn(new Headers({ cookie: cookie.replace('hs-session', '__Host-hs-session'), host: HOME }), 'remote')).toBeNull();
  });

  it('counts wrong keys apart at home and from outside', async () => {
    const phone = await join();
    const guess = `Bearer hsp_${'1'.repeat(24)}_${'1'.repeat(64)}`;
    const atHome = guessKey(ask('/api/phone/me'));
    const outside = guessKey(ask('/api/phone/me', { headers: OUTSIDE }));
    expect(atHome).not.toBe(outside);
    for (let i = 0; i < 10; i += 1) expect(await checkPhoneKey(guess, atHome, 'home')).toEqual({ ok: false, waitMs: 0 });
    expect((await checkPhoneKey(guess, atHome, 'home') as { waitMs: number }).waitMs).toBeGreaterThan(0);
    expect(await said(await getMe(guess.slice(7)))).toEqual([429, 'rate_limited']);
    // The same address from outside has all its tries, and a good key at home is never told to wait.
    expect(await checkPhoneKey(guess, outside, 'remote')).toEqual({ ok: false, waitMs: 0 });
    expect((await getMe(phone.key)).status).toBe(200);
  });
});

describe('the hub\'s own id', () => {
  it('comes with every new key, is made up once, and is in the shape of the account\'s ids', async () => {
    const first = await join('One');
    const second = await join('Two', OUTSIDE);
    expect(first.hub).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.hub).toMatch(HUB_ID);
    expect(second.hub).toBe(first.hub);
    expect((await saved<PhonesFile>('phone-keys.json')).hubId).toBe(first.hub);
    // A new password ends every phone, and it is still the same hub.
    await setPassword(PASSWORD);
    __resetPhoneKeysForTests();
    expect((await join('Three')).hub).toBe(first.hub);
    // A hub that was set up again is another one.
    await fs.rm(data('phone-keys.json'), { force: true });
    __resetPhoneKeysForTests();
    expect((await join('Four')).hub).not.toBe(first.hub);
  });

  it('is never in what a phone or the list of phones is told later', async () => {
    const phone = await join();
    const later = JSON.stringify([await (await getMe(phone.key)).json(), await (await phones.GET(ask('/api/phones', { cookie: await browserSignIn() }))).json()]);
    expect(later).not.toContain(phone.hub);
  });
});

describe('joining at home with the password', () => {
  it('gives a grown-up\'s key and says nothing of a view, for the name and the copy of the app it was asked with', async () => {
    const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await signIn(), body: { name: '  Dana\u0000 iPhone ', platform: 'ios', installId: 'install-0001' } }));
    const made = await res.json() as Made;
    expect(Object.keys(made).sort()).toEqual(['hub', 'hubName', 'id', 'key', 'sealKey']);
    expect(res.headers.get('set-cookie')).toMatch(/^hs-session=;.*Max-Age=0/);
    expect((await saved<PhonesFile>('phone-keys.json')).phones).toMatchObject([{ name: 'Dana iPhone', installId: 'install-0001', keys: { home: expect.any(String), remote: null }, view: GROWN_UP }]);
    expect(await (await getMe(made.key)).json()).toMatchObject({ name: 'Dana iPhone', view: GROWN_UP, kidLock: 'password' });
  });

  it('gives no key without a sign-in once a password is set', async () => {
    expect((await joinOpen('install-0001')).status).toBe(401);
    expect(proxy(ask('/api/phone/keys', { method: 'POST' })).status).toBe(401);
  });
});

describe('a phone that was taken off the list', () => {
  const gone = async (res: Response) => {
    const body = await res.json() as { code?: string; error?: string; gone?: string };
    return [res.status, body.code, body.gone];
  };
  const rightGone = (phone: Made, host = HOME, nonce = NONCE) => goneAnswer(goneKeyOf(phone.sealKey), phone.id, nonce, host);

  it('is shown at home that this hub is the one saying so, and never through the remote door', async () => {
    const phone = await join();
    await remove(phone.id, await browserSignIn());
    expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', rightGone(phone)]);
    // A new question gets a new answer, and it names the address that was asked.
    const other = Buffer.alloc(32, 9).toString('base64');
    expect(await gone(await askHello(phone.id, {}, other))).toEqual([401, 'phone.unknown', rightGone(phone, HOME, other)]);
    expect(await gone(await askHello(phone.id, { host: 'kitchen.local:3000' }))).toEqual([401, 'phone.unknown', rightGone(phone, 'kitchen.local:3000')]);
    const outside = await askHello(phone.id, OUTSIDE);
    expect(await outside.json()).toEqual({ code: 'phone.unknown', error: expect.any(String) });
    // Its key is over, at home as anywhere.
    expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
  });

  it('keeps one thing of it, and neither its seal key nor its key', async () => {
    const phone = await join('Dana iPhone', {}, 'install-0001');
    await remove(phone.id, await browserSignIn());
    const file = await fs.readFile(data('phone-keys.json'), 'utf8');
    expect(file).not.toContain(phone.sealKey);
    expect(file).not.toContain(phone.key.split('_')[2]);
    expect((JSON.parse(file) as PhonesFile).gone).toEqual([{ id: phone.id, goneKey: goneKeyOf(phone.sealKey), since: expect.any(Number), installId: 'install-0001', signIn: null, view: null }]);
    expect((await fs.stat(data('phone-keys.json'))).mode & 0o777).toBe(0o600);
    // And it is there after a restart.
    __resetPhoneKeysForTests();
    expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', rightGone(phone)]);
  });

  it('is shown the same when a new password, no password or "sign everyone out" ended every key', async () => {
    const first = await join('One');
    const second = await join('Two', OUTSIDE);
    await setPassword('another-long-password');
    for (const phone of [first, second]) expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', rightGone(phone)]);
    await setPassword(PASSWORD);
    const third = await join('Three');
    await revokeAllSessions();
    expect(await gone(await askHello(third.id))).toEqual([401, 'phone.unknown', rightGone(third)]);
    const fourth = await join('Four');
    await clearPassword();
    for (const phone of [first, second, third, fourth]) expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', rightGone(phone)]);
  });

  it('is shown the same when the password was changed behind the hub\'s back, as the reset script does', async () => {
    const phone = await join();
    const auth = await saved('auth.json');
    await fs.writeFile(data('auth.json'), JSON.stringify({ ...auth, cookieSecret: 'f'.repeat(64) }));
    clearAuthCache();
    expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
    expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', rightGone(phone)]);
    // The next phone to join clears the old ones out, and what is kept of them stays.
    await join('Next', {});
    expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', rightGone(phone)]);
  });

  it('answers a phone that signed itself out, and one it never knew, with nothing to show', async () => {
    const phone = await join();
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: phone.key }))).status).toBe(200);
    expect(await gone(await askHello(phone.id))).toEqual([401, 'phone.unknown', undefined]);
    expect(await gone(await askHello('f'.repeat(24)))).toEqual([401, 'phone.unknown', undefined]);
    expect((await saved<PhonesFile>('phone-keys.json')).gone).toEqual([]);
  });

  it('lets go of what it kept after a year, and of the oldest when there are too many', async () => {
    const cookie = await browserSignIn();
    const old = await join('Old');
    await remove(old.id, cookie);
    const removedAt = Date.now();
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(removedAt + GONE_PHONE_LIFE_MS - 60_000);
    expect(await gone(await askHello(old.id))).toEqual([401, 'phone.unknown', rightGone(old)]);
    clock.mockReturnValue(removedAt + GONE_PHONE_LIFE_MS + 60_000);
    expect(await gone(await askHello(old.id))).toEqual([401, 'phone.unknown', undefined]);
    clock.mockRestore();

    const first = await join('First');
    await remove(first.id, await browserSignIn());
    const file = await saved<PhonesFile>('phone-keys.json');
    const filler = Array.from({ length: MAX_GONE_PHONES - 1 }, (_, i) => ({ id: i.toString(16).padStart(24, '0'), goneKey: goneKeyOf(Buffer.alloc(32, i % 250).toString('base64')), since: Date.now(), installId: null, view: null }));
    await fs.writeFile(data('phone-keys.json'), JSON.stringify({ ...file, gone: [...file.gone, ...filler] }));
    __resetPhoneKeysForTests();
    expect(await gone(await askHello(first.id))).toEqual([401, 'phone.unknown', rightGone(first)]);
    const last = await join('Last');
    await remove(last.id, await browserSignIn());
    expect((await saved<PhonesFile>('phone-keys.json')).gone).toHaveLength(MAX_GONE_PHONES);
    expect(await gone(await askHello(first.id))).toEqual([401, 'phone.unknown', undefined]);
    expect(await gone(await askHello(last.id))).toEqual([401, 'phone.unknown', rightGone(last)]);
  });

  it('shows a phone that may still hold the keys from before a new sign-in what those keys work out', async () => {
    const { createPhone, removePhone } = await import('@/lib/phone-keys');
    const { currentSignInMark } = await import('@/lib/auth');
    const mark = (await currentSignInMark())!;
    const first = await createPhone({ name: 'iPhone', platform: 'ios', mark, signIn: 'account-sign-in-0001', door: 'remote' });
    await createPhone({ name: 'iPhone', platform: 'ios', mark, signIn: 'account-sign-in-0001', door: 'remote' });
    await removePhone(first.phone.id, { forGood: true });
    expect(await gone(await askHello(first.phone.id))).toEqual([401, 'phone.unknown', goneAnswer(goneKeyOf(first.sealKey), first.phone.id, NONCE, HOME)]);
  });
});

describe('a hub with no password', () => {
  beforeEach(async () => { await clearPassword(); });

  it('gives a key at home with no sign-in, with its view, and none from outside', async () => {
    expect(await (await hello.GET(ask('/api/phone/hello'))).json()).toEqual({ app: 1, password: false, name: hubName({ displays: [] }) });
    const res = await joinOpen('install-0001');
    const made = await res.json() as Made;
    expect(res.status).toBe(200);
    expect(Object.keys(made).sort()).toEqual(['hub', 'hubName', 'id', 'key', 'sealKey', 'view']);
    expect(made.view).toEqual(GROWN_UP);
    expect(made.key).toMatch(new RegExp(`^hsp_${made.id}_[0-9a-f]{64}$`));
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await saved<PhonesFile>('phone-keys.json')).phones).toMatchObject([{ id: made.id, name: 'Kid tablet', platform: 'android', keys: { home: expect.any(String), remote: null }, installId: 'install-0001' }]);
    // The key is what the phone's own routes still ask for, and it proves the hub at home.
    expect(await (await getMe(made.key)).json()).toMatchObject({ id: made.id, view: GROWN_UP, kidLock: 'none', push: { on: false, can: false } });
    expect(await said(await me.GET(ask('/api/phone/me')))).toEqual([401, 'phone.unknown']);
    expect(await (await askHello(made.id)).json()).toEqual({ app: 1, proof: proofForPhone(made, NONCE, HOME, HOME_PROOF_USE) });
    // Through the remote door nothing changes: no password, no key, and the key from home is nobody's.
    expect(await said(await joinOpen('install-0002', OUTSIDE))).toEqual([409, 'phone.noPassword']);
    expect(await said(await getMe(made.key, OUTSIDE))).toEqual([401, 'phone.unknown']);
    expect((await saved<PhonesFile>('phone-keys.json')).phones).toHaveLength(1);
  });

  it('still has nothing to type a password into', async () => {
    expect(await said(await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD } })))).toEqual([409, 'phone.noPassword']);
  });

  it('gives the phone a sign-in for the pages, which holds a grown-up\'s phone back from nothing', async () => {
    const made = await (await joinOpen()).json() as Made;
    const res = await session.POST(ask('/api/phone/session', { method: 'POST', key: made.key }));
    expect(res.status).toBe(200);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/^hs-session=.+/);
    // Everything is open to everybody at home there, with that cookie as without it.
    expect(await sessionIn(new Headers({ cookie, host: HOME }))).toBeNull();
    for (const page of ['/remote', '/chores', '/editor']) expect(proxy(ask(page, { cookie })).headers.get('x-middleware-next'), page).toBe('1');
    expect((await config.GET(ask('/api/config', { cookie }))).status).toBe(200);
    expect(await hasEditorSession(ask('/api/config', { cookie }))).toBe(true);
  });

  describe('and its PIN for kid view', () => {
    it('puts no phone in kid view before there is a PIN', async () => {
      const made = await (await joinOpen()).json() as Made;
      expect(await kidLock()).toBe('none');
      const res = await setView(made.key, { view: KID });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Set a PIN for kid view first.', code: 'phone.badRequest' });
      expect(await (await getMe(made.key)).json()).toMatchObject({ view: GROWN_UP, kidLock: 'none' });
    });

    it('takes a PIN of 4 to 8 numbers from a grown-up\'s phone at home, keeps a hash of it, and says how one looks', async () => {
      const made = await (await joinOpen()).json() as Made;
      for (const pin of ['123', '123456789', '12a4', ' 1234', '', 1234, null, undefined, ['1234']]) {
        const res = await setPin(made.key, pin);
        expect([res.status, await res.json()], JSON.stringify(pin)).toEqual([400, { error: 'A PIN is 4 to 8 numbers.', code: 'phone.badRequest', params: { min: 4, max: 8 } }]);
      }
      expect(await kidLock()).toBe('none');
      const res = await setPin(made.key, '73519264');
      expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
      expect(await (await getMe(made.key)).json()).toMatchObject({ kidLock: 'pin' });
      const file = await fs.readFile(data('auth.json'), 'utf8');
      expect(file).not.toContain('73519264');
      expect(JSON.parse(file).kidPin).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{128}$/), salt: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect((await fs.stat(data('auth.json'))).mode & 0o777).toBe(0o600);
      // Changing it is setting it again.
      expect((await setPin(made.key, '2468')).status).toBe(200);
      expect((await setView(made.key, { view: KID })).status).toBe(200);
      expect(await said(await setView(made.key, { view: GROWN_UP, password: '73519264' }))).toEqual([401, 'invalid_password']);
      expect((await setView(made.key, { view: GROWN_UP, password: '2468' })).status).toBe(200);
    });

    it('takes none from a phone in kid view, and none without a key', async () => {
      const made = await (await joinOpen()).json() as Made;
      await setPin(made.key, '1234');
      await setView(made.key, { view: KID });
      expect(await said(await setPin(made.key, '9999'))).toEqual([403, 'phone.kidView']);
      expect(await said(await kidPin.PUT(ask('/api/phone/kid-pin', { method: 'PUT', body: { pin: '9999' } })))).toEqual([401, 'phone.unknown']);
      // The PIN is the one from before.
      expect((await setView(made.key, { view: GROWN_UP, password: '1234' })).status).toBe(200);
    });

    it('lets a phone out of kid view with the PIN, sent where the password goes, and counts wrong ones', async () => {
      const made = await (await joinOpen()).json() as Made;
      await setPin(made.key, '1234');
      const into = await setView(made.key, { view: KID });
      expect([into.status, await into.json()]).toEqual([200, { view: KID_VIEW }]);
      expect(await (await getMe(made.key)).json()).toMatchObject({ view: KID_VIEW, kidLock: 'pin', people: [{ id: 'm1' }] });
      // No way out without it, and to another child neither.
      expect(await said(await setView(made.key, { view: GROWN_UP }))).toEqual([403, 'phone.kidView']);
      expect(await said(await setView(made.key, { view: { kind: 'kid', memberId: 'm2' } }))).toEqual([403, 'phone.kidView']);
      expect(await said(await setView(made.key, { view: GROWN_UP, password: '' }))).toEqual([400, 'password_required']);
      expect(await said(await setView(made.key, { view: GROWN_UP, password: 1234 }))).toEqual([400, 'password_required']);
      expect(await said(await setView(made.key, { view: GROWN_UP, password: '0000' }))).toEqual([401, 'invalid_password']);
      // The key is still good after a wrong PIN.
      expect((await getMe(made.key)).status).toBe(200);
      const out = await setView(made.key, { view: GROWN_UP, password: '1234' });
      expect([out.status, await out.json()]).toEqual([200, { view: GROWN_UP }]);
      expect(out.headers.get('set-cookie')).toBeNull();

      await setView(made.key, { view: KID });
      for (let i = 0; i < 10; i += 1) expect(await said(await setView(made.key, { view: GROWN_UP, password: String(1000 + i) })), String(i)).toEqual([401, 'invalid_password']);
      const waiting = await setView(made.key, { view: GROWN_UP, password: '1234' });
      expect(waiting.status).toBe(429);
      expect(Number(waiting.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(await waiting.json()).toMatchObject({ code: 'rate_limited', retryAfterSeconds: expect.any(Number) });
      expect(await (await getMe(made.key)).json()).toMatchObject({ view: KID_VIEW });
    });

    it('names the PIN, and no password, in what a phone in kid view is told there, in the household\'s language', async () => {
      const made = await (await joinOpen()).json() as Made;
      await setPin(made.key, '1234');
      await setView(made.key, { view: KID });
      const answers = async () => {
        const cookie = cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key: made.key })));
        return [
          await (await setView(made.key, { view: GROWN_UP })).json(),
          await (await setPin(made.key, '9999')).json(),
          await (await me.GET(ask('/api/phone/me', { key: made.key, method: 'GET' }))).json().then(() => null),
          await (await setView(made.key, { view: GROWN_UP, password: '0000' })).json(),
          await proxy(ask('/api/config', { cookie })).json(),
          await (await config.GET(ask('/api/config', { cookie }))).json(),
        ];
      };
      const kidView = { error: 'This phone is in kid view. A grown-up can switch it back with the PIN for kid view.', code: 'phone.kidView' };
      const beyond = { error: 'This phone is in kid view. Switch it back with the PIN for kid view to do this.', code: 'phone.kidView' };
      expect(await answers()).toEqual([kidView, kidView, null, { error: 'That PIN isn\'t right.', code: 'invalid_password' }, beyond, beyond]);
      await seedDataFile('data/config.json', { version: 1, screens: [], settings: { locale: 'de-DE', calendar: {} } });
      __resetConfigReadCacheForTests();
      const german = await answers();
      expect(german[0]).toEqual({ error: 'Dieses Handy ist in der Kinderansicht. Ein Erwachsener kann es mit der PIN für die Kinderansicht zurückstellen.', code: 'phone.kidView' });
      expect(german[3]).toEqual({ error: 'Diese PIN stimmt nicht.', code: 'invalid_password' });
    });

    it('holds a phone in kid view to the kids\' page, on a hub where nobody else needs a sign-in', async () => {
      const made = await (await joinOpen()).json() as Made;
      await setPin(made.key, '1234');
      await setView(made.key, { view: KID });
      const cookie = cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key: made.key })));
      expect((await sessionIn(new Headers({ cookie, host: HOME })))?.kind).toBe('kid');
      expect(proxy(ask('/chores', { cookie })).headers.get('x-middleware-next')).toBe('1');
      for (const page of ['/remote', '/editor', '/login']) expect(new URL(proxy(ask(page, { cookie })).headers.get('location')!).pathname, page).toBe('/chores');
      const refused = proxy(ask('/api/config', { cookie }));
      expect([refused.status, await refused.json()]).toEqual([403, expect.objectContaining({ code: 'phone.kidView' })]);
      expect(proxy(ask('/api/chores', { cookie })).headers.get('x-middleware-next')).toBe('1');
      // A route's own guard says the same, and a phone in kid view is never the grown-up at the editor.
      expect(await said(await config.GET(ask('/api/config', { cookie })))).toEqual([403, 'phone.kidView']);
      expect(await hasEditorSession(ask('/api/chores', { cookie }))).toBe(false);
      // Out of kid view, the sign-in from before is over and the pages are open again.
      await setView(made.key, { view: GROWN_UP, password: '1234' });
      expect(await sessionIn(new Headers({ cookie, host: HOME }))).toBeNull();
      expect(proxy(ask('/remote', { cookie })).headers.get('x-middleware-next')).toBe('1');
    });

    it('brings a copy of the app that was in kid view back in kid view', async () => {
      const made = await (await joinOpen('install-kid-01')).json() as Made;
      await setPin(made.key, '1234');
      await setView(made.key, { view: KID });
      // Asking again while it is still on the list takes its place, in the same view.
      const again = await (await joinOpen('install-kid-01')).json() as Made;
      expect(again.view).toEqual(KID_VIEW);
      expect(again.id).not.toBe(made.id);
      expect(await said(await getMe(made.key))).toEqual([401, 'phone.unknown']);
      // Taken off the list, it comes back the same way.
      await remove(again.id);
      const back = await (await joinOpen('install-kid-01')).json() as Made;
      expect(back.view).toEqual(KID_VIEW);
      expect(await (await getMe(back.key)).json()).toMatchObject({ view: KID_VIEW, kidLock: 'pin' });
      // Signing itself out is no way out either: nothing is kept to show the phone, only which view its copy of the app was in.
      expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: back.key }))).status).toBe(200);
      expect((await saved<PhonesFile>('phone-keys.json')).gone.filter((gone) => gone.id === back.id)).toEqual([{ id: back.id, goneKey: null, since: expect.any(Number), installId: 'install-kid-01', signIn: null, view: KID_VIEW }]);
      expect(await (await askHello(back.id)).json()).toEqual({ code: 'phone.unknown', error: expect.any(String) });
      __resetPhoneKeysForTests();
      const again2 = await (await joinOpen('install-kid-01')).json() as Made;
      expect(again2.view).toEqual(KID_VIEW);
      Object.assign(back, again2);
      // Another copy of the app, or one that says no name, is a grown-up's: it is a speed bump.
      expect((await (await joinOpen('install-other')).json() as Made).view).toEqual(GROWN_UP);
      expect((await (await joinOpen()).json() as Made).view).toEqual(GROWN_UP);
      // Let out with the PIN, it is a grown-up's from then on, whatever was kept of it before.
      expect((await setView(back.key, { view: GROWN_UP, password: '1234' })).status).toBe(200);
      await remove(back.id);
      expect((await (await joinOpen('install-kid-01')).json() as Made).view).toEqual(GROWN_UP);
    });

    it('keeps nothing of a grown-up\'s phone that signs itself out, nor of one that never said which copy of the app it is', async () => {
      const grownUp = await (await joinOpen('install-parent')).json() as Made;
      await setPin(grownUp.key, '1234');
      const unnamed = await (await joinOpen()).json() as Made;
      await setView(unnamed.key, { view: KID });
      for (const phone of [grownUp, unnamed]) expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: phone.key }))).status).toBe(200);
      expect((await saved<PhonesFile>('phone-keys.json')).gone).toEqual([]);
      expect((await (await joinOpen('install-parent')).json() as Made).view).toEqual(GROWN_UP);
    });

    it('is not put in kid view from Settings either while there is nothing to leave it by', async () => {
      const made = await (await joinOpen()).json() as Made;
      const refused = await changeInSettings(made.id, KID);
      expect([refused.status, await refused.json()]).toEqual([400, { error: 'Set a PIN for kid view first.', code: 'phone.badRequest' }]);
      expect(await (await getMe(made.key)).json()).toMatchObject({ view: GROWN_UP });
      expect(await said(await changeInSettings('f'.repeat(24), KID))).toEqual([404, 'phone.notFound']);
      // With a PIN it goes in, and Settings may take it out again or hand it to another child.
      await setPin(made.key, '1234');
      const into = await changeInSettings(made.id, KID);
      expect([into.status, await into.json()]).toEqual([200, { view: KID_VIEW }]);
      expect((await changeInSettings(made.id, { kind: 'kid', memberId: 'm2' })).status).toBe(200);
      expect((await changeInSettings(made.id, GROWN_UP)).status).toBe(200);
    });

    it('never undoes a password that is being set at the same moment, and gives two phones joining at once the one sign-in', async () => {
      const [first, second] = await Promise.all([joinOpen('install-0001'), joinOpen('install-0002')]);
      const both = [await first.json() as Made, await second.json() as Made];
      for (const phone of both) expect((await getMe(phone.key)).status).toBe(200);
      for (let round = 0; round < 3; round += 1) {
        await clearPassword();
        clearAuthCache();
        const made = await (await joinOpen()).json() as Made;
        // The PIN, a first join's secret and the password all on their way to the file together.
        await fs.writeFile(data('auth.json'), JSON.stringify({ ...(await saved('auth.json')), openSecret: undefined }));
        clearAuthCache();
        await Promise.all([setPassword(PASSWORD), setPin(made.key, '1234').catch(() => null), joinOpen('install-0003').catch(() => null)]);
        const auth = await saved('auth.json');
        expect([typeof auth.passwordHash, auth.kidPin, auth.openSecret], String(round)).toEqual(['string', undefined, undefined]);
        expect(await kidLock()).toBe('password');
        expect((await joinOpen()).status).toBe(401);
      }
    });

    it('ends every key and forgets the PIN when a password is set, and leaves a child\'s phone in kid view when it is taken away again', async () => {
      const grownUp = await (await joinOpen('install-parent')).json() as Made;
      const kid = await (await joinOpen('install-kid-01')).json() as Made;
      await setPin(grownUp.key, '1234');
      await setView(kid.key, { view: KID });

      await setPassword(PASSWORD);
      for (const phone of [grownUp, kid]) {
        expect(await said(await getMe(phone.key))).toEqual([401, 'phone.unknown']);
        const told = await (await askHello(phone.id)).json() as { code: string; gone: string };
        expect([told.code, told.gone]).toEqual(['phone.unknown', goneAnswer(goneKeyOf(phone.sealKey), phone.id, NONCE, HOME)]);
      }
      const auth = await saved('auth.json');
      expect([auth.kidPin, auth.openSecret]).toEqual([undefined, undefined]);
      expect(await kidLock()).toBe('password');
      expect(await (await hello.GET(ask('/api/phone/hello'))).json()).toEqual({ app: 1, password: true, name: hubName({ displays: [] }) });
      // No key without the password now, and the password is what kid view is left with.
      expect((await joinOpen('install-kid-01')).status).toBe(401);
      const typed = await join('Parent', {}, 'install-parent');
      expect(await (await getMe(typed.key)).json()).toMatchObject({ view: GROWN_UP, kidLock: 'password' });
      expect(await said(await setPin(typed.key, '1234'))).toEqual([409, 'password_set']);

      await clearPassword();
      expect(await said(await getMe(typed.key))).toEqual([401, 'phone.unknown']);
      expect(await kidLock()).toBe('none');
      // The child's phone joins again in kid view, with nothing to leave it by until a grown-up's phone sets a PIN.
      const back = await (await joinOpen('install-kid-01')).json() as Made;
      expect(back.view).toEqual(KID_VIEW);
      expect(await (await getMe(back.key)).json()).toMatchObject({ view: KID_VIEW, kidLock: 'none' });
      expect(await said(await setView(back.key, { view: GROWN_UP, password: '1234' }))).toEqual([401, 'invalid_password']);
      expect(await said(await setPin(back.key, '1234'))).toEqual([403, 'phone.kidView']);
      const parent = await (await joinOpen('install-parent')).json() as Made;
      expect(parent.view).toEqual(GROWN_UP);
      expect((await setPin(parent.key, '4321')).status).toBe(200);
      expect((await setView(back.key, { view: GROWN_UP, password: '4321' })).status).toBe(200);
    });

    it('keeps its phones and its PIN when "no password" is asked for again', async () => {
      const made = await (await joinOpen()).json() as Made;
      await setPin(made.key, '1234');
      await clearPassword();
      expect(await (await getMe(made.key)).json()).toMatchObject({ kidLock: 'pin' });
    });

    it('ends every key when everyone is signed out', async () => {
      const made = await (await joinOpen()).json() as Made;
      await revokeAllSessions();
      expect(await said(await getMe(made.key))).toEqual([401, 'phone.unknown']);
      expect(await (await askHello(made.id)).json()).toMatchObject({ code: 'phone.unknown', gone: goneAnswer(goneKeyOf(made.sealKey), made.id, NONCE, HOME) });
      expect((await joinOpen()).status).toBe(200);
    });
  });
});

describe('the PIN on a hub that has a password', () => {
  it('is not taken: the password is the lock there', async () => {
    const phone = await join();
    const res = await setPin(phone.key, '1234');
    expect([res.status, await res.json()]).toEqual([409, { error: 'This Home Screens has a password. Kid view is left with the password.', code: 'password_set' }]);
    expect((await saved('auth.json')).kidPin).toBeUndefined();
    // Kid view is left with the password, as ever, and a PIN is no password.
    await setView(phone.key, { view: KID });
    // And what the phone is told there names the password, as it always did.
    expect(await (await setView(phone.key, { view: GROWN_UP })).json()).toEqual({ error: 'This phone is in kid view. A grown-up can switch it back with the password.', code: 'phone.kidView' });
    const wrong = await setView(phone.key, { view: GROWN_UP, password: '1234' });
    expect([wrong.status, await wrong.json()]).toEqual([401, { error: 'Invalid password', code: 'invalid_password' }]);
    const cookie = cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key: phone.key })));
    expect(await proxy(ask('/api/config', { cookie })).json()).toEqual({ error: 'This phone is in kid view. Switch it back with the password to do this.', code: 'phone.kidView' });
    expect(await said(await setView(phone.key, { view: GROWN_UP, password: '1234' }))).toEqual([401, 'invalid_password']);
    expect((await setView(phone.key, { view: GROWN_UP, password: PASSWORD })).status).toBe(200);
  });

  it('is never set through the remote door', async () => {
    const phone = await join('Away iPhone', OUTSIDE);
    const res = await setPin(phone.key, '1234', OUTSIDE);
    expect([res.status, await res.json()]).toEqual([400, { error: 'The PIN can only be set at home, on your home Wi-Fi.', code: 'phone.badRequest' }]);
  });
});

/**
 * Which door a request came in at is decided by the hub's own stamp and by
 * nothing the request says. Here the real stamp is on a real server, in front
 * of the real routes, as it is in front of Next on a hub.
 */
describe('the door, from the stamp to the route', () => {
  const SECRET = 'the-door-s-own-secret';
  let server: http.Server;
  let port: number;
  let reached: string[];

  beforeAll(async () => {
    installClientIpStamping();
    server = http.createServer(async (req, res) => {
      reached.push(`${req.method} ${req.url}`);
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
      const request = new NextRequest(`http://${req.headers.host}${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
      const route = req.url === '/api/phone/me' ? me.GET : req.method === 'GET' ? hello.GET : hello.POST;
      const answer = await route(request);
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(await answer.text());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => { reached = []; setDoorSecret(SECRET); });
  afterEach(() => setDoorSecret(null));

  /** A request as a caller really sends it, with whatever headers it likes. */
  function send(method: string, url: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; closed: boolean }> {
    return new Promise((resolve, reject) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { host: HOME, ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}), ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>, closed: res.headers.connection === 'close' }));
      });
      req.on('error', reject);
      req.end(text);
    });
  }
  /** What only the hub's own remote door sends: its secret, from the hub itself, with the visitor the tunnel named. */
  const THROUGH_THE_DOOR = { [DOOR_SECRET_HEADER]: SECRET, 'x-forwarded-for': '203.0.113.9', host: 'smith.homescreens.link' };
  const question = (id: string) => ({ phone: id, nonce: NONCE });

  it('gives the proof for home to a request at home, whatever marks of the hub\'s own it wrote on itself', async () => {
    const phone = await join();
    const home = proofForPhone(phone, NONCE, HOME, HOME_PROOF_USE);
    expect(await send('POST', '/api/phone/hello', {}, question(phone.id))).toMatchObject({ status: 200, body: { app: 1, proof: home } });
    expect(await send('POST', '/api/phone/hello', { [REMOTE_HEADER]: '1', 'x-hs-client-ip': '203.0.113.9', 'x-hs-via-trusted-proxy': '1' }, question(phone.id))).toMatchObject({ status: 200, body: { proof: home } });
    expect((await send('GET', '/api/phone/hello', { [REMOTE_HEADER]: '1' })).body).toEqual({ app: 1, password: true, name: hubName({ displays: [] }) });
    // The key made at home is good there, with the mark made up as without.
    expect((await send('GET', '/api/phone/me', { authorization: `Bearer ${phone.key}`, [REMOTE_HEADER]: '1' })).status).toBe(200);
  });

  it('gives the proof for outside only to what the door itself passed on, and takes only the keys made there', async () => {
    const atHome = await join();
    const outside = await join('Away iPhone', OUTSIDE);
    const asked = await send('POST', '/api/phone/hello', THROUGH_THE_DOOR, question(outside.id));
    expect(asked).toMatchObject({ status: 200, body: { app: 1, proof: proofForPhone(outside, NONCE, 'smith.homescreens.link') } });
    expect((await send('GET', '/api/phone/hello', THROUGH_THE_DOOR)).body).toEqual({ app: 1 });
    expect((await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, authorization: `Bearer ${outside.key}` })).status).toBe(200);
    expect(await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, authorization: `Bearer ${atHome.key}` })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    // And at home the key from outside is nobody's.
    expect(await send('GET', '/api/phone/me', { authorization: `Bearer ${outside.key}` })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    // A phone that was taken off is shown so at home, and never through the door.
    await remove(atHome.id, await browserSignIn());
    expect((await send('POST', '/api/phone/hello', {}, question(atHome.id))).body).toMatchObject({ code: 'phone.unknown', gone: goneAnswer(goneKeyOf(atHome.sealKey), atHome.id, NONCE, HOME) });
    expect((await send('POST', '/api/phone/hello', THROUGH_THE_DOOR, question(atHome.id))).body).toEqual({ code: 'phone.unknown', error: expect.any(String) });
  });

  it.each([
    ['a made-up secret', { [DOOR_SECRET_HEADER]: 'x' }, SECRET],
    ['an empty one', { [DOOR_SECRET_HEADER]: '' }, SECRET],
    ['the secret of a door that has closed', { [DOOR_SECRET_HEADER]: SECRET }, null],
    ['a made-up secret while no door is open', { [DOOR_SECRET_HEADER]: 'x' }, null],
  ])('answers %s at the stamp, with no proof of either kind and no route asked', async (_name, headers, open) => {
    const atHome = await join();
    const outside = await join('Away iPhone', OUTSIDE);
    setDoorSecret(open);
    reached = [];
    const made = { ...headers, host: 'smith.homescreens.link', [REMOTE_HEADER]: '0' };
    for (const phone of [atHome, outside]) {
      const answer = await send('POST', '/api/phone/hello', made, question(phone.id));
      expect(answer).toEqual({ status: 400, body: { error: 'Home Screens could not take that request.' }, closed: true });
      expect((await send('GET', '/api/phone/me', { ...made, authorization: `Bearer ${phone.key}` })).status).toBe(400);
    }
    expect((await send('GET', '/api/phone/hello', made)).status).toBe(400);
    expect(reached).toEqual([]);
    // The tries it made cost nobody theirs: both keys are as good as before at their own doors.
    setDoorSecret(SECRET);
    expect((await send('GET', '/api/phone/me', { authorization: `Bearer ${atHome.key}` })).status).toBe(200);
    expect((await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, authorization: `Bearer ${outside.key}` })).status).toBe(200);
  });
});

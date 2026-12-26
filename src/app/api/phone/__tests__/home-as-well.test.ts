/**
 * A phone that came through the account and talks straight to the hub while
 * it is at home: a key for each door on one phone, how each is asked for and
 * ended, and a phone that joined at home and then comes through the account.
 * Through the real routes, the real files and the hub's own stamp, with a
 * made-up account service. The app's side is `docs/CONTRACT.md` in
 * home-screens-app, "An account, and home as well".
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import * as login from '@/app/api/auth/login/route';
import * as revoke from '@/app/api/auth/revoke-sessions/route';
import * as onePhone from '@/app/api/phones/[id]/route';
import * as hello from '../hello/route';
import * as homeRoute from '../home/route';
import * as keys from '../keys/route';
import * as me from '../me/route';
import * as push from '../push/route';
import * as session from '../session/route';
import * as signInRoute from '../sign-in/route';
import * as today from '../today/route';
import * as view from '../view/route';
import { clearAuthCache, clearPassword, sessionIn, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';
import { guessKey } from '@/lib/guess-key';
import { __resetPassTriesForTests } from '@/lib/pass-tries';
import { checkPhoneKey } from '@/lib/phone-auth';
import { phoneContract } from '@/lib/phone-contract';
import { __resetPhoneKeysForTests } from '@/lib/phone-keys-file';
import { HOME_PROOF_USE, PROOF_USE, goneAnswer, goneKeyOf, proofForPhone } from '@/lib/phone-proof';
import { decideAtDoor } from '@/lib/remote-door-policy';
import { DOOR_SECRET_HEADER, REMOTE_HEADER, setDoorSecret } from '@/lib/remote-request';
import { installClientIpStamping } from '@/lib/server-ip-patch';
import { seedDataFile } from '@/test-utils';

/** What the hub says its home addresses are. Each test sets it. */
let knownAtHome: string[] = [];
vi.mock('@/lib/hub-address', async (original) => ({ ...await original<typeof import('@/lib/hub-address')>(), homeAddresses: () => [...knownAtHome] }));

const PASSWORD = 'a-long-password-for-tests';
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const NONCE = Buffer.from([...Array(32).keys()]).toString('base64');
const HOME = '192.168.1.20:3000';
const AWAY = 'smith.homescreens.link';
const ADDRESSES = ['http://192.168.1.20:3000', 'http://kitchen.local:3000'];
const DANA = 'sign-in-of-dana-1';
const SAM = 'sign-in-of-sam-1';
const data = (name: string) => path.join(process.cwd(), 'data', name);
interface SavedPhone { id: string; name: string; signIn: string | null; view: unknown; sealKey: string; viewChanges: number; keys: { home: string | null; remote: string | null }; previous: { door: string } | null }
const saved = async () => JSON.parse(await fs.readFile(data('phone-keys.json'), 'utf8')) as { phones: SavedPhone[]; gone: unknown[]; turnedAway: string[] };

const OUTSIDE = { [REMOTE_HEADER]: '1', host: AWAY };
const AT_HOME: Record<string, string> = {};

/* ─── The made-up account service ─────────────── */

let passes: Map<string, string>;
let asked: number;
/** Runs while a pass is being checked: after the service has said yes, before the hub hears it. */
let meanwhile: (() => Promise<unknown>) | null;
let made = 0;

function passFor(signIn: string): string {
  const pass = `hst_${String(made += 1).padStart(40, 'p')}`;
  passes.set(pass, signIn);
  return pass;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
async function service(_input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body)) as { pass: string };
  asked += 1;
  const signIn = passes.get(body.pass);
  passes.delete(body.pass);
  const during = meanwhile;
  meanwhile = null;
  await during?.();
  return signIn ? json(200, { signIn, ageMs: 0 }) : json(404, { error: { code: 'pass.notGood', message: 'no' } });
}

/* ─── The app ─────────────────────────────────── */

let visitor = 0;
/** A request as the hub's own port gets it, at home unless `headers` say it came through the remote door. */
function ask(url: string, init: { method?: string; key?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}): NextRequest {
  return new NextRequest(`http://${HOME}${url}`, {
    method: init.method ?? 'GET',
    headers: {
      host: HOME,
      [CLIENT_IP_HEADER]: `192.168.9.${visitor}`,
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const said = async (res: Response) => [res.status, (await res.json() as { code?: string }).code];
const UNKNOWN = [401, 'phone.unknown'];
const ONLY_FROM_OUTSIDE = [403, 'phone.onlyFromOutside'];
const KID_VIEW_REFUSAL = [403, 'phone.kidView'];

interface Made { id: string; key: string; sealKey: string; hubName: string; hub: string; view?: unknown }

/** Joins with the password, at the door `headers` say. */
async function join(headers: Record<string, string> = AT_HOME, name = 'Dana iPhone'): Promise<Made> {
  const typed = await login.POST(ask('/api/auth/login', { method: 'POST', headers: { 'user-agent': 'HomeScreensApp/1 (test)', ...headers }, body: { password: PASSWORD, rememberMe: false } }));
  expect(typed.status).toBe(200);
  const res = await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: cookieOf(typed), headers, body: { name, platform: 'ios' } }));
  expect(res.status).toBe(200);
  return await res.json() as Made;
}
/** Comes through the account, through the remote door unless `headers` say otherwise. */
const sendPass = (pass: unknown, { key, name, headers = OUTSIDE }: { key?: string; name?: string | null; headers?: Record<string, string> } = {}) =>
  signInRoute.POST(ask('/api/phone/sign-in', { method: 'POST', key, headers, body: { pass, platform: 'ios', ...(name === null ? {} : { name: name ?? 'Dana iPhone' }) } }));
async function comeIn(signIn: string, over: Parameters<typeof sendPass>[1] = {}): Promise<Made> {
  const res = await sendPass(passFor(signIn), over);
  expect(res.status).toBe(200);
  return await res.json() as Made;
}

const getMe = (key: string, headers: Record<string, string> = AT_HOME) => me.GET(ask('/api/phone/me', { key, headers }));
const askForHome = (key?: string, headers: Record<string, string> = OUTSIDE) => homeRoute.POST(ask('/api/phone/home', { method: 'POST', key, headers }));
const turnHomeOff = (key?: string, headers: Record<string, string> = OUTSIDE) => homeRoute.DELETE(ask('/api/phone/home', { method: 'DELETE', key, headers }));
const setView = (key: string, body: unknown, headers: Record<string, string> = AT_HOME) => view.PUT(ask('/api/phone/view', { method: 'PUT', key, headers, body }));
const askHello = (id: string, headers: Record<string, string> = AT_HOME) => hello.POST(ask('/api/phone/hello', { method: 'POST', headers, body: { phone: id, nonce: NONCE } }));
const pages = async (key: string, headers: Record<string, string> = AT_HOME) => {
  const res = await session.POST(ask('/api/phone/session', { method: 'POST', key, headers }));
  expect(res.status).toBe(200);
  return cookieOf(res);
};
/** What a sign-in on the pages is worth now, at the door and the address it was asked at. */
const pagesAtHome = async (cookie: string) => (await sessionIn(new Headers({ cookie, host: HOME }), 'home'))?.kind ?? null;
const pagesOutside = async (cookie: string) => (await sessionIn(new Headers({ cookie, host: AWAY }), 'remote'))?.kind ?? null;
const browserSignIn = async () => cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD } })));

/** A phone from the account with home turned on: its key for outside and its key for home. */
async function withBothKeys(signIn: string | null = DANA): Promise<Made & { homeKey: string }> {
  const phone = signIn === null ? await join(OUTSIDE) : await comeIn(signIn);
  const res = await askForHome(phone.key);
  expect(res.status).toBe(200);
  const { homeKey } = await res.json() as { homeKey: string };
  return { ...phone, homeKey };
}

const KID = { kind: 'kid', memberId: 'm1' };
const KID_VIEW = { kind: 'kid', memberId: 'm1', everybody: false };
const GROWN_UP = { kind: 'grownUp' };

beforeEach(async () => {
  visitor += 1;
  passes = new Map();
  asked = 0;
  meanwhile = null;
  knownAtHome = [...ADDRESSES];
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', 'https://service.example');
  vi.stubGlobal('fetch', vi.fn(service));
  for (const name of ['auth.json', 'phone-keys.json', 'remote-access.json', 'config.json']) await fs.rm(data(name), { recursive: true, force: true });
  __resetConfigReadCacheForTests();
  await seedDataFile('data/family.json', { members: [
    { id: 'm1', name: 'Dana', color: '#22c55e', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'm2', name: 'Noah', color: '#60a5fa', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  ], migrated: true });
  await seedDataFile('data/remote-access.json', { linking: null, linked: { hubKey: HUB_KEY, label: 'Home', linkedAt: 1 }, ended: null, access: null });
  __resetPhoneKeysForTests();
  __resetPassTriesForTests();
  clearAuthCache();
  await setPassword(PASSWORD);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('POST /api/phone/home', () => {
  it('gives the same phone a key for home: the same id and seal key, good at home and nowhere else', async () => {
    const phone = await comeIn(DANA);
    const res = await askForHome(phone.key);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const answer = await res.json() as { home: string[]; homeKey: string };
    expect(Object.keys(answer).sort()).toEqual(['home', 'homeKey']);
    expect(answer.home).toEqual(ADDRESSES);
    expect(answer.homeKey).toMatch(new RegExp(`^hsp_${phone.id}_[0-9a-f]{64}$`));
    expect(answer.homeKey).not.toBe(phone.key);

    // One phone: one entry, with a key for each door.
    const file = await saved();
    expect(file.phones).toHaveLength(1);
    expect(file.phones[0]).toMatchObject({ id: phone.id, sealKey: phone.sealKey, signIn: DANA, view: GROWN_UP, keys: { home: expect.any(String), remote: expect.any(String) }, previous: null });
    expect(file.phones[0].keys.home).not.toBe(file.phones[0].keys.remote);
    expect(JSON.stringify(file)).not.toContain(answer.homeKey.slice(-64));

    // Each key at its own door, and the same phone behind both.
    expect(await (await getMe(answer.homeKey)).json()).toMatchObject({ id: phone.id, name: 'Dana iPhone', view: GROWN_UP });
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ id: phone.id, name: 'Dana iPhone', view: GROWN_UP });
    expect(await said(await getMe(answer.homeKey, OUTSIDE))).toEqual(UNKNOWN);
    expect(await said(await getMe(phone.key))).toEqual(UNKNOWN);
    // The proof at home is made with the one seal key the phone holds.
    expect(await (await askHello(phone.id)).json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOME, HOME_PROOF_USE) });
    expect(await (await askHello(phone.id, OUTSIDE)).json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, AWAY, PROOF_USE) });
  });

  it('works for a phone that joined through the door with the password too', async () => {
    const phone = await withBothKeys(null);
    expect((await getMe(phone.homeKey)).status).toBe(200);
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
  });

  it('ends the key for home from before, and the pages asked for with it, when asked again', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    const outside = await pages(phone.key, OUTSIDE);
    expect([await pagesAtHome(atHome), await pagesOutside(outside)]).toEqual(['phone', 'phone']);

    const again = await (await askForHome(phone.key)).json() as { homeKey: string };
    expect(again.homeKey).not.toBe(phone.homeKey);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect((await getMe(again.homeKey)).status).toBe(200);
    expect(await pagesAtHome(atHome)).toBeNull();
    // Nothing through the door is touched: the key for outside, and what it opened.
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    expect(await pagesOutside(outside)).toBe('phone');
    expect((await saved()).phones[0]).toMatchObject({ sealKey: phone.sealKey, viewChanges: 0 });
  });

  it('makes no key where the hub knows no home address, and ends the one from before all the same', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    knownAtHome = [];
    const res = await askForHome(phone.key);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ home: [] });
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect(await pagesAtHome(atHome)).toBeNull();
    expect((await saved()).phones[0].keys).toEqual({ home: null, remote: expect.any(String) });
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
  });

  it('is refused at home before any key is looked at, whatever key came with it', async () => {
    const phone = await withBothKeys();
    const pathOne = await join(AT_HOME, 'Joined at home');
    const madeUp = `hsp_${'1'.repeat(24)}_${'1'.repeat(64)}`;
    for (const key of [phone.key, phone.homeKey, pathOne.key, madeUp, undefined]) {
      expect(await said(await askForHome(key, AT_HOME))).toEqual(ONLY_FROM_OUTSIDE);
      expect(await said(await turnHomeOff(key, AT_HOME))).toEqual(ONLY_FROM_OUTSIDE);
    }
    // Nothing was tried: a made-up key is not counted here, however often it comes.
    for (let i = 0; i < 12; i += 1) expect(await said(await askForHome(madeUp, AT_HOME))).toEqual(ONLY_FROM_OUTSIDE);
    expect(await checkPhoneKey(`Bearer ${madeUp}`, guessKey(ask('/api/phone/me')), 'home')).toEqual({ ok: false, waitMs: 0 });
    // And nothing changed.
    expect((await getMe(phone.homeKey)).status).toBe(200);
    expect((await saved()).phones.find(({ id }) => id === pathOne.id)?.keys).toEqual({ home: expect.any(String), remote: null });
  });

  it('gives nothing to a key for home sent through the door, to a made-up key, or to no key', async () => {
    const phone = await withBothKeys();
    const pathOne = await join(AT_HOME, 'Joined at home');
    for (const key of [phone.homeKey, pathOne.key, `hsp_${'1'.repeat(24)}_${'1'.repeat(64)}`, undefined]) {
      expect(await said(await askForHome(key))).toEqual(UNKNOWN);
      expect(await said(await turnHomeOff(key))).toEqual(UNKNOWN);
    }
    expect((await getMe(phone.homeKey)).status).toBe(200);
    expect((await saved()).phones.find(({ id }) => id === pathOne.id)?.keys).toEqual({ home: expect.any(String), remote: null });
  });

  it('is refused from kid view, on or off, and changes nothing', async () => {
    const phone = await withBothKeys();
    expect((await setView(phone.key, { view: KID }, OUTSIDE)).status).toBe(200);
    expect(await said(await askForHome(phone.key))).toEqual(KID_VIEW_REFUSAL);
    expect(await said(await turnHomeOff(phone.key))).toEqual(KID_VIEW_REFUSAL);
    expect((await getMe(phone.homeKey)).status).toBe(200);
    expect((await saved()).phones[0].keys).toEqual({ home: expect.any(String), remote: expect.any(String) });
  });

  it('hands out no key it could not save, and the one from before stays ended', async () => {
    const phone = await withBothKeys();
    const write = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    const res = await askForHome(phone.key);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(await res.json())).not.toContain('hsp_');
    write.mockRestore();
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    // Asking again works, and what is saved then has the new key and no other.
    const again = await (await askForHome(phone.key)).json() as { homeKey: string };
    expect((await getMe(again.homeKey)).status).toBe(200);
    __resetPhoneKeysForTests();
    expect((await getMe(again.homeKey)).status).toBe(200);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
  });

  it('is among what the door lets a key for outside ask, and is in the list the apps read', async () => {
    const contract = phoneContract({});
    for (const method of ['POST', 'DELETE']) {
      expect(contract.routes.withKey).toContainEqual({ method, path: '/api/phone/home', maxBodyBytes: 8 * 1024 });
      expect(contract.routes.fromOutsideOnly).toContainEqual({ method, path: '/api/phone/home' });
    }
    expect(contract.refusals).toMatchObject({ 'phone.onlyFromOutside': 403, 'phone.kidView': 403 });
    const atDoor = (phoneKey: 'good' | 'none' | { waitMs: number }) => decideAtDoor({ method: 'POST', rawUrl: '/api/phone/home', password: 'ok', signedIn: null, phoneKey } as Parameters<typeof decideAtDoor>[0]);
    expect(atDoor('good')).toMatchObject({ action: 'pass', maxBodyBytes: 8 * 1024 });
    expect(atDoor({ waitMs: 0 })).toEqual({ action: 'phone-unknown' });
    expect(atDoor('none').action).not.toBe('pass');
  });
});

describe('DELETE /api/phone/home', () => {
  it('ends the key for home and the pages asked for with it, and nothing else', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    const outside = await pages(phone.key, OUTSIDE);
    const res = await turnHomeOff(phone.key);
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect(await pagesAtHome(atHome)).toBeNull();
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    expect(await pagesOutside(outside)).toBe('phone');
    expect((await saved()).phones[0]).toMatchObject({ id: phone.id, sealKey: phone.sealKey, signIn: DANA, keys: { home: null, remote: expect.any(String) } });
    // Kept after a restart.
    __resetPhoneKeysForTests();
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
  });

  it('says ok when there was no key for home', async () => {
    const phone = await comeIn(DANA);
    const res = await turnHomeOff(phone.key);
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect((await turnHomeOff(phone.key)).status).toBe(200);
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
  });
});

describe('home in GET /api/phone/me', () => {
  it('is every home address the hub knows, at either door, with either key, in kid view too', async () => {
    const phone = await withBothKeys();
    const pathOne = await join(AT_HOME, 'Joined at home');
    const read = async (key: string, headers = AT_HOME) => (await (await getMe(key, headers)).json() as { home: unknown }).home;
    expect(await read(phone.homeKey)).toEqual(ADDRESSES);
    expect(await read(phone.key, OUTSIDE)).toEqual(ADDRESSES);
    expect(await read(pathOne.key)).toEqual(ADDRESSES);
    expect((await setView(phone.homeKey, { view: KID })).status).toBe(200);
    expect(await read(phone.homeKey)).toEqual(ADDRESSES);
    expect(await read(phone.key, OUTSIDE)).toEqual(ADDRESSES);
  });

  it('is an empty list where the hub knows none, and what it knows now when that changes', async () => {
    const phone = await comeIn(DANA);
    knownAtHome = [];
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ id: phone.id, home: [] });
    knownAtHome = ['http://192.168.1.77:3000'];
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ home: ['http://192.168.1.77:3000'] });
  });

  it('never carries a key', async () => {
    const phone = await withBothKeys();
    for (const text of [JSON.stringify(await (await getMe(phone.homeKey)).json()), JSON.stringify(await (await getMe(phone.key, OUTSIDE)).json())]) {
      expect(text).not.toContain('hsp_');
      expect(text).not.toContain(phone.sealKey);
    }
  });
});

describe('a key for each door on one phone', () => {
  it('leaves a phone that joined at home with the password with a key for home and no other', async () => {
    const pathOne = await join();
    expect((await saved()).phones).toMatchObject([{ id: pathOne.id, signIn: null, keys: { home: expect.any(String), remote: null } }]);
    expect((await getMe(pathOne.key)).status).toBe(200);
    expect(await said(await getMe(pathOne.key, OUTSIDE))).toEqual(UNKNOWN);
  });

  it('ends both keys and the pages at both doors when a grown-up removes the phone, and keeps what it kept before', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    const outside = await pages(phone.key, OUTSIDE);
    expect((await onePhone.DELETE(ask(`/api/phones/${phone.id}`, { method: 'DELETE', cookie: await browserSignIn() }), { params: Promise.resolve({ id: phone.id }) })).status).toBe(200);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect(await said(await getMe(phone.key, OUTSIDE))).toEqual(UNKNOWN);
    expect([await pagesAtHome(atHome), await pagesOutside(outside)]).toEqual([null, null]);
    const file = await saved();
    expect(file.phones).toEqual([]);
    expect(file.turnedAway).toContain(DANA);
    // At home the phone is shown that its own hub said so, as before, and through the door never.
    const gone = await askHello(phone.id);
    expect(gone.status).toBe(401);
    expect(await gone.json()).toMatchObject({ code: 'phone.unknown', gone: goneAnswer(goneKeyOf(phone.sealKey), phone.id, NONCE, HOME) });
    expect(await (await askHello(phone.id, OUTSIDE)).json()).not.toHaveProperty('gone');
  });

  it('ends both keys when the password changes and when everybody is signed out', async () => {
    const first = await withBothKeys();
    await setPassword('another-long-password-for-tests');
    expect(await said(await getMe(first.homeKey))).toEqual(UNKNOWN);
    expect(await said(await getMe(first.key, OUTSIDE))).toEqual(UNKNOWN);

    await setPassword(PASSWORD);
    const second = await withBothKeys(SAM);
    expect((await revoke.POST(ask('/api/auth/revoke-sessions', { method: 'POST', cookie: await browserSignIn() }))).status).toBe(200);
    expect(await said(await getMe(second.homeKey))).toEqual(UNKNOWN);
    expect(await said(await getMe(second.key, OUTSIDE))).toEqual(UNKNOWN);
  });

  it('takes the key for home with the key for outside when the phone signs itself out through the door', async () => {
    const phone = await withBothKeys();
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: phone.key, headers: OUTSIDE }))).status).toBe(200);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect(await said(await getMe(phone.key, OUTSIDE))).toEqual(UNKNOWN);
    expect((await saved()).phones).toEqual([]);
  });

  it('ends only the key for home when a phone that holds both signs out at home', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    const outside = await pages(phone.key, OUTSIDE);
    const res = await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: phone.homeKey }));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect(await pagesAtHome(atHome)).toBeNull();
    // The phone is on the list as it was, with its key for outside and what that opened.
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    expect(await pagesOutside(outside)).toBe('phone');
    const file = await saved();
    expect(file.phones).toMatchObject([{ id: phone.id, signIn: DANA, sealKey: phone.sealKey, keys: { home: null, remote: expect.any(String) } }]);
    expect(file.turnedAway).toEqual([]);
    // A phone that only ever joined at home signs out there as before: it goes.
    const pathOne = await join(AT_HOME, 'Joined at home');
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: pathOne.key }))).status).toBe(200);
    expect((await saved()).phones.map(({ id }) => id)).toEqual([phone.id]);
  });

  it('takes where notifications go through the door only, from a phone that holds both keys', async () => {
    const phone = await withBothKeys();
    const address = { token: 'ab'.repeat(32), environment: 'sandbox' };
    const put = (key: string, headers: Record<string, string>) => push.PUT(ask('/api/phone/push', { method: 'PUT', key, headers, body: address }));
    expect(await said(await put(phone.homeKey, AT_HOME))).toEqual(ONLY_FROM_OUTSIDE);
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ push: { on: false } });
    expect((await put(phone.key, OUTSIDE)).status).toBe(200);
    expect(await (await getMe(phone.homeKey)).json()).toMatchObject({ push: { on: true } });
    // A phone that only ever joined at home has nowhere else to say it.
    const pathOne = await join(AT_HOME, 'Joined at home');
    expect((await put(pathOne.key, AT_HOME)).status).toBe(200);
    // Once it has come through the account as well, it is a phone with both.
    const merged = await comeIn(SAM, { key: pathOne.key, name: null });
    expect(await said(await put(pathOne.key, AT_HOME))).toEqual(ONLY_FROM_OUTSIDE);
    expect((await put(merged.key, OUTSIDE)).status).toBe(200);
  });

  it('ends the key for home when a new sign-in to the account gives the phone a new seal key', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    const again = await comeIn(DANA, { key: phone.key, name: null });
    expect(again.id).toBe(phone.id);
    expect(again.sealKey).not.toBe(phone.sealKey);
    expect((await saved()).phones).toMatchObject([{ id: phone.id, keys: { home: null, remote: expect.any(String) }, previous: { door: 'remote' } }]);
    // The key for home is over at once, with what it opened, whether or not the new key is ever used.
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
    expect(await pagesAtHome(atHome)).toBeNull();
    // The key for outside from before is still taken, through the door only, until the new one is used.
    expect(await said(await getMe(phone.key))).toEqual(UNKNOWN);
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    // At home the phone is shown both proofs, and takes the one it has the seal key for.
    expect(await (await askHello(phone.id)).json()).toEqual({ app: 1, proof: proofForPhone(again, NONCE, HOME, HOME_PROOF_USE), previousProof: proofForPhone(phone, NONCE, HOME, HOME_PROOF_USE) });
    expect((await getMe(again.key, OUTSIDE)).status).toBe(200);
    expect(await said(await getMe(phone.key, OUTSIDE))).toEqual(UNKNOWN);
    // It asks for a new one with the new key, and that one is good.
    const { homeKey } = await (await askForHome(again.key)).json() as { homeKey: string };
    expect((await getMe(homeKey)).status).toBe(200);
    expect(await said(await getMe(phone.homeKey))).toEqual(UNKNOWN);
  });

  it('ends a key for home that somebody asked for with a copied key, when the phone signs in to the account again', async () => {
    const phone = await comeIn(DANA);
    // Whoever copied the key for outside asks for a key for home with it. The phone itself has home off.
    const { homeKey: copied } = await (await askForHome(phone.key)).json() as { homeKey: string };
    expect((await getMe(copied)).status).toBe(200);
    const again = await comeIn(DANA);
    expect(again.id).toBe(phone.id);
    expect(await said(await getMe(copied))).toEqual(UNKNOWN);
    expect(await said(await session.POST(ask('/api/phone/session', { method: 'POST', key: copied })))).toEqual(UNKNOWN);
  });

  it('counts wrong keys apart at each door, for a phone with both as well', async () => {
    const phone = await withBothKeys();
    const atHome = guessKey(ask('/api/phone/me'));
    const outside = guessKey(ask('/api/phone/me', { headers: OUTSIDE }));
    expect(atHome).not.toBe(outside);
    // The key for outside, tried at home, is a wrong key there like any other.
    for (let i = 0; i < 10; i += 1) expect(await checkPhoneKey(`Bearer ${phone.key}`, atHome, 'home')).toEqual({ ok: false, waitMs: 0 });
    expect((await checkPhoneKey(`Bearer ${phone.key}`, atHome, 'home') as { waitMs: number }).waitMs).toBeGreaterThan(0);
    // The door has all its tries, and a good key is never told to wait.
    expect(await checkPhoneKey(`Bearer ${phone.homeKey}`, outside, 'remote')).toEqual({ ok: false, waitMs: 0 });
    expect((await getMe(phone.key, OUTSIDE)).status).toBe(200);
    expect((await getMe(phone.homeKey)).status).toBe(200);
  });
});

describe('kid view is one view at both doors', () => {
  it('is put on at home and is on through the door, with the pages at both doors over', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    const outside = await pages(phone.key, OUTSIDE);
    expect((await setView(phone.homeKey, { view: KID })).status).toBe(200);
    expect([await pagesAtHome(atHome), await pagesOutside(outside)]).toEqual([null, null]);
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ view: KID_VIEW });
    expect(await (await getMe(phone.homeKey)).json()).toMatchObject({ view: KID_VIEW });
    // What is asked for now is a kid's, at either door.
    expect([await pagesAtHome(await pages(phone.homeKey)), await pagesOutside(await pages(phone.key, OUTSIDE))]).toEqual(['kid', 'kid']);
  });

  it('refuses at home what it refuses through the door, and the other key is no way out', async () => {
    const phone = await withBothKeys();
    expect((await setView(phone.key, { view: KID }, OUTSIDE)).status).toBe(200);
    for (const [key, headers] of [[phone.homeKey, AT_HOME], [phone.key, OUTSIDE]] as const) {
      expect(await said(await setView(key, { view: GROWN_UP }, headers))).toEqual(KID_VIEW_REFUSAL);
      expect(await said(await setView(key, { view: GROWN_UP, password: 'not-the-password-at-all' }, headers))).toEqual([401, 'invalid_password']);
      expect((await today.GET(ask('/api/phone/today', { key, headers }))).status).toBe(200);
      expect(await said(await me.PUT(ask('/api/phone/me', { method: 'PUT', key, headers, body: { name: 'Mine now' } })))).toEqual(KID_VIEW_REFUSAL);
    }
    expect(await (await getMe(phone.homeKey)).json()).toMatchObject({ view: KID_VIEW });
  });

  it('is left with the password at one door, for both, and the kid\'s pages at both are over', async () => {
    const phone = await withBothKeys();
    expect((await setView(phone.key, { view: KID }, OUTSIDE)).status).toBe(200);
    const atHome = await pages(phone.homeKey);
    const outside = await pages(phone.key, OUTSIDE);
    expect((await setView(phone.homeKey, { view: GROWN_UP, password: PASSWORD })).status).toBe(200);
    expect([await pagesAtHome(atHome), await pagesOutside(outside)]).toEqual([null, null]);
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ view: GROWN_UP });
  });

  it('gives a phone in kid view no new key for home, and leaves it the one it had and its view', async () => {
    const phone = await withBothKeys();
    expect((await setView(phone.homeKey, { view: KID })).status).toBe(200);
    const before = (await saved()).phones[0].keys;
    expect(await said(await askForHome(phone.key))).toEqual(KID_VIEW_REFUSAL);
    expect((await saved()).phones[0].keys).toEqual(before);
    expect(await (await getMe(phone.homeKey)).json()).toMatchObject({ view: KID_VIEW });
    // Signing out at home ends that key and leaves the view where it was, through the door too.
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: phone.homeKey }))).status).toBe(200);
    expect(await (await getMe(phone.key, OUTSIDE)).json()).toMatchObject({ view: KID_VIEW });
  });
});

describe('the pages, by the key they were asked for with', () => {
  it('ties a sign-in to its door and its key, and a password typed on a page ends with them too', async () => {
    const phone = await withBothKeys();
    const atHome = await pages(phone.homeKey);
    // The cookie made at home is nothing through the door, under either name.
    expect(await sessionIn(new Headers({ cookie: atHome, host: HOME }), 'remote')).toBeNull();
    expect(await sessionIn(new Headers({ cookie: atHome.replace('hs-session', '__Host-hs-session'), host: HOME }), 'remote')).toBeNull();
    // Somebody types the password on the phone's pages at home.
    const typed = await login.POST(ask('/api/auth/login', { method: 'POST', cookie: atHome, body: { password: PASSWORD } }));
    expect(typed.status).toBe(200);
    const withPassword = cookieOf(typed);
    expect(await pagesAtHome(withPassword)).toBe('password');
    expect((await turnHomeOff(phone.key)).status).toBe(200);
    expect([await pagesAtHome(atHome), await pagesAtHome(withPassword)]).toEqual([null, null]);
  });
});

describe('a phone that joined at home comes through the account (one hub, not two)', () => {
  it('gets its key for outside and stays the phone it is: the same id, the same seal key, its key for home', async () => {
    const pathOne = await join();
    expect((await me.PUT(ask('/api/phone/me', { method: 'PUT', key: pathOne.key, body: { memberId: 'm2' } }))).status).toBe(200);
    const atHome = await pages(pathOne.key);

    const res = await sendPass(passFor(DANA), { key: pathOne.key, name: null });
    expect(res.status).toBe(200);
    const merged = await res.json() as Made;
    expect(merged).toEqual({ id: pathOne.id, key: expect.stringMatching(new RegExp(`^hsp_${pathOne.id}_[0-9a-f]{64}$`)), sealKey: pathOne.sealKey, hubName: pathOne.hubName, hub: pathOne.hub, view: GROWN_UP });
    expect(merged.key).not.toBe(pathOne.key);

    const file = await saved();
    expect(file.phones).toMatchObject([{ id: pathOne.id, name: 'Dana iPhone', signIn: DANA, sealKey: pathOne.sealKey, keys: { home: expect.any(String), remote: expect.any(String) }, previous: null, viewChanges: 0 }]);
    // The key for home is as good as it was, and so is what it opened; each key at its own door.
    expect(await (await getMe(pathOne.key)).json()).toMatchObject({ id: pathOne.id, memberId: 'm2' });
    expect(await pagesAtHome(atHome)).toBe('phone');
    expect(await (await getMe(merged.key, OUTSIDE)).json()).toMatchObject({ id: pathOne.id, memberId: 'm2' });
    expect(await said(await getMe(merged.key))).toEqual(UNKNOWN);
    expect(await said(await getMe(pathOne.key, OUTSIDE))).toEqual(UNKNOWN);
    // Both proofs are by the seal key it has held all along.
    expect(await (await askHello(pathOne.id)).json()).toEqual({ app: 1, proof: proofForPhone(pathOne, NONCE, HOME, HOME_PROOF_USE) });
    expect(await (await askHello(pathOne.id, OUTSIDE)).json()).toEqual({ app: 1, proof: proofForPhone(pathOne, NONCE, AWAY, PROOF_USE) });
  });

  it('keeps the name it had at home, whatever name comes with the pass', async () => {
    const pathOne = await join(AT_HOME, 'Kitchen iPad');
    const merged = await comeIn(DANA, { key: pathOne.key, name: 'Dana at large' });
    expect(merged.id).toBe(pathOne.id);
    expect((await saved()).phones).toMatchObject([{ id: pathOne.id, name: 'Kitchen iPad', signIn: DANA }]);
    expect(await (await getMe(merged.key, OUTSIDE)).json()).toMatchObject({ name: 'Kitchen iPad' });
    // Asked again, with another name or none: the same.
    await comeIn(DANA, { key: pathOne.key, name: 'Something else' });
    await comeIn(DANA, { key: pathOne.key, name: null });
    expect((await saved()).phones[0].name).toBe('Kitchen iPad');
    // Where the key does not count, the pass decides alone, with the name it came with.
    const other = await comeIn(SAM, { key: pathOne.key, name: 'Sam phone' });
    expect(other.id).not.toBe(pathOne.id);
    expect((await saved()).phones.map(({ name }) => name)).toEqual(['Kitchen iPad', 'Sam phone']);
  });

  it('opens nothing with the key for home by itself through the door', async () => {
    const pathOne = await join();
    const through = (route: (request: NextRequest) => Promise<Response>, url: string, method = 'GET') => route(ask(url, { method, key: pathOne.key, headers: OUTSIDE, ...(method === 'GET' || method === 'DELETE' ? {} : { body: {} }) }));
    expect(await said(await through(me.GET, '/api/phone/me'))).toEqual(UNKNOWN);
    expect(await said(await through(me.PUT, '/api/phone/me', 'PUT'))).toEqual(UNKNOWN);
    expect(await said(await through(session.POST, '/api/phone/session', 'POST'))).toEqual(UNKNOWN);
    expect(await said(await through(today.GET, '/api/phone/today'))).toEqual(UNKNOWN);
    expect(await said(await through(view.PUT, '/api/phone/view', 'PUT'))).toEqual(UNKNOWN);
    expect(await said(await through(homeRoute.POST, '/api/phone/home', 'POST'))).toEqual(UNKNOWN);
    expect(await said(await through(homeRoute.DELETE, '/api/phone/home', 'DELETE'))).toEqual(UNKNOWN);
    // What the remote door itself asks before anything reaches the hub.
    expect(await checkPhoneKey(`Bearer ${pathOne.key}`, 'remote:203.0.113.9', 'remote')).toMatchObject({ ok: false });
  });

  it('gives nothing without a pass the account vouches for, however good the key for home', async () => {
    const pathOne = await join();
    for (const pass of [`hst_${'x'.repeat(40)}`, 'not-a-pass', '', undefined, pathOne.key]) {
      const res = await sendPass(pass, { key: pathOne.key, name: null });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(await res.json())).not.toContain('hsp_');
    }
    expect(await said(await sendPass(`hst_${'y'.repeat(40)}`, { key: pathOne.key, name: null }))).toEqual([403, 'phone.passRefused']);
    __resetPassTriesForTests();
    // A pass works once: the same one again, with the key, is a no.
    const pass = passFor(DANA);
    expect((await sendPass(pass, { key: pathOne.key, name: null })).status).toBe(200);
    expect(await said(await sendPass(pass, { key: pathOne.key, name: null }))).toEqual([403, 'phone.passRefused']);
  });

  it('changes nothing when the pass is refused: one key, for home, as before', async () => {
    const pathOne = await join();
    const before = (await saved()).phones;
    expect(await said(await sendPass(`hst_${'x'.repeat(40)}`, { key: pathOne.key, name: null }))).toEqual([403, 'phone.passRefused']);
    expect((await saved()).phones).toEqual(before);
    expect((await getMe(pathOne.key)).status).toBe(200);
  });

  it('lets the pass decide alone for a key for home that is not good: a phone of its own, which needs its name', async () => {
    const pathOne = await join();
    const wrong = `hsp_${pathOne.id}_${'1'.repeat(64)}`;
    expect(await said(await sendPass(passFor(DANA), { key: wrong, name: null }))).toEqual([400, 'phone.nameMissing']);
    const other = await comeIn(DANA, { key: wrong });
    expect(other.id).not.toBe(pathOne.id);
    expect(other.sealKey).not.toBe(pathOne.sealKey);
    expect((await saved()).phones.map(({ id, keys }) => [id, keys.home !== null, keys.remote !== null])).toEqual([[pathOne.id, true, false], [other.id, false, true]]);
  });

  it('keeps a phone in kid view in kid view', async () => {
    const pathOne = await join();
    expect((await setView(pathOne.key, { view: KID })).status).toBe(200);
    const merged = await comeIn(DANA, { key: pathOne.key, name: null });
    expect(merged).toMatchObject({ id: pathOne.id, sealKey: pathOne.sealKey, view: KID_VIEW });
    expect(await (await getMe(merged.key, OUTSIDE)).json()).toMatchObject({ view: KID_VIEW });
    expect(await said(await askForHome(merged.key))).toEqual(KID_VIEW_REFUSAL);
    expect(await said(await setView(merged.key, { view: GROWN_UP }, OUTSIDE))).toEqual(KID_VIEW_REFUSAL);
  });

  it('folds an entry the same account sign-in already had into the phone the key names, kid view and all', async () => {
    const pathOne = await join();
    // The same copy of the app had come through the account by itself before, and was put in kid view there.
    const apart = await comeIn(DANA);
    expect(apart.id).not.toBe(pathOne.id);
    expect((await setView(apart.key, { view: KID }, OUTSIDE)).status).toBe(200);
    const kidPages = await pages(apart.key, OUTSIDE);
    const grownUpPages = await pages(pathOne.key);

    const merged = await comeIn(DANA, { key: pathOne.key, name: null });
    expect(merged).toMatchObject({ id: pathOne.id, sealKey: pathOne.sealKey, view: KID_VIEW });
    const file = await saved();
    expect(file.phones).toMatchObject([{ id: pathOne.id, signIn: DANA, view: KID_VIEW, keys: { home: expect.any(String), remote: expect.any(String) } }]);
    // The sign-in itself is not turned away: it is this phone's now.
    expect(file.turnedAway).not.toContain(DANA);
    // What the other entry had is over, and so is what this phone's pages had as a grown-up's.
    expect(await said(await getMe(apart.key, OUTSIDE))).toEqual(UNKNOWN);
    expect([await pagesOutside(kidPages), await pagesAtHome(grownUpPages)]).toEqual([null, null]);
    expect(await (await getMe(pathOne.key)).json()).toMatchObject({ view: KID_VIEW });
  });

  it('gives a new key for outside when asked again, and ends the one before with what it opened', async () => {
    const pathOne = await join();
    const first = await comeIn(DANA, { key: pathOne.key, name: null });
    const outside = await pages(first.key, OUTSIDE);
    const atHome = await pages(pathOne.key);
    const second = await comeIn(DANA, { key: pathOne.key, name: null });
    expect(second).toMatchObject({ id: pathOne.id, sealKey: pathOne.sealKey });
    expect(await said(await getMe(first.key, OUTSIDE))).toEqual(UNKNOWN);
    expect(await pagesOutside(outside)).toBeNull();
    expect((await getMe(second.key, OUTSIDE)).status).toBe(200);
    expect((await getMe(pathOne.key)).status).toBe(200);
    expect(await pagesAtHome(atHome)).toBe('phone');
  });

  it('turns the phone away when it was removed while the account was asked', async () => {
    const pathOne = await join();
    const cookie = await browserSignIn();
    meanwhile = () => onePhone.DELETE(ask(`/api/phones/${pathOne.id}`, { method: 'DELETE', cookie }), { params: Promise.resolve({ id: pathOne.id }) });
    expect(await said(await sendPass(passFor(DANA), { key: pathOne.key }))).toEqual([403, 'phone.signInAgain']);
    expect((await saved()).phones).toEqual([]);
  });

  it('lets the pass decide alone when the key for home ended while the account was asked', async () => {
    const phone = await withBothKeys();
    // The phone sends its key for home beside a pass, and turns home off meanwhile.
    meanwhile = () => turnHomeOff(phone.key);
    const again = await comeIn(DANA, { key: phone.homeKey, name: null });
    // The same account sign-in is the same phone, as for any sign-in again, with new keys.
    expect(again.id).toBe(phone.id);
    expect(again.sealKey).not.toBe(phone.sealKey);
    expect((await saved()).phones[0].keys).toEqual({ home: null, remote: expect.any(String) });
  });

  it('asks the account once', async () => {
    const pathOne = await join();
    await comeIn(DANA, { key: pathOne.key, name: null });
    expect(asked).toBe(1);
  });

  it('is refused on a hub with no password, before the account is asked, and the phone that joined there is as it was', async () => {
    await clearPassword();
    const joined = await keys.POST(ask('/api/phone/keys', { method: 'POST', body: { name: 'Kid tablet', platform: 'android' } }));
    expect(joined.status).toBe(200);
    const tablet = await joined.json() as Made;
    const pass = passFor(DANA);
    expect(await said(await sendPass(pass, { key: tablet.key, name: null }))).toEqual([409, 'phone.noPassword']);
    expect(asked).toBe(0);
    expect(passes.has(pass)).toBe(true);
    expect((await saved()).phones).toMatchObject([{ id: tablet.id, signIn: null, keys: { home: expect.any(String), remote: null } }]);
    expect((await getMe(tablet.key)).status).toBe(200);
  });

  it('gives nothing of another phone to a pass that came with that phone\'s key for home', async () => {
    const dana = await withBothKeys(DANA);
    expect((await me.PUT(ask('/api/phone/me', { method: 'PUT', key: dana.key, headers: OUTSIDE, body: { memberId: 'm1' } }))).status).toBe(200);
    const before = (await saved()).phones;
    // Somebody else in the household, signed in to the account, read Dana's key for home off the Wi-Fi.
    expect(await said(await sendPass(passFor(SAM), { key: dana.homeKey, name: null }))).toEqual([400, 'phone.nameMissing']);
    expect((await saved()).phones).toEqual(before);
    const res = await sendPass(passFor(SAM), { key: dana.homeKey, name: 'Sam phone' });
    expect(res.status).toBe(200);
    const sam = await res.json() as Made;
    // An entry of its own, exactly as if no key had been sent.
    expect(sam.id).not.toBe(dana.id);
    expect(sam.sealKey).not.toBe(dana.sealKey);
    expect(JSON.stringify(sam)).not.toContain(dana.sealKey);
    const file = await saved();
    expect(file.phones).toMatchObject([
      { ...before[0], id: dana.id, name: 'Dana iPhone', signIn: DANA, sealKey: dana.sealKey },
      { id: sam.id, name: 'Sam phone', signIn: SAM, keys: { home: null, remote: expect.any(String) } },
    ]);
    expect(file.turnedAway).toEqual([]);
    // Dana's phone is untouched: both keys, her person, and her own next pass.
    expect(await (await getMe(dana.key, OUTSIDE)).json()).toMatchObject({ id: dana.id, memberId: 'm1' });
    expect((await getMe(dana.homeKey)).status).toBe(200);
    expect((await comeIn(DANA, { key: dana.key, name: null })).id).toBe(dana.id);
  });

  it('does not put another phone in kid view that way either', async () => {
    const dana = await withBothKeys(DANA);
    const sam = await comeIn(SAM, { name: 'Sam phone' });
    expect((await setView(sam.key, { view: KID }, OUTSIDE)).status).toBe(200);
    const again = await comeIn(SAM, { key: dana.homeKey, name: null });
    // Sam's own entry, still in kid view; Dana's a grown-up's, at both doors.
    expect(again).toMatchObject({ id: sam.id, view: KID_VIEW });
    expect(await (await getMe(dana.homeKey)).json()).toMatchObject({ id: dana.id, view: GROWN_UP });
    expect(await (await getMe(dana.key, OUTSIDE)).json()).toMatchObject({ id: dana.id, view: GROWN_UP });
    expect((await saved()).phones.map(({ id, signIn }) => [id, signIn])).toEqual([[dana.id, DANA], [sam.id, SAM]]);
  });

  it('still takes the key for home of a phone that has this same account sign-in, when an answer got lost', async () => {
    const pathOne = await join();
    const first = await comeIn(DANA, { key: pathOne.key, name: null });
    const second = await comeIn(DANA, { key: pathOne.key, name: null });
    expect([first.id, second.id]).toEqual([pathOne.id, pathOne.id]);
    expect(second.sealKey).toBe(pathOne.sealKey);
    expect((await getMe(pathOne.key)).status).toBe(200);
  });
});

/**
 * Which door a request came in at is decided by the hub's own stamp and by
 * nothing the request says. Here the real stamp is on a real server, in front
 * of the real routes, as it is in front of Next on a hub.
 */
describe('the door, from the stamp to these routes', () => {
  const SECRET = 'the-door-s-own-secret';
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    installClientIpStamping();
    const routes: Record<string, (request: NextRequest) => Promise<Response>> = {
      'GET /api/phone/me': me.GET,
      'POST /api/phone/home': homeRoute.POST,
      'DELETE /api/phone/home': homeRoute.DELETE,
      'POST /api/phone/sign-in': signInRoute.POST,
      'POST /api/phone/session': session.POST,
    };
    server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
      const request = new NextRequest(`http://${req.headers.host}${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
      const answer = await routes[`${req.method} ${req.url}`](request);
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
  beforeEach(() => setDoorSecret(SECRET));
  afterEach(() => setDoorSecret(null));

  /** A request as a caller really sends it, with whatever headers it likes. */
  function send(method: string, url: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { host: HOME, ...(text ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}), ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> }));
      });
      req.on('error', reject);
      req.end(text);
    });
  }
  /** What only the hub's own remote door sends: its secret, from the hub itself, with the visitor the tunnel named. */
  const THROUGH_THE_DOOR = { [DOOR_SECRET_HEADER]: SECRET, 'x-forwarded-for': '203.0.113.9', host: AWAY };
  /** Every mark of the hub's own that a caller at home could write on itself. */
  const MADE_UP = { [REMOTE_HEADER]: '1', 'x-hs-client-ip': '203.0.113.9', 'x-hs-via-trusted-proxy': '1', 'x-forwarded-for': '203.0.113.9' };
  const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

  it('gives a key for home only to what the door itself passed on, and takes that key only at home', async () => {
    // Joined through the real door as well: the password, typed through it.
    const phone = await join(OUTSIDE);

    // At home, with the mark made up: the route is not there, for the key for outside or any other.
    expect(await send('POST', '/api/phone/home', bearer(phone.key))).toMatchObject({ status: 403, body: { code: 'phone.onlyFromOutside' } });
    expect(await send('POST', '/api/phone/home', { ...MADE_UP, ...bearer(phone.key) })).toMatchObject({ status: 403, body: { code: 'phone.onlyFromOutside' } });
    expect(await send('DELETE', '/api/phone/home', { ...MADE_UP, ...bearer(phone.key) })).toMatchObject({ status: 403, body: { code: 'phone.onlyFromOutside' } });
    // A secret the hub does not hold never reaches a route at all.
    expect((await send('POST', '/api/phone/home', { [DOOR_SECRET_HEADER]: 'x', ...bearer(phone.key) })).status).toBe(400);
    expect((await saved()).phones[0].keys.home).toBeNull();

    // Through the door.
    const given = await send('POST', '/api/phone/home', { ...THROUGH_THE_DOOR, ...bearer(phone.key) });
    expect(given).toMatchObject({ status: 200, body: { home: ADDRESSES, homeKey: expect.stringMatching(new RegExp(`^hsp_${phone.id}_`)) } });
    const homeKey = given.body.homeKey as string;

    // The key for home: at home, with any mark made up, and never through the door.
    expect((await send('GET', '/api/phone/me', bearer(homeKey))).status).toBe(200);
    expect(await send('GET', '/api/phone/me', { ...MADE_UP, ...bearer(homeKey) })).toMatchObject({ status: 200, body: { id: phone.id, home: ADDRESSES } });
    expect(await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, ...bearer(homeKey) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    expect(await send('POST', '/api/phone/home', { ...THROUGH_THE_DOOR, ...bearer(homeKey) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    expect(await send('DELETE', '/api/phone/home', { ...THROUGH_THE_DOOR, ...bearer(homeKey) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    expect(await send('POST', '/api/phone/session', { ...THROUGH_THE_DOOR, ...bearer(homeKey) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    // The key for outside: through the door, and never at home, whatever it says of itself.
    expect(await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, ...bearer(phone.key) })).toMatchObject({ status: 200, body: { id: phone.id, home: ADDRESSES } });
    expect(await send('GET', '/api/phone/me', { ...MADE_UP, ...bearer(phone.key) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });

    // Turned off: through the door only.
    expect(await send('DELETE', '/api/phone/home', bearer(homeKey))).toMatchObject({ status: 403, body: { code: 'phone.onlyFromOutside' } });
    expect((await send('GET', '/api/phone/me', bearer(homeKey))).status).toBe(200);
    expect(await send('DELETE', '/api/phone/home', { ...THROUGH_THE_DOOR, ...bearer(phone.key) })).toEqual({ status: 200, body: { ok: true } });
    expect(await send('GET', '/api/phone/me', bearer(homeKey))).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    expect((await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, ...bearer(phone.key) })).status).toBe(200);
  });

  it('makes a phone that joined at home the same phone through the door, and only there, and only beside a pass', async () => {
    const pathOne = await join();
    const signIn = (headers: Record<string, string>, pass: string) => send('POST', '/api/phone/sign-in', { ...headers, ...bearer(pathOne.key) }, { pass, platform: 'ios' });

    // At home a pass is not taken at all, with a good one as with none, whatever the request says of itself.
    const pass = passFor(DANA);
    for (const headers of [{}, MADE_UP]) {
      expect(await signIn(headers, pass)).toMatchObject({ status: 403, body: { code: 'phone.onlyFromOutside' } });
      expect(await send('POST', '/api/phone/sign-in', headers, { pass, name: 'Dana iPhone', platform: 'ios' })).toMatchObject({ status: 403, body: { code: 'phone.onlyFromOutside' } });
    }
    expect(asked).toBe(0);
    expect(passes.has(pass)).toBe(true);
    expect((await saved()).phones[0]).toMatchObject({ signIn: null, keys: { home: expect.any(String), remote: null } });

    // Through the door with no good pass: nothing.
    expect(await signIn(THROUGH_THE_DOOR, `hst_${'x'.repeat(40)}`)).toMatchObject({ status: 403, body: { code: 'phone.passRefused' } });
    expect((await saved()).phones[0].keys).toEqual({ home: expect.any(String), remote: null });

    // Through the door with one.
    const merged = await signIn(THROUGH_THE_DOOR, passFor(DANA));
    expect(merged).toMatchObject({ status: 200, body: { id: pathOne.id, sealKey: pathOne.sealKey, view: GROWN_UP } });
    const outsideKey = merged.body.key as string;
    expect((await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, ...bearer(outsideKey) })).status).toBe(200);
    expect(await send('GET', '/api/phone/me', { ...MADE_UP, ...bearer(outsideKey) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    expect((await send('GET', '/api/phone/me', bearer(pathOne.key))).status).toBe(200);
    expect(await send('GET', '/api/phone/me', { ...THROUGH_THE_DOOR, ...bearer(pathOne.key) })).toMatchObject({ status: 401, body: { code: 'phone.unknown' } });
    expect((await saved()).phones).toHaveLength(1);
  });
});

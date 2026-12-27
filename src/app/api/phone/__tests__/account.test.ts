/**
 * A phone that signs in through the family's account: the real routes, files,
 * page gate and remote door, with a made-up service that knows the passes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import * as password from '@/app/api/auth/password/route';
import * as login from '@/app/api/auth/login/route';
import * as revoke from '@/app/api/auth/revoke-sessions/route';
import * as backup from '@/app/api/backup/route';
import * as backupKeys from '@/app/api/backup/credentials/route';
import * as keys from '../keys/route';
import * as me from '../me/route';
import * as push from '../push/route';
import * as session from '../session/route';
import * as signInRoute from '../sign-in/route';
import * as view from '../view/route';
import * as phones from '../../phones/route';
import * as onePhone from '../../phones/[id]/route';
import * as auditLog from '@/lib/audit';
import { clearAuthCache, clearPassword, currentSignInMark, passwordForOutside, readAuthState, sessionIn, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { __resetPassTriesForTests } from '@/lib/pass-tries';
import { checkPhoneKey } from '@/lib/phone-auth';
import { checkPhoneSignIns } from '@/lib/phone-sign-in-check';
import { EARLIER_KEY_LIFE_MS, __resetPhoneKeysForTests, phonesUnder, type PhoneEntry } from '@/lib/phone-keys-file';
import { createRemoteDoor } from '@/lib/remote-door';
import { DOOR_SECRET_HEADER } from '@/lib/remote-request';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const DANA = 'sign-in-of-dana-1';
const DANA_AGAIN = 'sign-in-of-dana-2';
const SAM = 'sign-in-of-sam-1';
const data = (name: string) => path.join(process.cwd(), 'data', name);
interface SavedPhone { id: string; name: string; signIn: string | null; view: unknown; platform: string; sealKey: string; previous: { sealKey: string; since: number } | null }
const saved = async () => JSON.parse(await fs.readFile(data('phone-keys.json'), 'utf8')) as { signedInWith: string | null; phones: SavedPhone[]; turnedAway: string[] };

/* ─── The made-up service ─────────────────────── */

let passes: Map<string, string>;
let asked: { url: string; authorization: string | null; body: unknown }[];
/** Answers instead of the service when set. */
let insteadOf: (() => Response | Promise<Response>) | null;
/** Runs while a pass is being checked: after the service has said yes, before the hub hears it. */
let meanwhile: (() => Promise<unknown>) | null;
/** How long ago each phone signed in to the account; just now when it is not here. */
let ages: Map<string, number>;
/** Account sign-ins that were ended on the website. */
let ended: Set<string>;
let made = 0;

function passFor(signIn: string): string {
  const pass = `hst_${String(made += 1).padStart(40, 'p')}`;
  passes.set(pass, signIn);
  return pass;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function service(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body)) as { pass: string; signIns?: string[] };
  asked.push({ url: String(input), authorization: new Headers(init?.headers).get('authorization'), body });
  if (insteadOf) return insteadOf();
  if (body.signIns) return json(200, { ended: body.signIns.filter((signIn) => ended.has(signIn)) });
  const signIn = passes.get(body.pass);
  passes.delete(body.pass);
  const during = meanwhile;
  meanwhile = null;
  await during?.();
  return signIn ? json(200, { signIn, ageMs: ages.get(signIn) ?? 0 }) : json(404, { error: { code: 'pass.notGood', message: 'no' } });
}

/* ─── The app and the grown-up ────────────────── */

let visitor = 0;
function ask(url: string, init: { method?: string; key?: string; cookie?: string; body?: unknown; from?: string; atHome?: boolean } = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? 'GET',
    headers: {
      // Through the remote door, where a pass is taken, unless a test says at home: the hub's own stamp says which.
      ...(init.atHome ? {} : { 'x-hs-remote': '1' }),
      [CLIENT_IP_HEADER]: init.from ?? `10.${visitor >> 8}.${visitor & 255}.1`,
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
interface Made { id: string; key: string; sealKey: string; hubName: string; view: unknown }
const sendPass = (pass: unknown, over: { name?: unknown; platform?: unknown; key?: string; from?: string } = {}) => {
  const { key, from, ...body } = { name: 'Dana iPhone' as unknown, platform: 'ios' as unknown, ...over };
  return signInRoute.POST(ask('/api/phone/sign-in', { method: 'POST', key, from, body: { pass, ...body } }));
};
async function comeIn(signIn: string, over: Parameters<typeof sendPass>[1] = {}): Promise<Made> {
  const res = await sendPass(passFor(signIn), over);
  expect(res.status).toBe(200);
  return await res.json() as Made;
}
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const grownUp = async (typed = PASSWORD) => cookieOf(await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: typed } })));
const byPassword = async (name = 'By password') => await (await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await grownUp(), body: { name, platform: 'ios' } }))).json() as Made;
const getMe = (key: string) => me.GET(ask('/api/phone/me', { key }));
const phoneCookie = async (key: string) => cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key })));
const removeOne = async (id: string) => expect((await onePhone.DELETE(ask(`/api/phones/${id}`, { method: 'DELETE', cookie: await grownUp() }), { params: Promise.resolve({ id }) })).status).toBe(200);
const isRefused = async (res: Response, code: string, at: number) => expect([res.status, (await res.json() as { code: string }).code]).toEqual([at, code]);
const isTurnedAway = async (signIn: string) => isRefused(await sendPass(passFor(signIn)), 'phone.signInAgain', 403);
const signOutEverywhere = async () => expect((await revoke.POST(ask('/api/auth/revoke-sessions', { method: 'POST', cookie: await grownUp() }))).status).toBe(200);
/** What the reset script leaves, written behind the hub's back. */
const resetScript = () => fs.writeFile(data('auth.json'), JSON.stringify({ passwordHash: null, salt: null, cookieSecret: null }));

const link = () => seedDataFile('data/remote-access.json', { linking: null, linked: { hubKey: HUB_KEY, label: 'Home', linkedAt: 1 }, ended: null, access: null });

beforeEach(async () => {
  visitor += 1;
  passes = new Map();
  ages = new Map();
  ended = new Set();
  asked = [];
  insteadOf = null;
  meanwhile = null;
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', 'https://service.example');
  vi.stubGlobal('fetch', vi.fn(service));
  await fs.rm(data('phone-keys.json'), { recursive: true, force: true });
  await fs.rm(data('auth.json'), { force: true });
  await seedDataFile('data/family.json', { members: [{ id: 'm1', name: 'Mia', color: '#22c55e', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }], migrated: true });
  await link();
  __resetPhoneKeysForTests();
  __resetPassTriesForTests();
  clearAuthCache();
  await setPassword(PASSWORD);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('signing in with a pass', () => {
  it('asks the service with the hub key and gives a new phone a grown-up\'s key', async () => {
    const pass = passFor(DANA);
    const res = await sendPass(pass);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('set-cookie')).toBeNull();
    const phone = await res.json() as Made;
    expect(Object.keys(phone).sort()).toEqual(['hub', 'hubName', 'id', 'key', 'sealKey', 'view']);
    expect(phone.view).toEqual({ kind: 'grownUp' });
    expect(Buffer.from(phone.sealKey, 'base64')).toHaveLength(32);
    expect(asked).toEqual([{ url: 'https://service.example/v1/hub/pass', authorization: `Bearer ${HUB_KEY}`, body: { pass } }]);
    // A hub that is linked to an account has somewhere to send notifications, and says so.
    const itself = await getMe(phone.key);
    expect([itself.status, await itself.json()]).toEqual([200, expect.objectContaining({ push: { on: false, can: true }, kidLock: 'password' })]);
    expect(await sessionIn(new Headers({ cookie: await phoneCookie(phone.key), 'x-hs-remote': '1' }))).toMatchObject({ kind: 'phone' });
    expect((await saved()).phones).toMatchObject([{ name: 'Dana iPhone', signIn: DANA }]);
    expect((await fs.stat(data('phone-keys.json'))).mode & 0o777).toBe(0o600);
  });

  it('works once for each pass', async () => {
    const pass = passFor(DANA);
    expect((await sendPass(pass)).status).toBe(200);
    await isRefused(await sendPass(pass), 'phone.passRefused', 403);
  });

  it('is let past the page gate with nothing, and that path alone', async () => {
    const at = (url: string, method = 'POST') => proxy(ask(url, { method, ...(method === 'POST' ? { body: {} } : {}) })) as Response;
    expect(at('/api/phone/sign-in').headers.get('x-middleware-next')).toBe('1');
    for (const url of ['/api/phone/sign-in/', '/api/phone/sign-in/x', '/api/phone/keys', '/api/phone/session']) expect(at(url).status, url).toBe(401);
  });

  it('knows an Android phone', async () => {
    await comeIn(DANA, { platform: 'android' });
    expect((await saved()).phones).toMatchObject([{ platform: 'android' }]);
  });
});

describe('what is refused before the service is asked', () => {
  afterEach(() => { expect(asked).toEqual([]); });

  it('a hub with no password', async () => {
    await resetScript();
    await isRefused(await sendPass(passFor(DANA)), 'phone.noPassword', 409);
  });

  it('a pass at home, whatever comes with it, before anything is counted or the service is asked', async () => {
    const atHome = (body: unknown, key?: string) => signInRoute.POST(ask('/api/phone/sign-in', { method: 'POST', atHome: true, key, body }));
    const phone = await comeIn(DANA);
    asked = [];
    const good = { pass: passFor(DANA), name: 'Dana iPhone', platform: 'ios' };
    for (const key of [undefined, phone.key, `hsp_${phone.id}_${'0'.repeat(64)}`]) await isRefused(await atHome(good, key), 'phone.onlyFromOutside', 403);
    // Far past any limit, with passes that are wrong, and with nothing that makes sense: the same answer, and nobody is made to wait.
    for (let i = 0; i < 40; i += 1) await isRefused(await atHome({ pass: `hst_${'z'.repeat(40)}`, platform: 'ios' }), 'phone.onlyFromOutside', 403);
    for (const body of [{}, { pass: 7 }, 'nonsense']) await isRefused(await atHome(body), 'phone.onlyFromOutside', 403);
    expect(asked).toEqual([]);
    // The pass was not used up, and the phone is as it was.
    expect((await sendPass(good.pass, { key: phone.key })).status).toBe(200);
    expect((await saved()).phones).toHaveLength(1);
    asked = [];
  });

  it('a hub with no password that phones have joined at home', async () => {
    await clearPassword();
    const joined = await keys.POST(ask('/api/phone/keys', { method: 'POST', atHome: true, body: { name: 'Kid tablet', platform: 'android', installId: 'install-0001' } }));
    expect(joined.status).toBe(200);
    const { key } = await joined.json() as Made;
    // The phones that joined at home are tied to a sign-in of their own there. It is no password.
    expect(await currentSignInMark()).not.toBeNull();
    await isRefused(await sendPass(passFor(DANA)), 'phone.noPassword', 409);
    await isRefused(await sendPass(passFor(DANA), { key }), 'phone.noPassword', 409);
    await isRefused(await signInRoute.POST(new NextRequest('http://localhost/api/phone/sign-in', { method: 'POST', headers: { 'x-hs-remote': '1', [CLIENT_IP_HEADER]: '203.0.113.9' }, body: JSON.stringify({ pass: passFor(DANA), name: 'Dana iPhone', platform: 'ios' }) })), 'phone.noPassword', 409);
    // Nothing was made of it, and the phone that joined at home is as it was.
    expect((await saved()).phones).toMatchObject([{ name: 'Kid tablet', signIn: null }]);
    expect((await me.GET(ask('/api/phone/me', { key, atHome: true }))).status).toBe(200);
  });

  it('a hub that is not linked, does not offer remote access, or cannot read its link', async () => {
    await seedDataFile('data/remote-access.json', { linking: null, linked: null, ended: null, access: null });
    // Said as what it is: trying again brings no link back, so the app must not say "try again in a few minutes".
    await isRefused(await sendPass(passFor(DANA)), 'phone.hubNotLinked', 409);
    // Only to something that came with a pass: anything else learns nothing about this hub's link.
    await isRefused(await sendPass('hst_'), 'phone.passRefused', 403);
    await isRefused(await sendPass(`hsp_${'a'.repeat(40)}`), 'phone.passRefused', 403);
    expect(asked).toEqual([]);
    const log = [vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(console, 'warn').mockImplementation(() => {})];
    await fs.writeFile(data('remote-access.json'), `{"hubKey":"${HUB_KEY}" broken`);
    const res = await sendPass(passFor(DANA));
    const text = await res.clone().text();
    await isRefused(res, 'phone.accountUnreachable', 503);
    expect(text + JSON.stringify(log.flatMap((spy) => spy.mock.calls))).not.toContain('hsk_');
    await link();
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    await isRefused(await sendPass(passFor(DANA)), 'phone.hubNotLinked', 409);
  });


  it('a pass that does not look like one, a bad name or another kind of phone', async () => {
    for (const pass of ['', 'hst_', 'hsp_aaaaaaaaaaaaaaaaaaaaaaaa', `hst_${'a'.repeat(201)}`, `hst_${'a'.repeat(30)}\n`]) await isRefused(await sendPass(pass), 'phone.passRefused', 403);
    __resetPassTriesForTests();
    for (const pass of [undefined, 7, null, {}]) await isRefused(await sendPass(pass), 'phone.badRequest', 400);
    await isRefused(await sendPass(passFor(DANA), { platform: 'toaster' }), 'phone.badRequest', 400);
    await isRefused(await sendPass(passFor(DANA), { name: ' ' }), 'phone.nameMissing', 400);
    expect((await signInRoute.POST(ask('/api/phone/sign-in', { method: 'POST', body: null }))).status).toBe(400);
    expect((await sendPass(passFor(DANA), { name: 'x'.repeat(9000) })).status).toBe(413);
  });

  it('a list that is full of phones signed in with the password', async () => {
    const cookie = await grownUp();
    for (let i = 0; i < 50; i += 1) await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: { name: `P${i}`, platform: 'ios' } }));
    await isRefused(await sendPass(passFor(DANA)), 'phone.tooMany', 409);
  });

  it('a phones file that cannot be read, which is left as it is', async () => {
    for (const text of ['{ broken', JSON.stringify({ phones: [], turnedAway: 'x' }), JSON.stringify({ phones: [], turnedAway: [7] })]) {
      await fs.writeFile(data('phone-keys.json'), text);
      await isRefused(await sendPass(passFor(DANA)), 'phone.unreadable', 503);
      expect(await fs.readFile(data('phone-keys.json'), 'utf8')).toBe(text);
    }
  });
});

describe('a name too long for the list', () => {
  it('is cut where the account cuts it, never in the middle of a character, and not refused: nobody typed it', async () => {
    const long = await comeIn(DANA, { name: `${'x'.repeat(59)}\u{1F600} and more` });
    expect((await (await getMe(long.key)).json()).name).toBe('x'.repeat(59));
    const exact = await comeIn(SAM, { name: `  ${'y'.repeat(70)}  ` });
    expect((await (await getMe(exact.key)).json()).name).toBe('y'.repeat(60));
  });
});

describe('what the service answers', () => {
  it('says the hub is not linked when the service no longer knows it, unlinked on the website', async () => {
    insteadOf = () => json(401, { error: { code: 'hub.notRecognised' } });
    await isRefused(await sendPass(passFor(DANA)), 'phone.hubNotLinked', 409);
  });

  it('says nothing about the pass when it is not "not good"', async () => {
    const answers: (() => Response)[] = [
      () => { throw new TypeError('no line'); },
      () => new Response('<html>', { status: 502 }),
      () => json(404, { error: { code: 'request.notFound' } }),
      () => json(401, { error: { code: 'request.unauthorised' } }),
      () => json(402, { error: { code: 'subscription.needed' } }),
      () => json(429, { error: { code: 'request.tooMany' } }),
      ...[{}, { signIn: 7, ageMs: 0 }, { signIn: '', ageMs: 0 }, { signIn: 'short', ageMs: 0 }, { signIn: 'a b c d e f g h', ageMs: 0 }, { signIn: 'x'.repeat(201), ageMs: 0 }, { signIn: DANA }, { signIn: DANA, ageMs: '0' }, { signIn: DANA, ageMs: -1 }, []].map((body) => () => json(200, body)),
    ];
    for (const answer of answers) {
      insteadOf = answer;
      await isRefused(await sendPass(passFor(DANA)), 'phone.accountUnreachable', 503);
    }
    // One ask each, and none of them counted against this visitor.
    expect(asked).toHaveLength(answers.length);
    insteadOf = null;
    await comeIn(DANA);
  });
});

describe('guessing', () => {
  const bad = (from?: string) => sendPass(`hst_${'z'.repeat(40)}`, from ? { from } : {});

  it('makes a visitor wait after five wrong ones, before the service is asked, and leaves the password alone', async () => {
    for (let i = 0; i < 5; i += 1) await isRefused(await bad(), 'phone.passRefused', 403);
    const waiting = await sendPass(passFor(DANA));
    expect(Number(waiting.headers.get('retry-after'))).toBeGreaterThan(60);
    await isRefused(waiting, 'rate_limited', 429);
    expect(asked).toHaveLength(5);
    expect(await grownUp()).toContain('hs-session=');
    await comeIn(DANA, { from: '10.99.0.1' });
  });

  it('is not held up by wrong passwords', async () => {
    for (let i = 0; i < 11; i += 1) await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: 'wrong' } }));
    expect((await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD } }))).status).toBe(429);
    await comeIn(DANA);
  });

  it('never counts a good pass, a turned-away one, or the key that came along', async () => {
    const first = await comeIn(DANA);
    for (let i = 0; i < 12; i += 1) await comeIn(DANA, { key: `hsp_${first.id}_${'0'.repeat(64)}` });
    await removeOne(first.id);
    for (let i = 0; i < 12; i += 1) await isTurnedAway(DANA);
    const other = await comeIn(SAM);
    // A good key is no way round the limit either.
    for (let i = 0; i < 5; i += 1) await isRefused(await sendPass(`hst_${'z'.repeat(40)}`, { key: other.key }), 'phone.passRefused', 403);
    await isRefused(await sendPass(passFor(SAM), { key: other.key }), 'rate_limited', 429);
    // Nor did any of it count as a wrong key.
    expect((await getMe(`hsp_${other.id}_${'0'.repeat(64)}`)).status).toBe(401);
    expect((await getMe(other.key)).status).toBe(200);
  });

  it('lets no burst past the limit', async () => {
    const answers = await Promise.all(Array.from({ length: 25 }, () => bad()));
    expect(answers.map((res) => res.status).sort()).toEqual([...Array(5).fill(403), ...Array(20).fill(429)]);
    expect(asked).toHaveLength(5);
  });

  it('holds many addresses together for a minute and no longer', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    for (let i = 0; i < 30; i += 1) await isRefused(await bad(`10.50.${i}.1`), 'phone.passRefused', 403);
    await isRefused(await sendPass(passFor(DANA)), 'rate_limited', 429);
    vi.setSystemTime(Date.now() + 61_000);
    await comeIn(DANA);
  });
});

describe('the same account sign-in', () => {
  it('keeps the old key and seal key good until the new key is first used, in case its answer never arrived', async () => {
    const first = await comeIn(DANA);
    const lost = await comeIn(DANA);
    expect((await saved()).phones).toMatchObject([{ id: first.id, sealKey: lost.sealKey, previous: { sealKey: first.sealKey } }]);
    // The phone never got `lost`: what it holds still works, restart or not, and can open the family pages.
    expect((await getMe(first.key)).status).toBe(200);
    __resetPhoneKeysForTests();
    expect((await getMe(first.key)).status).toBe(200);
    const cookie = await phoneCookie(first.key);
    expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toMatchObject({ kind: 'phone' });
    // Asked again with neither answer arriving, the oldest is still the one it holds.
    const second = await comeIn(DANA, { key: first.key });
    expect((await getMe(first.key)).status).toBe(200);
    // A key that was never handed to anybody and is not the newest is nobody's.
    await isRefused(await getMe(lost.key), 'phone.unknown', 401);
    // The new key arrives and is used: the old one is over, with what it opened, and that is in the file.
    expect((await getMe(second.key)).status).toBe(200);
    await isRefused(await getMe(first.key), 'phone.unknown', 401);
    expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toBeNull();
    expect((await saved()).phones).toMatchObject([{ id: first.id, previous: null }]);
    __resetPhoneKeysForTests();
    await isRefused(await getMe(first.key), 'phone.unknown', 401);
    expect((await getMe(second.key)).status).toBe(200);
  });

  it('ends the old key after three days whether or not the new one was ever used, and takes it off the file at the next save', async () => {
    const first = await comeIn(DANA);
    const kept = Date.now();
    const lost = await comeIn(DANA);
    const cookie = await phoneCookie(first.key);
    const clock = vi.spyOn(Date, 'now');
    try {
      // Nearly three days on, and asked for once more meanwhile: the time counts from when the key was first kept.
      clock.mockReturnValue(kept + EARLIER_KEY_LIFE_MS - 3_600_000);
      expect((await getMe(first.key)).status).toBe(200);
      await comeIn(DANA, { key: first.key });
      expect((await saved()).phones[0].previous?.since).toBeLessThanOrEqual(kept + 1000);
      clock.mockReturnValue(kept + EARLIER_KEY_LIFE_MS + 3_600_000);
      await isRefused(await getMe(first.key), 'phone.unknown', 401);
      // A restart does not bring it back: the file's own time says it is over.
      __resetPhoneKeysForTests();
      await isRefused(await getMe(first.key), 'phone.unknown', 401);
      await isRefused(await getMe(lost.key), 'phone.unknown', 401);
      expect((await saved()).phones[0].previous).not.toBeNull();
      // The next save of anything takes it off, with what the old key had opened.
      const fresh = await comeIn(DANA);
      const now = (await saved()).phones[0];
      expect(now.previous?.since).toBeGreaterThan(kept + EARLIER_KEY_LIFE_MS);
      expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toBeNull();
      expect((await getMe(fresh.key)).status).toBe(200);
      expect((await saved()).phones[0].previous).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('is swept by a save that has nothing to do with it, and never outlives a clock that was set back', async () => {
    const first = await comeIn(DANA);
    const kept = Date.now();
    await comeIn(DANA);
    const other = await byPassword('Kitchen');
    const clock = vi.spyOn(Date, 'now');
    try {
      // The clock went back past when the key was kept: it cannot be told to be young, so it is over.
      clock.mockReturnValue(kept - 3_600_000);
      await isRefused(await getMe(first.key), 'phone.unknown', 401);
      clock.mockReturnValue(kept + EARLIER_KEY_LIFE_MS + 60_000);
      expect((await me.PUT(ask('/api/phone/me', { method: 'PUT', key: other.key, body: { name: 'Hall' } }))).status).toBe(200);
      expect((await saved()).phones.find(({ id }) => id === first.id)?.previous).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('saves that the new key arrived when it comes along with a pass that is then refused', async () => {
    const first = await comeIn(DANA);
    const again = await comeIn(DANA);
    expect((await saved()).phones[0].previous).not.toBeNull();
    await isRefused(await sendPass(`hst_${'n'.repeat(40)}`, { key: again.key }), 'phone.passRefused', 403);
    expect((await saved()).phones[0].previous).toBeNull();
    __resetPhoneKeysForTests();
    await isRefused(await getMe(first.key), 'phone.unknown', 401);
  });

  it('goes with the phone when it is removed, old key and all', async () => {
    const first = await comeIn(DANA);
    await comeIn(DANA);
    await removeOne(first.id);
    await isRefused(await getMe(first.key), 'phone.unknown', 401);
  });

  it('is the same phone: a new key, the old one over once the new one is used, and the rest kept', async () => {
    const first = await comeIn(DANA);
    await push.PUT(ask('/api/phone/push', { method: 'PUT', key: first.key, body: { token: 'ab'.repeat(32), environment: 'sandbox' } }));
    await me.PUT(ask('/api/phone/me', { method: 'PUT', key: first.key, body: { memberId: 'm1', choices: { notes: true }, quiet: { from: '21:00', to: '07:00' } } }));
    const cookie = await phoneCookie(first.key);
    const again = await comeIn(DANA, { name: undefined });
    expect(again.id).toBe(first.id);
    expect([again.key === first.key, again.sealKey === first.sealKey]).toEqual([false, false]);
    // What the old key opened before is over at once.
    expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toBeNull();
    expect(await (await getMe(again.key)).json()).toMatchObject({ push: { on: true } });
    await isRefused(await getMe(first.key), 'phone.unknown', 401);
    expect(await (await getMe(again.key)).json()).toMatchObject({ name: 'Dana iPhone', memberId: 'm1', choices: { notes: true }, quiet: { from: '21:00' } });
    expect((await saved()).phones).toMatchObject([{ id: first.id, push: { token: 'ab'.repeat(32) }, sealKey: again.sealKey }]);
    // Renamed here since. The app sends the name from its last sign-in every time.
    await me.PUT(ask('/api/phone/me', { method: 'PUT', key: again.key, body: { name: 'Hall phone' } }));
    const third = await comeIn(DANA);
    expect((await saved()).phones).toMatchObject([{ id: first.id, name: 'Hall phone' }]);
    // Somebody signed in to the account again and typed a name.
    await comeIn(DANA_AGAIN, { name: 'New name', key: third.key });
    expect((await saved()).phones).toMatchObject([{ id: first.id, name: 'New name' }]);
  });

  it('stays in kid view', async () => {
    const first = await comeIn(DANA);
    await view.PUT(ask('/api/phone/view', { method: 'PUT', key: first.key, body: { view: { kind: 'kid', memberId: 'm1' } } }));
    const again = await comeIn(DANA);
    expect(again.view).toEqual({ kind: 'kid', memberId: 'm1', everybody: false });
    expect(await sessionIn(new Headers({ cookie: await phoneCookie(again.key), 'x-hs-remote': '1' }))).toMatchObject({ kind: 'kid' });
  });

  it('ends in one phone when two come at the same moment', async () => {
    const both = await Promise.all([comeIn(DANA), comeIn(DANA)]);
    expect((await saved()).phones).toHaveLength(1);
    expect(both[0].id).toBe(both[1].id);
    // One of the two keys is the newest. Once it has been used, it is the only one.
    const newest = (await saved()).phones[0].sealKey === both[0].sealKey ? 0 : 1;
    expect((await getMe(both[newest].key)).status).toBe(200);
    await isRefused(await getMe(both[1 - newest].key), 'phone.unknown', 401);
  });

  it('needs no room on a full list, and a new phone still does', async () => {
    const first = await comeIn(DANA);
    const cookie = await grownUp();
    for (let i = 0; i < 49; i += 1) await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: { name: `P${i}`, platform: 'ios' } }));
    expect((await comeIn(DANA)).id).toBe(first.id);
    await isRefused(await sendPass(passFor(SAM)), 'phone.tooMany', 409);
    expect((await saved()).phones).toHaveLength(50);
  });

  it('keeps the old key when the new one could not be saved', async () => {
    const first = await comeIn(DANA);
    const write = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    expect((await sendPass(passFor(DANA), { name: 'Other' })).status).toBeGreaterThanOrEqual(500);
    expect((await sendPass(passFor(SAM))).status).toBeGreaterThanOrEqual(500);
    write.mockRestore();
    expect(await (await getMe(first.key)).json()).toMatchObject({ name: 'Dana iPhone' });
    expect((await (await phones.GET(ask('/api/phones', { cookie: await grownUp() }))).json() as { phones: unknown[] }).phones).toHaveLength(1);
  });

  it('puts back all of it when the new key could not be saved: the entries folded in, the view, and the sign-in it had', async () => {
    const mine = await byPassword();
    const cookie = await phoneCookie(mine.key);
    const kid = await comeIn(DANA);
    await view.PUT(ask('/api/phone/view', { method: 'PUT', key: kid.key, body: { view: { kind: 'kid', memberId: 'm1' } } }));
    const sam = await comeIn(SAM);
    const before = phonesUnder((await currentSignInMark())!).map((phone) => structuredClone(phone));

    const write = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    // Would fold the kid's entry into the phone that sent its key, and take its view.
    expect((await sendPass(passFor(DANA), { key: mine.key })).status).toBeGreaterThanOrEqual(500);
    // Would turn away the account sign-in this phone had.
    expect((await sendPass(passFor(DANA_AGAIN), { key: sam.key })).status).toBeGreaterThanOrEqual(500);
    write.mockRestore();

    const lastSeen = ({ lastSeenAt: _at, ...rest }: PhoneEntry) => rest;
    expect(phonesUnder((await currentSignInMark())!).map(lastSeen)).toEqual(expect.arrayContaining(before.map(lastSeen)));
    expect(phonesUnder((await currentSignInMark())!)).toHaveLength(3);
    // What its pages had goes on, as nothing happened to it.
    expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toMatchObject({ kind: 'phone' });
    // The next save that works writes none of what failed.
    await me.PUT(ask('/api/phone/me', { method: 'PUT', key: mine.key, body: { name: 'Renamed' } }));
    const file = await saved();
    expect(file.turnedAway).toEqual([]);
    expect(file.phones.map(({ id, signIn, view: held }) => [id, signIn, (held as { kind: string }).kind]).sort()).toEqual([[mine.id, null, 'grownUp'], [kid.id, DANA, 'kid'], [sam.id, SAM, 'grownUp']].sort());
    // And the sign-in it had still brings that phone in.
    expect((await comeIn(SAM)).id).toBe(sam.id);
  });

  it('needs a name only for a phone that is new', async () => {
    await isRefused(await sendPass(passFor(DANA), { name: undefined }), 'phone.nameMissing', 400);
  });

  it('cannot turn a key that is being replaced into a sign-in that lasts', async () => {
    const first = await comeIn(DANA);
    // Long enough since the last save that using the key saves again, which is when the new key is made.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 });
    const open = fs.open.bind(fs);
    let again: Promise<Made> | null = null;
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      if (!again && String(args[0]).includes('phone-keys')) {
        again = comeIn(DANA);
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      return open(...args);
    });
    // The old key is still good while nobody has used the new one, so it may open the pages.
    const cookie = cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key: first.key })));
    expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toMatchObject({ kind: 'phone' });
    // The new key is used, and what the old one opened meanwhile ends with it.
    expect((await getMe((await again!).key)).status).toBe(200);
    expect(await sessionIn(new Headers({ cookie, 'x-hs-remote': '1' }))).toBeNull();
    await isRefused(await session.POST(ask('/api/phone/session', { method: 'POST', key: first.key })), 'phone.unknown', 401);
  });

  it('listed twice by hand is one again, in kid view if either was, and both go when it is removed', async () => {
    const twice = async () => {
      const file = await saved();
      const [one] = file.phones;
      await fs.writeFile(data('phone-keys.json'), JSON.stringify({ ...file, phones: [one, { ...one, id: 'b'.repeat(24), view: { kind: 'kid', memberId: null, everybody: true } }] }));
    };
    const first = await comeIn(DANA);
    await twice();
    expect((await comeIn(DANA, { key: first.key })).view).toMatchObject({ kind: 'kid', everybody: true });
    expect((await saved()).phones).toHaveLength(1);
    await twice();
    await removeOne(first.id);
    expect((await saved()).phones).toEqual([]);
    await isTurnedAway(DANA);
  });
});

describe('a phone that sends its key', () => {
  it('is that phone under its new account sign-in, and removing it turns both away', async () => {
    const first = await comeIn(DANA);
    await me.PUT(ask('/api/phone/me', { method: 'PUT', key: first.key, body: { memberId: 'm1' } }));
    const again = await comeIn(DANA_AGAIN, { key: first.key });
    expect(again.id).toBe(first.id);
    expect(await saved()).toMatchObject({ phones: [{ id: first.id, signIn: DANA_AGAIN, memberId: 'm1' }], turnedAway: [DANA] });
    await isTurnedAway(DANA);
    expect((await getMe(again.key)).status).toBe(200);
    await isRefused(await getMe(first.key), 'phone.unknown', 401);
    await removeOne(first.id);
    await isTurnedAway(DANA);
    await isTurnedAway(DANA_AGAIN);
    __resetPhoneKeysForTests();
    await isTurnedAway(DANA_AGAIN);
  });

  it('takes one that came with the password along, in its view, on a full list too', async () => {
    const first = await byPassword();
    const cookie = await grownUp();
    for (let i = 0; i < 49; i += 1) await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie, body: { name: `P${i}`, platform: 'ios' } }));
    await view.PUT(ask('/api/phone/view', { method: 'PUT', key: first.key, body: { view: { kind: 'kid', everybody: true } } }));
    const again = await comeIn(DANA, { key: first.key, name: undefined });
    expect(again).toMatchObject({ id: first.id, view: { kind: 'kid', everybody: true } });
    const file = await saved();
    expect([file.phones.length, file.turnedAway]).toEqual([50, []]);
    await removeOne(first.id);
    await isTurnedAway(DANA);
  });

  it('ends with one when the account sign-in has an entry of its own', async () => {
    const byKey = await byPassword();
    await comeIn(DANA);
    const one = await comeIn(DANA, { key: byKey.key });
    expect(one.id).toBe(byKey.id);
    expect((await saved()).phones).toMatchObject([{ id: byKey.id, signIn: DANA }]);
    expect((await saved()).phones).toHaveLength(1);
  });

  it('is ignored when the key is not good', async () => {
    const first = await comeIn(DANA);
    for (const key of [`hsp_${first.id}_${'0'.repeat(64)}`, 'nonsense', first.key.toUpperCase()]) {
      const other = await comeIn(SAM, { key });
      expect(other.id).not.toBe(first.id);
    }
    expect((await getMe(first.key)).status).toBe(200);
  });

  it('keeps its key when the account sign-in it sends was turned away', async () => {
    const lost = await comeIn(DANA);
    await removeOne(lost.id);
    const other = await comeIn(SAM);
    await isRefused(await sendPass(passFor(DANA), { key: other.key }), 'phone.signInAgain', 403);
    await isRefused(await sendPass(`hst_${'z'.repeat(40)}`, { key: other.key }), 'phone.passRefused', 403);
    expect((await getMe(other.key)).status).toBe(200);
    expect((await saved()).phones).toMatchObject([{ id: other.id, signIn: SAM }]);
  });

  it('removed while its new pass is checked, takes the new account sign-in with it', async () => {
    for (const start of [() => comeIn(DANA), () => byPassword()]) {
      const first = await start();
      const signIn = `${DANA_AGAIN}-${first.id}`;
      meanwhile = () => removeOne(first.id);
      await isRefused(await sendPass(passFor(signIn), { key: first.key }), 'phone.signInAgain', 403);
      await isTurnedAway(signIn);
      expect((await saved()).phones).toEqual([]);
    }
  });
});

describe('what turns an account sign-in away', () => {
  const ways: Record<string, (id: string) => Promise<unknown>> = {
    'a grown-up removing the phone': (id) => removeOne(id),
    'sign everyone out': () => signOutEverywhere(),
    'a new password': async () => { await password.POST(ask('/api/auth/password', { method: 'POST', cookie: await grownUp(), body: { currentPassword: PASSWORD, newPassword: 'another-long-password' } })); },
    'no password, and then one again': async () => {
      await password.POST(ask('/api/auth/password', { method: 'POST', cookie: await grownUp(), body: { action: 'disable', currentPassword: PASSWORD } }));
      await isRefused(await sendPass(passFor(DANA)), 'phone.noPassword', 409);
      await setPassword(PASSWORD);
    },
    'the reset script, and then a new password': async () => { await resetScript(); await setPassword(PASSWORD); },
    'another password file put in place by hand': async () => {
      await fs.writeFile(data('auth.json'), JSON.stringify({ ...await readAuthState(), cookieSecret: 'f'.repeat(64) }));
      expect((await saved()).phones).toHaveLength(1);
    },
  };
  for (const [what, doIt] of Object.entries(ways)) {
    it(`${what}, with the service out of reach, also after a restart`, async () => {
      const { id, key } = await comeIn(DANA);
      insteadOf = () => { throw new TypeError('no line'); };
      await doIt(id);
      insteadOf = null;
      expect((await getMe(key)).status).toBe(401);
      await isTurnedAway(DANA);
      __resetPhoneKeysForTests();
      await isTurnedAway(DANA);
      // Somebody else coming in, by either way, does not make the hub forget.
      await comeIn(SAM);
      await isTurnedAway(DANA);
      __resetPhoneKeysForTests();
      await isTurnedAway(DANA);
      expect((await saved()).turnedAway).toEqual([DANA]);
      // Signing in to the account again is a new one.
      await comeIn(DANA_AGAIN);
    });
  }

  it('is remembered when the next phone comes with the password', async () => {
    await comeIn(DANA);
    await fs.writeFile(data('auth.json'), JSON.stringify({ ...await readAuthState(), cookieSecret: 'f'.repeat(64) }));
    clearAuthCache();
    await byPassword();
    expect(await saved()).toMatchObject({ phones: [{ signIn: null }], turnedAway: [DANA] });
    await isTurnedAway(DANA);
  });

  it('is not the phone signing itself out', async () => {
    const { key } = await comeIn(DANA);
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key }))).status).toBe(200);
    expect((await saved()).turnedAway).toEqual([]);
    await comeIn(DANA);
  });

  it('forgets none of them, and with a full list lets nobody new in but by the password', async () => {
    const mine = await comeIn(DANA);
    const file = await saved();
    const full = Array.from({ length: 5000 }, (_, i) => `turned-away-${i}`);
    await fs.writeFile(data('phone-keys.json'), JSON.stringify({ ...file, turnedAway: full }));
    await isTurnedAway(full[0]);
    // Its own code, so the app can say "use the password" and not "remove a phone".
    await isRefused(await sendPass(passFor(SAM)), 'phone.usePassword', 409);
    await isRefused(await sendPass(passFor(SAM), { key: mine.key }), 'phone.usePassword', 409);
    const again = await comeIn(DANA);
    expect((await byPassword()).key).toEqual(expect.any(String));
    await removeOne(again.id);
    // Still added, and with no phone from the account left the service is not even asked.
    expect((await saved()).turnedAway).toEqual([...full, DANA]);
    await isRefused(await sendPass(passFor(DANA)), 'phone.usePassword', 409);
  });
});

describe('an account sign-in from before everybody was signed out', () => {
  const HOUR = 3_600_000;
  let clock: number;
  beforeEach(() => {
    clock = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: clock });
  });
  const later = (ms: number) => vi.setSystemTime(clock += ms);
  const signOut: Record<string, () => Promise<unknown>> = {
    'a new password': () => setPassword('another-long-password'),
    'sign everyone out': signOutEverywhere,
    'no password, and then one again': async () => { await clearPassword(); await setPassword(PASSWORD); },
  };

  for (const [what, doIt] of Object.entries(signOut)) {
    it(`brings no phone in after ${what}, though it was not on the list by then`, async () => {
      // In once, a look around, and off the list again by itself.
      const { key } = await comeIn(DANA);
      expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key }))).status).toBe(200);
      await doIt();
      later(HOUR);
      ages.set(DANA, HOUR + 1);
      // Nor one this hub has never seen.
      ages.set(SAM, 300 * HOUR);
      for (const signIn of [DANA, SAM]) await isTurnedAway(signIn);
      expect((await saved()).phones).toEqual([]);
      // Signed in to the account since then: welcome.
      ages.set(DANA_AGAIN, HOUR - 1);
      await comeIn(DANA_AGAIN);
    });
  }

  it('still renews a phone that came in with the password since', async () => {
    await setPassword(PASSWORD);
    later(HOUR);
    ages.set(DANA, 2 * HOUR);
    const phone = await byPassword();
    expect((await comeIn(DANA, { key: phone.key })).id).toBe(phone.id);
  });

  it('is fine when the hub got its first password after it', async () => {
    await fs.rm(data('auth.json'));
    clearAuthCache();
    ages.set(DANA, HOUR);
    await setPassword(PASSWORD);
    later(1);
    await comeIn(DANA);
  });

  it('does not keep everybody out when the clock was wrong at the time', async () => {
    vi.setSystemTime(clock + 9000 * HOUR);
    await setPassword('another-long-password');
    vi.setSystemTime(clock);
    ages.set(DANA, 1000);
    await comeIn(DANA);
  });
});

describe('asking the account which phones are still signed in', () => {
  it('signs out the ones that were ended there, and only those', async () => {
    const dana = await comeIn(DANA);
    const sam = await comeIn(SAM);
    const typed = await byPassword();
    ended.add(DANA);
    asked = [];
    await checkPhoneSignIns();
    expect(asked).toEqual([{ url: 'https://service.example/v1/hub/sign-ins', authorization: `Bearer ${HUB_KEY}`, body: { signIns: [DANA, SAM] } }]);
    expect(await Promise.all([dana, sam, typed].map(async ({ key }) => (await getMe(key)).status))).toEqual([401, 200, 200]);
    await isTurnedAway(DANA);
    await auditLog.writeQueue;
    expect(await fs.readFile(data('audit.log'), 'utf8')).toContain(`{"action":"phone_signed_out","phone":"${dana.id}","through":"account"`);
  });

  it('asks in pieces of fifty however many phones there are, since the service takes no more at once', async () => {
    await comeIn(DANA);
    const file = await saved();
    const [one] = file.phones;
    const many = Array.from({ length: 120 }, (_, i) => ({ ...one, id: i.toString(16).padStart(24, '0'), signIn: `account-sign-in-${String(i).padStart(4, '0')}` }));
    await fs.writeFile(data('phone-keys.json'), JSON.stringify({ ...file, phones: many }));
    __resetPhoneKeysForTests();
    // One in the last piece was ended on the account.
    ended.add(many[119].signIn!);
    asked = [];
    await checkPhoneSignIns();
    const pieces = asked.map(({ body }) => (body as { signIns: string[] }).signIns);
    expect(pieces.map((piece) => piece.length)).toEqual([50, 50, 20]);
    expect(pieces.flat()).toEqual(many.map(({ signIn }) => signIn));
    expect((await saved()).phones).toHaveLength(119);
    expect((await saved()).turnedAway).toContain(many[119].signIn);
  });

  it('says so in the log when the service refuses, without the hub key or a sign-in in it', async () => {
    await comeIn(DANA);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    insteadOf = () => json(400, { error: { code: 'request.invalid', message: 'Too many.' } });
    await checkPhoneSignIns();
    const lines = JSON.stringify(warned.mock.calls);
    expect(lines).toContain('request.invalid');
    expect(lines).not.toContain('hsk_');
    expect(lines).not.toContain(DANA);
  });

  it('signs nobody out on anything but a clear answer', async () => {
    const { key } = await comeIn(DANA);
    ended.add(DANA);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const answers: (() => Response)[] = [
      () => { throw new TypeError('no line'); },
      () => new Response('<html>', { status: 200 }),
      () => json(401, { error: { code: 'hub.notRecognised' }, ended: [DANA] }),
      () => json(404, { error: { code: 'request.notFound' } }),
      ...[{}, { ended: DANA }, { ended: [7, DANA] }, { ended: ['somebody-elses'] }].map((body) => () => json(200, body)),
    ];
    for (const answer of answers) {
      insteadOf = answer;
      await checkPhoneSignIns();
      expect((await getMe(key)).status).toBe(200);
    }
  });

  it('leaves a phone alone that signed in to the account again meanwhile', async () => {
    const first = await comeIn(DANA);
    ended.add(DANA);
    let again: Made | null = null;
    insteadOf = async () => {
      insteadOf = null;
      again = await comeIn(DANA_AGAIN, { key: first.key });
      return json(200, { ended: [DANA] });
    };
    await checkPhoneSignIns();
    expect((await getMe(again!.key)).status).toBe(200);
  });

  it('asks nothing when no phone came through the account, or the hub is not linked', async () => {
    await byPassword();
    await checkPhoneSignIns();
    await comeIn(DANA);
    asked = [];
    await seedDataFile('data/remote-access.json', { linking: null, linked: null, ended: null, access: null });
    await checkPhoneSignIns();
    expect(asked).toEqual([]);
  });
});

describe('while the pass is being checked', () => {
  it('a phone removed is not let back in', async () => {
    const { id } = await comeIn(DANA);
    meanwhile = () => removeOne(id);
    await isTurnedAway(DANA);
    expect((await saved()).phones).toEqual([]);
  });

  const changes: Record<string, [() => Promise<unknown>, string, number]> = {
    'a new password': [() => setPassword('another-long-password'), 'phone.signInAgain', 403],
    'sign everyone out': [signOutEverywhere, 'phone.signInAgain', 403],
    'the reset script': [resetScript, 'phone.noPassword', 409],
  };
  for (const [what, [change, code, status]] of Object.entries(changes)) {
    it(`${what} refuses it, and turns it away from then on`, async () => {
      meanwhile = change;
      await isRefused(await sendPass(passFor(DANA)), code, status);
      expect((await saved()).phones).toEqual([]);
      if (status === 409) await setPassword(PASSWORD);
      await isTurnedAway(DANA);
    });
  }

  it('a phone that came in under the new password meanwhile is left alone', async () => {
    let other: Made | null = null;
    meanwhile = async () => {
      await setPassword(PASSWORD);
      other = await byPassword();
    };
    await isRefused(await sendPass(passFor(DANA)), 'phone.signInAgain', 403);
    expect((await getMe(other!.key)).status).toBe(200);
  });

  it('signing everyone out a second time in the same second counts too', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    await signOutEverywhere();
    meanwhile = signOutEverywhere;
    await isTurnedAway(DANA);
  });

  it('a password changed or a phone removed while the key is being saved hands out no key', async () => {
    const whileSaving = async (doIt: () => Promise<unknown>) => {
      const open = fs.open.bind(fs);
      let done = false;
      let change: Promise<unknown> = Promise.resolve();
      const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
        if (!done && String(args[0]).includes('phone-keys')) {
          done = true;
          // Not waited for: it takes its turn behind this very save.
          change = doIt();
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        return open(...args);
      });
      const res = await sendPass(passFor(DANA));
      await change;
      spy.mockRestore();
      expect(done).toBe(true);
      return res;
    };
    const { id } = await comeIn(DANA);
    const cookie = await grownUp();
    await isRefused(await whileSaving(() => onePhone.DELETE(ask(`/api/phones/${id}`, { method: 'DELETE', cookie }), { params: Promise.resolve({ id }) })), 'phone.signInAgain', 403);
    expect((await saved()).phones).toEqual([]);

    await fs.rm(data('phone-keys.json'));
    __resetPhoneKeysForTests();
    await isRefused(await whileSaving(resetScript), 'phone.noPassword', 409);
    expect(await saved()).toMatchObject({ phones: [], turnedAway: [DANA] });
  });
});

describe('what nobody gets to see', () => {
  it('keeps the pass, the keys and the account sign-in out of every answer, log, audit line and backup', async () => {
    const lines: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...args) => { lines.push(args); });
    const passesSent = [passFor(DANA), passFor(DANA_AGAIN), passFor(DANA), `hst_${'z'.repeat(40)}`];
    const answers: string[] = [];
    const send = async (pass: string, key?: string) => {
      const res = await sendPass(pass, { key });
      const text = await res.text();
      answers.push(res.ok ? JSON.stringify({ ...JSON.parse(text) as Made, key: '', sealKey: '' }) : text);
      return res.ok ? JSON.parse(text) as Made : null;
    };
    const first = await send(passesSent[0]);
    const again = await send(passesSent[1], first!.key);
    await send(passesSent[2]);
    await send(passesSent[3]);
    insteadOf = () => { throw new TypeError(`failed for ${HUB_KEY}`); };
    await send(passFor(SAM));

    const cookie = await grownUp();
    const list = await (await phones.GET(ask('/api/phones', { cookie }))).text();
    const mine = await (await getMe(again!.key)).text();
    const backups = await (await backup.GET(ask('/api/backup', { cookie }))).text() + await (await backupKeys.POST(ask('/api/backup/credentials', { method: 'POST', cookie, body: {} }))).text();
    await removeOne(first!.id);
    await auditLog.writeQueue;
    const audited = await fs.readFile(data('audit.log'), 'utf8');
    expect(audited).toContain(`{"action":"phone_signed_in","phone":"${first!.id}","through":"account"`);
    // The keys are in it, without the secret that signs sign-ins.
    expect(backups).toContain('passwordHash');
    expect(backups).not.toContain('cookieSecret');
    const seen = [...answers, list, mine, backups, audited, JSON.stringify(lines, (_key, value: unknown) => (value instanceof Error ? value.stack : value))].join('\n');
    for (const secret of [...passesSent, HUB_KEY, DANA, DANA_AGAIN, first!.key.split('_')[2], again!.key.split('_')[2], first!.sealKey, again!.sealKey, 'signIn"', 'turnedAway']) expect(seen).not.toContain(secret);
  });
});

describe('through the remote door', () => {
  it('passes with no sign-in, with the phone\'s key along, and with a small body only', async () => {
    const reached: string[] = [];
    const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
    const hub = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        reached.push(`${req.method} ${req.url} ${req.headers.authorization ?? 'no key'} ${req.headers[DOOR_SECRET_HEADER]}`);
        res.end('{}');
      });
    });
    const keyChecks = vi.fn((authorization: string, guesser: string) => checkPhoneKey(authorization, guesser, 'remote'));
    const door = createRemoteDoor({ appPort: await listen(hub), secret: 's', password: passwordForOutside, signedIn: async () => null, phoneKey: keyChecks });
    const port = await listen(door);
    const knock = (method: string, url: string, body = '', headers: Record<string, string> = {}) => new Promise<number>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: url, method, agent: false, headers: { 'content-length': String(body.length), ...headers } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      req.on('error', reject);
      req.end(body);
    });
    try {
      expect(await knock('POST', '/api/phone/sign-in', '{}')).toBe(200);
      for (let i = 0; i < 12; i += 1) expect(await knock('POST', '/api/phone/sign-in', '{}', { authorization: 'Bearer hsp_x' })).toBe(200);
      expect(reached.slice(0, 2)).toEqual(['POST /api/phone/sign-in no key s', 'POST /api/phone/sign-in Bearer hsp_x s']);
      expect(keyChecks).not.toHaveBeenCalled();
      reached.length = 0;
      expect(await knock('POST', '/api/phone/sign-in', 'x'.repeat(9 * 1024))).toBe(413);
      for (const [method, url] of [['GET', '/api/phone/sign-in'], ['PUT', '/api/phone/sign-in'], ['POST', '/api/phone/sign-in/'], ['POST', '/api/phone/sign-in/x'], ['POST', '/api//phone/sign-in']]) expect(await knock(method, url), `${method} ${url}`).toBe(401);
      await setPassword('short-pw1');
      expect(await knock('POST', '/api/phone/sign-in', '{}')).toBe(403);
      expect(reached).toEqual([]);
    } finally {
      for (const server of [door, hub]) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
    }
  });
});

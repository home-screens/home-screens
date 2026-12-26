/**
 * What every route under `/api/phone/` does to its answer: an app too old is
 * told to update, and a refusal's sentence is in the household's language.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import * as login from '@/app/api/auth/login/route';
import * as hello from '../hello/route';
import * as keys from '../keys/route';
import * as me from '../me/route';
import * as signInRoute from '../sign-in/route';
import { clearAuthCache, setPassword } from '@/lib/auth';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { __resetPassTriesForTests } from '@/lib/pass-tries';
import { bodyInHouseholdWords, bodyWithCode } from '@/lib/phone-answer';
import { appTooOld, MIN_APP } from '@/lib/phone-app';
import { __resetPhoneKeysForTests } from '@/lib/phone-keys-file';
import { codeForBareAnswer } from '@/lib/phone-refusals';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';

let visitor = 0;
function ask(url: string, init: { method?: string; key?: string; cookie?: string; body?: unknown; agent?: string; throughDoor?: boolean } = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? 'GET',
    headers: {
      [CLIENT_IP_HEADER]: `192.168.9.${visitor}`,
      // A pass is taken through the remote door only.
      ...(init.throughDoor ? { 'x-hs-remote': '1' } : {}),
      ...(init.agent ? { 'user-agent': init.agent } : {}),
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const speak = async (locale: string | undefined) => {
  await seedDataFile('data/config.json', { version: 1, screens: [], settings: { ...(locale ? { locale } : {}), calendar: {} } });
  __resetConfigReadCacheForTests();
};
const said = async (res: Response) => [res.status, await res.json() as { error: string; code?: string; params?: unknown }] as const;
const grownUp = async () => (await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD } }))).headers.get('set-cookie')!.split(';')[0];

beforeEach(async () => {
  visitor += 1;
  for (const name of ['auth.json', 'phone-keys.json', 'remote-access.json']) await fs.rm(path.join(process.cwd(), 'data', name), { force: true });
  __resetPhoneKeysForTests();
  __resetPassTriesForTests();
  clearAuthCache();
  await setPassword(PASSWORD);
  await speak('de-DE');
});

describe('a refusal on the phone app\'s routes', () => {
  it('is said in the household\'s language, and the code and what goes with it stay as they are', async () => {
    const [status, body] = await said(await me.GET(ask('/api/phone/me', { key: `hsp_${'a'.repeat(24)}_${'b'.repeat(64)}` })));
    expect([status, body.code]).toEqual([401, 'phone.unknown']);
    expect(body.error).toBe('Dieses Handy ist nicht mehr angemeldet. Melde dich in der Home Screens-App wieder an.');

    await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await grownUp(), body: { name: 'Küche', platform: 'ios' } }));
    const { phones } = JSON.parse(await fs.readFile(path.join(process.cwd(), 'data', 'phone-keys.json'), 'utf8')) as { phones: unknown[] };
    await fs.writeFile(path.join(process.cwd(), 'data', 'phone-keys.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(path.join(process.cwd(), 'data', 'phone-keys.json'), 'utf8')), phones: Array.from({ length: 50 }, (_, at) => ({ ...(phones[0] as object), id: at.toString(16).padStart(24, '0') })) }));
    __resetPhoneKeysForTests();
    const full = await said(await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await grownUp(), body: { name: 'Flur', platform: 'ios' } })));
    expect(full).toEqual([409, { error: 'Es sind schon 50 Handys angemeldet, mehr passen nicht. Ein Erwachsener kann in den Einstellungen von Home Screens eins entfernen.', code: 'phone.tooMany', params: { max: 50 } }]);
  });

  it('is said that way on the routes that are open before anybody is signed in too', async () => {
    const noSense = await said(await hello.POST(ask('/api/phone/hello', { method: 'POST', body: { phone: 'a'.repeat(24), nonce: 'x' } })));
    expect(noSense).toEqual([400, { error: expect.stringMatching(/^Home Screens konnte damit nichts anfangen\./), code: 'phone.badRequest' }]);
    const notLinked = await said(await signInRoute.POST(ask('/api/phone/sign-in', { method: 'POST', throughDoor: true, body: { pass: `hst_${'p'.repeat(40)}`, name: 'iPhone', platform: 'ios' } })));
    expect([notLinked[0], notLinked[1].code]).toEqual([409, 'phone.hubNotLinked']);
    expect(notLinked[1].error).toMatch(/^Dieses Home Screens ist nicht mehr mit deinem Konto verknüpft\./);
  });

  it('follows the household when it changes its language, and is English for one that never chose', async () => {
    const ask401 = async () => (await said(await me.GET(ask('/api/phone/me', { key: 'nonsense' }))))[1].error;
    await speak('fr-FR');
    expect(await ask401()).toBe('Ce téléphone n\'est plus connecté. Reconnecte-toi dans l\'appli Home Screens.');
    await speak(undefined);
    expect(await ask401()).toBe('This phone is not signed in any more. Sign in again in the Home Screens app.');
  });

  it('keeps the hub\'s own sentence for a code with no words, and leaves an answer that is no refusal alone', async () => {
    expect(await bodyInHouseholdWords({ error: 'Made up.', code: 'phone.neverHeardOfIt' })).toEqual({ error: 'Made up.', code: 'phone.neverHeardOfIt' });
    expect(await bodyInHouseholdWords({ error: 'No code.' })).toEqual({ error: 'No code.' });
    // A refusal from a store a phone route calls into is found where every refusal's sentence is.
    expect((await bodyInHouseholdWords({ error: 'Full.', code: 'storage.full' })).error).toMatch(/^Home Screens kann/);
    const fine = await hello.GET(ask('/api/phone/hello'));
    expect([fine.status, await fine.json()]).toEqual([200, { app: 1, password: true, name: expect.any(String) }]);
  });
});

describe('an answer that left a phone route with no code', () => {
  it('is given the code its status stands for, and nothing when the status stands for none', () => {
    expect([400, 413, 500].map(codeForBareAnswer)).toEqual(['phone.badRequest', 'phone.tooLarge', 'phone.failed']);
    // The two the remote door says itself. A bare 401 is never `phone.unknown`, which makes the app forget its key.
    expect([401, 502].map(codeForBareAnswer)).toEqual(['auth.signInNeeded', 'phone.notAnswering']);
    expect([403, 404, 409, 429, 503].map(codeForBareAnswer)).toEqual(Array(5).fill(null));
    expect(bodyWithCode({ error: 'Invalid JSON body' }, 400)).toEqual({ error: 'Invalid JSON body', code: 'phone.badRequest' });
    // One that has a code keeps it, whatever its status.
    expect(bodyWithCode({ error: 'Full.', code: 'storage.full' }, 500)).toEqual({ error: 'Full.', code: 'storage.full' });
    expect(bodyWithCode({ error: 'Not here.' }, 404)).toEqual({ error: 'Not here.' });
  });

  const raw = (url: string, body: string, init: { cookie?: string; key?: string; throughDoor?: boolean } = {}) => new NextRequest(`http://localhost${url}`, {
    method: 'POST',
    headers: { [CLIENT_IP_HEADER]: `192.168.9.${visitor}`, ...(init.throughDoor ? { 'x-hs-remote': '1' } : {}), ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.key ? { authorization: `Bearer ${init.key}` } : {}) },
    body,
  });

  it('says a body that is not JSON was not understood, in the household\'s language', async () => {
    const answers = [
      await keys.POST(raw('/api/phone/keys', '{ not json', { cookie: await grownUp() })),
      await signInRoute.POST(raw('/api/phone/sign-in', 'pass=1', { throughDoor: true })),
    ];
    for (const answer of answers) {
      const [status, body] = await said(answer);
      expect([status, body.code, body.error]).toEqual([400, 'phone.badRequest', 'Home Screens konnte damit nichts anfangen. Versuch es noch einmal, und aktualisiere die App, wenn es wieder passiert.']);
    }
  });

  it('says a body that is too large is too much, with a code of its own', async () => {
    const [status, body] = await said(await signInRoute.POST(raw('/api/phone/sign-in', JSON.stringify({ pass: 'x'.repeat(200_000) }), { throughDoor: true })));
    expect([status, body]).toEqual([413, { error: 'Das ist zu viel auf einmal. Versuch es mit etwas Kleinerem.', code: 'phone.tooLarge' }]);
  });

  it('says something went wrong for a failure nobody planned for, and nothing about what it was', async () => {
    const made = await (await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await grownUp(), body: { name: 'Küche', platform: 'ios' } }))).json() as { key: string };
    // The family file is a folder: reading it fails in a way no route expects.
    await fs.rm(path.join(process.cwd(), 'data', 'family.json'), { force: true });
    await fs.mkdir(path.join(process.cwd(), 'data', 'family.json'));
    try {
      const [status, body] = await said(await me.GET(ask('/api/phone/me', { key: made.key })));
      expect([status, body]).toEqual([500, { error: 'Etwas ist schiefgelaufen. Versuch es noch einmal.', code: 'phone.failed' }]);
    } finally {
      await fs.rm(path.join(process.cwd(), 'data', 'family.json'), { recursive: true, force: true });
    }
  });
});

describe('an app too old for this hub', () => {
  it('reads the number the app says it is, and nothing from anything else', () => {
    expect(MIN_APP).toBe(1);
    // Read as 12 and as 3: older than 13 and than 4, not older than 12 and than 3.
    expect([appTooOld('Mozilla/5.0 (iPhone) HomeScreensApp/12 HomeScreensSeveral/1', 13), appTooOld('Mozilla/5.0 (iPhone) HomeScreensApp/12 HomeScreensSeveral/1', 12)]).toEqual([true, false]);
    expect([appTooOld('HomeScreensApp/3.4.1 (iPhone; iOS 19.0)', 4), appTooOld('HomeScreensApp/3.4.1 (iPhone; iOS 19.0)', 3)]).toEqual([true, false]);
    for (const other of [null, undefined, '', 'Mozilla/5.0', 'HomeScreensApp/', 'HomeScreensApp/x', 'NotHomeScreensApp/0', 'HomeScreensApp/1x']) expect(appTooOld(other, 99), String(other)).toBe(false);
    expect(appTooOld('HomeScreensApp/0')).toBe(true);
    expect(appTooOld('HomeScreensApp/1')).toBe(false);
    expect(appTooOld('HomeScreensApp/4', 5)).toBe(true);
    expect(appTooOld('curl/8', 5)).toBe(false);
  });

  it('is told to update on every one of the app\'s routes, before anything else is looked at', async () => {
    const old = { agent: 'HomeScreensApp/0' };
    const answers = [
      await hello.GET(ask('/api/phone/hello', old)),
      await hello.POST(ask('/api/phone/hello', { ...old, method: 'POST', body: {} })),
      await me.GET(ask('/api/phone/me', { ...old, key: 'nonsense' })),
      await keys.POST(ask('/api/phone/keys', { ...old, method: 'POST', body: {} })),
      await signInRoute.POST(ask('/api/phone/sign-in', { ...old, method: 'POST', body: {} })),
    ];
    for (const answer of answers) {
      expect(await said(answer)).toEqual([426, { error: 'Diese Version der Home Screens-App ist zu alt. Aktualisiere die App und versuch es dann noch einmal.', code: 'app.tooOld', params: { min: 1 } }]);
    }
  });

  it('is not what an app that is new enough, or something that is not the app, is told', async () => {
    for (const agent of ['HomeScreensApp/1', 'HomeScreensApp/7.2', 'curl/8.4.0', undefined]) {
      expect((await hello.GET(ask('/api/phone/hello', { agent }))).status, String(agent)).toBe(200);
    }
  });
});

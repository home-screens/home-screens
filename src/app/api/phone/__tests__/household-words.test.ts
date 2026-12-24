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
import { bodyInHouseholdWords } from '@/lib/phone-answer';
import { appTooOld, MIN_APP } from '@/lib/phone-app';
import { __resetPhoneKeysForTests } from '@/lib/phone-keys-file';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';

let visitor = 0;
function ask(url: string, init: { method?: string; key?: string; cookie?: string; body?: unknown; agent?: string } = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? 'GET',
    headers: {
      [CLIENT_IP_HEADER]: `192.168.9.${visitor}`,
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

    const tooLong = await said(await keys.POST(ask('/api/phone/keys', { method: 'POST', cookie: await grownUp(), body: { name: 'x'.repeat(61), platform: 'ios' } })));
    expect(tooLong).toEqual([400, { error: 'Der Name eines Handys darf höchstens 60 Zeichen lang sein.', code: 'phone.nameTooLong', params: { max: 60 } }]);
  });

  it('is said that way on the routes that are open before anybody is signed in too', async () => {
    const atHome = await said(await hello.POST(ask('/api/phone/hello', { method: 'POST', body: { phone: 'a'.repeat(24), nonce: 'x' } })));
    expect(atHome[1]).toEqual({ error: 'Das geht nur über die Adresse, die euer Zuhause im Internet hat.', code: 'phone.onlyFromOutside' });
    const notLinked = await said(await signInRoute.POST(ask('/api/phone/sign-in', { method: 'POST', body: { pass: `hst_${'p'.repeat(40)}`, name: 'iPhone', platform: 'ios' } })));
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
    expect([fine.status, await fine.json()]).toEqual([200, { app: 1 }]);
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

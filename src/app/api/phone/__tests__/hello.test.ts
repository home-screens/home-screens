/** A phone asks a hub to show who it is before it sends its key. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import * as login from '@/app/api/auth/login/route';
import * as hello from '../hello/route';
import * as keys from '../keys/route';
import { clearAuthCache, clearPassword, setPassword } from '@/lib/auth';
import { currentSignInMark } from '@/lib/auth';
import { createPhone, phoneUsingKey, phoneWithKey } from '@/lib/phone-keys';
import { EARLIER_KEY_LIFE_MS, __resetPhoneKeysForTests } from '@/lib/phone-keys-file';
import { HOME_PROOF_USE, proofForPhone } from '@/lib/phone-proof';
import { DOOR_DIRECT_HEADER, REMOTE_HEADER } from '@/lib/remote-request';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';
const NONCE = Buffer.from([...Array(32).keys()]).toString('base64');
const HOST = 'smith.homescreens.link';

const request = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${url}`, { method: 'POST', headers, body: JSON.stringify(body) });
const askAt = (host: string, body: unknown, fromOutside = true) =>
  hello.POST(request('/api/phone/hello', body, { host, ...(fromOutside ? { [REMOTE_HEADER]: '1' } : {}) }));
const said = async (res: Response) => [res.status, (await res.json() as { code?: string }).code];

async function phoneIn(): Promise<{ id: string; sealKey: string }> {
  const cookie = (await login.POST(request('/api/auth/login', { password: PASSWORD }, { [REMOTE_HEADER]: '1' }))).headers.get('set-cookie')!.split(';')[0];
  return await (await keys.POST(request('/api/phone/keys', { name: 'iPhone', platform: 'ios' }, { cookie, [REMOTE_HEADER]: '1' }))).json() as { id: string; sealKey: string };
}

beforeEach(async () => {
  for (const name of ['auth.json', 'phone-keys.json']) await fs.rm(path.join(process.cwd(), 'data', name), { force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  await setPassword(PASSWORD);
});

it('works out the examples the apps are held to as well', () => {
  const phone = { id: '0123456789abcdef01234567', sealKey: Buffer.alloc(32, 7).toString('base64') };
  expect(proofForPhone(phone, NONCE, HOST)).toBe('w8hgA3iLrllgjhUfXpMn/6Il5DzL8jPlJj+pupXgMpg=');
  expect(proofForPhone(phone, NONCE, 'Localhost:4803')).toBe('1u/382qUU5QUZHomypIhUlc0weDY1leFCpy6Qza2gAM=');
});

describe('POST /api/phone/hello', () => {
  it('proves itself to a phone that is signed in, for the address it was asked at', async () => {
    const phone = await phoneIn();
    const res = await askAt(HOST, { phone: phone.id, nonce: NONCE });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOST) });
    // Passed on from somebody else's address, the answer is another one.
    const { proof } = await (await askAt('other.homescreens.link', { phone: phone.id, nonce: NONCE })).json() as { proof: string };
    expect(proof).not.toBe(proofForPhone(phone, NONCE, HOST));
  });

  describe('asked at the remote door itself, by something that is not the tunnel', () => {
    const OLD = 'old-name.homescreens.link';
    const straight = (host: string, body: unknown) => hello.POST(request('/api/phone/hello', body, { host, [REMOTE_HEADER]: '1', [DOOR_DIRECT_HEADER]: '1' }));
    const linkedAt = (address: string | null) => seedDataFile('data/remote-access.json', {
      linking: null, ended: null,
      linked: { hubKey: `hsk_${'k'.repeat(40)}`, label: 'Home', linkedAt: 1 },
      access: { wanted: true, stopped: null, failed: null, proved: true, address, cutOffOwed: false },
    });

    it('proves itself for the family\'s own address, never for one the caller names', async () => {
      await linkedAt(`https://${HOST}`);
      const phone = await phoneIn();
      // Somebody at home passes on a question a phone asked at the address the family used to have.
      const { proof } = await (await straight(OLD, { phone: phone.id, nonce: NONCE })).json() as { proof: string };
      expect(proof).not.toBe(proofForPhone(phone, NONCE, OLD));
      expect(proof).toBe(proofForPhone(phone, NONCE, HOST));
      // The tunnel says where a question was sent, and is taken at its word as before.
      expect(await (await askAt(OLD, { phone: phone.id, nonce: NONCE })).json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, OLD) });
    });

    it('answers for the address asked on a hub that has no address of its own to hold it to', async () => {
      const phone = await phoneIn();
      await fs.rm(path.join(process.cwd(), 'data', 'remote-access.json'), { force: true });
      expect(await (await straight(HOST, { phone: phone.id, nonce: NONCE })).json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOST) });
      await linkedAt(null);
      expect(await (await straight(HOST, { phone: phone.id, nonce: NONCE })).json()).toEqual({ app: 1, proof: proofForPhone(phone, NONCE, HOST) });
    });
  });

  it('also proves itself with the keys the phone had before, while the phone may not have got its new ones', async () => {
    const mark = (await currentSignInMark())!;
    const first = await createPhone({ name: 'iPhone', platform: 'ios', mark, signIn: 'account-sign-in-0001', door: 'remote' });
    const again = await createPhone({ name: 'iPhone', platform: 'ios', mark, signIn: 'account-sign-in-0001', door: 'remote' });
    const id = first.phone.id;
    expect(await (await askAt(HOST, { phone: id, nonce: NONCE })).json()).toEqual({
      app: 1,
      proof: proofForPhone({ id, sealKey: again.sealKey }, NONCE, HOST),
      previousProof: proofForPhone({ id, sealKey: first.sealKey }, NONCE, HOST),
    });
    // Asking proves nothing and uses nothing up: the old keys are still good afterwards.
    expect(phoneWithKey(`Bearer ${first.key}`, mark, 'remote')).not.toBeNull();
    // Once the new key has been used there is one proof again.
    // Looking a key up changes nothing either: only a request that acts on the new key ends the one before.
    expect(phoneWithKey(`Bearer ${again.key}`, mark, 'remote')).not.toBeNull();
    expect(await (await askAt(HOST, { phone: id, nonce: NONCE })).json()).toHaveProperty('previousProof');
    // Once the new key has been used there is one proof again.
    expect(await phoneUsingKey(`Bearer ${again.key}`, mark, 'remote')).not.toBeNull();
    expect(await (await askAt(HOST, { phone: id, nonce: NONCE })).json()).toEqual({ app: 1, proof: proofForPhone({ id, sealKey: again.sealKey }, NONCE, HOST) });
  });

  it('no longer proves itself with the keys from before once they have had their three days', async () => {
    const mark = (await currentSignInMark())!;
    const first = await createPhone({ name: 'iPhone', platform: 'ios', mark, signIn: 'account-sign-in-0001', door: 'remote' });
    const again = await createPhone({ name: 'iPhone', platform: 'ios', mark, signIn: 'account-sign-in-0001', door: 'remote' });
    const id = first.phone.id;
    const kept = Date.now();
    const clock = vi.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(kept + EARLIER_KEY_LIFE_MS - 60_000);
      expect(await (await askAt(HOST, { phone: id, nonce: NONCE })).json()).toHaveProperty('previousProof', proofForPhone({ id, sealKey: first.sealKey }, NONCE, HOST));
      clock.mockReturnValue(kept + EARLIER_KEY_LIFE_MS + 60_000);
      expect(await (await askAt(HOST, { phone: id, nonce: NONCE })).json()).toEqual({ app: 1, proof: proofForPhone({ id, sealKey: again.sealKey }, NONCE, HOST) });
    } finally {
      clock.mockRestore();
    }
  });

  it('names the address the request came to, not one it carries along', async () => {
    const phone = await phoneIn();
    const res = await hello.POST(request('/api/phone/hello', { phone: phone.id, nonce: NONCE, host: 'old.homescreens.link' }, { host: HOST, 'x-forwarded-host': 'old.homescreens.link', [REMOTE_HEADER]: '1' }));
    expect(await res.json()).toMatchObject({ proof: proofForPhone(phone, NONCE, HOST) });
  });

  it('does not know a phone that is not signed in, or not any more', async () => {
    const { id } = await phoneIn();
    expect(await said(await askAt(HOST, { phone: 'f'.repeat(24), nonce: NONCE }))).toEqual([401, 'phone.unknown']);
    await setPassword('another-long-password');
    expect(await said(await askAt(HOST, { phone: id, nonce: NONCE }))).toEqual([401, 'phone.unknown']);
    await clearPassword();
    expect(await said(await askAt(HOST, { phone: id, nonce: NONCE }))).toEqual([401, 'phone.unknown']);
  });

  it('answers at home with a proof made for another use, so what a request names there is never good outside', async () => {
    const phone = await phoneIn();
    const res = await askAt(HOST, { phone: phone.id, nonce: NONCE }, false);
    const { proof } = await res.json() as { proof: string };
    expect(res.status).toBe(200);
    expect(proof).toBe(proofForPhone(phone, NONCE, HOST, HOME_PROOF_USE));
    expect(proof).not.toBe(proofForPhone(phone, NONCE, HOST));
  });

  it('is let past the page gate with nothing, and that path alone', () => {
    const at = (url: string) => (proxy(request(url, {})) as Response);
    expect(at('/api/phone/hello').headers.get('x-middleware-next')).toBe('1');
    for (const url of ['/api/phone/hello/', '/api/phone/hello/x', '/api/phone/me']) expect(at(url).status, url).toBe(401);
  });

  it('takes nothing but an id and 32 random bytes', async () => {
    const { id } = await phoneIn();
    for (const body of [null, {}, { phone: id }, { phone: 7, nonce: NONCE }, { phone: id, nonce: 'AAEC' }, { phone: id, nonce: `${NONCE}\n${id}` }, { phone: id, nonce: [NONCE] }]) {
      expect(await said(await askAt(HOST, body)), JSON.stringify(body)).toEqual([400, 'phone.badRequest']);
    }
  });
});

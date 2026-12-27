/**
 * A hub that is put back on the release from before a phone could hold two
 * keys (an update that was undone, a test of this one) reads the file this
 * release wrote. That release knows one key per phone, `secretHash`, and no
 * doors. What it must still find there: the phones that came through the
 * account, with the key they hold for outside, and nothing that would make a
 * key for home good from outside.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createPhone, giveHomeKey } from '../phone-keys';
import { __resetPhoneKeysForTests, phoneKeysFile } from '../phone-keys-file';

const FILE = () => path.join(process.cwd(), 'data', 'phone-keys.json');
const MARK = 'm'.repeat(64);
const hash = (key: string) => crypto.createHash('sha256').update(key.split('_')[2]).digest('hex');

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * The older release's rule for one saved phone, copied from its
 * `cleanPhone` in `phone-keys-file.ts`: without an id, a `secretHash` and a
 * seal key an entry is dropped, and `secretHash` is the phone's one key.
 */
function olderCleanPhone(value: unknown): { id: string; secretHash: string; sealKey: string; signIn: string | null; previous: { secretHash: string } | null } | null {
  if (!value || typeof value !== 'object') return null;
  const phone = value as Record<string, unknown> & { previous?: Record<string, unknown> | null };
  if (!isText(phone.id) || !isText(phone.secretHash) || !isText(phone.sealKey)) return null;
  return {
    id: phone.id,
    secretHash: phone.secretHash,
    sealKey: phone.sealKey,
    signIn: isText(phone.signIn) ? phone.signIn : null,
    previous: phone.previous && isText(phone.previous.secretHash) && isText(phone.previous.sealKey) && Number.isSafeInteger(phone.previous.since)
      ? { secretHash: phone.previous.secretHash }
      : null,
  };
}

/** The older release's rule for the whole file: the same `phones` list, the same `signedInWith` and `turnedAway`. */
function olderParse(text: string) {
  const raw = JSON.parse(text) as { phones?: unknown[]; signedInWith?: unknown; turnedAway?: unknown };
  if (!raw || !Array.isArray(raw.phones)) throw new Error('not a list of phones');
  return { signedInWith: raw.signedInWith, turnedAway: raw.turnedAway, phones: raw.phones.map(olderCleanPhone).filter((phone) => phone !== null) };
}

beforeEach(async () => {
  await fs.rm(FILE(), { force: true });
  __resetPhoneKeysForTests();
});

describe('the phones file, read by the release from before a phone could hold two keys', () => {
  it('still names every phone that came through the account, by its key for outside', async () => {
    const dana = await createPhone({ name: 'Dana', platform: 'ios', mark: MARK, signIn: 'account-1', door: 'remote' });
    const sam = await createPhone({ name: 'Sam', platform: 'android', mark: MARK, signIn: 'account-2', door: 'remote' });
    // One of them has a key for home as well.
    const home = await giveHomeKey(sam.phone.id, MARK, { make: true });
    expect(home?.homeKey).toBeTruthy();

    const older = olderParse(await fs.readFile(FILE(), 'utf8'));
    expect(older.signedInWith).toBe(MARK);
    expect(older.phones).toEqual([
      { id: dana.phone.id, secretHash: hash(dana.key), sealKey: dana.sealKey, signIn: 'account-1', previous: null },
      { id: sam.phone.id, secretHash: hash(sam.key), sealKey: sam.sealKey, signIn: 'account-2', previous: null },
    ]);
    // The key for home is nowhere that release looks.
    expect(JSON.stringify(older)).not.toContain(hash(home!.homeKey!));
  });

  it('leaves out a phone that has a key for home alone: there it would be good from outside too', async () => {
    const atHome = await createPhone({ name: 'Kitchen tablet', platform: 'android', mark: MARK, door: 'home', installId: 'install-0001' });
    const away = await createPhone({ name: 'Dana', platform: 'ios', mark: MARK, signIn: 'account-1', door: 'remote' });

    const older = olderParse(await fs.readFile(FILE(), 'utf8'));
    expect(older.phones.map((phone) => phone.id)).toEqual([away.phone.id]);
    expect(JSON.stringify(older)).not.toContain(hash(atHome.key));
  });

  it('is read back by this release as it was, and what that release writes is read as keys for outside', async () => {
    const away = await createPhone({ name: 'Dana', platform: 'ios', mark: MARK, signIn: 'account-1', door: 'remote' });
    const home = await giveHomeKey(away.phone.id, MARK, { make: true });
    __resetPhoneKeysForTests();
    // `keys` says, whatever is beside it.
    expect(phoneKeysFile().phones.map((phone) => phone.keys)).toEqual([{ home: hash(home!.homeKey!), remote: hash(away.key) }]);
    expect(phoneKeysFile().phones[0]).not.toHaveProperty('secretHash');

    // That release writes back what it kept: one key, and no `keys`.
    const file = JSON.parse(await fs.readFile(FILE(), 'utf8')) as { phones: Array<Record<string, unknown>> };
    await fs.writeFile(FILE(), JSON.stringify({ ...file, phones: file.phones.map(({ keys: _keys, ...rest }) => rest) }));
    __resetPhoneKeysForTests();
    expect(phoneKeysFile().phones.map((phone) => phone.keys)).toEqual([{ home: null, remote: hash(away.key) }]);
  });
});

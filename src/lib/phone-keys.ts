/**
 * Signing phones in and out: every change to `data/phone-keys.json`.
 *
 * A phone proves itself with `Authorization: Bearer hsp_<id>_<secret>`, and
 * the hub keeps only a SHA-256 of the secret (`phone-keys-file.ts` holds the
 * list and how it is read).
 *
 * Each change is made in memory in one step, with nothing awaited between
 * looking and changing, and then saved. So two phones signing in together
 * cannot lose each other, and a removed phone is out before the answer to
 * "remove it" is even written. Unlike a wall, a change that could not be saved
 * is said to have failed: a phone that signed in and vanished at the next
 * restart, or came back after being removed, is worse than trying again.
 *
 * In no backup, and never restored: a key belongs to the phone it was handed to.
 *
 * A phone that came in through the account (`phone-account.ts`) keeps the id
 * of its account sign-in. When a grown-up ends the phone, that id goes on the
 * `turnedAway` list, because the phone still holds the account sign-in and
 * could otherwise fetch itself a new key. No id is ever taken off the list to
 * make room: an account sign-in lasts for as long as it is used, which the hub
 * cannot see, so even a very old one may still be good. The list is bounded
 * the other way round. Once it is full no new phone comes in through the
 * account, and the password still works.
 */
import crypto from 'node:crypto';
import { createJsonStore } from './json-store';
import { logger } from './logger';
import {
  PHONE_KEYS_PATH,
  hasUnsavedPhones,
  notePhonesChanged,
  notePhonesSaved,
  phoneChanges,
  phoneKeysFile,
  phonesUnder,
  phonesUnreadable,
  type PhoneEntry,
  type PhoneKeysFile,
  type PhonePlatform,
} from './phone-keys-file';
import { limitedAnswer, sameView, type PhoneView } from './phone-session-policy';
import { RefusalError } from './refusal';
import { safeEqual } from './signed-payload';

const log = logger('phone-keys');

/** Far more than a family has, and few enough that a run of made-up phones cannot fill the card. */
const MAX_PHONES = 50;
/** Decades of signing a big family out every month, and still a small file. */
const MAX_TURNED_AWAY = 5000;
/** "Last used" reaches the file at most this often. */
const LAST_SEEN_FLUSH_MS = 10 * 60 * 1000;

const store = createJsonStore<PhoneKeysFile | null>({
  path: PHONE_KEYS_PATH,
  defaultValue: null,
  chmod: 0o600,
  errorHandling: 'throw-corrupt',
});

let lastFlushAt = 0;

/** Write the working copy to the file. Throws when it could not be saved; memory stays the working copy. */
async function save(): Promise<void> {
  const file = phoneKeysFile();
  const upTo = phoneChanges();
  lastFlushAt = Date.now();
  await store.write(file);
  notePhonesSaved(upTo);
}

function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

const PHONE_BEARER = /^Bearer hsp_([0-9a-f]{24})_([0-9a-f]{64})$/;

/** Whether an `Authorization` header holds something shaped like a phone's key, good or not. */
export function looksLikePhoneKey(authorization: string | null | undefined): boolean {
  return PHONE_BEARER.test(authorization ?? '');
}

/** The phone whose key this `Authorization` header holds, among those signed in under `mark`. */
export function phoneWithKey(authorization: string | null | undefined, mark: string | null): PhoneEntry | null {
  const match = PHONE_BEARER.exec(authorization ?? '');
  if (!match) return null;
  const phone = phonesUnder(mark).find((entry) => entry.id === match[1]);
  return phone && safeEqual(hashSecret(match[2]), phone.secretHash) ? phone : null;
}

export interface NewPhone {
  phone: PhoneEntry;
  /** Both are answered once, to the phone itself, and never again. */
  key: string;
  sealKey: string;
}

function newSecrets(): { secret: string; secretHash: string; sealKey: string } {
  const secret = crypto.randomBytes(32).toString('hex');
  return { secret, secretHash: hashSecret(secret), sealKey: crypto.randomBytes(32).toString('base64') };
}

/** Nothing is written over a file that is there and cannot be read. */
function refuseUnreadable(): void {
  phoneKeysFile();
  if (phonesUnreadable()) {
    throw new RefusalError(503, 'phone.unreadable', `Home Screens cannot read ${PHONE_KEYS_PATH}, the file that keeps the signed-in phones.`);
  }
}

function refuseWhenFull(mark: string): void {
  if (phonesUnder(mark).length >= MAX_PHONES) {
    throw new RefusalError(409, 'phone.tooMany', `There are already ${MAX_PHONES} phones signed in. Remove one in Settings > Security first.`, { params: { max: MAX_PHONES } });
  }
}

function refuseWhenListIsFull(): void {
  if (phoneKeysFile().turnedAway.length >= MAX_TURNED_AWAY) {
    throw new RefusalError(409, 'phone.tooMany', 'Too many phones have been signed out of this Home Screens. Sign in with its password instead.');
  }
}

/**
 * Refuses what is sure to be refused before the account's service is asked,
 * since asking uses the pass up. A phone that is on the list already needs no
 * room, and unless it sent its key (`known`) only the service can say whether
 * it is one.
 */
export function refuseBeforeAsking(mark: string, known: boolean): void {
  refuseUnreadable();
  if (known || phonesUnder(mark).some((phone) => phone.signIn !== null)) return;
  refuseWhenFull(mark);
  refuseWhenListIsFull();
}

/** This account sign-in was ended here by a grown-up. */
export function signInTurnedAway(): RefusalError {
  return new RefusalError(403, 'phone.signInAgain', 'This phone was signed out of this Home Screens. Sign in to your account again.');
}

/** On the list, or with a phone from before the password changed: the reset script changes it without telling the hub. */
function isTurnedAway(signIn: string, mark: string): boolean {
  const file = phoneKeysFile();
  return file.turnedAway.includes(signIn) || (file.signedInWith !== mark && file.phones.some((phone) => phone.signIn === signIn));
}

/** Put the account sign-ins of these phones on the list, in memory. */
function turnAwayThoseOf(phones: readonly Pick<PhoneEntry, 'signIn'>[]): void {
  const file = phoneKeysFile();
  const signIns = phones.map((phone) => phone.signIn).filter((signIn) => signIn !== null);
  file.turnedAway = [...new Set([...file.turnedAway, ...signIns])];
}

/** Turn away an account sign-in that has no phone here, because everyone was signed out while it was being checked. Never throws. */
export async function turnAway(signIn: string): Promise<void> {
  // Nothing is written over a file that cannot be read, and nobody gets a key while it cannot.
  if (phonesUnreadable()) return;
  turnAwayThoseOf([{ signIn }]);
  notePhonesChanged();
  await save().catch((error) => log.error('a turned-away sign-in could not be saved; carrying on from memory', error));
}

export interface PhoneSigningIn {
  /** Null when the phone sent none, which only one that is on the list already may do. */
  name: string | null;
  platform: PhonePlatform;
  mark: string;
  /** The account sign-in it comes with, or null for the password. */
  signIn?: string | null;
  /** The phone on the list whose key came along, by its id. */
  known?: string | null;
}

/**
 * Sign a phone in under `mark`. Phones left from any other sign-in are dropped
 * on the way. A phone that is on the list already, by the account sign-in it
 * comes with or by its key, is not listed twice (`giveNewKey`).
 */
export async function createPhone({ name, platform, mark, signIn = null, known = null }: PhoneSigningIn): Promise<NewPhone> {
  refuseUnreadable();
  if (signIn !== null) {
    if (isTurnedAway(signIn, mark)) throw signInTurnedAway();
    const phones = phonesUnder(mark);
    const same = phones.filter((phone) => phone.signIn === signIn);
    const again = phones.find((phone) => phone.id === known) ?? same.find((phone) => phone.view.kind === 'kid') ?? same[0];
    if (again) return giveNewKey(again, { name, platform, signIn });
  }

  if (name === null) throw new RefusalError(400, 'phone.nameMissing', 'Give this phone a name.');
  refuseWhenFull(mark);
  if (signIn !== null) refuseWhenListIsFull();
  const { secret, ...secrets } = newSecrets();
  const now = Date.now();
  const file = phoneKeysFile();
  if (file.signedInWith !== mark) {
    turnAwayThoseOf(file.phones);
    file.signedInWith = mark;
    file.phones = [];
  }
  const phone: PhoneEntry = {
    id: crypto.randomBytes(12).toString('hex'),
    ...secrets,
    name,
    platform,
    memberId: null,
    createdAt: now,
    lastSeenAt: now,
    choices: { rewards: false, allDone: false, notes: false, timers: false },
    quiet: null,
    push: null,
    view: { kind: 'grownUp' },
    viewChanges: 0,
    signIn,
  };
  file.phones.push(phone);
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    // Its key is never handed over, so the entry would only be clutter, unless
    // the same phone asked again meanwhile and holds a newer key.
    if (phone.secretHash === secrets.secretHash) takeOut(phone.id);
    throw error;
  }
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey: secrets.sealKey };
}

/**
 * A new key for a phone on the list, which comes with `signIn` from now on.
 * Its old key and every sign-in made with that stop, and so does the account
 * sign-in it had before: removing the phone would otherwise turn away one it
 * no longer uses, or leave the older one good. The rest of it stays, and so
 * does its name unless somebody has just signed in and typed one.
 */
async function giveNewKey(phone: PhoneEntry, { name, platform, signIn }: { name: string | null; platform: PhonePlatform; signIn: string }): Promise<NewPhone> {
  const { secret, ...secrets } = newSecrets();
  const file = phoneKeysFile();
  if (phone.signIn !== signIn) refuseWhenListIsFull();

  const isSame = (entry: PhoneEntry) => entry === phone || entry.signIn === signIn || (phone.signIn !== null && entry.signIn === phone.signIn);
  // In kid view under either entry is in kid view, or a child could get out this way.
  const kid = phone.view.kind === 'kid' ? phone : file.phones.find((entry) => isSame(entry) && entry.view.kind === 'kid');
  file.phones = file.phones.filter((entry) => entry === phone || !isSame(entry));
  if (phone.signIn !== signIn) turnAwayThoseOf([phone]);

  const before = { secretHash: phone.secretHash, sealKey: phone.sealKey, name: phone.name, platform: phone.platform };
  Object.assign(phone, secrets, { name: phone.signIn === signIn ? phone.name : name ?? phone.name, platform, signIn, view: (kid ?? phone).view, viewChanges: phone.viewChanges + 1, lastSeenAt: Date.now() });
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    // The new key is never handed over, so the old one goes on working.
    if (phone.secretHash === secrets.secretHash) {
      Object.assign(phone, before);
      notePhonesChanged();
    }
    throw error;
  }
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey: secrets.sealKey };
}

/** Out of the working copy, at once. The phone that was taken out, or null when it was not there. */
function takeOut(id: string): PhoneEntry | null {
  const file = phoneKeysFile();
  const phone = file.phones.find((entry) => entry.id === id);
  if (!phone) return null;
  file.phones = file.phones.filter((entry) => entry !== phone);
  notePhonesChanged();
  return phone;
}

/**
 * Sign one phone out. Its key and its sign-in on the family's pages stop at
 * once, saved or not. False when there is no such phone. Throws when the
 * removal could not be saved, since a restart would bring the phone back;
 * asking again tries the save again.
 *
 * `forGood` is a grown-up's removal: the account sign-in it came with is
 * turned away from then on, and anything else that came with the same one
 * goes too. A phone that signs itself out may come back.
 */
export async function removePhone(id: string, { forGood }: { forGood: boolean }): Promise<boolean> {
  const phone = takeOut(id);
  if (phone && forGood) {
    turnAwayThoseOf([phone]);
    const file = phoneKeysFile();
    if (phone.signIn !== null) file.phones = file.phones.filter((entry) => entry.signIn !== phone.signIn);
  }
  if (!phone && !hasUnsavedPhones()) return false;
  await save();
  return true;
}

/**
 * Sign every phone out: a new password, no password, "sign everyone out", or
 * a restore that brought another password. Never throws: the sign-in they
 * belonged to is already over, so none of them is good whether or not this
 * reaches the file. What it adds is that the old entries are gone, so nothing
 * that brings the old sign-in back can bring them with it, and that none of
 * them lets itself in again through the account.
 */
export async function removeAllPhones(): Promise<void> {
  const file = phoneKeysFile();
  if (file.phones.length === 0 && !hasUnsavedPhones()) return;
  turnAwayThoseOf(file.phones);
  file.phones = [];
  file.signedInWith = null;
  notePhonesChanged();
  await save().catch((error) => log.error('the signed-out phones could not be cleared from the file', error));
}

export type PhoneChange = Partial<Pick<PhoneEntry, 'name' | 'memberId' | 'choices' | 'quiet' | 'push'>>;

/** Change what a phone says about itself. Null when it was removed in the meantime. */
export async function changePhone(id: string, mark: string | null, change: PhoneChange): Promise<PhoneEntry | null> {
  const phones = phonesUnder(mark);
  const phone = phones.find((entry) => entry.id === id);
  if (!phone) return null;
  Object.assign(phone, change);
  if (change.push) {
    // One phone, one address. A phone that signed in again still has its old
    // entry here, and would otherwise be told everything twice.
    for (const other of phones) {
      if (other !== phone && other.push?.token === change.push.token) other.push = null;
    }
  }
  notePhonesChanged();
  await save();
  return phone;
}

/**
 * Switch a phone to kid view or back. Null when it was removed in the meantime.
 *
 * Counting the change ends every sign-in the phone had until now, at once. A
 * switch to more that could not be saved is taken back, because the answer
 * says it did not happen. A switch to less stands: the caller is told to try
 * again, and meanwhile the phone can do less, not more.
 *
 * `seen` is the phone's `viewChanges` when the caller decided this was
 * allowed. If a grown-up switched the phone since, that switch stands.
 */
export async function changePhoneView(id: string, mark: string | null, view: PhoneView, seen?: number): Promise<PhoneEntry | null> {
  const phone = phonesUnder(mark).find((entry) => entry.id === id);
  if (!phone) return null;
  if (seen !== undefined && phone.viewChanges !== seen) {
    const { code, error } = limitedAnswer('kid');
    throw new RefusalError(403, code, error);
  }
  if (sameView(phone.view, view) && !hasUnsavedPhones()) return phone;
  const before = phone.view;
  phone.view = view;
  phone.viewChanges += 1;
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    if (before.kind === 'kid') {
      phone.view = before;
      phone.viewChanges += 1;
      notePhonesChanged();
    }
    throw error;
  }
  return phone;
}

/**
 * Apple says the app is gone from these phones. Only the address goes: the
 * phone stays signed in, and an address it sent meanwhile is another one.
 */
export async function forgetPushToken(tokens: readonly string[]): Promise<void> {
  const holders = phoneKeysFile().phones.filter((phone) => phone.push && tokens.includes(phone.push.token));
  if (holders.length === 0) return;
  for (const phone of holders) phone.push = null;
  notePhonesChanged();
  await save();
}

/** Note that a phone was just used, in memory. The file catches up at most every ten minutes. */
export async function touchPhone(phone: PhoneEntry): Promise<void> {
  phone.lastSeenAt = Date.now();
  if (Date.now() - lastFlushAt < LAST_SEEN_FLUSH_MS) return;
  await save().catch((error) => log.error('could not save when a phone was last used; carrying on from memory', error));
}

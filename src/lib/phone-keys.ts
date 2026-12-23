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

/** Sign a phone in under `mark`. Phones left from any other sign-in are dropped on the way. */
export async function createPhone(input: { name: string; platform: PhonePlatform; mark: string }): Promise<NewPhone> {
  const file = phoneKeysFile();
  // Nothing is written over a file that is there and cannot be read.
  if (phonesUnreadable()) {
    throw new RefusalError(503, 'phone.unreadable', `Home Screens cannot read ${PHONE_KEYS_PATH}, the file that keeps the signed-in phones.`);
  }
  if (file.signedInWith !== input.mark) {
    file.signedInWith = input.mark;
    file.phones = [];
  }
  if (file.phones.length >= MAX_PHONES) {
    throw new RefusalError(409, 'phone.tooMany', `There are already ${MAX_PHONES} phones signed in. Remove one in Settings > Security first.`, { params: { max: MAX_PHONES } });
  }
  const now = Date.now();
  const secret = crypto.randomBytes(32).toString('hex');
  const phone: PhoneEntry = {
    id: crypto.randomBytes(12).toString('hex'),
    secretHash: hashSecret(secret),
    sealKey: crypto.randomBytes(32).toString('base64'),
    name: input.name,
    platform: input.platform,
    memberId: null,
    createdAt: now,
    lastSeenAt: now,
    choices: { rewards: false, allDone: false, notes: false, timers: false },
    quiet: null,
    push: null,
    view: { kind: 'grownUp' },
    viewChanges: 0,
  };
  file.phones.push(phone);
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    // Its key is never handed over, so the entry would only be clutter.
    takeOut(phone.id);
    throw error;
  }
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey: phone.sealKey };
}

/** Out of the working copy, at once. False when it was not there. */
function takeOut(id: string): boolean {
  const file = phoneKeysFile();
  const at = file.phones.findIndex((phone) => phone.id === id);
  if (at < 0) return false;
  file.phones.splice(at, 1);
  notePhonesChanged();
  return true;
}

/**
 * Sign one phone out. Its key and its sign-in on the family's pages stop at
 * once, saved or not. False when there is no such phone. Throws when the
 * removal could not be saved, since a restart would bring the phone back;
 * asking again tries the save again.
 */
export async function removePhone(id: string): Promise<boolean> {
  if (!takeOut(id) && !hasUnsavedPhones()) return false;
  await save();
  return true;
}

/**
 * Sign every phone out: a new password, no password, "sign everyone out", or
 * a restore that brought another password. Never throws: the sign-in they
 * belonged to is already over, so none of them is good whether or not this
 * reaches the file. What it adds is that the old entries are gone, so nothing
 * that brings the old sign-in back can bring them with it.
 */
export async function removeAllPhones(): Promise<void> {
  const file = phoneKeysFile();
  if (file.phones.length === 0 && !hasUnsavedPhones()) return;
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

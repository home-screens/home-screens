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
 *
 * A key is good at one door, the one it was made at (`PhoneEntry.door`), and
 * `phoneAndKey` is the one place that holds it to that.
 *
 * Of a phone a grown-up takes off the list, or that a new password ends, one
 * thing is kept (`GonePhone`, `keepWhatIsLeft`): enough to show that phone at
 * home that this hub is the one saying so, since it has no account to ask.
 */
import crypto from 'node:crypto';
import { createJsonStore } from './json-store';
import { logger } from './logger';
import {
  MAX_GONE_PHONES,
  PHONE_KEYS_PATH,
  earlierKeys,
  gonePhonesKept,
  hasUnsavedPhones,
  notePhonesChanged,
  notePhonesSaved,
  phoneChanges,
  phoneKeysFile,
  phonesUnder,
  phonesUnreadable,
  sealKeyInUse,
  type PhoneEntry,
  type PhoneKeysFile,
  type PhonePlatform,
} from './phone-keys-file';
import { goneKeyOf } from './phone-proof';
import { limitedAnswer, sameView, type PhoneView } from './phone-session-policy';
import type { Door } from './session-cookie';
import { RefusalError } from './refusal';
import { safeEqual } from './signed-payload';

const log = logger('phone-keys');

/** Far more than a family has, and few enough that a run of made-up phones cannot fill the card. */
export const MAX_PHONES = 50;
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

/**
 * Earlier keys that have had their time are taken off, with every sign-in
 * made with them: counting a change of view ends those (`session-cookie.ts`).
 * They stopped being good the moment their time was up (`earlierKeys`); this
 * only stops the file carrying them.
 */
function dropEarlierKeysThatAreOver(file: PhoneKeysFile, now: number): void {
  for (const phone of file.phones) {
    if (!phone.previous || earlierKeys(phone, now)) continue;
    phone.previous = null;
    phone.viewChanges += 1;
    notePhonesChanged();
  }
}

/** Write the working copy to the file. Throws when it could not be saved; memory stays the working copy. */
async function save(): Promise<void> {
  const file = phoneKeysFile();
  dropEarlierKeysThatAreOver(file, Date.now());
  if (file.gone.length > 0) file.gone = gonePhonesKept(file).slice(-MAX_GONE_PHONES);
  const upTo = phoneChanges();
  lastFlushAt = Date.now();
  await store.write(file);
  notePhonesSaved(upTo);
}

function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

export const PHONE_BEARER = /^Bearer hsp_([0-9a-f]{24})_([0-9a-f]{64})$/;

/** Whether an `Authorization` header holds something shaped like a phone's key, good or not. */
export function looksLikePhoneKey(authorization: string | null | undefined): boolean {
  return PHONE_BEARER.test(authorization ?? '');
}

/** Which of a phone's keys a header holds: the one it has now, or the one from before the account gave it a new one. */
function phoneAndKey(authorization: string | null | undefined, mark: string | null, door: Door): { phone: PhoneEntry; key: 'now' | 'earlier' } | null {
  const match = PHONE_BEARER.exec(authorization ?? '');
  if (!match) return null;
  const phone = phonesUnder(mark).find((entry) => entry.id === match[1]);
  // At any other door than the one it was made at, a key is one nobody knows.
  if (!phone || phone.door !== door) return null;
  const hash = hashSecret(match[2]);
  if (safeEqual(hash, phone.secretHash)) return { phone, key: 'now' };
  // The key from before the account gave it a new one, while nobody has used the new one and its time is not up.
  const earlier = earlierKeys(phone);
  return earlier && safeEqual(hash, earlier.secretHash) ? { phone, key: 'earlier' } : null;
}

/**
 * The phone whose key this `Authorization` header holds, among those signed
 * in under `mark`, for a request that came in at `door`. Only looks: nothing
 * is changed by asking. A request that acts on the key goes through
 * `phoneUsingKey`.
 */
export function phoneWithKey(authorization: string | null | undefined, mark: string | null, door: Door): PhoneEntry | null {
  return phoneAndKey(authorization, mark, door)?.phone ?? null;
}

/**
 * The phone a request comes from, by its key, and the one place where using
 * a new key ends the one before. A phone that sends its new key got it, so
 * the earlier key is over at once, and so is every sign-in made with it
 * meanwhile: counting a change of view ends those (`session-cookie.ts`).
 * That is true in memory before this returns, and saved before it returns.
 *
 * A save that fails is logged and not thrown: the worst is that the old key
 * is good again after a restart, until the new one is used once more or its
 * time is up (`EARLIER_KEY_LIFE_MS`).
 */
export async function phoneUsingKey(authorization: string | null | undefined, mark: string | null, door: Door): Promise<PhoneEntry | null> {
  const found = phoneAndKey(authorization, mark, door);
  if (!found) return null;
  const { phone } = found;
  if (found.key === 'now' && phone.previous) {
    phone.previous = null;
    phone.viewChanges += 1;
    notePhonesChanged();
  }
  if (hasUnsavedPhones()) await save().catch((error) => log.error('could not save that a phone has its new key; carrying on from memory', error));
  return phone;
}

export interface NewPhone {
  phone: PhoneEntry;
  /** Both are answered once, to the phone itself, and never again. */
  key: string;
  sealKey: string;
  /** What this hub calls itself to the phones (`PhoneKeysFile.hubId`). */
  hub: string;
}

/** This hub's id for the phones, made up the first time one is needed. In memory until the caller saves. */
function hubIdOf(file: PhoneKeysFile): string {
  file.hubId ??= crypto.randomUUID();
  return file.hubId;
}

/**
 * Keep the one thing a hub keeps of phones it takes off its list, in memory:
 * what `POST /api/phone/hello` at home answers them with, and for a copy of
 * the app that said its name, the kid view it was in. The newest entry of a
 * phone, and of a copy of the app, is the one that says.
 */
function keepWhatIsLeft(phones: readonly PhoneEntry[], { leftByItself = false }: { leftByItself?: boolean } = {}): void {
  const file = phoneKeysFile();
  const now = Date.now();
  for (const phone of phones) {
    const view = phone.view.kind === 'kid' ? phone.view : null;
    file.gone = file.gone
      .filter((gone) => gone.id !== phone.id)
      .map((gone) => (phone.installId !== null && gone.installId === phone.installId ? { ...gone, installId: null, view: null } : gone))
      // An entry with no key was only ever for the kid view of a copy of the app, and a later one says that now.
      .filter((gone) => gone.goneKey !== null || (gone.installId !== null && gone.view !== null));
    // A phone that signed itself out knows that it left and is shown nothing. One in kid view is still remembered as that.
    if (leftByItself && (phone.installId === null || view === null)) continue;
    // While the phone may still hold the keys from before, those are the ones it would check the answer with.
    file.gone.push({ id: phone.id, goneKey: leftByItself ? null : goneKeyOf(sealKeyInUse(phone, now)), since: now, installId: phone.installId, view });
  }
  file.gone = gonePhonesKept(file, now).slice(-MAX_GONE_PHONES);
}

/** This copy of the app is a grown-up's now: nothing kept from before puts it back in kid view. */
function forgetKidViewOf(installId: string | null): void {
  if (installId === null) return;
  const file = phoneKeysFile();
  file.gone = file.gone.map((gone) => (gone.installId === installId && gone.view ? { ...gone, view: null } : gone));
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
    throw new RefusalError(409, 'phone.usePassword', 'Too many phones have been signed out of this Home Screens. Sign in with its password instead.');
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
  /** What the app calls this copy of itself, for a sign-in with the password. */
  installId?: string | null;
  /** The door the phone asked at. Its key is good there and nowhere else. */
  door: Door;
  /**
   * Joined with no sign-in, on a hub with no password. Nobody typed anything
   * that says a grown-up is holding the phone, so a copy of the app that was
   * in kid view when it went comes back in kid view.
   */
  open?: boolean;
}

export const INSTALL_ID = /^[\w-]{8,64}$/;

/** What the app calls this copy of itself, or null when it sent nothing. Anything else is refused. */
export function installIdFrom(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !INSTALL_ID.test(raw)) throw new RefusalError(400, 'phone.badRequest', 'That is not a name for this copy of the app.');
  return raw;
}

/**
 * Sign a phone in under `mark`. Phones left from any other sign-in are dropped
 * on the way. A phone that is on the list already, by the account sign-in it
 * comes with or by its key, is not listed twice (`giveNewKey`).
 *
 * A sign-in with the password that says which copy of the app it is
 * (`installId`) takes the place of the entry that copy made before. The answer
 * to the first ask may never have arrived, and that entry would be one nobody
 * holds the key for. Its key was never handed over or is being thrown away by
 * the phone asking, so it stops at once.
 */
export async function createPhone({ name, platform, mark, signIn = null, known = null, installId = null, door, open = false }: PhoneSigningIn): Promise<NewPhone> {
  refuseUnreadable();
  if (signIn !== null) {
    if (isTurnedAway(signIn, mark)) throw signInTurnedAway();
    const phones = phonesUnder(mark);
    const same = phones.filter((phone) => phone.signIn === signIn);
    const again = phones.find((phone) => phone.id === known) ?? same.find((phone) => phone.view.kind === 'kid') ?? same[0];
    if (again) return giveNewKey(again, { name, platform, signIn });
  }

  if (name === null) throw new RefusalError(400, 'phone.nameMissing', 'Give this phone a name.');
  const sameInstall = (entry: PhoneEntry) => signIn === null && installId !== null && entry.signIn === null && entry.installId === installId;
  // The entries this one replaces make room for it.
  if (!phonesUnder(mark).some(sameInstall)) refuseWhenFull(mark);
  if (signIn !== null) refuseWhenListIsFull();
  const { secret, ...secrets } = newSecrets();
  const now = Date.now();
  const file = phoneKeysFile();
  if (file.signedInWith !== mark) {
    turnAwayThoseOf(file.phones);
    keepWhatIsLeft(file.phones);
    file.signedInWith = mark;
    file.phones = [];
  }
  const replaced = file.phones.filter(sameInstall);
  // The entry this copy of the app had says which view it was in, and what was kept of one that went says so after it.
  const kidBefore = !open || installId === null
    ? null
    : replaced.length > 0
      ? replaced.map((entry) => entry.view).find((view) => view.kind === 'kid') ?? null
      : gonePhonesKept(file).findLast((gone) => gone.installId === installId)?.view ?? null;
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
    view: kidBefore ?? { kind: 'grownUp' },
    viewChanges: 0,
    signIn,
    previous: null,
    installId: signIn === null ? installId : null,
    door,
  };
  if (phone.view.kind === 'grownUp') forgetKidViewOf(phone.installId);
  const hub = hubIdOf(file);
  file.phones = [...file.phones.filter((entry) => !sameInstall(entry)), phone];
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    // Its key is never handed over, so the entry would only be clutter, unless
    // the same phone asked again meanwhile and holds a newer key. What it
    // replaced comes back: the phone was told this did not happen.
    if (phone.secretHash === secrets.secretHash && takeOut(phone.id)) {
      const now = phoneKeysFile();
      if (now.signedInWith === mark) now.phones.push(...replaced.filter((entry) => !now.phones.some(({ id }) => id === entry.id)));
    }
    throw error;
  }
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey: secrets.sealKey, hub };
}

/**
 * A new key for a phone on the list, which comes with `signIn` from now on.
 * Every sign-in made with its old key stops, and so does the account sign-in
 * it had before: removing the phone would otherwise turn away one it no
 * longer uses, or leave the older one good. The rest of it stays, and so does
 * its name unless somebody has just signed in and typed one.
 *
 * The old key itself stays good until the new one is first used (`previous`).
 * The answer carrying the new key can get lost on the way, and the phone would
 * be left holding a dead key and a hub it can no longer prove, with widgets
 * and notifications dead until somebody opens the app. Asked twice with
 * neither answer arriving, the oldest of them is the one the phone holds, and
 * its time goes on counting from when it was first kept: the old key is over
 * after `EARLIER_KEY_LIFE_MS` whether or not the new one is ever used.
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

  const before = { secretHash: phone.secretHash, sealKey: phone.sealKey, name: phone.name, platform: phone.platform, previous: phone.previous };
  Object.assign(phone, secrets, {
    previous: earlierKeys(phone) ?? { secretHash: phone.secretHash, sealKey: phone.sealKey, since: Date.now() }, name: phone.signIn === signIn ? phone.name : name ?? phone.name, platform, signIn, view: (kid ?? phone).view, viewChanges: phone.viewChanges + 1, lastSeenAt: Date.now() });
  const hub = hubIdOf(file);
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
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey: secrets.sealKey, hub };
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
 * goes too. What `keepWhatIsLeft` keeps is kept of it, so that at home the
 * phone can tell its own hub said so. A phone that signs itself out may come
 * back, knows that it left, and leaves nothing to be shown: only, when it was
 * in kid view, that its copy of the app was, so that it comes back in it.
 */
export async function removePhone(id: string, { forGood }: { forGood: boolean }): Promise<boolean> {
  const phone = takeOut(id);
  if (phone && forGood) {
    turnAwayThoseOf([phone]);
    const file = phoneKeysFile();
    const same = phone.signIn === null ? [] : file.phones.filter((entry) => entry.signIn === phone.signIn);
    file.phones = file.phones.filter((entry) => !same.includes(entry));
    keepWhatIsLeft([phone, ...same]);
  } else if (phone) {
    keepWhatIsLeft([phone], { leftByItself: true });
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
  keepWhatIsLeft(file.phones);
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
  if (view.kind === 'grownUp') forgetKidViewOf(phone.installId);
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
 * Apple or Google says the app is gone from these phones. Only the address
 * goes: the phone stays signed in, and an address it sent meanwhile is
 * another one.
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

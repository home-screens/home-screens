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
 * A key is good at one door (`PhoneEntry.keys`), and `phoneAndKey` is the one
 * place that holds it to that. A phone has a key for one door or for both:
 * `giveHomeKey` gives one that came through the account its key for home, and
 * a phone that joined at home gets its key for outside from `createPhone`
 * when it comes through the account with that key beside its pass
 * (`joinedAtHome`). `phoneWithHomeKey` is the one place a key for home is
 * read on a request that came through the remote door, and only for that.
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
  keepsKidView,
  notePhonesChanged,
  notePhonesSaved,
  phoneChanges,
  phoneKeysAsWritten,
  phoneKeysFile,
  phonesUnder,
  phonesUnreadable,
  sealKeyInUse,
  type GonePhone,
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
  await store.write(phoneKeysAsWritten(file));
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
  if (!phone) return null;
  const hash = hashSecret(match[2]);
  // At any other door than the one it is for, a key is one nobody knows.
  const held = phone.keys[door];
  if (held !== null && safeEqual(hash, held)) return { phone, key: 'now' };
  // The key from before the account gave it a new one, while nobody has used the new one and its time is not up.
  const earlier = earlierKeys(phone);
  return earlier && earlier.door === door && safeEqual(hash, earlier.secretHash) ? { phone, key: 'earlier' } : null;
}

/**
 * The phone whose key FOR HOME this header holds, for a request that came
 * through the remote door, by its id. The one place a key for home is read
 * there, and it opens nothing: the only caller is the account sign-in
 * (`issuePhoneKeyForPass`), which uses it to tell which phone a pass belongs
 * to once the account's service has vouched for the pass. Only the key the
 * phone has now, never one from before. Only looks: nothing is changed, and a
 * key that is not good is neither counted nor refused.
 */
export function phoneWithHomeKey(authorization: string | null | undefined, mark: string | null): string | null {
  const match = PHONE_BEARER.exec(authorization ?? '');
  if (!match) return null;
  const phone = phonesUnder(mark).find((entry) => entry.id === match[1]);
  const held = phone?.keys.home ?? null;
  return phone && held !== null && safeEqual(hashSecret(match[2]), held) ? phone.id : null;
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
 * a new key ends the one before, at the door both are for. A phone that sends
 * its new key got it, so the earlier key is over at once, and so is every
 * sign-in made with it meanwhile: counting a change of view ends those
 * (`session-cookie.ts`).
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
  if (found.key === 'now' && phone.previous?.door === door) {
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
 * what `POST /api/phone/hello` at home answers them with, and the kid view it
 * was in, for a copy of the app that said its name and for a phone from the
 * account that signs itself out. The newest entry of a phone, of a copy of
 * the app and of an account sign-in is the one that says.
 */
function keepWhatIsLeft(phones: readonly PhoneEntry[], { leftByItself = false }: { leftByItself?: boolean } = {}): void {
  const file = phoneKeysFile();
  const now = Date.now();
  for (const phone of phones) {
    const view = phone.view.kind === 'kid' ? phone.view : null;
    file.gone = file.gone
      .filter((gone) => gone.id !== phone.id)
      .map((gone) => (samePhoneComingBack(gone, phone) ? { ...gone, installId: null, signIn: null, view: null } : gone))
      // An entry with no key was only ever for the kid view a phone comes back in, and a later one says that now.
      .filter((gone) => gone.goneKey !== null || keepsKidView(gone));
    // Its account sign-in is kept only of a phone that may come back with it: one a grown-up took off is turned away.
    const left = { installId: phone.installId, signIn: leftByItself ? phone.signIn : null, view };
    // A phone that signed itself out knows that it left and is shown nothing. One in kid view is still remembered as that.
    if (leftByItself && !keepsKidView(left)) continue;
    // While the phone may still hold the keys from before, those are the ones it would check the answer with.
    file.gone.push({ id: phone.id, goneKey: leftByItself ? null : goneKeyOf(sealKeyInUse(phone, now)), since: now, ...left });
  }
  file.gone = gonePhonesKept(file, now).slice(-MAX_GONE_PHONES);
}

/** Whether what was kept of a phone that went is about this one: the same copy of the app, or the same account sign-in. */
function samePhoneComingBack(gone: Pick<GonePhone, 'installId' | 'signIn'>, phone: Pick<PhoneEntry, 'installId' | 'signIn'>): boolean {
  return (phone.installId !== null && gone.installId === phone.installId) || (phone.signIn !== null && gone.signIn === phone.signIn);
}

/** This phone is a grown-up's now: nothing kept from before puts it back in kid view. */
function forgetKidViewOf(phone: Pick<PhoneEntry, 'installId' | 'signIn'>): void {
  const file = phoneKeysFile();
  file.gone = file.gone.map((gone) => (gone.view && samePhoneComingBack(gone, phone) ? { ...gone, view: null } : gone));
}

function newSecrets(): { secret: string; secretHash: string; sealKey: string } {
  const secret = crypto.randomBytes(32).toString('hex');
  return { secret, secretHash: hashSecret(secret), sealKey: crypto.randomBytes(32).toString('base64') };
}

/** What is said while the file is there and cannot be read: nothing about any phone, good or bad. */
export function phonesUnreadableRefusal(): RefusalError {
  return new RefusalError(503, 'phone.unreadable', `Home Screens cannot read ${PHONE_KEYS_PATH}, the file that keeps the signed-in phones.`);
}

/** Nothing is written over a file that is there and cannot be read. */
function refuseUnreadable(): void {
  if (phonesUnreadable()) throw phonesUnreadableRefusal();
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
   * `known` was named by its key for home, sent through the remote door
   * beside the pass (`phoneWithHomeKey`): a phone that joined at home and now
   * comes through the account. It gets its key for outside and stays the phone
   * it is, seal key and all.
   */
  joinedAtHome?: boolean;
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
 *
 * A phone from the account that signed itself out in kid view comes back in
 * it (`GonePhone.signIn`): it still held its account sign-in, and nothing on
 * the way back in says a grown-up is holding it. Leaving kid view takes the
 * household's password or PIN, here as everywhere.
 */
export async function createPhone({ name, platform, mark, signIn = null, known = null, installId = null, door, open = false, joinedAtHome = false }: PhoneSigningIn): Promise<NewPhone> {
  refuseUnreadable();
  if (signIn !== null) {
    if (isTurnedAway(signIn, mark)) throw signInTurnedAway();
    const phones = phonesUnder(mark);
    const same = phones.filter((phone) => phone.signIn === signIn);
    const again = phones.find((phone) => phone.id === known) ?? same.find((phone) => phone.view.kind === 'kid') ?? same[0];
    if (again) return giveNewKey(again, { name, platform, signIn, door, sameSeal: joinedAtHome && again.id === known });
  }

  if (name === null) throw new RefusalError(400, 'phone.nameMissing', 'Give this phone a name.');
  const sameInstall = (entry: PhoneEntry) => signIn === null && installId !== null && entry.signIn === null && entry.installId === installId;
  // The entries this one replaces make room for it.
  if (!phonesUnder(mark).some(sameInstall)) refuseWhenFull(mark);
  if (signIn !== null) refuseWhenListIsFull();
  const { secret, secretHash, sealKey } = newSecrets();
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
  // For a phone from the account, what was kept of the one that left with the same account sign-in says.
  const kidBefore = signIn !== null
    ? gonePhonesKept(file).findLast((gone) => gone.signIn === signIn)?.view ?? null
    : !open || installId === null
      ? null
      : replaced.length > 0
        ? replaced.map((entry) => entry.view).find((view) => view.kind === 'kid') ?? null
        : gonePhonesKept(file).findLast((gone) => gone.installId === installId)?.view ?? null;
  const phone: PhoneEntry = {
    id: crypto.randomBytes(12).toString('hex'),
    keys: { home: null, remote: null, [door]: secretHash },
    sealKey,
    name,
    platform,
    memberId: null,
    createdAt: now,
    lastSeenAt: now,
    choices: { rewards: false, allDone: false, notes: false, timers: false },
    quiet: null,
    summary: null,
    reminders: null,
    push: null,
    view: kidBefore ?? { kind: 'grownUp' },
    viewChanges: 0,
    signIn,
    previous: null,
    installId: signIn === null ? installId : null,
  };
  if (phone.view.kind === 'grownUp') forgetKidViewOf(phone);
  const hub = hubIdOf(file);
  file.phones = [...file.phones.filter((entry) => !sameInstall(entry)), phone];
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    // Its key is never handed over, so the entry would only be clutter, unless
    // the same phone asked again meanwhile and holds a newer key. What it
    // replaced comes back: the phone was told this did not happen.
    if (phone.keys[door] === secretHash && takeOut(phone.id)) {
      const now = phoneKeysFile();
      if (now.signedInWith === mark) now.phones.push(...replaced.filter((entry) => !now.phones.some(({ id }) => id === entry.id)));
    }
    throw error;
  }
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey, hub };
}

/**
 * A new key at `door` for a phone on the list, which comes with `signIn` from
 * now on. Every sign-in made with its old key stops, and so does the account
 * sign-in it had before: removing the phone would otherwise turn away one it
 * no longer uses, or leave the older one good. The rest of it stays, and so
 * does its name unless somebody has just signed in and typed one. Its key for
 * home ends whenever its seal key is new, and stays otherwise.
 *
 * Anything else on the list that came with the same account sign-in is the
 * same phone, and is folded into this one: it goes, with its keys, and if it
 * was in kid view this one is.
 *
 * The old key itself stays good until the new one is first used (`previous`).
 * The answer carrying the new key can get lost on the way, and the phone would
 * be left holding a dead key and a hub it can no longer prove, with widgets
 * and notifications dead until somebody opens the app. Asked twice with
 * neither answer arriving, the oldest of them is the one the phone holds, and
 * its time goes on counting from when it was first kept: the old key is over
 * after `EARLIER_KEY_LIFE_MS` whether or not the new one is ever used.
 *
 * The seal key is new with the key, and the key for home ends with the old
 * one: signing in to the account again is a new start, and a key for home that
 * somebody asked for with a copied key must not outlive it. The phone asks for
 * another when it next can. Two exceptions keep the seal key, and the key for
 * home with it:
 * - `sameSeal`: the phone proved which one it is with its key for home, and
 *   gets its key for outside. It keeps the name it had at home as well,
 *   whatever was sent: the apps always send one, for a hub that does not
 *   take the key. Nothing from before is kept good at this door:
 *   a key for outside it had was not what it sent.
 * - a phone that has no key at this door yet.
 */
async function giveNewKey(phone: PhoneEntry, { name, platform, signIn, door, sameSeal }: { name: string | null; platform: PhonePlatform; signIn: string; door: Door; sameSeal: boolean }): Promise<NewPhone> {
  const { secret, secretHash, sealKey: newSealKey } = newSecrets();
  const file = phoneKeysFile();
  if (phone.signIn !== signIn) refuseWhenListIsFull();

  // Everything this changes, as it was, to put back if it cannot be saved.
  const before = { keys: { ...phone.keys }, sealKey: phone.sealKey, name: phone.name, platform: phone.platform, previous: phone.previous };
  const alsoBefore = { signIn: phone.signIn, view: phone.view, viewChanges: phone.viewChanges, lastSeenAt: phone.lastSeenAt };
  const turnedAwayBefore = file.turnedAway;

  const isSame = (entry: PhoneEntry) => entry === phone || entry.signIn === signIn || (phone.signIn !== null && entry.signIn === phone.signIn);
  // In kid view under either entry is in kid view, or a child could get out this way.
  const kid = phone.view.kind === 'kid' ? phone : file.phones.find((entry) => isSame(entry) && entry.view.kind === 'kid');
  const folded = file.phones.filter((entry) => entry !== phone && isSame(entry));
  file.phones = file.phones.filter((entry) => !folded.includes(entry));
  if (phone.signIn !== signIn) turnAwayThoseOf([phone]);

  const viewBefore = phone.view;
  const held = phone.keys[door];
  const keepSeal = sameSeal || held === null;
  const earlier = earlierKeys(phone);
  const view = (kid ?? phone).view;
  const changed = {
    // A new seal key is a new start: the key for home ends with the old one, and the phone asks for another when it
    // next can (`giveHomeKey`). Otherwise one asked for with a key that was copied would outlive signing in again.
    keys: keepSeal ? { ...phone.keys, [door]: secretHash } : { home: null, remote: null, [door]: secretHash },
    sealKey: keepSeal ? phone.sealKey : newSealKey,
    // The oldest key the phone may still hold at this door is the one kept. There is room for one: an earlier key
    // for the other door gives way to this one, whose answer is the one on its way now.
    previous: keepSeal
      ? (phone.previous?.door === door ? null : phone.previous)
      : earlier?.door === door ? earlier : { secretHash: held as string, sealKey: phone.sealKey, since: Date.now(), door },
    // A phone the household already sees in its list is not renamed by coming through the account as well.
    name: sameSeal || phone.signIn === signIn ? phone.name : name ?? phone.name,
    platform,
    signIn,
    view,
    // A new seal key, or another view, ends what the pages had at both doors. A key for one more door ends nothing:
    // what was asked for with the key that went ends with that key (`keyStillGood`).
    viewChanges: keepSeal && sameView(viewBefore, view) ? phone.viewChanges : phone.viewChanges + 1,
    lastSeenAt: Date.now(),
  };
  Object.assign(phone, changed);
  const hub = hubIdOf(file);
  notePhonesChanged();
  try {
    await save();
  } catch (error) {
    // The new key is never handed over and the phone is told this did not
    // happen, so none of it did: the old key goes on working, the phone has
    // the account sign-in and the view it had, the entries folded into it are
    // back, and the sign-in it had is not turned away. Unless something else
    // happened to it meanwhile (a newer key, or it was removed), which stands.
    const now = phoneKeysFile();
    if (phone.keys[door] === secretHash && now.phones.includes(phone)) {
      Object.assign(phone, before);
      // A switch of view made meanwhile is somebody else's, and stays.
      if (phone.signIn === changed.signIn) phone.signIn = alsoBefore.signIn;
      if (phone.view === changed.view && phone.viewChanges === changed.viewChanges) Object.assign(phone, { view: alsoBefore.view, viewChanges: alsoBefore.viewChanges });
      if (phone.lastSeenAt === changed.lastSeenAt) phone.lastSeenAt = alsoBefore.lastSeenAt;
      now.phones.push(...folded.filter((entry) => !now.phones.some(({ id }) => id === entry.id)));
      // Only the sign-in this turned away. One that was on the list before stays on it.
      const turnedAwayHere = alsoBefore.signIn !== null && alsoBefore.signIn !== signIn && !turnedAwayBefore.includes(alsoBefore.signIn);
      if (turnedAwayHere) now.turnedAway = now.turnedAway.filter((id) => id !== alsoBefore.signIn);
      notePhonesChanged();
    }
    throw error;
  }
  return { phone, key: `hsp_${phone.id}_${secret}`, sealKey: phone.sealKey, hub };
}

/**
 * End a phone's key for home in memory, and nothing else of the phone: its
 * key for outside, its id, its seal key and its view stay. Every sign-in on
 * the family's pages that was asked for with that key is over with it
 * (`keyStillGood`), and those asked for through the remote door are not
 * touched. True when there was something to end.
 */
function endHomeKeyOf(phone: PhoneEntry): boolean {
  const had = phone.keys.home !== null || phone.previous?.door === 'home';
  if (!had) return false;
  phone.keys = { ...phone.keys, home: null };
  if (phone.previous?.door === 'home') phone.previous = null;
  notePhonesChanged();
  return true;
}

/**
 * A key for home for a phone that holds a key for outside: the same phone,
 * with the same id, name, view and seal key. The caller has proved the phone
 * by its key for outside, on a request that came through the remote door.
 *
 * Asking again ends the key for home it had, whatever comes of this: with
 * `make` false (the hub knows no home address to use one at) none is made,
 * and the one from before has ended all the same. Null when the phone was
 * removed meanwhile, or has no key for outside. Throws when it could not be
 * saved: then no new key is handed out, and the old one stays ended.
 */
export async function giveHomeKey(id: string, mark: string | null, { make }: { make: boolean }): Promise<{ phone: PhoneEntry; homeKey: string | null } | null> {
  refuseUnreadable();
  const phone = phonesUnder(mark).find((entry) => entry.id === id);
  if (!phone || phone.keys.remote === null) return null;
  endHomeKeyOf(phone);
  let secret: string | null = null;
  if (make) {
    secret = crypto.randomBytes(32).toString('hex');
    phone.keys = { ...phone.keys, home: hashSecret(secret) };
    notePhonesChanged();
  }
  if (hasUnsavedPhones()) {
    try {
      await save();
    } catch (error) {
      // Never handed over, so it must not be good either.
      if (secret !== null && phone.keys.home === hashSecret(secret)) {
        phone.keys = { ...phone.keys, home: null };
        notePhonesChanged();
      }
      throw error;
    }
  }
  return { phone, homeKey: secret === null ? null : `hsp_${phone.id}_${secret}` };
}

/**
 * End a phone's key for home, when the phone itself says it has turned home
 * off. False when the phone was removed meanwhile. Throws when it could not
 * be saved, since a restart would bring the key back; it is over in memory
 * all the same.
 */
export async function endHomeKey(id: string, mark: string | null): Promise<boolean> {
  refuseUnreadable();
  const phone = phonesUnder(mark).find((entry) => entry.id === id);
  if (!phone) return false;
  // Only beside a key for outside: a phone with a key for home alone would be left with none.
  if (phone.keys.remote !== null) endHomeKeyOf(phone);
  if (hasUnsavedPhones()) await save();
  return true;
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

export type PhoneChange = Partial<Pick<PhoneEntry, 'name' | 'memberId' | 'choices' | 'quiet' | 'summary' | 'reminders' | 'push'>>;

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
  if (view.kind === 'grownUp') forgetKidViewOf(phone);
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

/**
 * The phones signed in to this hub, as read from `data/phone-keys.json`.
 *
 * Reading is synchronous and kept in this small file by itself, because it is
 * asked on every check of a sign-in: a phone's own sign-in on the family's
 * pages is good only while that phone is on this list (`session-cookie.ts`),
 * and the page gate in `src/proxy.ts` cannot wait for a promise or carry the
 * data transaction behind it. Everything that changes the list is in
 * `phone-keys.ts`.
 *
 * Memory is the working copy. The file is read again only when something else
 * replaced it, never while memory holds a change the file does not have yet:
 * a phone removed a moment ago must not come back from an older file. The
 * working copy lives on `globalThis` because the routes, the page gate and the
 * remote door are built apart, and a removal in one of them has to be true in
 * all of them at once.
 *
 * A file that is there but cannot be read fails closed: no phone is known.
 * A phone that asks meanwhile is told that the list cannot be read and never
 * that it is unknown, which would make it throw a good key away
 * (`checkPhoneKey`), and the file is tried again every few seconds.
 */
import crypto from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { getDataRoot } from './data-root';
import { logger } from './logger';
import { goneKeyOf } from './phone-proof';
import { cleanPhoneView, type PhoneView } from './phone-session-policy';
import type { Door } from './session-cookie';
import { statSignature } from './stat-signature';

const log = logger('phone-keys');

export const PHONE_KEYS_PATH = 'data/phone-keys.json' as const;

/** What one phone wants to be told about. Everything is off until the person says otherwise. */
export interface PhoneChoices {
  rewards: boolean;
  allDone: boolean;
  notes: boolean;
  timers: boolean;
}

/** Hours nothing but a timer may be sent in, as `HH:MM` in the household's time. */
export interface QuietTime {
  from: string;
  to: string;
}

/** One summary a day, at `at` (`HH:MM` in the household's time), about that day or the one after. */
export interface SummaryChoice {
  at: string;
  about: 'today' | 'tomorrow';
}

/** A reminder this many minutes before an event starts, for the calendars named (source ids). */
export interface ReminderChoice {
  minutes: number;
  calendarIds: string[];
}

/** Where notifications for this phone go: one of Apple's two services, or Google's for an Android phone. */
export interface PushAddress {
  token: string;
  environment: 'sandbox' | 'production' | 'android';
  /** Its widgets show this home, so it is told when something on them changes (`phone-widgets.ts`). */
  widgets?: true;
}

export type PhonePlatform = 'ios' | 'android';

export interface PhoneEntry {
  id: string;
  /**
   * The key that is good at each door: SHA-256 of its secret, hex, or null
   * where the phone has none. The keys themselves are never kept. A key is
   * good at its own door and nowhere else: one for home opens nothing from
   * outside, so a key read off the home Wi-Fi is worth nothing there, and one
   * for outside is not taken at home. A phone that joined at home with the
   * password has `home` alone, one that came through the account `remote`,
   * and one that asked for the other as well has both (`giveHomeKey` and
   * `createPhone` in `phone-keys.ts`). One id, one name, one view and one
   * seal key, whichever it holds.
   */
  keys: Record<Door, string | null>;
  /** Locks this phone's notifications. Kept readable because the hub needs it, and never answered again. */
  sealKey: string;
  name: string;
  platform: PhonePlatform;
  /** Whose phone it is, or null when nobody has said. */
  memberId: string | null;
  createdAt: number;
  lastSeenAt: number;
  choices: PhoneChoices;
  quiet: QuietTime | null;
  /** Null until the person asks for one. A phone in kid view is sent neither, whatever it asked for before. */
  summary: SummaryChoice | null;
  reminders: ReminderChoice | null;
  push: PushAddress | null;
  /** A grown-up's phone, or one in kid view and for whom. */
  view: PhoneView;
  /** Counts every change of `view`. A sign-in made before the last one is over (`session-cookie.ts`). */
  viewChanges: number;
  /**
   * The account sign-in this phone came with (`phone-account.ts`), or null for
   * one signed in with the password. One of them is one phone. Never answered
   * by a route and never logged.
   */
  signIn: string | null;
  /**
   * The key this phone held before the account gave it a new one, good until
   * the new one is first used. The answer that carried the new key may never
   * have arrived, and the phone then still holds this one. `since` is when it
   * was kept: it is good for `EARLIER_KEY_LIFE_MS` and no longer, so a new
   * key that is never used cannot leave the old one good for ever. Read it
   * through `earlierKeys`, which knows that. `door` is the one that key was
   * good at, and still is. Never answered.
   */
  previous: { secretHash: string; sealKey: string; since: number; door: Door } | null;
  /**
   * What the app calls this copy of itself, when it said so while signing in
   * with the password. Asking again from the same copy takes the earlier
   * entry's place. Never answered by a route and never logged.
   */
  installId: string | null;
}

/**
 * What a sign-in on the family's pages keeps of the phone's key at the door
 * it was asked at (`SessionPayload.key`): enough to tell that key from the
 * next one, and nothing the key or its hash could be had from.
 */
export function keyMarkOf(secretHash: string): string {
  return crypto.createHash('sha256').update(`home-screens/session-key/1:${secretHash}`).digest('hex').slice(0, 24);
}

/**
 * Whether a sign-in marked `mark` is still good at `door`: the key the phone
 * had there when it was made is the key it has there now. A key for home that
 * was ended or asked for again takes what it opened with it, and nothing at
 * the other door. A new key from the account ends the sign-ins at both doors
 * by itself (`viewChanges`), as soon as it is made and again when it is used.
 */
export function keyStillGood(phone: Pick<PhoneEntry, 'keys'>, door: Door, mark: unknown): boolean {
  const held = phone.keys[door];
  return typeof mark === 'string' && held !== null && keyMarkOf(held) === mark;
}

/**
 * What is left of a phone a grown-up took off the list, or that a new
 * password ended: enough to show that phone, at home, that this is the hub
 * saying so (`POST /api/phone/hello`), and nothing its key or its
 * notifications could be had from.
 *
 * A phone that signed itself out leaves nothing to show it anything with
 * (`goneKey` is null): it knows that it left. One that was in kid view still
 * leaves that view, and what it can be known by when it comes back (which
 * copy of the app it was, or the account sign-in it came with), so that
 * signing out and joining again is no way out of kid view.
 */
export interface GonePhone {
  id: string;
  /** `goneKeyOf` its seal key, in base64. Null for a phone that signed itself out. */
  goneKey: string | null;
  /** When the phone was taken off (ms). */
  since: number;
  /**
   * What its copy of the app called itself, and the kid view it was in: on a
   * hub with no password the same copy comes back in kid view. Null when it
   * said no name, was a grown-up's, or a later entry of the same copy says.
   */
  installId: string | null;
  /**
   * The account sign-in it came with, for a phone that signed itself out in
   * kid view: a pass from the same sign-in brings it back in kid view. Such a
   * phone holds that sign-in still, and nobody types the household's password
   * on the way back in. Null for any other. Never answered and never logged.
   */
  signIn: string | null;
  view: Extract<PhoneView, { kind: 'kid' }> | null;
}

/** Whether an entry kept of a phone that went still says which kid view a phone comes back in. */
export function keepsKidView(gone: Pick<GonePhone, 'installId' | 'signIn' | 'view'>): boolean {
  return gone.view !== null && (gone.installId !== null || gone.signIn !== null);
}

/**
 * How long the hub keeps what is left of a phone it took off its list, and of
 * how many. After that the phone hears a plain `phone.unknown` at home, which
 * proves nothing: it keeps its key, says the Home Screens cannot be reached
 * and offers to sign in again. A year covers a tablet left in a drawer over
 * the summer. Each is about 150 bytes, and the oldest make room for new ones.
 */
export const GONE_PHONE_LIFE_MS = 365 * 24 * 60 * 60 * 1000;
export const MAX_GONE_PHONES = 200;

/** What is left of the phones that were taken off the list, without those that have had their time. One stamped in the future is over too. */
export function gonePhonesKept(file: Pick<PhoneKeysFile, 'gone'>, now: number = Date.now()): GonePhone[] {
  return file.gone.filter(({ since }) => now - since >= 0 && now - since < GONE_PHONE_LIFE_MS);
}

/**
 * What this hub kept of a phone that is not signed in under `mark`, or null
 * when it kept nothing, never knew it, or it is signed in. A phone still in
 * the file under a sign-in that is over (the reset script changes the
 * password without telling the hub) counts as taken off.
 */
export function goneKeyFor(id: string, mark: string | null): string | null {
  const file = phoneKeysFile();
  const listed = file.phones.find((phone) => phone.id === id);
  if (listed) return mark !== null && file.signedInWith === mark ? null : goneKeyOf(sealKeyInUse(listed));
  return gonePhonesKept(file).find((gone) => gone.id === id)?.goneKey ?? null;
}

/**
 * The key this phone's notifications are locked with. While the phone may
 * still be holding its earlier keys, that is the earlier one: a phone that got
 * the new ones uses them within moments, and one that never got them would
 * otherwise be sent what it cannot open for as long as the old key lasts.
 */
export function sealKeyInUse(phone: Pick<PhoneEntry, 'sealKey' | 'previous'>, now: number = Date.now()): string {
  return earlierKeys(phone, now)?.sealKey ?? phone.sealKey;
}

/**
 * How long the keys from before stay good when the new ones are never used.
 * Long enough for an answer that got lost to be asked for again (the app does
 * that the next time it is opened), short enough that a phone handed on, or a
 * copy of its keys, is not good for as long as nobody looks.
 */
export const EARLIER_KEY_LIFE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The keys this phone had before, while they are still good: kept less than
 * `EARLIER_KEY_LIFE_MS` ago. One stamped in the future is over too, since a
 * clock that was wrong must not make it last longer. The one place that
 * decides this, for the key itself, the proof and what notifications are
 * locked with. The next save drops one that is over (`phone-keys.ts`).
 */
export function earlierKeys(phone: Pick<PhoneEntry, 'previous'>, now: number = Date.now()): PhoneEntry['previous'] {
  const { previous } = phone;
  if (!previous) return null;
  const age = now - previous.since;
  return age >= 0 && age < EARLIER_KEY_LIFE_MS ? previous : null;
}

export interface PhoneKeysFile {
  version: 1;
  /**
   * Which sign-in these phones belong to (`signInMark`). A new password, no
   * password and "sign everyone out" each change it, whoever does it (the
   * reset script changes the password file by itself), and phones under any
   * other mark are nobody.
   */
  signedInWith: string | null;
  phones: PhoneEntry[];
  /** Account sign-ins that may never bring a phone in here again (`phone-keys.ts` says why none is ever dropped). */
  turnedAway: string[];
  /**
   * What this hub calls itself to the phones, made up once: a phone that
   * joined at home keeps the hub under it, and tells a hub that was set up
   * again from the one it knew. Here because it goes with the phones: in no
   * backup, never restored, and new on a hub that starts over. Not the
   * account's id for this hub.
   */
  hubId: string | null;
  /** What is left of the phones taken off the list (`GonePhone`), oldest first. */
  gone: GonePhone[];
}

/** 36 of `0` to `9`, `a` to `f` and `-`, as the account's ids are. */
export const HUB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface PhoneKeysState {
  file: PhoneKeysFile | null;
  signature: string;
  /** Changes made in memory, and how many of them have reached the file. */
  changes: number;
  saved: number;
  /** The file is there and could not be read. Nothing is written until it can be. */
  unreadable: boolean;
  /** When reading it last failed (ms). */
  failedAt?: number;
}

/**
 * How long after a read that failed the file is tried again, whether or not
 * it looks changed. What was wrong may have been put right with nothing about
 * the file changing that a look at it shows: a file handed back to the right
 * account, or a computer that had run out of open files.
 */
const UNREADABLE_RETRY_MS = 10_000;

const key = Symbol.for('home-screens.phone-keys.v1');
const globals = globalThis as typeof globalThis & { [key]?: PhoneKeysState };
const state: PhoneKeysState = globals[key] ??= { file: null, signature: '', changes: 0, saved: 0, unreadable: false };

let unreadableStats = 0;

function fileSignature(): string {
  try {
    return statSignature(statSync(path.join(getDataRoot(), PHONE_KEYS_PATH), { throwIfNoEntry: false }));
  } catch {
    return `unreadable:${++unreadableStats}`;
  }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * A phone's key for each door, as the file has it. Only a key that says it
 * is for home is taken there.
 *
 * An entry written before a phone could hold two has one key (`secretHash`)
 * and the door it was made at (`door`, or nothing for one from before keys
 * had a door, which was made through the remote door). It is read as that
 * door's key, so a phone that was signed in stays signed in, and is written
 * back in the shape of today with the next save.
 */
function keysOf(phone: { keys?: { home?: unknown; remote?: unknown }; secretHash?: unknown; door?: unknown }): Record<Door, string | null> {
  if (phone.keys === undefined && isText(phone.secretHash)) {
    return phone.door === 'home' ? { home: phone.secretHash, remote: null } : { home: null, remote: phone.secretHash };
  }
  return { home: isText(phone.keys?.home) ? phone.keys.home : null, remote: isText(phone.keys?.remote) ? phone.keys.remote : null };
}

/** One saved phone, with anything missing filled in the quiet way, or null when it could not prove anybody. */
function cleanPhone(value: unknown): PhoneEntry | null {
  if (!value || typeof value !== 'object') return null;
  const phone = value as Partial<PhoneEntry>;
  if (!isText(phone.id) || !isText(phone.sealKey)) return null;
  const keys = keysOf(phone);
  // One with no key at all proves nobody.
  if (keys.home === null && keys.remote === null) return null;
  return {
    id: phone.id,
    keys,
    sealKey: phone.sealKey,
    name: isText(phone.name) ? phone.name : 'iPhone',
    platform: phone.platform === 'android' ? 'android' : 'ios',
    memberId: isText(phone.memberId) ? phone.memberId : null,
    createdAt: Number(phone.createdAt) || 0,
    lastSeenAt: Number(phone.lastSeenAt) || 0,
    choices: {
      rewards: phone.choices?.rewards === true,
      allDone: phone.choices?.allDone === true,
      notes: phone.choices?.notes === true,
      timers: phone.choices?.timers === true,
    },
    quiet: phone.quiet && isText(phone.quiet.from) && isText(phone.quiet.to) ? { from: phone.quiet.from, to: phone.quiet.to } : null,
    summary: phone.summary && isText(phone.summary.at) ? { at: phone.summary.at, about: phone.summary.about === 'tomorrow' ? 'tomorrow' : 'today' } : null,
    reminders: phone.reminders && Number.isSafeInteger(phone.reminders.minutes) && Array.isArray(phone.reminders.calendarIds)
      ? { minutes: phone.reminders.minutes, calendarIds: phone.reminders.calendarIds.filter(isText) }
      : null,
    push: phone.push && isText(phone.push.token)
      ? { token: phone.push.token, environment: phone.push.environment === 'sandbox' || phone.push.environment === 'android' ? phone.push.environment : 'production', ...(phone.push.widgets === true ? { widgets: true as const } : {}) }
      : null,
    view: cleanPhoneView(phone.view),
    viewChanges: Number.isSafeInteger(phone.viewChanges) ? phone.viewChanges! : 0,
    signIn: isText(phone.signIn) ? phone.signIn : null,
    // One with no time on it cannot be told to be young, so it is not kept.
    // An earlier key that says nothing of a door is from before keys had one each: only the account ever made one, through the remote door.
    previous: phone.previous && isText(phone.previous.secretHash) && isText(phone.previous.sealKey) && Number.isSafeInteger(phone.previous.since)
      ? { secretHash: phone.previous.secretHash, sealKey: phone.previous.sealKey, since: phone.previous.since, door: phone.previous.door === 'home' ? 'home' : 'remote' }
      : null,
    installId: isText(phone.installId) ? phone.installId : null,
  };
}

function cleanGone(value: unknown): GonePhone | null {
  if (!value || typeof value !== 'object') return null;
  const gone = value as Partial<GonePhone>;
  if (!isText(gone.id) || !(isText(gone.goneKey) || gone.goneKey === null) || !Number.isSafeInteger(gone.since)) return null;
  const view = gone.view ? cleanPhoneView(gone.view) : null;
  const kept: GonePhone = {
    id: gone.id,
    goneKey: gone.goneKey,
    since: gone.since!,
    installId: isText(gone.installId) ? gone.installId : null,
    signIn: isText(gone.signIn) ? gone.signIn : null,
    view: view?.kind === 'kid' ? view : null,
  };
  // With no key the kid view a phone comes back in is all an entry is for.
  return kept.goneKey === null && !keepsKidView(kept) ? null : kept;
}

function parse(text: string): PhoneKeysFile {
  const raw = JSON.parse(text) as Partial<PhoneKeysFile> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.phones)) throw new Error('not a list of phones');
  const turnedAway: unknown = raw.turnedAway ?? [];
  // Read as empty, a damaged list would let a removed phone back in.
  if (!Array.isArray(turnedAway) || !turnedAway.every(isText)) throw new Error('not a list of sign-ins');
  return {
    version: 1,
    signedInWith: typeof raw.signedInWith === 'string' ? raw.signedInWith : null,
    phones: raw.phones.map(cleanPhone).filter((phone) => phone !== null),
    turnedAway,
    hubId: typeof raw.hubId === 'string' && HUB_ID.test(raw.hubId) ? raw.hubId : null,
    gone: Array.isArray(raw.gone) ? raw.gone.map(cleanGone).filter((gone) => gone !== null) : [],
  };
}

/**
 * The list as it is written to the file: as it is in memory, and beside each
 * phone's `keys` its key for outside once more as `secretHash`, the one place
 * a release from before a phone could hold two keys looks for a key. That
 * release drops every entry without it. A hub put back on it (an update that
 * did not start and was undone, a test of this release) so keeps the phones
 * that came through the account, with the key they hold for outside. A phone
 * with a key for home alone is left out there on purpose: that release knows
 * no doors, and a key that crossed the home network in the clear must not
 * become good from outside. This release never reads `secretHash` beside
 * `keys` (`keysOf`).
 *
 * This can stop once no hub can be put back on a release that reads only
 * `secretHash`: when the oldest release an update may be undone to writes
 * `keys` itself.
 */
export function phoneKeysAsWritten(file: PhoneKeysFile): PhoneKeysFile {
  return { ...file, phones: file.phones.map((phone) => (phone.keys.remote === null ? phone : { ...phone, secretHash: phone.keys.remote })) };
}

/** Memory holds something the file does not. */
export function hasUnsavedPhones(): boolean {
  return state.changes > state.saved;
}

/**
 * The file is there and cannot be read, as of now: nobody on it can be told
 * from a stranger, which is not the same as nobody being on it.
 */
export function phonesUnreadable(): boolean {
  phoneKeysFile();
  return state.unreadable;
}

/** The working copy, read from the file when something else changed it. */
export function phoneKeysFile(): PhoneKeysFile {
  if (state.file && hasUnsavedPhones()) return state.file;
  const signature = fileSignature();
  const tryAgain = state.unreadable && Date.now() - (state.failedAt ?? 0) >= UNREADABLE_RETRY_MS;
  if (state.file && signature === state.signature && !tryAgain) return state.file;
  let file: PhoneKeysFile = { version: 1, signedInWith: null, phones: [], turnedAway: [], hubId: null, gone: [] };
  const wasUnreadable = state.unreadable;
  state.unreadable = false;
  if (signature !== 'missing') {
    try {
      file = parse(readFileSync(path.join(getDataRoot(), PHONE_KEYS_PATH), 'utf8'));
    } catch (error) {
      // Gone between the two looks is the same as never there.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        state.unreadable = true;
        state.failedAt = Date.now();
        // Without the error's own words: a parse error quotes what is in the file.
        const code = (error as NodeJS.ErrnoException).code;
        // Said once, not at every try.
        if (!wasUnreadable) log.error(`the list of signed-in phones could not be read (${typeof code === 'string' ? code : 'damaged'}); no phone is known until it can`);
      }
    }
  }
  state.file = file;
  state.signature = signature;
  return file;
}

/** Say that the working copy was just changed. The answer is what `notePhonesSaved` is told once it is in the file. */
export function notePhonesChanged(): number {
  return ++state.changes;
}

/** How many changes the working copy holds right now. */
export function phoneChanges(): number {
  return state.changes;
}

/** Everything up to `change` is in the file. */
export function notePhonesSaved(change: number): void {
  state.saved = Math.max(state.saved, change);
  if (!hasUnsavedPhones()) state.signature = fileSignature();
}

/**
 * Names the sign-in in force: the secret a new password makes, and the moment
 * everyone was last signed out. One way, so the phones file gives neither
 * away. `cookieSecret` is whatever sign-ins are signed with (`sessionSecret`
 * in `auth-posture.ts`): on a hub with no password that is a secret of its
 * own, made when the first phone joins at home. Null when there is none, and
 * no phone can be signed in.
 */
export function signInMark(auth: { cookieSecret?: string | null; sessionEpoch?: number }): string | null {
  if (!auth.cookieSecret) return null;
  return crypto.createHash('sha256').update(`${auth.cookieSecret}:${auth.sessionEpoch ?? ''}`).digest('hex');
}

/** The phones signed in under this mark: none when it is not the one they signed in with. */
export function phonesUnder(mark: string | null): PhoneEntry[] {
  if (mark === null) return [];
  const file = phoneKeysFile();
  return file.signedInWith === mark ? file.phones : [];
}

/** @internal Forget the working copy so the next read comes from the file. */
export function __resetPhoneKeysForTests(): void {
  Object.assign(state, { file: null, signature: '', changes: 0, saved: 0, unreadable: false, failedAt: undefined });
}

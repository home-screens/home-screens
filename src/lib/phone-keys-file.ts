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
 */
import crypto from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { getDataRoot } from './data-root';
import { logger } from './logger';
import { cleanPhoneView, type PhoneView } from './phone-session-policy';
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
  /** SHA-256 of the key's secret, hex. The key itself is never kept. */
  secretHash: string;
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
   * through `earlierKeys`, which knows that. Never answered.
   */
  previous: { secretHash: string; sealKey: string; since: number } | null;
  /**
   * What the app calls this copy of itself, when it said so while signing in
   * with the password. Asking again from the same copy takes the earlier
   * entry's place. Never answered by a route and never logged.
   */
  installId: string | null;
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
}

interface PhoneKeysState {
  file: PhoneKeysFile | null;
  signature: string;
  /** Changes made in memory, and how many of them have reached the file. */
  changes: number;
  saved: number;
  /** The file is there and could not be read. Nothing is written until it changes. */
  unreadable: boolean;
}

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

/** One saved phone, with anything missing filled in the quiet way, or null when it could not prove anybody. */
function cleanPhone(value: unknown): PhoneEntry | null {
  if (!value || typeof value !== 'object') return null;
  const phone = value as Partial<PhoneEntry>;
  if (!isText(phone.id) || !isText(phone.secretHash) || !isText(phone.sealKey)) return null;
  return {
    id: phone.id,
    secretHash: phone.secretHash,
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
    push: phone.push && isText(phone.push.token)
      ? { token: phone.push.token, environment: phone.push.environment === 'sandbox' || phone.push.environment === 'android' ? phone.push.environment : 'production', ...(phone.push.widgets === true ? { widgets: true as const } : {}) }
      : null,
    view: cleanPhoneView(phone.view),
    viewChanges: Number.isSafeInteger(phone.viewChanges) ? phone.viewChanges! : 0,
    signIn: isText(phone.signIn) ? phone.signIn : null,
    // One with no time on it cannot be told to be young, so it is not kept.
    previous: phone.previous && isText(phone.previous.secretHash) && isText(phone.previous.sealKey) && Number.isSafeInteger(phone.previous.since)
      ? { secretHash: phone.previous.secretHash, sealKey: phone.previous.sealKey, since: phone.previous.since }
      : null,
    installId: isText(phone.installId) ? phone.installId : null,
  };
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
  };
}

/** Memory holds something the file does not. */
export function hasUnsavedPhones(): boolean {
  return state.changes > state.saved;
}

export function phonesUnreadable(): boolean {
  return state.unreadable;
}

/** The working copy, read from the file when something else changed it. */
export function phoneKeysFile(): PhoneKeysFile {
  if (state.file && hasUnsavedPhones()) return state.file;
  const signature = fileSignature();
  if (state.file && signature === state.signature) return state.file;
  let file: PhoneKeysFile = { version: 1, signedInWith: null, phones: [], turnedAway: [] };
  state.unreadable = false;
  if (signature !== 'missing') {
    try {
      file = parse(readFileSync(path.join(getDataRoot(), PHONE_KEYS_PATH), 'utf8'));
    } catch (error) {
      // Gone between the two looks is the same as never there.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        state.unreadable = true;
        // Without the error's own words: a parse error quotes what is in the file.
        const code = (error as NodeJS.ErrnoException).code;
        log.error(`the list of signed-in phones could not be read (${typeof code === 'string' ? code : 'damaged'}); no phone is known until it can`);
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
 * away. Null with no password, when no phone can be signed in.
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
  Object.assign(state, { file: null, signature: '', changes: 0, saved: 0, unreadable: false });
}

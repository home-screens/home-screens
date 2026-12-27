import crypto from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { createJsonStore } from './json-store';
import { getDataRoot } from './data-root';
import { authPosture, hasPassword, sessionSecret } from './auth-posture';
import { statSignature } from './stat-signature';
import { addressAsked, doorOf, readSession, sessionCookieIn, sessionOnOpenHub, sessionSetCookie, type Door, type Session, type SessionPayload } from './session-cookie';
import { safeEqual, signPayload } from './signed-payload';
import { findWall, touchWall, type WallEntry } from './display-walls';
import { createPhone, phoneUsingKey, removeAllPhones, removePhone, type NewPhone } from './phone-keys';
import { keyMarkOf, signInMark, type PhoneEntry, type PhonePlatform } from './phone-keys-file';
import { isPhoneApp } from './phone-app';
import { kidMayActFor, limitedAnswer, PHONE_UNKNOWN, sessionMay, type SessionKind } from './phone-session-policy';
import { noteRefusedKey } from './display-key-refusals';
import { RefusalError } from './refusal';
import { isRemoteRequest } from './remote-request';
import {
  outsidePasswordStanding,
  remotePasswordProblem,
  type OutsidePasswordNote,
  type OutsidePasswordStanding,
  type RemotePasswordProblem,
} from './remote-password';

/* ─── Types ──────────────────────────────────── */

export interface AuthState {
  passwordHash: string | null;
  salt: string | null;
  cookieSecret: string | null;
  displayToken?: string | null;
  /** Epoch timestamp (seconds). Sessions issued before this are rejected. */
  sessionEpoch?: number;
  /**
   * When all phones were last signed out (ms): the password changed or was
   * turned off, or everyone was signed out. An account sign-in from before
   * then brings no phone in (`phonesSignedOutSince`). Kept while there is no
   * password, and a first password leaves it alone: nobody is signed out by it.
   */
  phonesSignedOutAt?: number;
  /** CIDR entries for the IP allowlist. Empty array = feature inactive. */
  ipAllowlist?: string[];
  /** When true, requests from allowlisted IPs skip display auth. */
  ipBypassAuth?: boolean;
  /** When true, non-allowlisted IPs are blocked (except /login and /api/auth/status). */
  ipRestrictAccess?: boolean;
  /**
   * The salt of the password that was seen to be long enough for the hub to
   * be reached from outside the home (`remote-password.ts`). The password
   * itself is never kept, so this is noted at the two moments it is in hand:
   * when it is set and when someone signs in with it. Naming the salt ties
   * the note to that one password: any other way of changing the password
   * leaves a note that no longer matches, which reads as "not known".
   */
  fitForOutside?: string;
  /**
   * The other half of that note: the password was seen and is not fit for
   * the outside, and which of the two reasons it is, so the Remote access
   * page can say "too short" or "one lots of people use" and not only "not
   * good enough". Written at the same two moments and tied to the salt the
   * same way. It keeps the reason and nothing of the password.
   */
  unfitForOutside?: OutsidePasswordNote;
  /**
   * On a hub with no password: what the phones that joined at home are tied
   * to, and their sign-ins signed with (`sessionSecret`). Made when the first
   * one joins. Setting a password forgets it, and so does taking one away, so
   * either ends every phone.
   */
  openSecret?: string;
  /**
   * On a hub with no password: the household's PIN for leaving kid view,
   * hashed as the password is. Forgotten when a password is set, which is the
   * lock from then on.
   */
  kidPin?: { hash: string; salt: string };
}

/* ─── Constants ──────────────────────────────── */

const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days in seconds
const SESSION_REMEMBER_ME_AGE = 90 * 24 * 60 * 60; // 90 days in seconds
/** A phone's own sign-in on the family's pages. Short, because the app can always ask for another. */
const PHONE_SESSION_AGE = 24 * 60 * 60;
/** The password typed on a phone's pages: long enough for what somebody opened it for. */
const PHONE_PASSWORD_SESSION_AGE = 60 * 60;
/** The password typed into the app itself, which trades it for a key at once. */
const SETUP_SESSION_AGE = 10 * 60;
const SCRYPT_KEYLEN = 64;

/* ─── Auth State (fail-closed reads) ─────────── */

const DISABLED_STATE: AuthState = { passwordHash: null, salt: null, cookieSecret: null, displayToken: null };

const AUTH_FILE = 'data/auth.json';

const authStore = createJsonStore<AuthState>({
  path: AUTH_FILE,
  defaultValue: DISABLED_STATE,
  chmod: 0o600,
  errorHandling: 'throw-corrupt',
});

/**
 * The password file as saved. One that cannot be opened (a copy owned by
 * another account, a damaged one) refuses every sign-in and every check
 * that reads it, in words that name the file but not where it sits: the
 * answer also reaches callers that have not signed in.
 */
export async function readAuthState(): Promise<AuthState> {
  try {
    return await authStore.read();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    throw new RefusalError(
      503,
      'auth.passwordUnreadable',
      `Home Screens cannot open ${AUTH_FILE} (${typeof code === 'string' ? code : 'damaged'}), the file that keeps its password, so nobody can sign in.`,
    );
  }
}

async function writeAuthState(state: AuthState): Promise<void> {
  await authStore.write(state);
  cachedState = null;
}

/**
 * Change the file as it is once every write before this one has landed, so a
 * change worked out from an older reading never undoes one made meanwhile (a
 * password being set, most of all). `change` gives back what it was given
 * when there is nothing to do, and nothing is written.
 *
 * Every change to one part of the file goes through here. Only setting the
 * password and taking it away write the whole file (`writeAuthState`), since
 * they mean to replace what was there.
 */
async function changeAuthState(change: (current: AuthState) => AuthState): Promise<AuthState> {
  // Read first for the plain refusal a file that cannot be opened gets.
  await readAuthState();
  const state = await authStore.updateAtomic(change);
  cachedState = null;
  return state;
}

/* ─── Cached reads (requireSession hot path) ─────── */

let cachedState: { state: AuthState; signature: string } | null = null;
let unreadableStats = 0;

/**
 * Identity of auth.json on disk: inode, size and mtime, so a write from
 * anywhere (this process, the reset script, a restored backup, a test
 * rewriting the file) is seen on the next request instead of up to 5s later.
 * The proxy (src/proxy.ts) keys its own cache the same way, so the two never
 * disagree about whether a password is set. A stat that fails for a reason
 * other than "no file" gets a one-off signature and forces a real read, whose
 * own error handling decides what to do.
 */
async function authFileSignature(): Promise<string> {
  try {
    return statSignature(await fs.stat(path.join(getDataRoot(), AUTH_FILE)));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    return `unreadable:${++unreadableStats}`;
  }
}

async function getCachedAuthState(): Promise<AuthState> {
  const signature = await authFileSignature();
  if (cachedState && cachedState.signature === signature) {
    return cachedState.state;
  }
  const state = await readAuthState();
  cachedState = { state, signature };
  return state;
}

export function clearAuthCache(): void {
  cachedState = null;
}

/* ─── Password hashing (scrypt) ──────────────── */

function scryptHash(password: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (err, key) => {
      if (err) reject(err);
      else resolve(key.toString('hex'));
    });
  });
}

export async function verifyPassword(password: string): Promise<boolean> {
  const state = await readAuthState();
  if (!hasPassword(state) || typeof state.passwordHash !== 'string' || !state.salt) return false;
  const hash = await scryptHash(password, state.salt);
  const ok = safeEqual(hash, state.passwordHash);
  if (ok && state.fitForOutside !== state.salt) {
    const problem = remotePasswordProblem(password);
    // Written once for each thing learned, not at every sign-in.
    const alreadyNoted = problem !== null && state.unfitForOutside?.salt === state.salt && state.unfitForOutside.why === problem;
    if (!alreadyNoted) await noteStandingForOutside(state.salt, problem);
  }
  return ok;
}

/**
 * Remembers whether the password in use is fit for the outside, and why not
 * when it is not. A hub whose password was set before this was kept learns
 * it the next time a grown-up signs in at home. Never fails a sign-in: a hub
 * that cannot write stays closed to the outside and open at home.
 */
async function noteStandingForOutside(salt: string, problem: RemotePasswordProblem | null): Promise<void> {
  try {
    // The check above took a while, and something else may have been saved
    // since: the note goes on the file as it is now, or nowhere.
    await changeAuthState((current) => (current.salt === salt ? { ...current, ...standingNotes(salt, problem) } : current));
  } catch {
    // Left for the next sign-in.
  }
}

/** The two notes for a password just seen: one of them names it, the other is cleared. */
function standingNotes(salt: string, problem: RemotePasswordProblem | null): Pick<AuthState, 'fitForOutside' | 'unfitForOutside'> {
  return problem
    ? { fitForOutside: undefined, unfitForOutside: { salt, why: problem } }
    : { fitForOutside: salt, unfitForOutside: undefined };
}

/**
 * How the password stands for the outside, with the reason when it is not
 * fit: what the Remote access page words its notice from.
 */
export async function passwordStandingForOutside(): Promise<OutsidePasswordStanding> {
  const state = await getCachedAuthState();
  return outsidePasswordStanding({ ...state, set: hasPassword(state) });
}

/** Whether the hub's password lets it be reached from outside the home. */
export async function passwordForOutside(): Promise<'none' | 'weak' | 'ok'> {
  const standing = await passwordStandingForOutside();
  return standing === 'none' || standing === 'ok' ? standing : 'weak';
}

/* ─── Signed session cookies (HMAC-SHA256) ───── */

/** @internal */
export function signSession(payload: SessionPayload, cookieSecret: string): string {
  return signPayload(payload, cookieSecret);
}

/* ─── High-level helpers ─────────────────────── */

export async function isAuthEnabled(): Promise<boolean> {
  return hasPassword(await getCachedAuthState());
}

/** Returns the IP allowlist configuration. Used by middleware and auth bypass. */
export async function getIpAllowlistConfig(): Promise<{
  allowlist: string[];
  bypassAuth: boolean;
  restrictAccess: boolean;
}> {
  const posture = authPosture(await getCachedAuthState());
  return {
    allowlist: posture.ipAllowlist,
    bypassAuth: posture.ipBypassAuth,
    restrictAccess: posture.ipRestrictAccess,
  };
}

/** Update IP allowlist configuration. Preserves all other auth state. */
export async function setIpAllowlistConfig(config: {
  allowlist: string[];
  bypassAuth: boolean;
  restrictAccess: boolean;
}): Promise<void> {
  await changeAuthState((current) => ({
    ...current,
    ipAllowlist: config.allowlist,
    ipBypassAuth: config.bypassAuth,
    ipRestrictAccess: config.restrictAccess,
  }));
}

/**
 * A sign-in made with the password, as a browser keeps it. `host` is the
 * address it is good at, for one made through the remote door (`madeAt`).
 */
export function createSessionCookie(cookieSecret: string, rememberMe = false, sessionEpoch?: number, host?: string): string {
  const now = Math.floor(Date.now() / 1000);
  const maxAge = rememberMe ? SESSION_REMEMBER_ME_AGE : SESSION_MAX_AGE;
  const payload: SessionPayload = { iat: now, exp: now + maxAge };
  if (sessionEpoch != null) payload.epoch = sessionEpoch;
  if (host !== undefined) payload.host = host;
  return signSession(payload, cookieSecret);
}

/**
 * Where a sign-in made with the password is good. Asked for through the
 * remote door, only at the address it was asked at: that address can come to
 * belong to somebody else, a browser left signed in goes on sending them the
 * cookie for weeks, and it must be worth nothing at the address the family
 * has by then (`readSession`). Asked for at home it names no address and
 * stays as it always was.
 */
function madeAt(request: Request): Pick<SessionPayload, 'host'> {
  return doorOf(request) === 'remote' ? { host: addressAsked(request.headers) } : {};
}

/** The `Set-Cookie` for a payload good for `maxAge` seconds from now under the sign-in in force. */
function signedCookie(state: AuthState & { cookieSecret: string }, request: Request, maxAge: number, extra: Partial<SessionPayload>): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = { iat: now, exp: now + maxAge, ...extra };
  if (state.sessionEpoch != null) payload.epoch = state.sessionEpoch;
  return buildSessionCookie(signSession(payload, state.cookieSecret), request, maxAge);
}

/**
 * The `Set-Cookie` for somebody who has just typed the right password.
 *
 * In a browser it lasts for weeks. In the phone app it must not: the phone may
 * be handed to a child, or lost, and what a password opened there would go on
 * opening. So on a phone's own pages it is tied to that phone and its view and
 * is over in an hour, and typed into the app itself it is only good for making
 * the phone's key.
 */
export async function passwordSignInCookie(request: Request, rememberMe: boolean): Promise<string> {
  const state = await readAuthState();
  const { cookieSecret } = state;
  if (!cookieSecret) throw new RefusalError(500, 'auth_state_invalid', 'Auth state invalid');
  const signed = { ...state, cookieSecret };
  const held = await sessionFrom(request);
  const phone = held?.phone;
  // It ends with the phone's own sign-in there would: at that door, and with the key that one was asked for with.
  if (phone) return signedCookie(signed, request, PHONE_PASSWORD_SESSION_AGE, { phone: phone.id, host: addressAsked(request.headers), view: phone.viewChanges, door: held.payload.door, key: held.payload.key, password: true });
  if (isPhoneApp(request.headers.get('user-agent'))) return signedCookie(signed, request, SETUP_SESSION_AGE, { setup: true, ...madeAt(request) });
  return signedCookie(signed, request, rememberMe ? SESSION_REMEMBER_ME_AGE : SESSION_MAX_AGE, madeAt(request));
}

/**
 * Set the password, or change it. The answer is the new sign-in for whoever
 * did it, good where `request` was asked (`madeAt`), or at home with none.
 */
export async function setPassword(newPassword: string, request?: Request): Promise<string> {
  const existing = await readAuthState();
  const salt = crypto.randomBytes(32).toString('hex');
  const hash = await scryptHash(newPassword, salt);
  const cookieSecret = crypto.randomBytes(32).toString('hex');
  // Preserve existing display token, or auto-generate one on first password set
  const displayToken = existing.displayToken ?? generateDisplayToken();
  // Spread existing state so optional fields (ipAllowlist, ipBypassAuth,
  // ipRestrictAccess, sessionEpoch) survive password changes. Only the
  // password-specific fields are overwritten.
  await writeAuthState({
    ...existing,
    passwordHash: hash,
    salt,
    cookieSecret,
    displayToken,
    // The phones that joined while there was no password end with it, and the password is the lock for kid view now.
    openSecret: undefined,
    kidPin: undefined,
    ...(hasPassword(existing) ? { phonesSignedOutAt: Date.now() } : {}),
    ...standingNotes(salt, remotePasswordProblem(newPassword)),
  });
  await removeAllPhones();
  return createSessionCookie(cookieSecret, false, existing.sessionEpoch, request ? madeAt(request).host : undefined);
}

export async function clearPassword(): Promise<void> {
  // Keep the IP allowlist ("no password, but LAN-only" is a valid mode) and
  // the display key: Home Assistant and phone bookmarks hold it, and turning
  // the password off for a guest must not break them the day it goes back on.
  const existing = await readAuthState();
  await writeAuthState({
    ...DISABLED_STATE,
    displayToken: existing.displayToken ?? null,
    ipAllowlist: existing.ipAllowlist,
    ipBypassAuth: existing.ipBypassAuth,
    ipRestrictAccess: existing.ipRestrictAccess,
    phonesSignedOutAt: hasPassword(existing) ? Date.now() : existing.phonesSignedOutAt,
    // Asked on a hub that had no password, nothing changes for the phones that joined it at home, or for their PIN.
    ...(hasPassword(existing) ? {} : { openSecret: existing.openSecret, kidPin: existing.kidPin }),
  });
  if (hasPassword(existing) || !existing.openSecret) await removeAllPhones();
}

/* ─── Display Token ─────────────────────────── */

function generateDisplayToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * The display key, made on first ask whether or not a password is set. With
 * no password nothing checks it, but it can go into Home Assistant now and
 * keeps working once a password is set, since `setPassword` keeps it.
 */
export async function getDisplayToken(): Promise<string> {
  const state = await readAuthState();
  if (state.displayToken) return state.displayToken;
  return regenerateDisplayToken();
}

export async function regenerateDisplayToken(): Promise<string> {
  const token = generateDisplayToken();
  await changeAuthState((current) => ({ ...current, displayToken: token }));
  return token;
}

/* ─── Session Revocation ───────────────────── */

/**
 * Revoke all active sessions by bumping the session epoch.
 * Any session issued before the new epoch will be rejected, and every phone
 * is signed out with them.
 */
export async function revokeAllSessions(): Promise<void> {
  await changeAuthState((current) => {
    // Always a later one than before, or signing everyone out twice in the same
    // second would leave what was signed in between the two.
    const epoch = Math.max(Math.floor(Date.now() / 1000), (current.sessionEpoch ?? 0) + 1);
    return { ...current, sessionEpoch: epoch, phonesSignedOutAt: Date.now() };
  });
  await removeAllPhones();
}

/* ─── Phones ───────────────────────────────── */

/** What every request with a key that is no longer good is told, so the app forgets the key and signs in again. */
export function phoneUnknown(): RefusalError {
  return new RefusalError(401, PHONE_UNKNOWN.code, PHONE_UNKNOWN.error);
}

/** No phone can sign in to a hub that has no password, whichever way it comes. */
export function noPhonePassword(): RefusalError {
  return new RefusalError(409, 'phone.noPassword', 'Home Screens needs a password before a phone can sign in. Set one in Settings > Security.');
}

/**
 * Whether all phones were signed out in the last `ms`. A moment that is still
 * to come was noted while this computer's clock was wrong (a Pi has none of
 * its own), and would keep every phone out until then, so it does not count.
 */
export async function phonesSignedOutSince(ms: number): Promise<boolean> {
  const { phonesSignedOutAt } = await readAuthState();
  const now = Date.now();
  return phonesSignedOutAt !== undefined && phonesSignedOutAt <= now && now - phonesSignedOutAt < ms;
}

/**
 * The sign-in in force now, as phones are tied to it. Null when no phone can
 * be signed in: a hub with no password that no phone has joined at home yet.
 */
export async function currentSignInMark(): Promise<string | null> {
  const state = await getCachedAuthState();
  return signInMark({ cookieSecret: sessionSecret(state), sessionEpoch: state.sessionEpoch });
}

/**
 * The same, for a phone about to join at home with no sign-in: a hub with no
 * password is open to everybody at home, its pages ask nobody to sign in, and
 * the app is no stricter than a browser there. The secret such phones are
 * tied to is made here the first time. Null on a hub that has a password.
 */
async function openSignInMark(): Promise<string | null> {
  const made = crypto.randomBytes(32).toString('hex');
  // Two phones joining at the same moment get the one secret, and a password that is on its way to the file is not undone.
  const state = await changeAuthState((current) => (hasPassword(current) || current.openSecret ? current : { ...current, openSecret: made }));
  if (hasPassword(state)) return null;
  return signInMark({ cookieSecret: sessionSecret(state), sessionEpoch: state.sessionEpoch });
}

/* ─── Kid view's lock ──────────────────────── */

/** A PIN as this hub takes one: digits only, so a phone can ask for it on a number pad. */
export const KID_PIN_DIGITS = { min: 4, max: 8 } as const;
export const KID_PIN = new RegExp(`^[0-9]{${KID_PIN_DIGITS.min},${KID_PIN_DIGITS.max}}$`);

/**
 * How kid view is left on this hub: with the password, or on a hub with none
 * with the household's PIN, or with nothing yet. The hub keeps and checks
 * either.
 */
export type KidLock = 'password' | 'pin' | 'none';

export async function kidLock(): Promise<KidLock> {
  const state = await getCachedAuthState();
  if (hasPassword(state)) return 'password';
  return state.kidPin ? 'pin' : 'none';
}

/**
 * Set the household's PIN, or change it. False on a hub with a password,
 * where the password is the lock and no PIN is kept, also when one was set
 * while this was being worked out.
 */
export async function setKidPin(pin: string): Promise<boolean> {
  if (hasPassword(await readAuthState())) return false;
  const salt = crypto.randomBytes(32).toString('hex');
  const hash = await scryptHash(pin, salt);
  const state = await changeAuthState((current) => (hasPassword(current) ? current : { ...current, kidPin: { hash, salt } }));
  return !hasPassword(state);
}

/**
 * The refusal to put a phone in kid view on a hub that has nothing to leave
 * it by, whoever asks. `toPhone` is for the phone's own routes, whose answers
 * are put in the household's language (`words`); Settings shows it as it is.
 */
export function noKidLock({ toPhone }: { toPhone: boolean }): RefusalError {
  return new RefusalError(400, 'phone.badRequest', 'Set a PIN for kid view first.', toPhone ? { extra: { words: 'refusals.phone.pinFirst' } } : {});
}

/** Whether this is the household's PIN. False when there is none, and on a hub with a password. */
export async function verifyKidPin(pin: string): Promise<boolean> {
  const state = await readAuthState();
  if (hasPassword(state) || !state.kidPin) return false;
  return safeEqual(await scryptHash(pin, state.kidPin.salt), state.kidPin.hash);
}

/**
 * The phone whose key this request carries, in the `Authorization` header and
 * nowhere else: not a query string, which ends up in logs, and never a cookie,
 * so neither a wall nor a browser that is signed in can pass for a phone.
 * Null for a key that is wrong, was removed or ended with a password change,
 * and for one made at another door than `door`, the one this request came
 * through: a key is good only where it was made.
 */
export async function phoneFromKey(authorization: string | null | undefined, door: Door): Promise<PhoneEntry | null> {
  if (!authorization) return null;
  return phoneUsingKey(authorization, await currentSignInMark(), door);
}

/**
 * Give a phone its key, for a sign-in made with the password. The route has
 * asked for one already, but that was before the request's body arrived. A
 * stolen sign-in could hold the body back until the password was changed and
 * get a key that is good for the new one, so it is asked again here, between
 * two looks at which sign-in is in force.
 *
 * On a hub with no password there is nothing to type: at home anybody gets a
 * key, as anybody there gets the pages (`open`), and from outside nobody does.
 * The key is good at the door it was asked at and nowhere else.
 */
export async function issuePhoneKey(request: Request, name: string, platform: PhonePlatform, installId: string | null = null): Promise<NewPhone & { open: boolean }> {
  const door = doorOf(request);
  const open = !(await isAuthEnabled());
  if (open && door !== 'home') throw noPhonePassword();
  const mark = open ? await openSignInMark() : await currentSignInMark();
  // A password was set, or taken away, in the moment between: the sign-in below, or its absence, says the rest.
  if (mark === null) throw open ? new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401, headers: { 'Content-Type': 'application/json' } }) : noPhonePassword();
  if (!open) await requirePasswordSession(request);
  const made = await createPhone({ name, platform, mark, installId, door, open });
  // Everyone was signed out while the key was being saved: it was good for a
  // sign-in that is over, so it is not handed out.
  if (await currentSignInMark() !== mark) {
    await removePhone(made.phone.id, { forGood: false });
    throw phoneUnknown();
  }
  return { ...made, open };
}

/** The `Set-Cookie` that signs a phone in to the family's pages for a day, at the address and the door it asked at, or until the phone is removed or the key it asked with has ended. */
export async function phoneSessionCookie(phone: PhoneEntry, request: Request): Promise<string> {
  const state = await getCachedAuthState();
  const secret = sessionSecret(state);
  if (!secret) throw phoneUnknown();
  const door = doorOf(request);
  const held = phone.keys[door];
  // No key at this door, so nothing was proved here.
  if (held === null) throw phoneUnknown();
  return signedCookie({ ...state, cookieSecret: secret }, request, PHONE_SESSION_AGE, { phone: phone.id, host: addressAsked(request.headers), view: phone.viewChanges, door, key: keyMarkOf(held) });
}

/**
 * The sign-in a request's headers hold, or null for none or a bad one. Takes
 * `Cookie` and `Host`, and reads the cookie under the name it has at the door
 * the request came through: the hub's own stamp says which, and the remote
 * door, which asks before any stamp is on, says so itself.
 *
 * On a hub with no password everything is open to everybody at home, and a
 * sign-in can only take away: the one a phone in kid view was given is read,
 * so that the phone stays on the kids' page, and any other is as if it was
 * not there (`sessionOnOpenHub`).
 */
export async function sessionIn(headers: Pick<Headers, 'get'>, door: Door = doorOf({ headers })): Promise<Session | null> {
  const state = await getCachedAuthState();
  const secret = sessionSecret(state);
  if (!secret) return null;
  const token = sessionCookieIn(headers.get('cookie') ?? '', door);
  if (!token) return null;
  const session = readSession(token, { host: addressAsked(headers), door }, secret, state.sessionEpoch);
  return hasPassword(state) ? session : sessionOnOpenHub(session);
}

/** The sign-in a request carries. It may still be one that is not for this request (`isFor`). */
function sessionFrom(request: Request): Promise<Session | null> {
  return sessionIn(request.headers);
}

/** Whether a sign-in is good for what this request asks for. A phone's own is good for its pages and nothing else. */
function isFor(session: Session, request: Request): boolean {
  return sessionMay(session.kind, request.method, new URL(request.url).pathname);
}

async function limitedRefusal(kind: SessionKind): Promise<RefusalError> {
  const { code, error } = limitedAnswer(kind, { withPin: await kidLock() !== 'password' });
  return new RefusalError(403, code, error);
}

/**
 * Refuses a phone's own sign-in on anything it is not for. Every guard asks
 * this first, so that nothing else a request carries (a wall's cookie, a media
 * token, an allowed address) makes up for it, and a route with no guard gets
 * the same from `src/proxy.ts`. Nothing to say about a request with no
 * sign-in: whoever calls this decides about those.
 */
export async function refuseLimitedSession(request: Request): Promise<Session | null> {
  const session = await sessionFrom(request);
  if (session && !isFor(session, request)) throw await limitedRefusal(session.kind);
  return session;
}

/** A grown-up: the password, or a grown-up's phone on its own pages. A phone in kid view never is. */
function isGrownUp(session: Session | null, request: Request): boolean {
  return session !== null && (session.kind === 'password' || session.kind === 'phone') && isFor(session, request);
}

/** The phone whose sign-in on the family's pages this request carries, or null for anybody else. */
export async function phoneBehind(request: Request): Promise<string | null> {
  return (await sessionFrom(request))?.phone?.id ?? null;
}

/**
 * Holds a phone in kid view to the children it is for, on the writes the kids'
 * page makes. Asked once the body is in, so a body held back cannot outlast a
 * switch of view: from outside the home the remote door let the request in on
 * a sign-in, and one that has ended by now is refused. At home those writes
 * need no sign-in, and nothing changes for them.
 */
export async function requireKidMayActFor(request: Request, memberId: unknown): Promise<void> {
  const session = await sessionFrom(request);
  if (!session) {
    if (isRemoteRequest(request)) throw new RefusalError(401, 'auth.signInNeeded', 'Authentication required');
    return;
  }
  if (session.kind === 'kid' && !kidMayActFor(session.phone!.view, memberId)) throw await limitedRefusal('kid');
}

/**
 * `requireSession`, for the routes that hand out something which goes on
 * working by itself: a phone's key, the display key, a wall's place, the
 * secrets in a backup, or a whole new password file. Only the password typed
 * by somebody will do there, whatever `phone-session-policy.ts` lists.
 */
export async function requirePasswordSession(request: Request): Promise<void> {
  await requireSession(request);
  const session = await sessionFrom(request);
  if (session && session.kind !== 'password' && session.kind !== 'setup') throw await limitedRefusal(session.kind);
}

/**
 * True when the caller is the editor: a valid session cookie, or auth
 * disabled (in which case every caller can already PUT the config). Unlike
 * `requireDisplayAuth` this rejects a display Bearer token, so it gates the
 * few behaviours a display must not be able to ask for on its own.
 */
export async function hasEditorSession(request: Request): Promise<boolean> {
  const state = await getCachedAuthState();
  // Auth disabled: nothing to escalate, but a phone in kid view is still never a grown-up.
  if (!hasPassword(state)) return (await sessionFrom(request))?.kind !== 'kid';
  return isGrownUp(await sessionFrom(request), request);
}

/**
 * True only for a real signed-in session: a password is set and the request
 * carries a valid cookie. Unlike `hasEditorSession`, no password means false,
 * because then anyone on the network is "the editor" and the grown-up code
 * has to ask everyone.
 */
export async function hasSignedInSession(request: Request): Promise<boolean> {
  return isGrownUp(await sessionFrom(request), request);
}

/** Whether a request's headers hold a sign-in made with the password, for a page outside the ones a phone's own sign-in is for. */
export async function headersHoldSignIn(headers: Pick<Headers, 'get'>): Promise<boolean> {
  return (await sessionIn(headers))?.kind === 'password';
}

/**
 * The wall a request's `hs-display` cookie belongs to, let in or still
 * waiting, or null. On a hub with no password every caller may show the
 * wall, and the entry is only a record kept in case a password comes later.
 */
export async function wallFromCookies(cookieHeader: string): Promise<WallEntry | null> {
  if (!cookieHeader.includes('hs-display=')) return null;
  return findWall(cookieHeader, hasPassword(await getCachedAuthState()));
}

/**
 * Whether the request carries the display key itself, in the `Authorization`
 * header or (for `/api/display/*`) the `token` query parameter. False when no
 * password is set: there is no key to carry.
 */
export async function carriesDisplayKey(request: Request): Promise<boolean> {
  const state = await getCachedAuthState();
  if (!hasPassword(state) || !state.displayToken) return false;
  const bearer = (request.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/)?.[1];
  if (bearer && safeEqual(bearer, state.displayToken)) return true;
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/display/')) return false;
  const queryToken = url.searchParams.get('token');
  return Boolean(queryToken && safeEqual(queryToken, state.displayToken));
}

/**
 * Validates the session cookie from a request.
 * No-op when auth is disabled. Throws a 401 Response when auth is enabled
 * and the session is invalid or missing, and a 403 refusal for a phone's own
 * sign-in on a route its pages do not use.
 */
export async function requireSession(request: Request): Promise<void> {
  const state = await getCachedAuthState();
  if (!hasPassword(state)) {
    // Auth disabled. The one sign-in there is, a phone's in kid view, is still held to the kids' page.
    if (await refuseLimitedSession(request)) throw await limitedRefusal('kid');
    return;
  }

  // passwordHash set but cookieSecret missing = corrupt state → fail closed
  if (!state.cookieSecret) {
    throw new Response(JSON.stringify({ error: 'Authentication required' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const session = await refuseLimitedSession(request);
  if (!session) {
    throw new Response(JSON.stringify({ error: 'Authentication required' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  // The kids' page writes only where nobody has to be signed in.
  if (session.kind === 'kid') throw await limitedRefusal('kid');
}

/**
 * Validates a session cookie, the display key (a Bearer token), or the
 * `hs-display` cookie of a wall that has been let in.
 * No-op when auth is disabled. Throws a 401 Response when auth is enabled
 * and none of them is valid. A wall that is still waiting is refused.
 */
export async function requireDisplayAuth(request: Request, clientIp?: string): Promise<void> {
  let state = await getCachedAuthState();
  const posture = authPosture(state);
  if (!posture.enabled) {
    // Auth disabled. The one sign-in there is, a phone's in kid view, is still held to what the kids' page asks for.
    await refuseLimitedSession(request);
    return;
  }
  const session = await refuseLimitedSession(request);

  // IP bypass: trusted IPs skip display auth entirely. Never for a request
  // from outside the home: an office address a family put on the list is a
  // place they sign in from, not a place walls are let in from.
  if (clientIp && posture.ipBypassAuth && posture.ipAllowlist.length && !isRemoteRequest(request)) {
    const { isIpAllowed } = await import('./ip-allowlist');
    if (isIpAllowed(clientIp, posture.ipAllowlist)) return;
  }

  // Auto-migrate: generate display token for existing installations that
  // enabled auth before the display token feature was added.
  if (!state.displayToken) {
    await regenerateDisplayToken();
    state = await getCachedAuthState();
  }

  function tokenMatches(candidate: string): boolean {
    return !!state.displayToken && safeEqual(candidate, state.displayToken);
  }

  // Try display token first (Authorization: Bearer <token>)
  const authHeader = request.headers.get('authorization') ?? '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/);
  if (bearerMatch && tokenMatches(bearerMatch[1])) {
    return; // valid display token
  }
  let carriedKey = !!bearerMatch;

  // Try query param token, restricted to /api/display/* for phone bookmarks only.
  // Bearer header is the primary auth method; query tokens are a convenience for
  // bookmarkable GET commands (wake/sleep/reload) and are limited in scope to avoid
  // credential leakage through browser history, logs, and referrer headers.
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/display/')) {
    const queryToken = url.searchParams.get('token');
    if (queryToken && tokenMatches(queryToken)) {
      return; // valid display token via query param
    }
    if (queryToken) carriedKey = true;
  }

  // A wall that has been let in proves itself with its own cookie.
  const cookieHeader = request.headers.get('cookie') ?? '';
  const wall = await wallFromCookies(cookieHeader);
  if (wall?.status === 'in') {
    await touchWall(wall, clientIp ? { address: clientIp } : {});
    return;
  }

  // Fall back to session cookie
  if (!state.cookieSecret) {
    throw new Response(JSON.stringify({ error: 'Authentication required' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (session) return;

  // An old key in Home Assistant or a bookmark fails with nothing on screen;
  // Settings > Security says where it came from.
  if (carriedKey) noteRefusedKey(clientIp);

  throw new Response(JSON.stringify({ error: 'Authentication required' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Secret for signing media tokens (see `lib/media-token.ts`). Reuses the
 * session cookieSecret, present whenever auth is enabled. Returns null when
 * auth is disabled, which callers treat as "no gating": mint no tokens,
 * verify nothing, matching `requireDisplayAuth`'s early return.
 */
export async function getMediaTokenSecret(): Promise<string | null> {
  const state = await getCachedAuthState();
  if (!hasPassword(state) || !state.cookieSecret) return null;
  return state.cookieSecret;
}

/**
 * Build Set-Cookie header value for the session cookie, under the name it
 * has at the door the request came through.
 */
export function buildSessionCookie(
  token: string,
  request: Request,
  maxAge = SESSION_MAX_AGE,
): string {
  return sessionSetCookie(doorOf(request), token, maxAge, request.url.startsWith('https://'));
}

/**
 * Build a Set-Cookie header that clears the session cookie.
 */
export function buildClearCookie(request: Request): string {
  return buildSessionCookie('', request, 0);
}

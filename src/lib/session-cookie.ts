import { isRemoteRequest } from './remote-request';
import { keyStillGood, phonesUnder, signInMark, type PhoneEntry } from './phone-keys-file';
import type { SessionKind } from './phone-session-policy';
import { verifySignedPayload } from './signed-payload';

/**
 * Whether a session cookie is good and what kind of sign-in it is, in one
 * place for its readers: the guards in `auth.ts` (the remote door asks one of
 * those) and the page gate in `src/proxy.ts`. A phone's own sign-in is checked
 * against the phones here too, so no reader can forget to. That costs one look
 * at a file's date, and only for a cookie that names a phone.
 */

export interface SessionPayload {
  iat: number;
  exp: number;
  /** Session epoch at time of issue. Must match or exceed current AuthState.sessionEpoch. */
  epoch?: number;
  /**
   * The phone this sign-in was made for (`POST /api/phone/session`), good only
   * while that phone is signed in and only for what its pages use
   * (`phone-session-policy.ts`).
   */
  phone?: string;
  /**
   * The address it was made for, as in `Host`. An address can come to belong
   * to somebody else while a page is still open there, or a browser still
   * signed in, and what is sent to them must be of no use at the one the
   * family has now. Every sign-in of a phone has it, and every sign-in made
   * with the password through the remote door. One made with the password at
   * home has none: it is good at home under any of the hub's names there, and
   * nowhere else.
   */
  host?: string;
  /** The phone's `viewChanges` when it was made. Switching to kid view or back ends every sign-in from before, at both doors. */
  view?: number;
  /**
   * With `phone`: the door it was asked for at, and the mark of the key the
   * phone had there then (`keyMarkOf`). It is good at that door only, and
   * over when that key is: a phone's key for home can end by itself, and
   * what was opened with it ends with it and nothing else does.
   */
  door?: Door;
  key?: string;
  /**
   * Somebody typed the password on that phone's pages. It opens everything,
   * and still ends with the phone or its next switch of view, so a phone
   * handed to a child has nothing left on it.
   */
  password?: true;
  /** The password typed into the app itself, which is only for making the phone's key. */
  setup?: true;
}

export interface Session {
  kind: SessionKind;
  payload: SessionPayload;
  /** The phone it belongs to, as it is now. */
  phone: PhoneEntry | null;
}

/** Which of a hub's addresses a request was sent to, as a phone's sign-in is tied to it. */
export function addressAsked(headers: Pick<Headers, 'get'>): string {
  return (headers.get('host') ?? '').toLowerCase();
}

/**
 * The sign-in this cookie holds for a request sent to `host` (`addressAsked`)
 * that came in at `door`, or null when it is forged, out of date, from before
 * everyone was signed out, made with the password and sent through the
 * remote door to any address but the one it was made at, or made for a phone
 * that has been removed or has
 * changed its view since, or for a phone at another address or another door,
 * or with a key of the phone's that has ended since: what a phone's key opens
 * it opens at the door the key is for, and a sign-in traded for that key is
 * worth no more and lasts no longer.
 */
export function readSession(cookie: string, { host, door }: { host: string; door: Door }, cookieSecret: string, sessionEpoch?: number): Session | null {
  const payload = verifySignedPayload(cookie, cookieSecret) as SessionPayload | null;
  if (!payload || typeof payload !== 'object') return null;

  if (!payload.exp || Date.now() > payload.exp * 1000) return null;

  // Check session epoch: reject sessions issued before the current epoch
  if (sessionEpoch != null && (payload.epoch == null || payload.epoch < sessionEpoch)) return null;

  if (payload.phone === undefined) {
    // From outside, only at the address it was made at. One made at home names none, and is nobody there.
    if (door === 'remote' && (typeof payload.host !== 'string' || payload.host !== host)) return null;
    return { kind: payload.setup ? 'setup' : 'password', payload, phone: null };
  }
  if (payload.host !== host) return null;

  const phone = phonesUnder(signInMark({ cookieSecret, sessionEpoch })).find((entry) => entry.id === payload.phone);
  if (!phone || phone.viewChanges !== payload.view || payload.door !== door || !keyStillGood(phone, door, payload.key)) return null;
  // A phone in kid view is never more than that, whatever its cookie says.
  if (phone.view.kind !== 'grownUp') return { kind: 'kid', payload, phone };
  return { kind: payload.password ? 'password' : 'phone', payload, phone };
}

/**
 * What a sign-in counts for on a hub with no password. Everything there is
 * open to everybody at home, so a sign-in can only take away: a phone in kid
 * view keeps its limits, and anything else is as if no cookie had come. The
 * one rule for the guards in `auth.ts` and the page gate in `src/proxy.ts`.
 */
export function sessionOnOpenHub(session: Session | null): Session | null {
  return session?.kind === 'kid' ? session : null;
}

/**
 * Which way a request came in: at home, on the hub's own port, or from
 * outside through the remote door (`remote-door.ts`).
 */
export type Door = 'home' | 'remote';

/** The door a request came through, by the stamp the hub itself puts on it. */
export function doorOf(request: { headers: { get(name: string): string | null } }): Door {
  return isRemoteRequest(request) ? 'remote' : 'home';
}

/**
 * The name of the cookie a sign-in is kept in, by door. The phone app looks
 * for it by these names (`phone-contract.ts`).
 *
 * Addresses from outside are all under one parent address, and anything at
 * one of them can set a cookie for all of them. A browser takes a name that
 * starts `__Host-` only from the exact address it is for (with `Secure`,
 * `Path=/` and no `Domain`), so nobody else's address can put one there. The
 * home network is plain http, where browsers refuse that prefix, so the home
 * door keeps the plain name.
 */
export const SESSION_COOKIES: Readonly<Record<Door, string>> = { home: 'hs-session', remote: '__Host-hs-session' };

/** The name of the sign-in cookie at a door. Every reader and writer asks here. */
export function sessionCookieName(door: Door): string {
  return SESSION_COOKIES[door];
}

const SESSION_COOKIE_VALUE: Readonly<Record<Door, RegExp>> = {
  home: new RegExp(`(?:^|;\\s*)${SESSION_COOKIES.home}=([^;]+)`),
  remote: new RegExp(`(?:^|;\\s*)${SESSION_COOKIES.remote}=([^;]+)`),
};

/**
 * The sign-in cookie's value in a `Cookie` header, for the door the request
 * came through. The other door's cookie is not looked at: from outside, a
 * plain `hs-session` may have been put there by another address.
 */
export function sessionCookieIn(cookieHeader: string, door: Door): string | null {
  return cookieHeader.match(SESSION_COOKIE_VALUE[door])?.[1] ?? null;
}

/**
 * The `Set-Cookie` value for a sign-in at a door: an empty `token` with a
 * `maxAge` of 0 takes it away again. From outside it is always `Secure`,
 * which the name needs: a request from outside always came over a tunnel's
 * https, whether or not the tunnel said so in a header.
 */
export function sessionSetCookie(door: Door, token: string, maxAge: number, https: boolean): string {
  const parts = [`${sessionCookieName(door)}=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${maxAge}`];
  if (https || door === 'remote') parts.push('Secure');
  return parts.join('; ');
}

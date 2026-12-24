import { phonesUnder, signInMark, type PhoneEntry } from './phone-keys-file';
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
   * With `phone`: the address it was made for, as in `Host`. An address can come
   * to belong to somebody else while a page is still open there, and what that
   * page sends them must be of no use at the one the family has now.
   */
  host?: string;
  /** The phone's `viewChanges` when it was made. Switching to kid view or back ends every sign-in from before. */
  view?: number;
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
 * The sign-in this cookie holds for a request sent to `host` (`addressAsked`),
 * or null when it is forged, out of date, from before everyone was signed out,
 * or made for a phone that has been removed or has changed its view since, or
 * for a phone at another address.
 */
export function readSession(cookie: string, host: string, cookieSecret: string, sessionEpoch?: number): Session | null {
  const payload = verifySignedPayload(cookie, cookieSecret) as SessionPayload | null;
  if (!payload || typeof payload !== 'object') return null;

  if (!payload.exp || Date.now() > payload.exp * 1000) return null;

  // Check session epoch: reject sessions issued before the current epoch
  if (sessionEpoch != null && (payload.epoch == null || payload.epoch < sessionEpoch)) return null;

  if (payload.phone === undefined) return { kind: payload.setup ? 'setup' : 'password', payload, phone: null };
  if (payload.host !== host) return null;

  const phone = phonesUnder(signInMark({ cookieSecret, sessionEpoch })).find((entry) => entry.id === payload.phone);
  if (!phone || phone.viewChanges !== payload.view) return null;
  // A phone in kid view is never more than that, whatever its cookie says.
  if (phone.view.kind !== 'grownUp') return { kind: 'kid', payload, phone };
  return { kind: payload.password ? 'password' : 'phone', payload, phone };
}

/** The name of the cookie a sign-in is kept in. The phone app looks for it by this name. */
export const SESSION_COOKIE = 'hs-session';

const SESSION_COOKIE_VALUE = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`);

/** The `hs-session` value in a `Cookie` header. */
export function sessionCookieIn(cookieHeader: string): string | null {
  return cookieHeader.match(SESSION_COOKIE_VALUE)?.[1] ?? null;
}

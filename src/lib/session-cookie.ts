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

/** The sign-in this cookie holds, or null when it is forged, out of date, from before everyone was signed out, or made for a phone that has been removed or has changed its view since. */
export function readSession(cookie: string, cookieSecret: string, sessionEpoch?: number): Session | null {
  const payload = verifySignedPayload(cookie, cookieSecret) as SessionPayload | null;
  if (!payload || typeof payload !== 'object') return null;

  if (!payload.exp || Date.now() > payload.exp * 1000) return null;

  // Check session epoch: reject sessions issued before the current epoch
  if (sessionEpoch != null && (payload.epoch == null || payload.epoch < sessionEpoch)) return null;

  if (payload.phone === undefined) return { kind: payload.setup ? 'setup' : 'password', payload, phone: null };

  const phone = phonesUnder(signInMark({ cookieSecret, sessionEpoch })).find((entry) => entry.id === payload.phone);
  if (!phone || phone.viewChanges !== payload.view) return null;
  // A phone in kid view is never more than that, whatever its cookie says.
  if (phone.view.kind !== 'grownUp') return { kind: 'kid', payload, phone };
  return { kind: payload.password ? 'password' : 'phone', payload, phone };
}

/** The `hs-session` value in a `Cookie` header. */
export function sessionCookieIn(cookieHeader: string): string | null {
  return cookieHeader.match(/(?:^|;\s*)hs-session=([^;]+)/)?.[1] ?? null;
}

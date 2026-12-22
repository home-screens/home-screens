import { verifySignedPayload } from './signed-payload';

/**
 * Whether a session cookie is good, in one place for its two readers: the
 * guards in `auth.ts` and the page gate in `src/proxy.ts`. No store and no
 * file access here, so the gate can use it on every request.
 */

export interface SessionPayload {
  iat: number;
  exp: number;
  /** Session epoch at time of issue. Must match or exceed current AuthState.sessionEpoch. */
  epoch?: number;
}

/** What the cookie says, or null when it is forged, out of date, or from before everyone was signed out. */
export function verifySession(cookie: string, cookieSecret: string, sessionEpoch?: number): SessionPayload | null {
  const payload = verifySignedPayload(cookie, cookieSecret) as SessionPayload | null;
  if (!payload || typeof payload !== 'object') return null;

  if (!payload.exp || Date.now() > payload.exp * 1000) return null;

  // Check session epoch: reject sessions issued before the current epoch
  if (sessionEpoch != null && (payload.epoch == null || payload.epoch < sessionEpoch)) return null;

  return payload;
}

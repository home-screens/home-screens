import { isWallCopy } from './config-revision';
import { limitedPage } from './phone-session-policy';
import { publicFetch, type PublicFetchInit } from './hub-request';

const SESSION_EXPIRED_MESSAGE = 'Session expired';

/**
 * `timeoutMs` defaults to `HUB_REQUEST_TIMEOUT_MS`; a request the hub takes
 * longer over by design (joining a WiFi network, installing a plugin) passes
 * its own, and `null` leaves one unbounded that must stay open.
 */
export type EditorFetchInit = PublicFetchInit;

/**
 * Centralized fetch wrapper for any authenticated client call.
 * Intercepts 401 responses and redirects to the login page.
 * Must be used instead of raw fetch() in editor and /remote components so an
 * expired session surfaces as a login redirect instead of silent UI breakage.
 *
 * Every request has a deadline, so a phone on a weak signal does not hold a
 * write open for minutes with its change looking saved. A dropped connection
 * or a missed deadline rejects with `HubUnreachableError`; the caller's own
 * cancel rejects as it always did. The deadline also covers the answer's
 * body, and `readJson` turns a body it cut off into `HubUnreachableError`.
 */
export async function editorFetch(url: string, options?: EditorFetchInit): Promise<Response> {
  const res = await publicFetch(url, options);
  if (res.status === 401) throw sessionExpired();
  // The sign-in ran out in a browser that is also let in as a wall, so the
  // hub answered with a wall's copy. Working on it would lose the calendar
  // addresses that copy leaves out.
  if (isWallCopy(res)) throw sessionExpired();
  if (res.status === 403 && options?.method && options.method !== 'GET' && await needsPassword(res)) {
    // Somebody asked for this. A poll that is refused stays quiet instead.
    window.location.href = limitedPage('phone', window.location.pathname + window.location.search);
    throw new Error(SESSION_EXPIRED_MESSAGE);
  }
  return res;
}

/** The phone's own sign-in was used for something that takes the password: a page opened with the password, whose hour is over. */
async function needsPassword(res: Response): Promise<boolean> {
  const body: unknown = await res.clone().json().catch(() => null);
  return (body as { code?: unknown } | null)?.code === 'auth.passwordSignInNeeded';
}

/**
 * Send the page to the login screen, and hand back the error `editorFetch`
 * throws for it, for the requests that cannot go through `editorFetch` (an
 * upload that reports its progress runs on XMLHttpRequest).
 */
export function sessionExpired(): Error {
  const from = window.location.pathname + window.location.search;
  window.location.href = `/login?from=${encodeURIComponent(from)}`;
  return new Error(SESSION_EXPIRED_MESSAGE);
}

/** True when an error was thrown by editorFetch in response to a 401.
 *  Use in catch blocks to skip user-facing error UI while the redirect lands. */
export function isSessionExpired(e: unknown): boolean {
  return e instanceof Error && e.message === SESSION_EXPIRED_MESSAGE;
}

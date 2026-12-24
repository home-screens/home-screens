/**
 * Checking the household's password with a limit on wrong guesses, for every
 * place somebody can type it without being signed in: the sign-in page and
 * switching a phone out of kid view. One count for both, or each new place
 * would hand a guesser a fresh set of tries. The counts live on `globalThis`
 * because the routes are built apart.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createRateLimiter, getClientIP } from './api-utils';
import { audit } from './audit';
import { isAuthEnabled, noPhonePassword, verifyPassword } from './auth';
import { guessKey } from './guess-key';
import { createGuessLine } from './guess-line';
import { countWrongTryFromOutside, outsideSignInPausedUntil, SIGN_IN_WINDOW_MS as LOCKOUT_WINDOW_MS } from './outside-sign-in';
import { isRemoteRequest } from './remote-request';

const HOME = 'home';

function makeTries() {
  return {
    // 10 rather than 5: the password is typed on a phone keyboard, and four
    // typos used to lock a parent out of their own hub for a quarter of an hour.
    limiter: createRateLimiter(10, LOCKOUT_WINDOW_MS),

    // The count above is per address, and a device on the network can have many.
    // All the addresses at home together get 30 wrong tries a minute, then
    // everyone waits for that minute to end. It is far more than a family types,
    // and the wait is short on purpose: a device that keeps guessing slows a
    // parent down and can never shut them out for a quarter of an hour.
    homeLimiter: createRateLimiter(30, 60_000),

    // From outside the home the counts are tighter: nobody there is a parent
    // the hub can see, and the password is all that stands in the way. One
    // address gets 5 wrong tries, and all of them together get 10, whoever made
    // them. Past that, signing in from outside is paused; signing in at home is
    // never touched. The second count is what holds someone with many addresses,
    // and it is kept in `outside-sign-in.ts`, where the Remote access page can
    // ask whether the pause is on.
    remoteAddressLimiter: createRateLimiter(5, LOCKOUT_WINDOW_MS),

    // Passwords are checked one at a time (see `createGuessLine` for why). At
    // most 20 tries may wait their turn.
    line: createGuessLine(20),
  };
}

const KEY = Symbol.for('home-screens.password-tries.v1');
const globals = globalThis as typeof globalThis & { [KEY]?: ReturnType<typeof makeTries> };
const { limiter, homeLimiter, remoteAddressLimiter, line } = globals[KEY] ??= makeTries();

/** How long signing in from outside is still paused for, or 0. */
function outsidePauseMs(): number {
  const until = outsideSignInPausedUntil();
  return until === null ? 0 : Math.max(0, until - Date.now());
}

function counting(request: NextRequest) {
  const remote = isRemoteRequest(request);
  const key = guessKey(request);
  const byAddress = remote ? remoteAddressLimiter : limiter;
  return {
    remote,
    key,
    byAddress,
    limited: () => byAddress.isLimited(key) || (remote ? outsideSignInPausedUntil() !== null : homeLimiter.isLimited(HOME)),
    waitMs: () => Math.max(byAddress.retryAfterMs(key), remote ? outsidePauseMs() : homeLimiter.retryAfterMs(HOME)),
  };
}

function waitResponse(error: string, retryAfterSeconds: number): NextResponse {
  // `code` + `retryAfterSeconds` are what the login page renders: the
  // English `error` string is a fallback for non-browser callers, and
  // showing it verbatim left the red line untranslated on a German page.
  return NextResponse.json(
    { error, code: 'rate_limited', retryAfterSeconds },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

const tooMany = (waitMs: number) => waitResponse('Too many failed attempts. Try again later.', Math.max(1, Math.ceil(waitMs / 1000)));

/** The answer for somebody with no tries left, or null. Asked before a body is read. */
export function passwordTriesUsedUp(request: NextRequest): NextResponse | null {
  const { limited, waitMs } = counting(request);
  return limited() ? tooMany(waitMs()) : null;
}

/**
 * Check a typed password. Null when it is right, else the answer to send: 401
 * `invalid_password` for a wrong one, which is counted and noted, 409
 * `phone.noPassword` on a hub with no password, 400 `password_required`, and
 * 429 `rate_limited` with the wait. The phone app reads these codes, so they
 * do not change.
 */
export async function refuseWrongPassword(request: NextRequest, password: unknown): Promise<NextResponse | null> {
  const { remote, key, byAddress, limited, waitMs } = counting(request);
  if (limited()) return tooMany(waitMs());

  if (!password || typeof password !== 'string') {
    return NextResponse.json({ error: 'Password is required', code: 'password_required' }, { status: 400 });
  }

  // With no password set there is nothing to be right about, and "wrong
  // password" sent a parent looking for a typo. Said with the code the phone
  // app already knows from `/api/phone/keys`. Not counted as a try.
  if (!(await isAuthEnabled())) {
    const { status, code, message } = noPhonePassword();
    return NextResponse.json({ error: message, code }, { status });
  }

  // Checked again inside the line: the tries ahead of this one may have
  // used up this address's guesses while it waited.
  const checked = line.inTurn(async (): Promise<'limited' | boolean> => {
    if (limited()) return 'limited';
    const ok = await verifyPassword(password);
    if (!ok) {
      byAddress.recordFailure(key);
      if (!remote) homeLimiter.recordFailure(HOME);
      // Written once, by the try that tips it over, not by every try
      // turned away while the pause lasts.
      if (remote && countWrongTryFromOutside()) {
        audit({ action: 'remote_sign_in_paused', minutes: LOCKOUT_WINDOW_MS / 60_000 }, request);
      }
    }
    return ok;
  });
  if (!checked) return waitResponse('The hub is busy. Try again in a moment.', 1);
  const valid = await checked;
  if (valid === 'limited') return tooMany(waitMs());
  if (!valid) {
    audit({ action: 'login_failure', ip: getClientIP(request) }, request);
    return NextResponse.json({ error: 'Invalid password', code: 'invalid_password' }, { status: 401 });
  }
  byAddress.clear(key);
  return null;
}

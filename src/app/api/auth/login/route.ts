import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  verifyPassword,
  readAuthState,
  createSessionCookie,
  buildSessionCookie,
  getSessionMaxAge,
} from '@/lib/auth';
import { publicErrorResponse, createRateLimiter, getClientIP, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { createGuessLine } from '@/lib/guess-line';
import { guessKey } from '@/lib/guess-key';
import { countWrongTryFromOutside, outsideSignInPausedUntil, SIGN_IN_WINDOW_MS as LOCKOUT_WINDOW_MS } from '@/lib/outside-sign-in';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

// 10 rather than 5: the password is typed on a phone keyboard, and four
// typos used to lock a parent out of their own hub for a quarter of an hour.
const limiter = createRateLimiter(10, LOCKOUT_WINDOW_MS);

// The count above is per address, and a device on the network can have many.
// All the addresses at home together get 30 wrong tries a minute, then
// everyone waits for that minute to end. It is far more than a family types,
// and the wait is short on purpose: a device that keeps guessing slows a
// parent down and can never shut them out for a quarter of an hour.
const HOME = 'home';
const homeLimiter = createRateLimiter(30, 60_000);

// From outside the home the counts are tighter: nobody there is a parent
// the hub can see, and the password is all that stands in the way. One
// address gets 5 wrong tries, and all of them together get 10, whoever made
// them. Past that, signing in from outside is paused; signing in at home is
// never touched. The second count is what holds someone with many addresses,
// and it is kept in `outside-sign-in.ts`, where the Remote access page can
// ask whether the pause is on.
const remoteAddressLimiter = createRateLimiter(5, LOCKOUT_WINDOW_MS);

/** How long signing in from outside is still paused for, or 0. */
function outsidePauseMs(): number {
  const until = outsideSignInPausedUntil();
  return until === null ? 0 : Math.max(0, until - Date.now());
}

// Passwords are checked one at a time (see `createGuessLine` for why). At
// most 20 tries may wait their turn.
const { inTurn } = createGuessLine(20);

function limitedResponse(key: string, remote: boolean): NextResponse {
  const byAddress = remote ? remoteAddressLimiter : limiter;
  // `code` + `retryAfterSeconds` are what the login page renders: the
  // English `error` string is a fallback for non-browser callers, and
  // showing it verbatim left the red line untranslated on a German page.
  const waitMs = Math.max(byAddress.retryAfterMs(key), remote ? outsidePauseMs() : homeLimiter.retryAfterMs(HOME));
  const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
  return NextResponse.json(
    {
      error: 'Too many failed attempts. Try again later.',
      code: 'rate_limited',
      retryAfterSeconds,
    },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

/* ─── POST /api/auth/login ───────────────────── */

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIP(request);
    const remote = isRemoteRequest(request);
    const key = guessKey(request);
    const byAddress = remote ? remoteAddressLimiter : limiter;
    const limited = () => byAddress.isLimited(key) || (remote ? outsideSignInPausedUntil() !== null : homeLimiter.isLimited(HOME));
    if (limited()) return limitedResponse(key, remote);

    const body = await parseJsonBody<{ password?: unknown; rememberMe?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;
    const { password, rememberMe } = body;

    if (!password || typeof password !== 'string') {
      return NextResponse.json(
        { error: 'Password is required', code: 'password_required' },
        { status: 400 },
      );
    }

    // Checked again inside the line: the tries ahead of this one may have
    // used up this address's guesses while it waited.
    const checked = inTurn(async (): Promise<'limited' | boolean> => {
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
    if (!checked) {
      return NextResponse.json(
        { error: 'The hub is busy. Try again in a moment.', code: 'rate_limited', retryAfterSeconds: 1 },
        { status: 429, headers: { 'Retry-After': '1' } },
      );
    }
    const valid = await checked;
    if (valid === 'limited') return limitedResponse(key, remote);
    if (!valid) {
      audit({ action: 'login_failure', ip }, request);
      return NextResponse.json(
        { error: 'Invalid password', code: 'invalid_password' },
        { status: 401 },
      );
    }

    byAddress.clear(key);
    audit({ action: 'login_success', ip }, request);

    const state = await readAuthState();
    if (!state.cookieSecret) {
      return NextResponse.json(
        { error: 'Auth state invalid', code: 'auth_state_invalid' },
        { status: 500 },
      );
    }

    const remember = rememberMe === true;
    const token = createSessionCookie(state.cookieSecret, remember, state.sessionEpoch);
    const cookie = buildSessionCookie(token, request, getSessionMaxAge(remember));

    return NextResponse.json({ ok: true }, {
      headers: { 'Set-Cookie': cookie },
    });
  } catch (error) {
    return publicErrorResponse(error, 'Login failed');
  }
}

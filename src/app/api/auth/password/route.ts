import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  isAuthEnabled,
  verifyPassword,
  setPassword,
  clearPassword,
  requireSession,
  phoneBehind,
  buildSessionCookie,
  buildClearCookie,
  clearAuthCache,
} from '@/lib/auth';
import { errorResponse, createRateLimiter, getClientIP, parseJsonBody } from '@/lib/api-utils';
import { guessKey } from '@/lib/guess-key';
import { audit } from '@/lib/audit';
import { keepShowingWallsOnFirstPassword } from '@/lib/display-walls';
import { recheckRemoteAccessOnceAnswered, remoteAccessIsWanted, WOULD_CLOSE_REMOTE_ACCESS } from '@/lib/remote-access-recheck';
import { REMOTE_MIN_PASSWORD_LENGTH, remotePasswordProblem } from '@/lib/remote-password';
import { MIN_PASSWORD_LENGTH } from '@/lib/password-rules';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter(5, 15 * 60 * 1000); // 5 attempts / 15 min

/**
 * The change would turn remote access off: no password, or one that is not
 * fit for outside. Refused until the grown-up has agreed to that
 * (`closeRemoteAccess`), so it never happens without a word.
 */
function wouldCloseRemoteAccess(why: 'none' | 'short' | 'common'): NextResponse {
  return NextResponse.json(
    { error: 'This change turns remote access off', code: WOULD_CLOSE_REMOTE_ACCESS, why, minLength: REMOTE_MIN_PASSWORD_LENGTH },
    { status: 409 },
  );
}

/**
 * 400, not 401: the person is signed in and typed the old password wrong. The
 * editor reads a 401 as a session that ran out and sends them to the login
 * page, which closed the dialog with no word about what was wrong.
 */
function wrongCurrentPassword(): NextResponse {
  return NextResponse.json({ error: 'Invalid current password', code: 'wrong_password' }, { status: 400 });
}

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIP(request);
    const guesser = guessKey(request);
    if (limiter.isLimited(guesser)) {
      const minutes = Math.max(1, Math.ceil(limiter.retryAfterMs(guesser) / 60_000));
      return NextResponse.json(
        { error: 'Too many failed attempts. Try again later.', retryAfterMinutes: minutes },
        { status: 429 },
      );
    }

    const authEnabled = await isAuthEnabled();

    // If auth is already enabled, require a valid session
    if (authEnabled) {
      await requireSession(request);
    }

    const body = await parseJsonBody<{
      currentPassword?: unknown;
      newPassword?: unknown;
      action?: unknown;
      closeRemoteAccess?: unknown;
    }>(request);
    if (body instanceof NextResponse) return body;
    const { currentPassword, newPassword, action, closeRemoteAccess } = body;

    // Disable auth
    if (action === 'disable') {
      if (!authEnabled) {
        return NextResponse.json({ error: 'Auth is not enabled' }, { status: 400 });
      }
      if (!currentPassword || typeof currentPassword !== 'string') {
        return NextResponse.json({ error: 'Current password is required' }, { status: 400 });
      }
      const valid = await verifyPassword(currentPassword);
      if (!valid) {
        limiter.recordFailure(guesser);
        return wrongCurrentPassword();
      }
      limiter.clear(guesser);
      if (closeRemoteAccess !== true && await remoteAccessIsWanted()) return wouldCloseRemoteAccess('none');
      await clearPassword();
      clearAuthCache();
      // Nothing may come in from outside with no password.
      recheckRemoteAccessOnceAnswered();
      audit({ action: 'password_disable', ip }, request);
      const cookie = buildClearCookie(request);
      return NextResponse.json({ ok: true, authEnabled: false }, {
        headers: { 'Set-Cookie': cookie },
      });
    }

    // Set or change password
    if (!newPassword || typeof newPassword !== 'string') {
      return NextResponse.json({ error: 'New password is required' }, { status: 400 });
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json(
        { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`, code: 'password_too_short', minLength: MIN_PASSWORD_LENGTH },
        { status: 400 },
      );
    }

    // If auth is enabled, verify current password before changing
    if (authEnabled) {
      if (!currentPassword || typeof currentPassword !== 'string') {
        return NextResponse.json({ error: 'Current password is required' }, { status: 400 });
      }
      const valid = await verifyPassword(currentPassword);
      if (!valid) {
        limiter.recordFailure(guesser);
        return wrongCurrentPassword();
      }
      limiter.clear(guesser);
    }

    const unfit = remotePasswordProblem(newPassword);
    if (unfit && closeRemoteAccess !== true && await remoteAccessIsWanted()) return wouldCloseRemoteAccess(unfit);

    // A first password closes the open door. The walls showing right now
    // stay let in; ones that stopped showing are dropped. Done before the
    // password lands so no wall is ever refused in between.
    if (!authEnabled) await keepShowingWallsOnFirstPassword();

    const onPhone = await phoneBehind(request) !== null;
    const token = await setPassword(newPassword, request);
    clearAuthCache();
    // A new password that is not fit for outside closes the family's address.
    recheckRemoteAccessOnceAnswered();
    audit({ action: 'password_change', ip }, request);
    // A phone's pages keep nothing: the new password ended the phone's key,
    // and a sign-in that belongs to no phone would outlast a switch to kid view.
    const cookie = onPhone ? buildClearCookie(request) : buildSessionCookie(token, request);

    return NextResponse.json({ ok: true, authEnabled: true }, {
      headers: { 'Set-Cookie': cookie },
    });
  } catch (error) {
    // requireSession throws a Response on 401
    if (error instanceof Response) return error;
    return errorResponse(error, 'Password operation failed');
  }
}

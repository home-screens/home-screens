import { NextResponse } from 'next/server';
import { createRateLimiter, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { isAuthEnabled, verifyPassword } from '@/lib/auth';
import { guessKey } from '@/lib/guess-key';
import { readRemoteAccessStatus } from '@/lib/remote-access-status';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };
// The same few tries as changing the password: a right answer here says the password was right.
const limiter = createRateLimiter(5, 15 * 60 * 1000);

/**
 * POST `{ password }`: lets the hub see the password it already has, typed by
 * somebody signed in, so it learns whether that password is fit for remote
 * access without anybody signing out and in again. Seeing it is all that
 * happens: `verifyPassword` keeps the note, nothing else is changed, and the
 * answer is the page's status as it stands afterwards. Answered 400, never
 * 401, for a wrong password, since the editor reads a 401 as a sign-in that
 * ran out. At home only.
 */
export const POST = remoteAccessRoute(async (request) => {
  const guesser = guessKey(request);
  if (limiter.isLimited(guesser)) {
    const minutes = Math.max(1, Math.ceil(limiter.retryAfterMs(guesser) / 60_000));
    return NextResponse.json({ error: 'Too many failed attempts. Try again later.', code: 'too_many_tries', retryAfterMinutes: minutes }, { status: 429 });
  }
  const body = await parseJsonBody<{ password?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  if (!(await isAuthEnabled()) || typeof body.password !== 'string' || !(await verifyPassword(body.password))) {
    limiter.recordFailure(guesser);
    return NextResponse.json({ error: 'That password is not right.', code: 'wrong_password' }, { status: 400 });
  }
  limiter.clear(guesser);
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to check the password', { homeOnly: true });

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getClientIP, parseJsonBody, publicErrorResponse, SMALL_BODY_BYTES, withAuth } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { createGuessLine } from '@/lib/guess-line';
import { isGrownUpCode } from '@/lib/grown-up-code';
import { checkGrownUpCode } from '@/lib/grown-up-code-data';
import { HUB_KEY as HUB, clearHubCodeLock, perAddress, perHub } from '@/lib/grown-up-code-limits';

export const dynamic = 'force-dynamic';

function waitResponse(ms: number) {
  const retryAfterSeconds = Math.max(1, Math.ceil(ms / 1000));
  return NextResponse.json(
    { error: 'Too many tries. Try again in a minute.', code: 'rate_limited', retryAfterSeconds },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

/** The wait a limit that has tripped asks for, or null while this address may still try. */
function limitedResponse(ip: string): NextResponse | null {
  if (perAddress.isLimited(ip)) return waitResponse(perAddress.retryAfterMs(ip));
  if (perHub.isLimited(HUB)) return waitResponse(perHub.retryAfterMs(HUB));
  return null;
}

// Tries are checked one at a time (see `createGuessLine` for why). At most
// 10 may wait their turn: above the per-address limit, so one address always
// trips its own limit first.
const { inTurn } = createGuessLine(10);
const BUSY_WAIT_MS = 1_000;

/**
 * POST: the wall, the kids' chores page or an unsigned phone checks a
 * grown-up code. Open on the LAN like the kid routes (KID_VIEW_POST_ROUTES in
 * src/proxy.ts): the code is the proof, and wrong tries are limited. A right
 * code is answered with an unlock the ticked jobs accept for the minutes set
 * in Settings.
 */
export const POST = async (request: NextRequest) => {
  try {
    const ip = getClientIP(request);
    // Asked here too, so a try past the limit is refused before its body is read.
    const early = limitedResponse(ip);
    if (early) return early;

    const body = await parseJsonBody<{ code?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;
    const { code } = body;
    if (!isGrownUpCode(code)) {
      return NextResponse.json({ error: 'The code is four numbers.', code: 'bad_code' }, { status: 400 });
    }

    const answer = inTurn(async () => {
      // The limits as the tries ahead in the line left them: this is the
      // check that counts, and it comes before the hash.
      const limited = limitedResponse(ip);
      if (limited) return limited;

      const result = await checkGrownUpCode(code);
      if (result.ok) {
        perAddress.clear(ip);
        return NextResponse.json({ token: result.token, expiresAt: result.expiresAt });
      }
      if (result.reason === 'none') {
        // Nothing to unlock: every job goes ahead without one.
        return NextResponse.json({ error: 'No grown-up code is set.', code: 'no_code' }, { status: 409 });
      }
      perAddress.recordFailure(ip);
      perHub.recordFailure(HUB);
      audit({ action: 'grown_up_code_wrong', ip }, request);
      if (perAddress.isLimited(ip)) return waitResponse(perAddress.retryAfterMs(ip));
      // 422, never 401: a page's fetcher reads a 401 as an expired sign-in and leaves for the login screen.
      return NextResponse.json({ error: "That's not it.", code: 'wrong_code' }, { status: 422 });
    });
    return (await answer) ?? waitResponse(BUSY_WAIT_MS);
  } catch (error) {
    return publicErrorResponse(error, 'Failed to check the grown-up code');
  }
};

/**
 * DELETE: a signed-in grown-up clears the hub-wide wait after too many wrong
 * codes, so the walls, `/chores` and signed-out phones take the code again.
 */
export const DELETE = withAuth(async (request) => {
  clearHubCodeLock();
  audit({ action: 'grown_up_code_lock_cleared' }, request);
  return NextResponse.json({ lockedSeconds: 0 });
}, 'Failed to clear the grown-up code wait');

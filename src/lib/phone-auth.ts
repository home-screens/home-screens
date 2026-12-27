/**
 * The phone tier: routes the phone app calls with its key. Used by the routes
 * themselves and by the remote door, which asks the same question before it
 * lets such a request anywhere near the hub.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { createRateLimiter, errorResponse, withoutDetail } from './api-utils';
import { phoneFromKey, phoneUnknown } from './auth';
import { guessKey } from './guess-key';
import { answerPhoneApp } from './phone-answer';
import { looksLikePhoneKey, phonesUnreadableRefusal, touchPhone } from './phone-keys';
import { phonesUnreadable, type PhoneEntry } from './phone-keys-file';
import { kidKeyMay, limitedAnswer } from './phone-session-policy';
import { RefusalError } from './refusal';
import { doorOf, type Door } from './session-cookie';

/**
 * Wrong keys from one address in a quarter of an hour before it is told to
 * wait, as for passwords. Counted apart at home and from outside, as wrong
 * passwords are: `guessKey` gives a guess from outside a key no home address
 * can share.
 */
const guesses = createRateLimiter(10, 15 * 60 * 1000);

type PhoneKeyAnswer =
  | { ok: true; phone: PhoneEntry }
  /**
   * Not a key of a phone that is signed in. `waitMs` once there have been too
   * many of those from here. `unreadable`: nobody can say whose key it is,
   * because the list of phones cannot be read just now.
   */
  | { ok: false; waitMs: number; unreadable?: true };

/**
 * Whose key an `Authorization` header holds. Wrong keys are counted against
 * `guesser`, and past the limit the answer is "wait" and stays that way.
 *
 * A good key is never told to wait because of somebody else's guesses. It is
 * 256 random bits, so what the limit saves is noise and not the key, and
 * through a tunnel a household can share one address with a stranger.
 *
 * `door` is the one the request came through. A key is good only at the door
 * it was made at: one made at home is a key nobody knows from outside, and the
 * other way round, and is counted as a wrong one like any other.
 *
 * While the list of phones cannot be read, something shaped like a key is
 * neither wrong nor right (`unreadable`): it is not counted, and whoever
 * answers must not say the phone is unknown, since the app throws its key
 * away on that and the key is most likely still good.
 */
export async function checkPhoneKey(authorization: string | null | undefined, guesser: string, door: Door): Promise<PhoneKeyAnswer> {
  const phone = await phoneFromKey(authorization, door);
  if (phone) return { ok: true, phone };
  if (looksLikePhoneKey(authorization) && phonesUnreadable()) return { ok: false, waitMs: 0, unreadable: true };
  const waitMs = guesses.retryAfterMs(guesser);
  if (waitMs === 0 && looksLikePhoneKey(authorization)) guesses.recordFailure(guesser);
  return { ok: false, waitMs };
}

export function waitAnswer(waitMs: number): NextResponse {
  const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
  return NextResponse.json(
    { error: 'Too many tries. Try again later.', code: 'rate_limited', retryAfterSeconds },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

/**
 * The guard: the phone asking, or a thrown refusal. `401 phone.unknown` is
 * what makes the app forget its key and sign in again.
 */
async function requirePhone(request: NextRequest): Promise<PhoneEntry> {
  const answer = await checkPhoneKey(request.headers.get('authorization'), guessKey(request), doorOf(request));
  if (!answer.ok) {
    if (answer.unreadable) throw phonesUnreadableRefusal();
    throw answer.waitMs > 0 ? waitAnswer(answer.waitMs) : phoneUnknown();
  }
  await touchPhone(answer.phone);
  refuseKidKey(answer.phone, request);
  return answer.phone;
}

/** A phone in kid view may use its key for a short list and no more, a route added later included. */
function refuseKidKey(phone: PhoneEntry, request: NextRequest): void {
  if (phone.view.kind === 'grownUp' || kidKeyMay(request.method, new URL(request.url).pathname)) return;
  const { code, error } = limitedAnswer('kid');
  throw new RefusalError(403, code, error);
}

/** What is asked at a home address and is answered through the remote door only. */
export const onlyFromOutside = () => new RefusalError(403, 'phone.onlyFromOutside', 'This only works at the address your home has on the internet.');

/**
 * Wraps a route the phone app calls with its key, and hands the handler the
 * phone. Nothing else opens these: not a session, a wall's cookie, the
 * display key, an allowed network, or a hub with no password (there a phone
 * gets its key for the asking at home, and still needs it here). A phone in kid
 * view gets only what `KID_KEY_ROUTES` lists. An app too old for this hub is
 * told so first, and a refusal is said in the household's language
 * (`phone-answer.ts`).
 */
export function withPhoneAuth<C = unknown>(
  handler: (request: NextRequest, phone: PhoneEntry, context: C) => Promise<Response>,
  errorMsg: string,
  { fromOutsideOnly = false }: {
    /**
     * A route that is asked through the remote door and nowhere else
     * (`/api/phone/home`). At home it is refused before the key is looked
     * at, whatever key came with it: a key for outside is never sent to a
     * home address, so none is tried, counted or told apart there.
     */
    fromOutsideOnly?: boolean;
  } = {},
) {
  return (request: NextRequest, context?: C): Promise<Response> => answerPhoneApp(request, async () => {
    try {
      if (fromOutsideOnly && doorOf(request) !== 'remote') {
        throw onlyFromOutside();
      }
      const phone = await requirePhone(request);
      return await handler(request, phone, context as C);
    } catch (error) {
      if (error instanceof Response) return error;
      return withoutDetail(errorResponse(error, errorMsg));
    }
  });
}

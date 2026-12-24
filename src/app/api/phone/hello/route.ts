import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { errorResponse, parseJsonBody, SMALL_BODY_BYTES, withoutDetail } from '@/lib/api-utils';
import { currentSignInMark, phoneUnknown } from '@/lib/auth';
import { PHONE_APP_VERSION } from '@/lib/phone-app';
import { answerPhoneApp } from '@/lib/phone-answer';
import { earlierKeys, phonesUnder } from '@/lib/phone-keys-file';
import { isProofNonce, proofForPhone } from '@/lib/phone-proof';
import { RefusalError } from '@/lib/refusal';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

/**
 * GET: which version of the app's routes this hub speaks (`app`), for an app
 * to tell a Home Screens that is too old for it from one that is not. Open to
 * everybody, so it says nothing about the household.
 *
 * No app asks this today: both read `app` off the answer to the POST below,
 * and it is there for one that wants to know before anybody has signed in.
 * The other direction is checked here: an app too old for this hub is
 * refused `426 app.tooOld` on every `/api/phone/*` route (`phone-answer.ts`).
 */
export async function GET(request: NextRequest): Promise<Response> {
  return answerPhoneApp(request, async () => NextResponse.json({ app: PHONE_APP_VERSION }));
}

/**
 * POST `{ phone, nonce }`: a phone that is signed in asks this hub to show
 * who it is, before it sends its key (`phone-proof.ts`). `phone` is only the
 * id out of the key, and proves nothing about the one asking, so the answer is
 * of no use to anybody without that phone's keys. While the phone may still
 * hold the keys it had before a new sign-in through the account, the answer
 * carries a second proof made with those (`previousProof`), and the phone
 * takes whichever matches the keys it has.
 *
 * Only through the remote door. There the address in the request is the one
 * it was sent to. At home a request can name any address it likes, and one
 * passed on from somebody else's hub would get an answer in that hub's name.
 */
export async function POST(request: NextRequest): Promise<Response> {
  return answerPhoneApp(request, () => prove(request));
}

async function prove(request: NextRequest): Promise<Response> {
  try {
    if (!isRemoteRequest(request)) throw new RefusalError(403, 'phone.onlyFromOutside', 'This can only be asked at the address your home has on the internet.');
    const body = await parseJsonBody<{ phone?: unknown; nonce?: unknown } | null>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;
    const host = request.headers.get('host');
    if (typeof body?.phone !== 'string' || !isProofNonce(body.nonce) || !host) throw new RefusalError(400, 'phone.badRequest', 'This question makes no sense here.');
    const phone = phonesUnder(await currentSignInMark()).find(({ id }) => id === body.phone);
    if (!phone) throw phoneUnknown();
    const earlier = earlierKeys(phone);
    return NextResponse.json({
      app: PHONE_APP_VERSION,
      proof: proofForPhone(phone, body.nonce, host),
      // The phone may still hold the keys from before the account gave it new ones, while those have not had their time.
      ...(earlier ? { previousProof: proofForPhone({ id: phone.id, sealKey: earlier.sealKey }, body.nonce, host) } : {}),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return withoutDetail(errorResponse(error, 'Failed to answer the phone'));
  }
}

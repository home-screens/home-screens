import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { errorResponse, parseJsonBody, SMALL_BODY_BYTES, withoutDetail } from '@/lib/api-utils';
import { currentSignInMark, phoneUnknown } from '@/lib/auth';
import { phonesUnder } from '@/lib/phone-keys-file';
import { isProofNonce, proofForPhone } from '@/lib/phone-proof';
import { RefusalError } from '@/lib/refusal';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

/**
 * Which version of the phone app's own routes this hub speaks. Goes up when
 * the app could no longer work with an older hub.
 */
const PHONE_APP_VERSION = 1;

/**
 * GET: the first thing the phone app asks, before anybody has signed in, to
 * tell a Home Screens that knows the app from one that needs an update. Open
 * to everybody, so it says nothing about the household.
 */
export async function GET() {
  return NextResponse.json({ app: PHONE_APP_VERSION });
}

/**
 * POST `{ phone, nonce }`: a phone that is signed in asks this hub to show
 * who it is, before it sends its key (`phone-proof.ts`). `phone` is only the
 * id out of the key, and proves nothing about the one asking, so the answer is
 * of no use to anybody without that phone's keys.
 *
 * Only through the remote door. There the address in the request is the one
 * it was sent to. At home a request can name any address it likes, and one
 * passed on from somebody else's hub would get an answer in that hub's name.
 */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    if (!isRemoteRequest(request)) throw new RefusalError(403, 'phone.onlyFromOutside', 'This can only be asked at the address your home has on the internet.');
    const body = await parseJsonBody<{ phone?: unknown; nonce?: unknown } | null>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;
    const host = request.headers.get('host');
    if (typeof body?.phone !== 'string' || !isProofNonce(body.nonce) || !host) throw new RefusalError(400, 'phone.badRequest', 'This question makes no sense here.');
    const phone = phonesUnder(await currentSignInMark()).find(({ id }) => id === body.phone);
    if (!phone) throw phoneUnknown();
    return NextResponse.json({ app: PHONE_APP_VERSION, proof: proofForPhone(phone, body.nonce, host) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return withoutDetail(errorResponse(error, 'Failed to answer the phone'));
  }
}

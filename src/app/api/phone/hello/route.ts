import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { errorResponse, parseJsonBody, SMALL_BODY_BYTES, withoutDetail } from '@/lib/api-utils';
import { currentSignInMark, isAuthEnabled, phoneUnknown } from '@/lib/auth';
import { readConfig } from '@/lib/config';
import { isValidDisplayId } from '@/lib/display-filter';
import { hubName } from '@/lib/hub-name';
import { PHONE_APP_VERSION } from '@/lib/phone-app';
import { answerPhoneApp } from '@/lib/phone-answer';
import { earlierKeys, goneKeyFor, phonesUnder } from '@/lib/phone-keys-file';
import { goneAnswer, HOME_PROOF_USE, isProofNonce, PROOF_USE, proofForPhone } from '@/lib/phone-proof';
import { PHONE_UNKNOWN } from '@/lib/phone-session-policy';
import { RefusalError } from '@/lib/refusal';
import { readRemoteAccess } from '@/lib/remote-access-data';
import { cameStraightToDoor, isRemoteRequest } from '@/lib/remote-request';
import { isDisplayAdopted } from '@/lib/wall-admission-facts';

export const dynamic = 'force-dynamic';

/**
 * GET: which version of the app's routes this hub speaks (`app`), for an app
 * to tell a Home Screens that is too old for it from one that is not. Open to
 * everybody, so it says nothing about the household.
 *
 * At home it also says whether the hub has a password (`password`), which
 * anybody there can see by opening a page: a phone joining at home asks for
 * one, or joins with a tap. And it says the household's name for this hub
 * (`name`, the `hubName` a new key comes with), so a phone that typed an
 * address has more than numbers to call it on the password screen. That is
 * no more than anybody at home reads on the wall. Through the remote door it
 * says neither: a hub with no password lets nothing in there anyway, and a
 * stranger is not told what a household calls its home.
 *
 * With `?display=<name>` it also says, at home, whether this hub has a display
 * of that name (`displayTaken`), so a tablet or a TV about to become one can
 * say that the name is taken. A wall's page (`WallGate`) tells anybody at home
 * the same.
 *
 * The other direction is checked here: an app too old for this hub is
 * refused `426 app.tooOld` on every `/api/phone/*` route (`phone-answer.ts`).
 */
export async function GET(request: NextRequest): Promise<Response> {
  return answerPhoneApp(request, async () => {
    try {
      const atHome = isRemoteRequest(request) ? {} : { password: await isAuthEnabled(), name: hubName(await readConfig()), ...(await displayAskedFor(request)) };
      return NextResponse.json({ app: PHONE_APP_VERSION, ...atHome }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return withoutDetail(errorResponse(error, 'Failed to answer the phone'));
    }
  });
}

/** A name no display can have is not answered. */
async function displayAskedFor(request: NextRequest): Promise<{ displayTaken?: boolean }> {
  const name = request.nextUrl.searchParams.get('display');
  return name !== null && isValidDisplayId(name) ? { displayTaken: await isDisplayAdopted(name) } : {};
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
 * Through the remote door the address in the request is the one it was sent
 * to. At home a request can name any address it likes, and one passed on from
 * somebody else's hub would get an answer in that hub's name. So the proof is
 * made for one of two uses, by the door the question came through and by
 * nothing the question says (`isRemoteRequest`): what is answered at home is
 * never good for an address on the internet.
 *
 * The remote door's own port can be open to the home network (a hub in a
 * container), and a device there can ask at it with any `Host` it likes. To
 * such a question the proof is made for the address the family's link says
 * this hub has, whatever was asked for, so the answer is of no use for an
 * address that was the family's once (`addressToProve`).
 *
 * At home, a phone this hub took off its list is shown that this hub is the
 * one saying so (`gone`, `GonePhone`): it has no account to ask, and would
 * otherwise say "cannot be reached" for good. Never through the remote door.
 */
export async function POST(request: NextRequest): Promise<Response> {
  return answerPhoneApp(request, () => prove(request));
}

/**
 * The address a proof names: the one the question was sent to. The tunnel
 * says that truthfully, and at home the proof is for another use anyway. A
 * question that reached the remote door without the tunnel names whatever it
 * likes, so for that one the address is the family's own, as the link to the
 * account's service has it. A hub with no such link knows no address of its
 * own to hold the question to, and answers for the one asked.
 */
async function addressToProve(request: NextRequest): Promise<string | null> {
  const asked = request.headers.get('host');
  if (!cameStraightToDoor(request)) return asked;
  const address = (await readRemoteAccess().catch(() => null))?.access?.address ?? null;
  try {
    return address ? new URL(address).host : asked;
  } catch {
    return asked;
  }
}

async function prove(request: NextRequest): Promise<Response> {
  try {
    const atHome = !isRemoteRequest(request);
    const body = await parseJsonBody<{ phone?: unknown; nonce?: unknown } | null>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;
    const host = await addressToProve(request);
    if (typeof body?.phone !== 'string' || !isProofNonce(body.nonce) || !host) throw new RefusalError(400, 'phone.badRequest', 'This question makes no sense here.');
    const { phone: id, nonce } = body;
    const mark = await currentSignInMark();
    const phone = phonesUnder(mark).find((entry) => entry.id === id);
    if (!phone) {
      const goneKey = atHome ? goneKeyFor(id, mark) : null;
      throw goneKey ? new RefusalError(401, PHONE_UNKNOWN.code, PHONE_UNKNOWN.error, { extra: { gone: goneAnswer(goneKey, id, nonce, host) } }) : phoneUnknown();
    }
    const use = atHome ? HOME_PROOF_USE : PROOF_USE;
    const earlier = earlierKeys(phone);
    return NextResponse.json({
      app: PHONE_APP_VERSION,
      proof: proofForPhone(phone, nonce, host, use),
      // The phone may still hold the keys from before the account gave it new ones, while those have not had their time.
      ...(earlier ? { previousProof: proofForPhone({ id: phone.id, sealKey: earlier.sealKey }, nonce, host, use) } : {}),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return withoutDetail(errorResponse(error, 'Failed to answer the phone'));
  }
}

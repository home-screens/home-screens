import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { errorResponse, parseJsonBody, SMALL_BODY_BYTES, withoutDetail } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { readConfig } from '@/lib/config';
import { hubName } from '@/lib/hub-name';
import { passWaitMs } from '@/lib/pass-tries';
import { issuePhoneKeyForPass } from '@/lib/phone-account';
import { answerPhoneApp } from '@/lib/phone-answer';
import { onlyFromOutside, waitAnswer } from '@/lib/phone-auth';
import { cleanPhoneName } from '@/lib/phone-settings';
import { RefusalError } from '@/lib/refusal';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

/**
 * POST `{ pass, name, platform }`: a phone signed in to the family's account
 * gets a key of its own, as `/api/phone/keys` gives one for the password. The
 * pass is the only proof, so nobody has to be signed in, and it is good for
 * this and once (`phone-account.ts`). The phone's key here, in `Authorization`,
 * only says which phone it is.
 *
 * A pass is for the remote door. At home this answers `403
 * phone.onlyFromOutside` whatever came with it, before anything is counted or
 * the account's service is asked: the only ways to a key for home are joining
 * at home (`/api/phone/keys`) and `POST /api/phone/home` through the door.
 */
export async function POST(request: NextRequest): Promise<Response> {
  return answerPhoneApp(request, () => signIn(request));
}

async function signIn(request: NextRequest): Promise<Response> {
  try {
    if (!isRemoteRequest(request)) throw onlyFromOutside();
    const waitMs = passWaitMs(request);
    if (waitMs > 0) return waitAnswer(waitMs);
    const body = await parseJsonBody<{ pass?: unknown; name?: unknown; platform?: unknown } | null>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;
    if (typeof body?.pass !== 'string') throw new RefusalError(400, 'phone.badRequest', 'There is no pass here to sign in with.');
    if (body.platform !== 'ios' && body.platform !== 'android') throw new RefusalError(400, 'phone.badRequest', 'That kind of phone is not known here.');
    // A phone that is on the list already may leave its name out and keep the one it has. A long one is cut, as the account cuts it.
    const name = body.name === undefined || body.name === null ? null : cleanPhoneName(body.name);

    // Read first: a config that cannot be read must not use the pass up.
    const calledHere = hubName(await readConfig());
    const { phone, key, sealKey, hub } = await issuePhoneKeyForPass(request, body.pass, name, body.platform);
    audit({ action: 'phone_signed_in', phone: phone.id, through: 'account' }, request);
    return NextResponse.json({ id: phone.id, key, sealKey, hubName: calledHere, hub, view: phone.view }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof Response) return error;
    return withoutDetail(errorResponse(error, 'Failed to sign the phone in'));
  }
}

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { parseJsonBody, withoutDetail, withPasswordAuth } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { buildClearCookie, issuePhoneKey } from '@/lib/auth';
import { readConfig } from '@/lib/config';
import { hubName } from '@/lib/hub-name';
import { answerPhoneApp } from '@/lib/phone-answer';
import { installIdFrom } from '@/lib/phone-keys';
import { cleanPhoneName } from '@/lib/phone-settings';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

/**
 * POST `{ name, platform, installId? }`: a phone whose owner has just typed
 * the password gets a key of its own. The key and the seal key are answered
 * here and never again. `installId` is what the app calls this copy of
 * itself: asking again with the same one takes the place of the entry the
 * first ask made, whose answer may never have arrived.
 *
 * The key is good at the door it was asked at, and nowhere else. `hub` is
 * what this hub calls itself, under which a phone that joined at home keeps
 * it.
 *
 * On a hub with no password there is nothing to type: asked at home, with no
 * sign-in, the answer is a key, as anybody there gets the pages. It carries
 * `view` then, because a copy of the app that was in kid view when it went
 * comes back in kid view. From outside nothing changes: no password, no key.
 *
 * A phone's own sign-in is refused (`withPasswordAuth`), or a removed phone
 * could have made itself a second key first. The answer clears the cookie the
 * password's sign-in came in. Typed into the app that sign-in is good for this
 * and nothing else, and for ten minutes (`passwordSignInCookie`).
 */
const makeKey = withPasswordAuth(async (request) => {
  const body = await parseJsonBody<{ name?: unknown; platform?: unknown; installId?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  if (body?.platform !== 'ios' && body?.platform !== 'android') throw new RefusalError(400, 'phone.badRequest', 'That kind of phone is not known here.');
  const name = cleanPhoneName(body.name);
  const installId = installIdFrom(body.installId);

  // Read before the key is made: a config that cannot be read must not leave
  // a phone on the list that never got its key.
  const calledHere = hubName(await readConfig());
  const { phone, key, sealKey, hub, open } = await issuePhoneKey(request, name, body.platform, installId);
  audit({ action: 'phone_signed_in', phone: phone.id, ...(open ? { through: 'no password' } : {}) }, request);
  // With the password a phone is a grown-up's, and the answer says nothing of a view.
  return NextResponse.json({ id: phone.id, key, sealKey, hubName: calledHere, hub, ...(open ? { view: phone.view } : {}) }, {
    headers: { 'Cache-Control': 'no-store', 'Set-Cookie': buildClearCookie(request) },
  });
}, 'Failed to sign the phone in');

export const POST = async (request: NextRequest) => answerPhoneApp(request, async () => withoutDetail(await makeKey(request)));

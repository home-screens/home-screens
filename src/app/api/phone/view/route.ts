import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { currentSignInMark, kidLock, noKidLock, phoneUnknown } from '@/lib/auth';
import { readFamilyData } from '@/lib/family-data';
import { refuseWrongKidLock } from '@/lib/password-tries';
import { withPhoneAuth } from '@/lib/phone-auth';
import { changePhoneView } from '@/lib/phone-keys';
import { limitedAnswer, sameView } from '@/lib/phone-session-policy';
import { phoneViewFrom } from '@/lib/phone-settings';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

/**
 * PUT `{ view, password? }`: switch this phone to kid view, or back.
 *
 * Giving something up needs only the key, and ends every sign-in this phone
 * had at once. From kid view any other view needs the household's password in
 * the same request, with the tries counted together with the sign-in page's:
 * whoever holds the phone holds its key, so the key proves nothing there. The
 * password is used up here and no sign-in is made with it, so nothing is left
 * behind for the next child.
 *
 * On a hub with no password the household's PIN goes where the password goes
 * (`PUT /api/phone/kid-pin`), with the same answers and the same count. Until
 * there is one no phone is put in kid view: there would be nothing to leave it
 * with.
 */
export const PUT = withPhoneAuth(async (request, phone) => {
  const body = await parseJsonBody<{ view?: unknown; password?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  const { members } = await readFamilyData();
  const view = phoneViewFrom(body?.view, new Set(members.map((member) => member.id)));

  const seen = phone.viewChanges;
  if (phone.view.kind === 'kid' && !sameView(phone.view, view)) {
    if (body.password === undefined) {
      const { code, error } = limitedAnswer('kid');
      throw new RefusalError(403, code, error);
    }
    const refused = await refuseWrongKidLock(request, body.password);
    if (refused) return refused;
  }
  if (view.kind === 'kid' && phone.view.kind !== 'kid' && await kidLock() === 'none') {
    throw noKidLock({ toPhone: true });
  }
  const mark = await currentSignInMark();
  const changed = await changePhoneView(phone.id, mark, view, seen);
  if (!changed) throw phoneUnknown();
  audit({ action: view.kind === 'kid' ? 'phone_kid_view_on' : 'phone_kid_view_off', phone: phone.id }, request);
  return NextResponse.json({ view: changed.view }, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to change this phone\'s view');

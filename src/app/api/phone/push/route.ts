import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { currentSignInMark, phoneUnknown } from '@/lib/auth';
import { onlyFromOutside, withPhoneAuth } from '@/lib/phone-auth';
import { changePhone } from '@/lib/phone-keys';
import { pushAddressFrom } from '@/lib/phone-settings';
import { doorOf } from '@/lib/session-cookie';
import { todayMayHaveChanged } from '@/lib/today-changes';

export const dynamic = 'force-dynamic';

/** PUT `{ token, environment, widgets? }`: where Apple or Google takes notifications for this phone, and whether its widgets show this home. */
export const PUT = withPhoneAuth(async (request, phone) => {
  // A phone from the account keeps its notifications on the address on the internet, and its key for home crosses
  // the home network in the clear: whoever read it must not be able to send the phone's notifications elsewhere.
  if (doorOf(request) === 'home' && phone.keys.remote !== null) {
    throw onlyFromOutside();
  }
  const body = await parseJsonBody<unknown>(request);
  if (body instanceof NextResponse) return body;
  const changed = await changePhone(phone.id, await currentSignInMark(), { push: pushAddressFrom(body) });
  if (!changed) throw phoneUnknown();
  // What its widgets show now is what later changes are measured against.
  if (changed.push?.widgets) todayMayHaveChanged();
  return NextResponse.json({ ok: true });
}, 'Failed to save where to send notifications');

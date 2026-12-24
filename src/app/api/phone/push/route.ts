import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { currentSignInMark, phoneUnknown } from '@/lib/auth';
import { withPhoneAuth } from '@/lib/phone-auth';
import { changePhone } from '@/lib/phone-keys';
import { pushAddressFrom } from '@/lib/phone-settings';
import { todayMayHaveChanged } from '@/lib/today-changes';

export const dynamic = 'force-dynamic';

/** PUT `{ token, environment, widgets? }`: where Apple or Google takes notifications for this phone, and whether its widgets show this home. */
export const PUT = withPhoneAuth(async (request, phone) => {
  const body = await parseJsonBody<unknown>(request);
  if (body instanceof NextResponse) return body;
  const changed = await changePhone(phone.id, await currentSignInMark(), { push: pushAddressFrom(body) });
  if (!changed) throw phoneUnknown();
  // What its widgets show now is what later changes are measured against.
  if (changed.push?.widgets) todayMayHaveChanged();
  return NextResponse.json({ ok: true });
}, 'Failed to save where to send notifications');

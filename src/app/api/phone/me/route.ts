import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { currentSignInMark, phoneUnknown } from '@/lib/auth';
import { readFamilyData } from '@/lib/family-data';
import { withPhoneAuth } from '@/lib/phone-auth';
import { changePhone, removePhone } from '@/lib/phone-keys';
import type { PhoneEntry } from '@/lib/phone-keys-file';
import { kidMayActFor } from '@/lib/phone-session-policy';
import { phoneChangeFrom, refuseBeyondKidView } from '@/lib/phone-settings';
import { plainEmoji } from '@/lib/plain-emoji';
import type { FamilyMember } from '@/types/family';

export const dynamic = 'force-dynamic';

/** A phone as it sees itself. Its keys and where notifications find it are never in an answer. */
function describe(phone: PhoneEntry, members: readonly FamilyMember[]) {
  return {
    id: phone.id,
    name: phone.name,
    // Somebody who has left the family is nobody's phone.
    memberId: members.some((member) => member.id === phone.memberId) ? phone.memberId : null,
    // In kid view, only the children it is for.
    people: members.filter(({ id }) => phone.view.kind === 'grownUp' || kidMayActFor(phone.view, id)).map(({ id, name, emoji }) => ({ id, name, emoji: plainEmoji(emoji) })),
    choices: phone.choices,
    quiet: phone.quiet,
    view: phone.view,
    // Whether the hub has somewhere to send this phone's notifications. The address itself is never answered.
    push: { on: phone.push !== null },
  };
}

/** GET: what this phone is called, whose it is and what it wants to be told. */
export const GET = withPhoneAuth(async (_request, phone) => {
  const { members } = await readFamilyData();
  return NextResponse.json(describe(phone, members));
}, 'Failed to read this phone');

/** PUT: change any of those but the view (`/api/phone/view`). What is left out stays as it is. */
export const PUT = withPhoneAuth(async (request, phone) => {
  const body = await parseJsonBody<unknown>(request);
  if (body instanceof NextResponse) return body;
  const { members } = await readFamilyData();
  // Its view as it is now, not as it was before the body arrived.
  if (phone.view.kind === 'kid') refuseBeyondKidView(body);
  const change = phoneChangeFrom(body, phone, new Set(members.map((member) => member.id)));
  const changed = await changePhone(phone.id, await currentSignInMark(), change);
  if (!changed) throw phoneUnknown();
  return NextResponse.json(describe(changed, members));
}, 'Failed to save this phone');

/** DELETE: the phone signs itself out. It may come back through the account. */
export const DELETE = withPhoneAuth(async (request, phone) => {
  await removePhone(phone.id, { forGood: false });
  audit({ action: 'phone_signed_out', phone: phone.id }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to sign this phone out');

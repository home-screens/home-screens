import { NextResponse } from 'next/server';
import { parseJsonBody, SMALL_BODY_BYTES, withPasswordAuth } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { currentSignInMark } from '@/lib/auth';
import { readFamilyData } from '@/lib/family-data';
import { changePhoneView, removePhone } from '@/lib/phone-keys';
import { phoneViewFrom } from '@/lib/phone-settings';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

const notFound = () => new RefusalError(404, 'phone.notFound', 'That phone is no longer signed in.');

/** PUT `{ view }`: a grown-up puts a phone in kid view, or takes it out. Its sign-ins from before stop at once. */
export const PUT = withPasswordAuth<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const { id } = await params;
  const body = await parseJsonBody<{ view?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const { members } = await readFamilyData();
  const view = phoneViewFrom(body?.view, new Set(members.map((member) => member.id)));
  const changed = await changePhoneView(id, await currentSignInMark(), view);
  if (!changed) throw notFound();
  audit({ action: view.kind === 'kid' ? 'phone_kid_view_on' : 'phone_kid_view_off', phone: id }, request);
  return NextResponse.json({ view: changed.view });
}, 'Failed to change the phone');

/** DELETE: a grown-up signs one phone out. Its key and its sign-in on the family's pages stop at once, and so does the account sign-in it came with. */
export const DELETE = withPasswordAuth<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const { id } = await params;
  if (!(await removePhone(id, { forGood: true }))) throw notFound();
  audit({ action: 'phone_removed', phone: id }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to remove the phone');

import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { isAuthEnabled, KID_PIN, KID_PIN_DIGITS, setKidPin } from '@/lib/auth';
import { withPhoneAuth } from '@/lib/phone-auth';
import { RefusalError } from '@/lib/refusal';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

const passwordSet = () => new RefusalError(409, 'password_set', 'This Home Screens has a password. Kid view is left with the password.');

/**
 * PUT `{ pin }`: set the household's PIN for leaving kid view, or change it,
 * from a grown-up's phone at home. Only a hub with no password has one: with
 * no password there would be nothing to leave kid view with. It is a speed
 * bump and says no more than that, since anybody at home can open the pages
 * in a browser; the household's way to lock things is to set a password.
 *
 * A phone in kid view is refused before this runs (`KID_KEY_ROUTES`), or a
 * child could set a PIN of their own. The hub keeps a hash, as it does of the
 * password, and forgets it when a password is set.
 */
export const PUT = withPhoneAuth(async (request) => {
  if (isRemoteRequest(request)) {
    throw new RefusalError(400, 'phone.badRequest', 'The PIN can only be set at home.', { extra: { words: 'refusals.phone.pinAtHome' } });
  }
  if (await isAuthEnabled()) throw passwordSet();
  const body = await parseJsonBody<{ pin?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  if (typeof body?.pin !== 'string' || !KID_PIN.test(body.pin)) {
    throw new RefusalError(400, 'phone.badRequest', `A PIN is ${KID_PIN_DIGITS.min} to ${KID_PIN_DIGITS.max} numbers.`, { params: { ...KID_PIN_DIGITS }, extra: { words: 'refusals.phone.pinShape' } });
  }
  // A password was set while the PIN was being worked out.
  if (!(await setKidPin(body.pin))) throw passwordSet();
  audit({ action: 'phone_kid_pin_set' }, request);
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to save the PIN');

import { NextResponse } from 'next/server';
import { phoneFromKey, phoneSessionCookie, phoneUnknown } from '@/lib/auth';
import { withPhoneAuth } from '@/lib/phone-auth';
import { doorOf } from '@/lib/session-cookie';

export const dynamic = 'force-dynamic';

/**
 * POST: signs the phone in to the family's pages (`/remote`), which ask for a
 * session cookie. The only route that turns a key into one. It is good for a
 * day, and stops the moment the phone is removed.
 */
export const POST = withPhoneAuth(async (request, phone) => {
  const cookie = await phoneSessionCookie(phone, request);
  // The phone may have been given a new key since this one was checked, and what the old one opened ends with it.
  if (!(await phoneFromKey(request.headers.get('authorization'), doorOf(request)))) throw phoneUnknown();
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie } });
}, 'Failed to open the family pages');

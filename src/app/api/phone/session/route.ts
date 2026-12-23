import { NextResponse } from 'next/server';
import { phoneSessionCookie } from '@/lib/auth';
import { withPhoneAuth } from '@/lib/phone-auth';

export const dynamic = 'force-dynamic';

/**
 * POST: signs the phone in to the family's pages (`/remote`), which ask for a
 * session cookie. The only route that turns a key into one. It is good for a
 * day, and stops the moment the phone is removed.
 */
export const POST = withPhoneAuth(async (request, phone) => NextResponse.json({ ok: true }, {
  headers: { 'Cache-Control': 'no-store', 'Set-Cookie': await phoneSessionCookie(phone, request) },
}), 'Failed to open the family pages');

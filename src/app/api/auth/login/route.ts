import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { passwordSignInCookie, refuseLimitedSession } from '@/lib/auth';
import { publicErrorResponse, getClientIP, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { passwordTriesUsedUp, refuseWrongPassword } from '@/lib/password-tries';

export const dynamic = 'force-dynamic';

/* ─── POST /api/auth/login ───────────────────── */

export async function POST(request: NextRequest) {
  try {
    // A phone in kid view is switched back in the app, not signed in over.
    await refuseLimitedSession(request);
    const usedUp = passwordTriesUsedUp(request);
    if (usedUp) return usedUp;

    const body = await parseJsonBody<{ password?: unknown; rememberMe?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
    if (body instanceof NextResponse) return body;

    const refused = await refuseWrongPassword(request, body.password);
    if (refused) return refused;
    audit({ action: 'login_success', ip: getClientIP(request) }, request);

    return NextResponse.json({ ok: true }, {
      headers: { 'Set-Cookie': await passwordSignInCookie(request, body.rememberMe === true) },
    });
  } catch (error) {
    return publicErrorResponse(error, 'Login failed');
  }
}

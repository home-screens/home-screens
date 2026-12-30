import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/lib/audit';
import { parseJsonBody, withAuth } from '@/lib/api-utils';
import { keepOffer } from '@/lib/remote-access-kept-offer';
import { RefusalError } from '@/lib/refusal';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

/**
 * POST: start offering remote access on this hub, `{ "on": true }`. What the
 * link a family is sent (`/editor?plus=on`) asks for once a grown-up says
 * yes. From this answer on the Settings page and every route under
 * `/api/remote-access` are there, with no restart. Answers
 * `{ offered: true }`, also when it was offered already.
 *
 * A signed-in grown-up, at home. Unlike its neighbours it answers on a hub
 * that does not offer remote access yet: that is the hub it is for. The body
 * has to be sent as JSON, which a page on another website cannot do to a hub
 * without asking it first, so no such page can turn this on for a household
 * that never set a password.
 */
export const POST = withAuth(async (request: NextRequest) => {
  if (isRemoteRequest(request)) {
    throw new RefusalError(403, 'remoteAccess.homeOnly', 'Remote access can only be linked or removed at home.');
  }
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    return NextResponse.json({ error: 'Send the body as JSON' }, { status: 415 });
  }
  const body = await parseJsonBody<{ on?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  if (body.on !== true) return NextResponse.json({ error: 'Send { "on": true }' }, { status: 400 });

  if (await keepOffer(Date.now())) {
    audit({ action: 'remote_access_offered' }, request);
    // What the start of the server does for a hub that offers it (instrumentation.ts).
    const { startPhoneSignInCheck } = await import('@/lib/phone-sign-in-check');
    startPhoneSignInCheck();
  }
  return NextResponse.json({ offered: true }, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to start offering remote access');

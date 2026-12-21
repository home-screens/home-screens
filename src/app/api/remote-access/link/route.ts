import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit';
import { remoteAccess } from '@/lib/remote-access-runtime';
import { readRemoteAccessStatus, refuseUnlessDone, refuseWhileBlocked } from '@/lib/remote-access-status';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/**
 * POST: start linking. The hub asks the service for a code, shows it, and
 * keeps asking the service whether the website has said yes; the page only
 * ever asks the hub. Refused while the password or "Only allow these
 * networks" is in the way, so nobody is sent off to pay and then meets a
 * wall. At home only.
 */
export const POST = remoteAccessRoute(async (request) => {
  await refuseWhileBlocked();
  refuseUnlessDone(await remoteAccess().startLinking());
  audit({ action: 'remote_access_link_started' }, request);
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to start linking', { homeOnly: true });

/** DELETE: cancel a link that is still waiting on the website. At home only. */
export const DELETE = remoteAccessRoute(async (request) => {
  await remoteAccess().cancelLinking();
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to cancel linking', { homeOnly: true });

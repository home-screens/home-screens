import { turnOffAwayBackups } from '@/lib/away-backup';
import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit';
import { remoteAccess } from '@/lib/remote-access-runtime';
import { readRemoteAccessStatus, refuseUnlessDone } from '@/lib/remote-access-status';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/**
 * GET: where this hub stands with remote access, for the Settings page:
 * what is in the way of linking, the code on the screen while linking, and
 * what the service says is next once linked. It may be read from outside the
 * home. It never answers the hub key or the long code the hub asks the
 * service with.
 */
export const GET = remoteAccessRoute(async (request) => {
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to read remote access');

/**
 * DELETE: stop and remove. Unlinks this hub from the account on the service
 * and forgets its key. The account, the subscription and the address are the
 * website's and are not touched. At home only.
 */
export const DELETE = remoteAccessRoute(async (request) => {
  refuseUnlessDone(await remoteAccess().remove());
  // An unlinked hub has no account to send to: a backup that tried would only say so every night.
  await turnOffAwayBackups();
  audit({ action: 'remote_access_removed' }, request);
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to remove remote access', { homeOnly: true });

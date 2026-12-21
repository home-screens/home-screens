import { NextResponse } from 'next/server';
import { remoteAccess } from '@/lib/remote-access-runtime';
import { readRemoteAccessStatus, refuseUnlessDone } from '@/lib/remote-access-status';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/**
 * POST: turn remote access on, turn it back on, or try again after a step
 * failed. The hub works through the steps by itself after this answers
 * (asking the service to set up, fetching and checking the remote access
 * helper, opening the remote door, starting the helper, trying the address
 * from outside) and the page reads how far it has got from the status.
 * Refused while the password or "Only allow these networks" is in the way.
 * At home only. Nothing secret is answered.
 */
export const POST = remoteAccessRoute(async (request) => {
  refuseUnlessDone(await remoteAccess().turnOn());
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to turn remote access on', { homeOnly: true });

/**
 * DELETE: turn remote access off for now, or cancel turning it on. The
 * helper stops and the remote door closes; the link, the helper and the
 * address are kept. At home only.
 */
export const DELETE = remoteAccessRoute(async (request) => {
  await remoteAccess().turnOff();
  return NextResponse.json(await readRemoteAccessStatus(request), NO_STORE);
}, 'Failed to turn remote access off', { homeOnly: true });

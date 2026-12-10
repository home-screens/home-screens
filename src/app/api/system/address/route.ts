import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { pickLanIpv4, publicOrigin } from '@/lib/hub-address';
import { getInstallType } from '@/lib/host-capabilities';

export const dynamic = 'force-dynamic';

export interface HubAddressResponse {
  /** The origin a phone on the LAN can reach this hub at, or null if none is known. */
  origin: string | null;
  /**
   * The hub cannot know its address from where it runs (a container), and
   * nobody has told it. Unlike a plain null, this is not "off the network".
   */
  unknown?: true;
}

/**
 * The hub's reachable origin, for a client whose own `window.location` is
 * `localhost` (a kiosk running on the hub Pi). Scheme and port are the ones
 * this request arrived on; only the host is replaced with the LAN IPv4.
 * `HS_PUBLIC_URL` replaces all of it when set.
 */
export const GET = withDisplayAuth(async (request: NextRequest) => {
  // An address the household set wins: it is the only one a hub behind a
  // proxy or in a container can be sure of.
  const set = publicOrigin();
  if (set) return NextResponse.json({ origin: set } satisfies HubAddressResponse);
  // Inside a container the only address in sight is the container's own,
  // which no phone can open. Better to offer none than that one.
  if (getInstallType() === 'docker') {
    return NextResponse.json({ origin: null, unknown: true } satisfies HubAddressResponse);
  }
  const ip = pickLanIpv4();
  if (!ip) return NextResponse.json({ origin: null } satisfies HubAddressResponse);
  const url = request.nextUrl;
  const port = url.port ? `:${url.port}` : '';
  return NextResponse.json({ origin: `${url.protocol}//${ip}${port}` } satisfies HubAddressResponse);
}, 'Failed to resolve the hub address');

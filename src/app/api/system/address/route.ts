import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { trustedForwardedHost, VIA_TRUSTED_PROXY_HEADER } from '@/lib/client-ip';
import { homeAddresses, pickLanIpv4, publicOrigin } from '@/lib/hub-address';
import { getInstallType } from '@/lib/host-capabilities';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

export interface HubAddressResponse {
  /** The origin a phone on the LAN can reach this hub at, or null if none is known. */
  origin: string | null;
  /**
   * The hub cannot know its address from where it runs (a container), and
   * nobody has told it. Unlike a plain null, this is not "off the network".
   */
  unknown?: true;
  /**
   * The page asking is open from outside the home, so its own address is not
   * one the open pages and links of the home answer at. `origin` is the
   * address at home, or null with `unknown` when the hub cannot tell it.
   */
  outside?: true;
  /**
   * Every address at home the hub can tell by itself, for the phone app,
   * which takes plain http at a private address or a `.local` name and
   * nothing else: its address on the home network, and its name there when
   * something on this computer answers for that name. Empty in a container,
   * which cannot tell either.
   */
  home: string[];
}

/**
 * The address at home, for a page open at the family's address for outside.
 * The scheme and port of the request are that address's, so they say nothing
 * about the hub's own, which answers plain http on `PORT`.
 */
function answerFromOutside(request: NextRequest): HubAddressResponse {
  const set = publicOrigin();
  // `HS_PUBLIC_URL` may name the very address this page is open at.
  const openAt = trustedForwardedHost({
    forwardedHost: request.headers.get('x-forwarded-host'),
    viaTrustedProxy: request.headers.get(VIA_TRUSTED_PROXY_HEADER) === '1',
  }) ?? request.headers.get('host');
  const home = homeAddresses();
  if (set && new URL(set).host !== openAt?.toLowerCase()) return { origin: set, outside: true, home };
  const ip = getInstallType() === 'docker' ? null : pickLanIpv4();
  if (!ip) return { origin: null, unknown: true, outside: true, home };
  const port = Number(process.env.PORT) || 3000;
  return { origin: new URL(`http://${ip}:${port}`).origin, outside: true, home };
}

/**
 * The hub's reachable origin, for a client whose own `window.location` is
 * `localhost` (a kiosk running on the hub Pi). Scheme and port are the ones
 * this request arrived on; only the host is replaced with the LAN IPv4.
 * `HS_PUBLIC_URL` replaces all of it when set. A page open from outside asks
 * too, and is told the address at home.
 */
export const GET = withDisplayAuth(async (request: NextRequest) => {
  if (isRemoteRequest(request)) return NextResponse.json(answerFromOutside(request));
  // An address the household set wins: it is the only one a hub behind a
  // proxy or in a container can be sure of.
  const set = publicOrigin();
  const home = homeAddresses();
  if (set) return NextResponse.json({ origin: set, home } satisfies HubAddressResponse);
  // Inside a container the only address in sight is the container's own,
  // which no phone can open. Better to offer none than that one.
  if (getInstallType() === 'docker') {
    return NextResponse.json({ origin: null, unknown: true, home } satisfies HubAddressResponse);
  }
  const ip = pickLanIpv4();
  if (!ip) return NextResponse.json({ origin: null, home } satisfies HubAddressResponse);
  const url = request.nextUrl;
  const port = url.port ? `:${url.port}` : '';
  return NextResponse.json({ origin: `${url.protocol}//${ip}${port}`, home } satisfies HubAddressResponse);
}, 'Failed to resolve the hub address');

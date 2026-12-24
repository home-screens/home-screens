/**
 * Whether a server is inside the home. Pure, with no Node imports, so the
 * editor can use it as an address is typed. Only used to decide whether to
 * warn: a plain http storage folder, or a network share, that is reached
 * across the internet.
 */

import { embeddedIPv4, ipv6Literal, isPrivateAddressLiteral } from './private-address';

const PRIVATE_SUFFIXES = ['.local', '.lan', '.home', '.internal', '.home.arpa', '.localdomain'];

/**
 * A private or loopback address, a name with no dots (a NAS called `nas`),
 * or one of the names home routers hand out.
 */
export function isHomeHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host.includes('.') && !host.includes(':')) return true;
  if (PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  return isPrivateAddressLiteral(host);
}

/**
 * Whether the website sends a Google sign-in straight back to a hub at this
 * host. It does so only for a host that can be reached from inside a home and
 * nowhere else, and is stricter than `isHomeHost`: a bare name does not count.
 * The rule is the website's (`website/src/lib/hub-return.ts`), written again
 * here because the two are separate programs, and `website-parity.test.ts`
 * holds them together. A hub that promised a return the website does not make
 * would leave somebody holding a code with nowhere to type it.
 */
export function isHomeNetworkHost(hostname: string): boolean {
  const v6 = ipv6Literal(hostname);
  // An IPv4 address written inside an IPv6 one is not sent back to.
  if (v6 !== null) return v6 === '::1' || (isPrivateAddressLiteral(hostname) && embeddedIPv4(v6) === null);
  if (isPrivateAddressLiteral(hostname)) return true;
  const name = hostname.replace(/\.$/, '');
  return name === 'localhost' || /\.(local|home\.arpa|internal|lan)$/.test(name);
}

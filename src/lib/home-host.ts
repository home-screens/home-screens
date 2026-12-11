/**
 * Whether a server is inside the home. Pure, with no Node imports, so the
 * editor can use it as an address is typed. Only used to decide whether to
 * warn: a plain http storage folder, or a network share, that is reached
 * across the internet.
 */

import { isPrivateAddressLiteral } from './private-address';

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

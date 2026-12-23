/**
 * Who a wrong password guess is counted against.
 *
 * At home that is the caller's address. A guess from outside the home is
 * counted apart, under a key no home address can share, so someone guessing
 * from the internet can never use up the tries of a parent in the kitchen.
 * An IPv6 visitor is counted by network (the first 64 bits): one home
 * connection is handed a whole network of addresses, and counting each one
 * by itself would give it as many tries as it cared to make.
 */
import net from 'node:net';
import { CLIENT_IP_HEADER } from './client-ip';
import { isRemoteRequest } from './remote-request';

/** The first four groups of an IPv6 address, or null for one this cannot read. */
function ipv6Network(address: string): string | null {
  if (!net.isIPv6(address) || address.includes('.')) return null;
  const [head, tail] = address.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined
    ? left
    : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  if (groups.length !== 8) return null;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}

export function guessKey(request: { headers: { get(name: string): string | null } }): string {
  const address = request.headers.get(CLIENT_IP_HEADER) || 'unknown';
  return isRemoteRequest(request) ? outsideGuessKey(address) : address;
}

/** `guessKey` for a visitor from outside the home whose address is already known, such as at the remote door. */
export function outsideGuessKey(address: string): string {
  const network = ipv6Network(address);
  return `remote:${network ? `${network}::/64` : address}`;
}

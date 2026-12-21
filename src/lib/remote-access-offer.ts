/**
 * Whether this hub offers remote access: a paid extra that gives a family an
 * address that reaches the Home Screens in their house from anywhere. The
 * hub stays at home; a service Home Screens runs keeps the account, the
 * subscription and the address, and the hub only links itself to it.
 *
 * Off unless `HS_REMOTE_ACCESS=1`. Off means the hub is exactly as it was
 * before any of this existed: no Settings page, nothing in the settings
 * search, the routes under `/api/remote-access` answer 404 and nothing is
 * written to `data/remote-access.json`. Every surface and route asks here
 * ("is remote access offered"); none reads the environment for itself.
 *
 * No imports, so a route, a page, the editor's store and a test can all read
 * it.
 */

type Env = Record<string, string | undefined>;

export function remoteAccessOffered(env: Env = process.env): boolean {
  return env.HS_REMOTE_ACCESS?.trim() === '1';
}

/**
 * Whether a host is on the home network or the hub itself: `localhost`, a
 * `.local` name, a bare name with no dot in it (which only a home network
 * can answer), or an address in one of the ranges kept for private use.
 */
function isHomeHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host === '::1') return true;
  if (/^[a-z0-9-]+$/.test(host) && !/^\d+$/.test(host)) return true;
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) < 256)) return false;
  const [a, b] = parts.map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254);
}

/**
 * Whether the hub may send a request there: any `https` address, or plain
 * `http` to the home network or the hub itself (a service stood up at home
 * to try things out). Plain `http` to anywhere else is refused, since what
 * the hub sends proves who it is and would cross the internet in the open.
 */
function mayAskAddress(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' || (url.protocol === 'http:' && isHomeHost(url.hostname));
  } catch {
    return false;
  }
}

/**
 * Whether the hub may try the family's address, which the service names, to
 * see that it leads back here. Stricter than `mayAskAddress`, since this
 * address is somebody else's word: `https`, a name (never a number), no
 * port, no sign-in in it, and not a host on the home network, so the hub
 * can never be sent to ask its own router or itself for something. The one
 * exception is a service that is itself on the home network (somebody
 * trying things out at home), whose addresses may be at home too.
 */
export function mayTryFamilyAddress(address: string, serviceUrl: string | null): boolean {
  try {
    const url = new URL(address);
    if (url.username || url.password) return false;
    if (isHomeHost(url.hostname)) {
      return (url.protocol === 'http:' || url.protocol === 'https:') && serviceUrl !== null && isHomeHost(new URL(serviceUrl).hostname);
    }
    const host = url.hostname.toLowerCase();
    const isNumber = host.startsWith('[') || /^[\d.]+$/.test(host) || /^0x/.test(host);
    return url.protocol === 'https:' && url.port === '' && !isNumber && host.includes('.');
  } catch {
    return false;
  }
}

/** An http(s) address the hub may ask, with nothing after its path and no trailing slash; null for anything else. */
function cleanAddress(raw: string | undefined): string | null {
  const text = raw?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (!mayAskAddress(text)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/**
 * Where the remote access service answers (`HS_REMOTE_SERVICE_URL`), or null
 * when the hub has not been told. There is no default: with none the page
 * says the service can't be reached and nothing is asked of anyone.
 */
export function remoteServiceUrl(env: Env = process.env): string | null {
  return cleanAddress(env.HS_REMOTE_SERVICE_URL);
}

/**
 * The website a grown-up finishes on, when the service has not said
 * (`HS_REMOTE_SITE_URL`). The service's own answers name it first; this is
 * for the moments before any answer, and failing both the service's own
 * address stands in, since the service is served from the website's origin.
 */
export function remoteSiteFallback(env: Env = process.env): string | null {
  const site = cleanAddress(env.HS_REMOTE_SITE_URL) ?? remoteServiceUrl(env);
  return site ? new URL(site).origin : null;
}

/**
 * Set to `1` on the editor's config read when remote access is offered, and
 * left off otherwise, so a hub with the switch off sends nothing new.
 */
export const REMOTE_ACCESS_HEADER = 'X-Hub-Remote-Access';

/** Reads the header back. Anything but `1` means not offered. */
export function parseRemoteAccessOffered(raw: string | null | undefined): boolean {
  return raw === '1';
}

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

/** An http(s) address with nothing after its path, and no trailing slash; null for anything else. */
function cleanAddress(raw: string | undefined): string | null {
  const text = raw?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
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

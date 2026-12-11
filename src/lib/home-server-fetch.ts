/**
 * A request to a server the household named in Settings and is expected to
 * run at home: Mealie, Immich, a radar server of their own.
 *
 * Such a server is usually on a private address, often plain http with a
 * port, sometimes the hub itself, so the `home-network` address rule applies:
 * everything a home uses is reachable, and the unspecified address and a
 * cloud's metadata address are not. A name is judged by the connection's own
 * lookup (`addressCheckedFetch`), a written-out address here, before anything
 * is sent.
 *
 * Redirects are followed by hand so every hop is held to the same rule, and
 * so a key the hub added for one server is not carried along to wherever
 * that server points.
 */

import { fetchWithTimeout, type FetchRetryOptions } from './api-utils';
import { addressCheckedFetch } from './pinned-fetch';
import { addressBlockedError, isBlockedAddress } from './url-safety';

const MAX_REDIRECT_HOPS = 5;

/** Refuse a hop that is not a web address, or is a written-out address the rule forbids. */
function checkHop(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('A home server redirected to something that is not a web address');
  }
  if (isBlockedAddress(url.hostname, 'home-network')) throw addressBlockedError(url.hostname);
}

function withoutHeaders(headers: HeadersInit | undefined, names: string[]): Headers {
  const kept = new Headers(headers);
  for (const name of names) kept.delete(name);
  return kept;
}

/**
 * `fetchWithTimeout` for a home server. `credentialHeaders` names the
 * headers that carry the server's key (`Authorization`, `x-api-key`): they
 * are sent to the server they were saved for and dropped once a redirect
 * leaves it, the way a browser drops `Authorization`.
 *
 * Throws like any failed fetch. `isAddressBlockedError` tells a refused
 * address apart from a server that did not answer.
 */
export async function fetchHomeServer(
  url: string,
  init: FetchRetryOptions = {},
  credentialHeaders: string[] = [],
): Promise<Response> {
  const fetchImpl = addressCheckedFetch('home-network');
  // The first request goes out exactly as it was written.
  let target = url;
  let current = new URL(url);
  let { method, body, headers } = init;
  let carriesCredentials = credentialHeaders.length > 0;

  for (let hop = 0; ; hop++) {
    checkHop(current);
    const res = await fetchWithTimeout(target, {
      ...init,
      method,
      body,
      headers,
      redirect: 'manual',
      fetchImpl,
    });

    // A 3xx without a Location header has nowhere to go, so it is the answer.
    if (!(res.status >= 300 && res.status < 400)) return res;
    const location = res.headers.get('location');
    if (!location) return res;
    if (hop === MAX_REDIRECT_HOPS) throw new Error('Too many redirects from a home server');

    // Nothing more is read from this answer; let its connection go.
    void res.body?.cancel().catch(() => {});

    const next = new URL(location, current);
    if (carriesCredentials && next.origin !== current.origin) {
      headers = withoutHeaders(headers, credentialHeaders);
      carriesCredentials = false;
    }
    // As a browser does: 301, 302 and 303 go on as a GET with no body, 307
    // and 308 repeat the request as it was.
    if (res.status === 301 || res.status === 302 || res.status === 303) {
      if (method && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
        method = 'GET';
        headers = withoutHeaders(headers, ['content-type', 'content-length']);
      }
      body = undefined;
    }
    current = next;
    target = next.toString();
  }
}

import { NextResponse } from 'next/server';
import { fetchWithTimeout } from '@/lib/api-utils';
import { addressCheckedFetch } from '@/lib/pinned-fetch';
import { isAddressBlockedError, isAllowedDomain, isSafeExternalUrl, isSafeLocalOrExternalUrl, matchesAllowedHost } from '@/lib/url-safety';
import { getPluginSecret } from '@/lib/plugin-secrets';
import type { PluginManifest } from '@/types/plugins';
import { auditProxyDenied } from './audit';

export { isAllowedDomain } from '@/lib/url-safety';

// --- Constants ---

const PROXY_TIMEOUT_MS = 15_000;
/** Maximum number of redirect hops the proxy will follow. Each hop is
 *  re-validated against allowedDomains and isSafeExternalUrl, so this is the
 *  cap on how many DNS lookups a single request can fan out to. */
const MAX_REDIRECT_HOPS = 5;

// --- What a plugin asks the proxy for ---

export interface ProxyRequestBody {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  payload?: string;        // request body for POST/PUT/PATCH
  secretInjections?: {
    header?: Record<string, string>;
    query?: Record<string, string>;
    /** HTTP Basic sign-in: the proxy sends `Authorization: Basic base64(username:password)`. */
    basic?: { username: string; password: string };
  };
  cacheTtlMs?: number;
  /** Opt out of auth-adapter token injection (for public endpoints on the
   *  same allowed domain that would reject a stale/wrong Authorization). */
  skipAuth?: boolean;
  /** Whose sign-in to use, for a plugin with `auth.perPerson`. */
  memberId?: string;
}

// --- Where a plugin may send a request ---

/** Why a refused target is written to the audit log. */
export type ProxyTargetAuditReason = 'domain_not_allowed' | 'ssrf_blocked';

export type ProxyTargetCheck =
  | {
      ok: true;
      allowedDomains: string[];
      allowLan: boolean;
      /** The DNS-resolving check this plugin's targets get, for every redirect hop too. */
      safeCheck: (url: string) => Promise<boolean>;
    }
  | { ok: false; status: number; error: string; audit?: ProxyTargetAuditReason };

/**
 * Whether this plugin may send a request to `body.url`: the manifest's
 * allowedDomains, then the address the name resolves to. A refusal names its
 * status and message, and `audit` when it is a security event the caller
 * must record.
 */
export async function checkProxyTarget(
  manifest: PluginManifest,
  body: Pick<ProxyRequestBody, 'url'>,
): Promise<ProxyTargetCheck> {
  const allowedDomains = manifest.allowedDomains ?? [];
  if (allowedDomains.length === 0) {
    return { ok: false, status: 403, error: 'Plugin has no allowedDomains declared: proxy requests denied' };
  }
  const allowLan = manifest.permissions?.includes('localNetwork') ?? false;
  // Wildcard "*" is only meaningful with localNetwork (otherwise SSRF defense
  // would block the realistic targets anyway). Pair the two explicitly.
  if (allowedDomains.includes('*') && !allowLan) {
    return { ok: false, status: 403, error: 'Wildcard allowedDomains requires the "localNetwork" permission' };
  }
  if (!matchesAllowedHost(body.url, allowedDomains)) {
    return { ok: false, status: 403, error: 'Upstream domain not in plugin allowedDomains', audit: 'domain_not_allowed' };
  }
  // A listed host can still be an address the plugin may not reach. The
  // refusal names that rule, so an author who listed a home-network address
  // learns it needs the permission rather than a different list.
  if (!isAllowedDomain(body.url, allowedDomains, allowLan)) {
    return { ok: false, status: 403, error: await blockedAddressReason(body.url, allowLan), audit: 'ssrf_blocked' };
  }
  // SSRF defense-in-depth: always DNS-resolve and re-check. With localNetwork,
  // allow loopback (a service on the hub itself), RFC1918, mDNS and link-local,
  // but still block cloud-metadata IPs and the unspecified address.
  const safeCheck = allowLan ? isSafeLocalOrExternalUrl : isSafeExternalUrl;
  if (!(await safeCheck(body.url))) {
    return { ok: false, status: 403, error: await blockedAddressReason(body.url, allowLan), audit: 'ssrf_blocked' };
  }
  return { ok: true, allowedDomains, allowLan, safeCheck };
}

/**
 * Why a target the address rule refused was refused. Only words: the request
 * is refused either way. An address the home-network rule would take is
 * refused for want of the `localNetwork` permission; anything else (cloud
 * metadata, the unspecified address, a name that does not resolve) is blocked
 * whatever the plugin declares.
 */
async function blockedAddressReason(url: string, allowLan: boolean): Promise<string> {
  if (!allowLan && (await isSafeLocalOrExternalUrl(url))) {
    return 'Upstream URL is on the home network, which needs the "localNetwork" permission';
  }
  return 'Upstream URL resolves to a blocked address';
}

// --- Secret placeholder resolution ---

/** The placeholders filled in with the plugin's saved keys, or the first key it names that is not saved. */
async function resolveSecrets(
  pluginId: string,
  template: Record<string, string>,
): Promise<{ resolved: Record<string, string> } | { missingKey: string }> {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(template)) {
    let result = value;
    // Fresh regex per value: matches any key chars allowed in manifest declarations
    const matches = value.matchAll(/\{\{([a-z0-9_-]+)\}\}/gi);
    for (const match of matches) {
      const secretKey = match[1];
      const secretValue = await getPluginSecret(pluginId, secretKey);
      if (secretValue === null || secretValue === '') return { missingKey: secretKey };
      result = result.replaceAll(match[0], secretValue);
    }
    resolved[key] = result;
  }
  return { resolved };
}

export interface ResolvedInjections {
  /** The upstream URL, with any saved keys the plugin asked for in its query. */
  url: string;
  /** The plugin's own headers plus any saved keys it asked for as headers. */
  headers: Record<string, string>;
  // What the proxy adds on the plugin's behalf, so a redirect to another site
  // can go on without it (see followRedirectsWithValidation).
  secretHeaderNames: string[];
  secretInQuery: boolean;
}

/**
 * The request as it goes upstream once the plugin's saved keys are filled in,
 * or `missingKey` when it names a key that is not saved: a household that has
 * not finished setting the plugin up, which the route answers as a refusal
 * and not as a failure of the hub.
 */
export async function resolveInjections(
  pluginId: string,
  body: Pick<ProxyRequestBody, 'url' | 'headers' | 'secretInjections'>,
): Promise<({ ok: true } & ResolvedInjections) | { ok: false; missingKey: string }> {
  let upstreamUrl = body.url;
  const upstreamHeaders: Record<string, string> = { ...body.headers };
  const secretHeaderNames: string[] = [];
  let secretInQuery = false;

  if (body.secretInjections?.header) {
    const filled = await resolveSecrets(pluginId, body.secretInjections.header);
    if ('missingKey' in filled) return { ok: false, missingKey: filled.missingKey };
    Object.assign(upstreamHeaders, filled.resolved);
    secretHeaderNames.push(...Object.keys(filled.resolved));
  }

  const basic = body.secretInjections?.basic;
  if (basic) {
    const filled = await resolveSecrets(pluginId, {
      username: typeof basic.username === 'string' ? basic.username : '',
      password: typeof basic.password === 'string' ? basic.password : '',
    });
    if ('missingKey' in filled) return { ok: false, missingKey: filled.missingKey };
    // One Authorization header goes upstream, whatever spelling the plugin
    // or the header templates used for theirs.
    for (const existing of Object.keys(upstreamHeaders)) {
      if (existing.toLowerCase() === 'authorization') delete upstreamHeaders[existing];
    }
    const pair = `${filled.resolved.username}:${filled.resolved.password}`;
    upstreamHeaders.Authorization = `Basic ${Buffer.from(pair, 'utf-8').toString('base64')}`;
    secretHeaderNames.push('Authorization');
  }

  if (body.secretInjections?.query) {
    const filled = await resolveSecrets(pluginId, body.secretInjections.query);
    if ('missingKey' in filled) return { ok: false, missingKey: filled.missingKey };
    secretInQuery = Object.keys(filled.resolved).length > 0;
    const url = new URL(upstreamUrl);
    for (const [key, value] of Object.entries(filled.resolved)) {
      url.searchParams.set(key, value);
    }
    upstreamUrl = url.toString();
  }

  return { ok: true, url: upstreamUrl, headers: upstreamHeaders, secretHeaderNames, secretInQuery };
}

// --- Redirect following with per-hop SSRF re-validation ---

export interface FollowRedirectsOptions {
  /** Sanitized plugin id, so a refused redirect names the plugin in the audit log. */
  pluginId: string;
  /** Already-validated initial upstream URL. */
  url: string;
  method: string;
  /** Request body for body-bearing methods; ignored for GET/HEAD. */
  payload: string | undefined;
  headers: Record<string, string>;
  /**
   * Names of the headers the proxy itself added: the sign-in token and any
   * saved keys from `secretInjections.header`. They are dropped once a
   * redirect leaves the site they were added for, the way a browser drops
   * `Authorization`, and any other header the plugin set rides on.
   */
  injectedHeaders?: string[];
  /** The proxy put a saved key or the sign-in token in the URL's query. */
  injectedQuery?: boolean;
  allowedDomains: string[];
  allowLan: boolean;
  /** DNS-resolving SSRF check applied to every redirect target. */
  safeCheck: (url: string) => Promise<boolean>;
}

export type FollowRedirectsResult =
  | { ok: true; response: Response }
  | { ok: false; error: NextResponse };

/**
 * Make the upstream request with manual redirect handling.
 *
 * SSRF defense: we MUST re-validate every redirect hop against
 * allowedDomains and isSafeExternalUrl. Letting Node fetch follow redirects
 * automatically (the default) would let an allowed domain return a 302 to
 * http://169.254.169.254/ or http://10.0.0.1/, completely bypassing the
 * DNS-rebinding defense applied to the initial URL. We follow up to
 * MAX_REDIRECT_HOPS hops and re-check each one with the same rules as the
 * initial URL.
 *
 * `safeCheck` resolves a host's name and so does the connection after it,
 * and a hostile DNS server can answer the two differently. Every hop, the
 * first included, is therefore fetched with `addressCheckedFetch`, which
 * checks the address it is about to connect to under the same rule.
 */
export async function followRedirectsWithValidation(
  opts: FollowRedirectsOptions,
): Promise<FollowRedirectsResult> {
  const { pluginId, allowedDomains, allowLan, safeCheck } = opts;
  let headers = opts.headers;
  const injected = new Set((opts.injectedHeaders ?? []).map((name) => name.toLowerCase()));
  const carriesSavedKeys = injected.size > 0 || opts.injectedQuery === true;
  let isBodyMethod = opts.method !== 'GET' && opts.method !== 'HEAD';
  let currentUrl = opts.url;
  let currentMethod = opts.method;
  let currentBody: string | undefined = isBodyMethod ? opts.payload : undefined;
  let upstreamRes!: Response;
  const fetchImpl = addressCheckedFetch(allowLan ? 'home-network' : 'public');
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    try {
      upstreamRes = await fetchWithTimeout(currentUrl, {
        method: currentMethod,
        headers,
        body: isBodyMethod ? currentBody : undefined,
        timeout: PROXY_TIMEOUT_MS,
        redirect: 'manual',
        retries: 0, // Retries belong on the client's request, not per redirect hop
        fetchImpl,
      });
    } catch (error) {
      if (!isAddressBlockedError(error)) throw error;
      // The name passed the check and then resolved to a forbidden address
      // for the connection itself.
      auditProxyDenied(pluginId, currentUrl, hop === 0 ? 'ssrf_blocked' : 'redirect_ssrf_blocked');
      return {
        ok: false,
        error: NextResponse.json(
          { error: hop === 0 ? 'Upstream URL resolves to a blocked address' : 'Redirect target resolves to a blocked address' },
          { status: 403 },
        ),
      };
    }
    // 3xx with no Location header is treated as the final response
    if (upstreamRes.status < 300 || upstreamRes.status >= 400) break;
    const location = upstreamRes.headers.get('location');
    if (!location) break;
    if (hop === MAX_REDIRECT_HOPS) {
      return {
        ok: false,
        error: NextResponse.json({ error: 'Too many redirects from upstream' }, { status: 502 }),
      };
    }
    // Resolve relative redirects against the current URL
    let nextUrl: string;
    try {
      nextUrl = new URL(location, currentUrl).toString();
    } catch {
      return {
        ok: false,
        error: NextResponse.json(
          { error: 'Upstream returned an invalid redirect Location' },
          { status: 502 },
        ),
      };
    }
    // Re-run the same validation we applied to the initial URL
    if (!isAllowedDomain(nextUrl, allowedDomains, allowLan)) {
      auditProxyDenied(pluginId, nextUrl, 'redirect_domain_not_allowed');
      return {
        ok: false,
        error: NextResponse.json(
          { error: 'Redirect target not in plugin allowedDomains' },
          { status: 403 },
        ),
      };
    }
    if (!(await safeCheck(nextUrl))) {
      auditProxyDenied(pluginId, nextUrl, 'redirect_ssrf_blocked');
      return {
        ok: false,
        error: NextResponse.json(
          { error: 'Redirect target resolves to a blocked address' },
          { status: 403 },
        ),
      };
    }
    // Keys and tokens the proxy added belong to the site they were added for,
    // over https. A hop down to plain http is refused outright when any were
    // added (one in the query may have been carried into the new address by
    // the server), and a hop to another site goes on without the added headers.
    const from = new URL(currentUrl);
    const to = new URL(nextUrl);
    if (carriesSavedKeys && from.protocol === 'https:' && to.protocol === 'http:') {
      auditProxyDenied(pluginId, nextUrl, 'redirect_insecure_with_keys');
      return {
        ok: false,
        error: NextResponse.json(
          { error: 'Upstream redirected a request carrying saved keys to an insecure http address' },
          { status: 403 },
        ),
      };
    }
    if (from.origin !== to.origin && injected.size) {
      headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !injected.has(name.toLowerCase())));
      injected.clear();
    }
    // Per the fetch spec, 301/302/303 downgrade to GET and drop the body;
    // 307/308 preserve the original method and body.
    if (upstreamRes.status === 301 || upstreamRes.status === 302 || upstreamRes.status === 303) {
      currentMethod = 'GET';
      currentBody = undefined;
      isBodyMethod = false;
    }
    currentUrl = nextUrl;
  }
  return { ok: true, response: upstreamRes };
}

// --- Auth-refresh throttling ---
//
// A forced token refresh that still yields a 401 means refreshing cannot fix
// this request (most often an insufficient-scope 401, which is
// indistinguishable from an expired token at the HTTP layer). Without a
// cooldown, a display polling a permanently-401ing endpoint every 60s performs
// ~1,440 refresh grants a day. Providers that rotate the refresh token on every
// grant may rate-limit or revoke one that refreshes that abusively, which would
// take out the user's whole account connection. `resolveAccessToken` in
// oauth-token-store.ts collapses *concurrent* refreshes; this bounds them *over time*.

export const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

const refreshCooldowns = new Map<string, number>();

export function inRefreshCooldown(accountKey: string, now: number = Date.now()): boolean {
  const until = refreshCooldowns.get(accountKey);
  if (until === undefined) return false;
  if (now >= until) {
    refreshCooldowns.delete(accountKey);
    return false;
  }
  return true;
}

export function startRefreshCooldown(accountKey: string, now: number = Date.now()): void {
  refreshCooldowns.set(accountKey, now + REFRESH_COOLDOWN_MS);
  // Evict expired entries while we're here so the map can't grow unbounded.
  for (const [id, until] of refreshCooldowns) {
    if (now >= until) refreshCooldowns.delete(id);
  }
}

/** Test seam: clears all cooldown state. */
export function _resetRefreshCooldowns(): void {
  refreshCooldowns.clear();
}

/**
 * True when a 401 actually indicates a stale token.
 *
 * RFC 6750 says a bearer-token error carries `WWW-Authenticate: Bearer
 * error="invalid_token"`. Treating *every* 401 as staleness makes a permanent
 * scope error look like an expiry, so an explicit error code that is anything
 * other than `invalid_token` suppresses the retry.
 *
 * The `error` parameter is optional in RFC 6750, and plenty of providers answer
 * an expired token with a bare `Bearer realm="..."`. Those get the retry, same
 * as a response with no `WWW-Authenticate` at all; the retry is what recovers
 * the case where our stored expiry says "valid" but the provider disagrees
 * (clock skew, early revocation), and there is nothing to lose by trying once.
 */
export function looksLikeExpiredToken(res: Response): boolean {
  const header = res.headers.get('www-authenticate');
  if (!header) return true;
  const errorCode = /error\s*=\s*"?([\w-]+)"?/i.exec(header)?.[1];
  if (!errorCode) return true;
  return errorCode.toLowerCase() === 'invalid_token';
}

// --- The request, with the sign-in token and one forced refresh ---

export interface TokenRetryOptions {
  /**
   * Make the upstream request, with `token` when there is one. `injected`
   * says whether the token was actually put on the request.
   */
  send: (token: string | null) => Promise<{ followed: FollowRedirectsResult; injected: boolean }>;
  /**
   * The plugin's sign-in token, renewed regardless of its expiry with
   * `force`. Null (the function itself) when this request takes no token:
   * no auth adapter, `skipAuth`, or a host outside the adapter's domains.
   */
  getToken: ((opts: { force: boolean }) => Promise<string | null>) | null;
  /**
   * Whether a failure of `getToken` means the renewal could not happen right
   * now (`TokenRenewalUnavailableError`). Any other failure is thrown on.
   */
  isRenewalOutage: (err: unknown) => boolean;
  /** Whether the plugin was ever connected, asked only when there is no token to send. */
  hasStoredGrant: () => Promise<boolean>;
  /** Whether a 401 says the token itself is stale (see `looksLikeExpiredToken`). */
  looksExpired: (res: Response) => boolean;
  cooldown: { active: () => boolean; start: () => void };
}

/**
 * `authExpired`: the grant is gone and the family has to reconnect.
 * `renewalUnavailable`: the grant is intact but could not be renewed now.
 */
export type TokenRetryResult = FollowRedirectsResult | 'authExpired' | 'renewalUnavailable';

/**
 * Resolve the plugin's token, make the request, and on a 401 that names a
 * stale token refresh once and try again.
 */
export async function requestWithTokenRetry(opts: TokenRetryOptions): Promise<TokenRetryResult> {
  const { send, getToken, isRenewalOutage, hasStoredGrant, looksExpired, cooldown } = opts;

  // Resolve the token once for the whole request (this hits the token store +
  // refresh path, so a second resolution would be redundant I/O on the hottest
  // route). The single 401-retry re-resolves with force to bypass the expiry
  // check, since that is the only case where a fresh read matters.
  //
  // Two different answers when there is no token to send: a renewal the
  // provider refused means the grant is gone, and the family has to
  // reconnect in the editor; a renewal that could not happen right now (the
  // provider down, busy, or unreachable) is an outage the plugin retries on
  // its next poll, and telling the family to reconnect would not fix it.
  let accessToken: string | null = null;
  if (getToken) {
    try {
      accessToken = await getToken({ force: false });
    } catch (err) {
      if (isRenewalOutage(err)) return 'renewalUnavailable';
      throw err;
    }
    if (!accessToken) {
      // Distinguish "never connected" (proceed unauthenticated, the plugin
      // may be hitting a public endpoint) from "connected but the renewal
      // was refused" (surface a reconnect prompt instead of a confusing
      // upstream 401).
      if (await hasStoredGrant()) return 'authExpired';
    }
  }

  // Make the upstream request, following redirects with per-hop SSRF
  // re-validation (see followRedirectsWithValidation for the full rationale).
  //
  // On a 401 that names an invalid token, and only when we actually injected
  // one, force-refresh once and retry: a token can go stale between our expiry
  // check and the upstream's clock. A 401 that survives the refresh is not a
  // staleness problem (usually insufficient scope), so it starts a cooldown and
  // the upstream's own 401 is passed through to the plugin rather than being
  // relabelled `auth_expired`: telling the user to reconnect would not fix a
  // scope error.
  let { followed, injected } = await send(accessToken);
  // Only retry when we actually sent a token and the upstream says that token
  // is bad. Retrying a request that carried no token cannot help, there is
  // nothing stale to refresh, and it used to burn a refresh grant anyway.
  if (
    followed.ok &&
    followed.response.status === 401 &&
    getToken &&
    injected &&
    looksExpired(followed.response) &&
    !cooldown.active()
  ) {
    try {
      accessToken = await getToken({ force: true });
    } catch (err) {
      if (isRenewalOutage(err)) return 'renewalUnavailable';
      throw err;
    }
    // The upstream turned the token down and the provider will not renew
    // it: the grant is gone.
    if (!accessToken) return 'authExpired';
    ({ followed, injected } = await send(accessToken));
    // Still 401 after a real refresh: refreshing is not the fix. Back off so a
    // polling display cannot grind the provider's token endpoint.
    if (followed.ok && followed.response.status === 401) {
      cooldown.start();
    }
  }
  return followed;
}

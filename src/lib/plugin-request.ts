import { NextResponse } from 'next/server';
import { auditProxyDenied } from './audit';
import { TokenRenewalUnavailableError } from './oauth-token-store';
import { getValidAccessToken, loadPluginTokens, pluginAccountKey, tokenInjectionSpec } from './plugin-auth';
import type { TokenInjectionSpec } from './plugin-auth';
import {
  checkProxyTarget,
  followRedirectsWithValidation,
  inRefreshCooldown,
  isAllowedDomain,
  looksLikeExpiredToken,
  requestWithTokenRetry,
  resolveInjections,
  startRefreshCooldown,
} from './plugin-proxy';
import type { FollowRedirectsResult, ProxyRequestBody } from './plugin-proxy';
import type { PluginManifest } from '@/types/plugins';

/**
 * One request to an outside service on a plugin's behalf, from the address
 * check to the answer. The plugin proxy and the picture store both send
 * theirs from here, so a picture is fetched under the very rules a
 * `pluginFetch` is: the manifest's domains, the address checks on every
 * redirect, the saved keys and the sign-in.
 */

// --- Sign-in token injection ---
//
// The proxy is provider-agnostic: it asks the auth engine for a placement
// spec (which domains, header vs query) and applies it. Provider specifics
// (Garmin's hosts, an OAuth2 client's declared placement) live in
// `plugin-auth`, never here.

/** The header a sign-in token rides in when the spec places it in one. */
function tokenHeaderName(spec: TokenInjectionSpec): string {
  return spec.headerName ?? 'Authorization';
}

/** Apply a sign-in token to a request per the injection spec.
 *  Returns the (possibly rewritten) URL; header injection mutates `headers`. */
function injectToken(
  spec: TokenInjectionSpec,
  url: string,
  headers: Record<string, string>,
  token: string,
): string {
  if (spec.placement === 'header') {
    const prefix = spec.prefix ?? 'Bearer';
    const name = tokenHeaderName(spec);
    // Header names are case-blind: a copy the plugin set under another
    // spelling would otherwise go upstream beside the token.
    for (const existing of Object.keys(headers)) {
      if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
    }
    headers[name] = prefix ? `${prefix} ${token}` : token;
    return url;
  }
  const rewritten = new URL(url);
  rewritten.searchParams.set(spec.paramName ?? 'access_token', token);
  return rewritten.toString();
}

// --- Refusals ---

/** The grant is gone: the family has to reconnect the plugin in the editor. */
function authExpired(): NextResponse {
  return NextResponse.json(
    { error: 'auth_expired', message: 'Plugin authentication expired. Reconnect in the module settings.' },
    { status: 401 },
  );
}

/**
 * The grant is intact but could not be renewed right now (the provider
 * down, busy or unreachable). Answered like any upstream outage, so the
 * plugin shows "not updating" and tries again on its next poll instead of
 * asking for a reconnect that would change nothing.
 */
function renewalUnavailable(): NextResponse {
  return NextResponse.json(
    { error: 'upstream_unavailable', message: "Couldn't renew the sign-in right now. Try again in a few minutes." },
    { status: 503 },
  );
}

/**
 * The request names a saved key (`{{key}}`) that is not saved: the plugin is
 * not set up yet, as on a fresh install or after a restore without keys. A
 * refusal the plugin can recognise and turn into "add the key in the editor",
 * not a failure of the hub.
 */
function keyNotSaved(key: string): NextResponse {
  return NextResponse.json(
    { error: 'secret_missing', key, message: "A key this plugin needs isn't saved yet. Add it in the plugin's settings in the editor." },
    { status: 409 },
  );
}

// --- The request ---

export interface PreparedPluginRequest {
  ok: true;
  /** Where the request goes, saved keys filled in and the sign-in token not: what a cache may key on. */
  url: string;
  headers: Record<string, string>;
  send: () => Promise<FollowRedirectsResult>;
}

/**
 * Check where a request is going and fill in the plugin's saved keys. The
 * token store is not touched until `send`. `body.memberId` must already have
 * been through `pluginAccountMember`.
 *
 * Trust model: requests are keyed by pluginId, not bound to a calling plugin
 * identity: all plugin bundles share the display page, so any installed
 * plugin can ask as any other and receive its authenticated response. This is
 * an accepted property of the install trust boundary (the user vets each
 * plugin before installing it; the same sharing already applied to
 * secretInjections). Do NOT treat installed plugins as mutually isolated
 * principals.
 */
export async function preparePluginRequest(
  manifest: PluginManifest,
  pluginId: string,
  body: ProxyRequestBody & { method: string },
): Promise<PreparedPluginRequest | { ok: false; error: NextResponse }> {
  const { memberId } = body;
  const accountKey = pluginAccountKey(pluginId, memberId);

  // Validate the target: the plugin's allowedDomains, then the address the
  // name resolves to (the checks and their reasons are in checkProxyTarget).
  const target = await checkProxyTarget(manifest, body);
  if (!target.ok) {
    if (target.audit) auditProxyDenied(pluginId, body.url, target.audit);
    return { ok: false, error: NextResponse.json({ error: target.error }, { status: target.status }) };
  }
  const { allowedDomains, allowLan, safeCheck } = target;

  // Resolve secret injections
  const injections = await resolveInjections(pluginId, body);
  if (!injections.ok) return { ok: false, error: keyNotSaved(injections.missingKey) };
  const {
    url: upstreamUrl,
    headers: upstreamHeaders,
    secretHeaderNames,
    secretInQuery,
  } = injections;

  // The token goes only to the adapter's own domains. It is left out of the
  // URL and headers answered here, so rotating tokens never fragment a cache
  // keyed on them (one account's GET returns the same data regardless of
  // which valid token authorized it).
  const auth = manifest.auth;
  const injectSpec = auth ? tokenInjectionSpec(auth, allowedDomains) : null;
  const injectAuth = Boolean(
    injectSpec && !body.skipAuth && isAllowedDomain(upstreamUrl, injectSpec.targetDomains, allowLan),
  );

  // One attempt with the token, following redirects with per-hop SSRF
  // re-validation (see followRedirectsWithValidation).
  async function makeRequest(accessToken: string | null) {
    const headers = { ...upstreamHeaders };
    let url = upstreamUrl;
    let injected = false;
    if (injectAuth && injectSpec && accessToken) {
      url = injectToken(injectSpec, url, headers, accessToken);
      injected = true;
    }
    const tokenInHeader = injected && injectSpec?.placement === 'header';
    const followed = await followRedirectsWithValidation({
      pluginId, url, method: body.method, payload: body.payload, headers, allowedDomains, allowLan, safeCheck,
      injectedHeaders: tokenInHeader && injectSpec ? [...secretHeaderNames, tokenHeaderName(injectSpec)] : secretHeaderNames,
      injectedQuery: secretInQuery || (injected && !tokenInHeader),
    });
    return { followed, injected };
  }

  // Token resolution, the two answers for no token and the single forced
  // refresh on a stale-token 401 are requestWithTokenRetry's.
  async function send(): Promise<FollowRedirectsResult> {
    const followed = await requestWithTokenRetry({
      send: makeRequest,
      getToken: injectAuth
        ? ({ force }) => getValidAccessToken(pluginId, { force, memberId })
        : null,
      isRenewalOutage: (err) => err instanceof TokenRenewalUnavailableError,
      hasStoredGrant: async () => Boolean(await loadPluginTokens(pluginId, memberId)),
      looksExpired: looksLikeExpiredToken,
      cooldown: {
        active: () => inRefreshCooldown(accountKey),
        start: () => startRefreshCooldown(accountKey),
      },
    });
    if (followed === 'renewalUnavailable') return { ok: false, error: renewalUnavailable() };
    if (followed === 'authExpired') return { ok: false, error: authExpired() };
    return followed;
  }

  return { ok: true, url: upstreamUrl, headers: upstreamHeaders, send };
}

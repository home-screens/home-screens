import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { withDisplayAuth, parseJsonBody, createTTLCache } from '@/lib/api-utils';
import { getInstalledPlugins } from '@/lib/plugins';
import { sanitizePluginId, getPluginManifest } from '@/lib/plugin-utils';
import { auditProxyDenied } from '@/lib/audit';
import { readBoundedBody } from '@/lib/guarded-fetch';
import {
  isAllowedDomain,
  checkProxyTarget,
  resolveInjections,
  requestWithTokenRetry,
  followRedirectsWithValidation,
  inRefreshCooldown,
  startRefreshCooldown,
  looksLikeExpiredToken,
} from '@/lib/plugin-proxy';
import type { ProxyRequestBody } from '@/lib/plugin-proxy';
import { getValidAccessToken, loadPluginTokens, pluginAccountEpoch, pluginAccountKey, tokenInjectionSpec } from '@/lib/plugin-auth';
import type { TokenInjectionSpec } from '@/lib/plugin-auth';
import { pluginAccountMember } from '@/lib/plugin-account-request';
import { TokenRenewalUnavailableError } from '@/lib/oauth-token-store';

export const dynamic = 'force-dynamic';

/**
 * The payload a plugin sends on may be 1 MB of text (checked below), and it
 * travels as a JSON string, where quotes, line breaks and non-Latin letters
 * each take more than one byte. Four times that keeps the payload check the
 * one that answers.
 */
const PROXY_BODY_BYTES = 4 * 1024 * 1024;

// --- Rate limiting (per-plugin, in-memory) ---

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
// Plugins with the localNetwork permission target self-hosted LAN services
// (e.g. Home Assistant), where near-realtime polling is reasonable and the
// blast radius is the user's own hardware: allow a higher request budget.
const RATE_LIMIT_MAX_LAN = 240;

const rateLimits = new Map<string, { count: number; windowStart: number }>();

function checkRateLimit(pluginId: string, max: number): boolean {
  const now = Date.now();
  const entry = rateLimits.get(pluginId);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimits.set(pluginId, { count: 1, windowStart: now });
    // Evict stale entries while we're here
    for (const [id, e] of rateLimits) {
      if (now - e.windowStart > RATE_LIMIT_WINDOW_MS) rateLimits.delete(id);
    }
    return true;
  }
  if (entry.count >= max) return false;
  entry.count++;
  return true;
}

// --- Response cache ---
//
// The TTL is per-request (`cacheTtlMs` from the plugin, clamped below), so
// every `set` passes an explicit entry TTL; the construction-time default
// mirrors the request default and never actually applies.
const proxyCache = createTTLCache<{ body: string; contentType: string }>(60_000);

// --- Constants ---

const MAX_RESPONSE_SIZE = 5 * 1024 * 1024; // 5MB
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH']);

// --- Route handler ---

// --- Auth token injection ---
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

type RouteContext = { params: Promise<{ pluginId: string }> };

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

export const POST = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  // sanitizePluginId validates and strips unsafe chars (throws on empty)
  const safeId = sanitizePluginId(pluginId);

  // Look up by raw pluginId (matches installed.json entries) and verify enabled
  const installed = await getInstalledPlugins();
  const plugin = installed.plugins.find((p) => p.id === pluginId && p.enabled);
  if (!plugin) {
    return NextResponse.json({ error: 'Plugin not installed or not enabled' }, { status: 404 });
  }

  // Load manifest (uses sanitized ID for filesystem path)
  const manifest = await getPluginManifest(safeId);
  if (!manifest) {
    return NextResponse.json({ error: 'Plugin manifest not found' }, { status: 404 });
  }

  // Rate limit: LAN-permitted plugins get the higher budget
  const rateLimitMax = manifest.permissions?.includes('localNetwork')
    ? RATE_LIMIT_MAX_LAN
    : RATE_LIMIT_MAX;
  if (!checkRateLimit(safeId, rateLimitMax)) {
    return NextResponse.json(
      { error: `Rate limit exceeded (${rateLimitMax} requests/minute)` },
      { status: 429 },
    );
  }

  // Parse request body
  const body = await parseJsonBody<ProxyRequestBody>(request, { maxBytes: PROXY_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  if (!body.url || typeof body.url !== 'string') {
    return NextResponse.json({ error: 'url is required' }, { status: 400 });
  }

  const account = pluginAccountMember(manifest, body.memberId);
  if (account instanceof NextResponse) return account;
  const { memberId } = account;
  const accountKey = pluginAccountKey(safeId, memberId);

  // Enforce request payload size limit (1MB)
  if (body.payload && body.payload.length > 1_048_576) {
    return NextResponse.json({ error: 'Payload too large (max 1MB)' }, { status: 413 });
  }

  // Validate HTTP method
  const method = (body.method ?? 'GET').toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return NextResponse.json(
      { error: `HTTP method "${method}" is not allowed. Use GET, POST, PUT, or PATCH.` },
      { status: 400 },
    );
  }

  // Validate the target: the plugin's allowedDomains, then the address the
  // name resolves to (the checks and their reasons are in checkProxyTarget).
  const target = await checkProxyTarget(manifest, body);
  if (!target.ok) {
    if (target.audit) auditProxyDenied(safeId, body.url, target.audit);
    return NextResponse.json({ error: target.error }, { status: target.status });
  }
  const { allowedDomains, allowLan, safeCheck } = target;

  // Resolve secret injections
  const injections = await resolveInjections(safeId, body);
  if (!injections.ok) return keyNotSaved(injections.missingKey);
  const {
    url: upstreamUrl,
    headers: upstreamHeaders,
    secretHeaderNames,
    secretInQuery,
  } = injections;

  // Check cache (GET-only, keyed on whose account it is + resolved URL +
  // headers hash). The account matters because many services answer one
  // address ("my latest activities") differently for each person signed in.
  const cacheTtl = Math.min(Math.max(body.cacheTtlMs ?? 60_000, 0), 3600_000);
  const headerHash = crypto.createHash('sha256')
    .update(JSON.stringify(Object.entries(upstreamHeaders).sort()))
    .digest('hex').slice(0, 8);
  const cacheKey = `${JSON.stringify([accountKey, pluginAccountEpoch(safeId, memberId)])}:${upstreamUrl}:${headerHash}`;
  if (method === 'GET' && cacheTtl > 0) {
    const cached = proxyCache.get(cacheKey);
    if (cached) {
      return new NextResponse(cached.body, {
        headers: { 'Content-Type': cached.contentType },
      });
    }
  }

  // Auth-adapter token injection. The cache key was computed above from the
  // account and the pre-auth URL + headers, so rotating tokens never fragment
  // the cache (one account's GET returns the same data regardless of which
  // valid token authorized it). Injection targets only the adapter's token domains.
  //
  // Trust model: the proxy is keyed by pluginId, not bound to a calling
  // plugin identity: all plugin bundles share the display page, so any
  // installed plugin can call any other's proxy route and receive its
  // authenticated response. This is an accepted property of the install
  // trust boundary (the user vets each plugin before installing it; the same
  // sharing already applied to secretInjections). Do NOT treat installed
  // plugins as mutually isolated principals.
  const auth = manifest.auth;
  const injectSpec = auth ? tokenInjectionSpec(auth, allowedDomains) : null;
  const injectAuth = Boolean(
    injectSpec && !body.skipAuth && isAllowedDomain(upstreamUrl, injectSpec.targetDomains, allowLan),
  );

  // Make the upstream request with the token, following redirects with
  // per-hop SSRF re-validation (see followRedirectsWithValidation). Token
  // resolution, the two answers for no token and the single forced refresh
  // on a stale-token 401 are requestWithTokenRetry's; it runs after the cache
  // read above on purpose, so a cache hit never touches the token store.
  const payload = body.payload;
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
      pluginId: safeId, url, method, payload, headers, allowedDomains, allowLan, safeCheck,
      injectedHeaders: tokenInHeader && injectSpec ? [...secretHeaderNames, tokenHeaderName(injectSpec)] : secretHeaderNames,
      injectedQuery: secretInQuery || (injected && !tokenInHeader),
    });
    return { followed, injected };
  }

  const followed = await requestWithTokenRetry({
    send: makeRequest,
    getToken: injectAuth
      ? ({ force }) => getValidAccessToken(safeId, { force, memberId })
      : null,
    isRenewalOutage: (err) => err instanceof TokenRenewalUnavailableError,
    hasStoredGrant: async () => Boolean(await loadPluginTokens(safeId, memberId)),
    looksExpired: looksLikeExpiredToken,
    cooldown: {
      active: () => inRefreshCooldown(accountKey),
      start: () => startRefreshCooldown(accountKey),
    },
  });
  if (followed === 'renewalUnavailable') return renewalUnavailable();
  if (followed === 'authExpired') return authExpired();
  if (!followed.ok) return followed.error;
  const upstreamRes = followed.response;

  // Enforce the response size limit while reading, so an answer with no
  // declared length is dropped at the cap instead of being held whole.
  const rawBuffer = await readBoundedBody(upstreamRes, MAX_RESPONSE_SIZE);
  if (!rawBuffer) {
    return NextResponse.json(
      { error: 'Upstream response too large (max 5MB)' },
      { status: 502 },
    );
  }

  const contentType = upstreamRes.headers.get('content-type') ?? 'application/octet-stream';

  // Cache successful GET text/json responses with per-entry TTL
  if (method === 'GET' && upstreamRes.ok && cacheTtl > 0) {
    const isTextContent = contentType.startsWith('text/') ||
      contentType.includes('json') || contentType.includes('xml');
    if (isTextContent) {
      proxyCache.set(cacheKey, { body: new TextDecoder().decode(rawBuffer), contentType }, cacheTtl);
    }
  }

  return new NextResponse(rawBuffer, {
    status: upstreamRes.status,
    headers: { 'Content-Type': contentType },
  });
}, 'Plugin proxy request failed');

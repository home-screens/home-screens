import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { withDisplayAuth, parseJsonBody, createTTLCache } from '@/lib/api-utils';
import { getInstalledPlugins, requirePluginOffered } from '@/lib/plugins';
import { sanitizePluginId, getPluginManifest } from '@/lib/plugin-utils';
import { readBoundedBody } from '@/lib/guarded-fetch';
import type { ProxyRequestBody } from '@/lib/plugin-proxy';
import { preparePluginRequest } from '@/lib/plugin-request';
import { createPluginRateLimit } from '@/lib/plugin-rate-limit';
import { pluginAccountEpoch, pluginAccountKey } from '@/lib/plugin-auth';
import { pluginAccountMember } from '@/lib/plugin-account-request';

export const dynamic = 'force-dynamic';

/**
 * The payload a plugin sends on may be 1 MB of text (checked below), and it
 * travels as a JSON string, where quotes, line breaks and non-Latin letters
 * each take more than one byte. Four times that keeps the payload check the
 * one that answers.
 */
const PROXY_BODY_BYTES = 4 * 1024 * 1024;

// --- Rate limiting (per-plugin, in-memory) ---

const RATE_LIMIT_MAX = 60;
// Plugins with the localNetwork permission target self-hosted LAN services
// (e.g. Home Assistant), where near-realtime polling is reasonable and the
// blast radius is the user's own hardware: allow a higher request budget.
const RATE_LIMIT_MAX_LAN = 240;

const rateLimit = createPluginRateLimit();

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

type RouteContext = { params: Promise<{ pluginId: string }> };

export const POST = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  // A plugin this hub's modules file leaves out is refused here too, not only hidden.
  await requirePluginOffered(pluginId);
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
  if (!rateLimit.take(safeId, rateLimitMax)) {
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

  const prepared = await preparePluginRequest(manifest, safeId, { ...body, method, memberId });
  if (!prepared.ok) return prepared.error;

  // Check cache (GET-only, keyed on whose account it is + resolved URL +
  // headers hash). The account matters because many services answer one
  // address ("my latest activities") differently for each person signed in.
  const cacheTtl = Math.min(Math.max(body.cacheTtlMs ?? 60_000, 0), 3600_000);
  const headerHash = crypto.createHash('sha256')
    .update(JSON.stringify(Object.entries(prepared.headers).sort()))
    .digest('hex').slice(0, 8);
  const cacheKey = `${JSON.stringify([pluginAccountKey(safeId, memberId), pluginAccountEpoch(safeId, memberId)])}:${prepared.url}:${headerHash}`;
  if (method === 'GET' && cacheTtl > 0) {
    const cached = proxyCache.get(cacheKey);
    if (cached) {
      return new NextResponse(cached.body, {
        headers: { 'Content-Type': cached.contentType },
      });
    }
  }

  // The request itself. It runs after the cache read above on purpose, so a
  // cache hit never touches the token store.
  const followed = await prepared.send();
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

import { isPluginOffered, notOfferedError } from '@/lib/module-offer-refusal';
import { durableWriteFile, onDataTransactionCommit } from './data-transaction';
/**
 * Plugin auth engine: token storage, OAuth2 flows, and provider adapters.
 *
 * Tokens live OUT-OF-TREE at `data/plugin-tokens/<safeId>.json`; plugin
 * upgrades wipe and replace `data/plugins/<id>/` wholesale, which is exactly
 * why plugin secrets moved to `data/plugin-secrets/`. Tokens follow the same
 * convention (chmod 0600, dir 0700, serialized writes via json-store).
 *
 * Auth flows never route through the plugin proxy: login/refresh calls are
 * host-originated fetches (like google-auth.ts), so a plugin's
 * allowedDomains stays scoped to the data endpoints it actually reads, and
 * credentials/refresh tokens never transit plugin-visible machinery.
 *
 * A plugin that declares `auth.perPerson` can also hold one sign-in for each
 * family member. Every function here that touches a sign-in takes an optional
 * `memberId`: left out, it means the sign-in that belongs to nobody in
 * particular, which is the only one other plugins have. Per-person tokens
 * live in `plugin-member-tokens.ts`.
 *
 * The proxy stays provider-agnostic: it asks `tokenInjectionSpec` where and
 * how to attach the token and never learns a provider's endpoints or rules.
 */

import crypto from 'crypto';
import path from 'path';
import { promises as fs } from 'fs';
import { createJsonStore } from '@/lib/json-store';
import { sanitizePluginId, getPluginManifest } from '@/lib/plugin-utils';
import { getPluginSecret } from '@/lib/plugin-secrets';
import { readAuthState } from '@/lib/auth';
import { readFamilyData } from '@/lib/family-data';
import { readMemberTokens, removeMemberTokens, writeMemberTokens } from '@/lib/plugin-member-tokens';
import { postTokenRequest } from '@/lib/oauth-form-post';
import { addressCheckedFetch } from '@/lib/pinned-fetch';
import { addressBlockedError, isBlockedAddress, type AddressRule } from '@/lib/url-safety';
import { audit } from '@/lib/audit';
import { signPayload, verifySignedPayload } from '@/lib/signed-payload';
import { requestOrigin } from '@/lib/client-ip';
import { logger } from '@/lib/logger';
import { refreshGarminTokens, type GarminPendingMfa } from '@/lib/plugin-auth-garmin';
import { classifyDeviceTokenAnswer, parseDeviceCodeStart, SLOW_DOWN_STEP_MS, type DeviceTokenAnswer } from '@/lib/oauth-device-flow';
import { isRefusedGrant, resolveAccessToken, TokenRenewalRefusedError } from '@/lib/oauth-token-store';
import type { PluginAccountMember, PluginAuthStatus, PluginTokens, TokenInjectionSpec } from '@/lib/plugin-auth-types';
import type { OAuth2Auth, PluginAuth } from '@/types/plugins';

export type { PluginTokens, TokenInjectionSpec } from '@/lib/plugin-auth-types';

const log = logger('plugin-auth');

export const TOKENS_DIR = path.join('data', 'plugin-tokens');
const PENDING_TTL_MS = 10 * 60 * 1000; // fallback user-interactive window

/* ─── Token storage ──────────────────────────── */

// One json-store per tokens file gives each plugin its own serialized write
// queue plus tmp+rename atomic writes, 0o600 file mode, 0o700 directory mode,
// the same pattern as plugin-secrets.ts.
const tokenStores = new Map<string, ReturnType<typeof createJsonStore<PluginTokens | null>>>();

function tokenStoreFor(pluginId: string) {
  const safeId = sanitizePluginId(pluginId);
  let store = tokenStores.get(safeId);
  if (!store) {
    store = createJsonStore<PluginTokens | null>({
      path: path.join(TOKENS_DIR, `${safeId}.json`),
      defaultValue: null,
      chmod: 0o600,
      dirMode: 0o700,
    });
    tokenStores.set(safeId, store);
  }
  return store;
}

/** One sign-in's name in every in-memory map: the plugin's own, or one person's. */
export function pluginAccountKey(pluginId: string, memberId?: string): string {
  const safeId = sanitizePluginId(pluginId);
  return memberId === undefined ? safeId : `${safeId}:${memberId}`;
}

export async function loadPluginTokens(pluginId: string, memberId?: string): Promise<PluginTokens | null> {
  const tokens = memberId === undefined
    ? await tokenStoreFor(pluginId).read()
    : await readMemberTokens(sanitizePluginId(pluginId), memberId);
  return tokens?.access_token ? tokens : null;
}

/**
 * Raw token read for the credential backup. Unlike `loadPluginTokens` this
 * does NOT drop a record whose `access_token` is empty; a grant that is
 * currently expired but still holds a refresh token is exactly what a backup
 * needs to carry.
 */
export async function readPluginTokensRaw(pluginId: string): Promise<PluginTokens | null> {
  return tokenStoreFor(pluginId).read();
}

// Per-sign-in save generation, bumped by every save or delete. A refresh reads
// the tokens, spends a network round trip, then saves what it started from
// plus a new access token. If the grant was replaced in the meantime (a
// backup restore, a disconnect, a fresh sign-in), that save would put the
// previous account's refresh token back over the new one, so a refresh only
// commits while the generation it started under is still current. The
// json-store write queue cannot provide this: it orders the file writes, not
// the stale read that produced one.
// Only a journal that wrote a plugin's own tokens file bumps that plugin: a
// chore toggle or a list edit commits a journal too, and bumping every plugin
// on those would throw away a refresh that finished underneath them.
// The per-person file is left out here for the same reason: it holds
// everyone's sign-ins, so removing one person would discard another's
// refresh. `resolveAccessToken` also compares the saved tokens themselves,
// which is what catches a person's sign-in removed or restored mid-refresh.
const tokenGenerations = new Map<string, number>();
const tokensDir = path.normalize(TOKENS_DIR);
onDataTransactionCommit((paths) => {
  for (const changed of paths) {
    const normalized = path.normalize(changed);
    if (path.dirname(normalized) !== tokensDir || path.extname(normalized) !== '.json') continue;
    const id = path.basename(normalized, '.json');
    tokenGenerations.set(id, (tokenGenerations.get(id) ?? 0) + 1);
  }
});

function tokenGeneration(pluginId: string, memberId?: string): number {
  return tokenGenerations.get(pluginAccountKey(pluginId, memberId)) ?? 0;
}

function bumpTokenGeneration(pluginId: string, memberId?: string): void {
  const key = pluginAccountKey(pluginId, memberId);
  tokenGenerations.set(key, (tokenGenerations.get(key) ?? 0) + 1);
}

// Which account a sign-in is, as a count that moves on a fresh sign-in or a
// disconnect and stays put on a refresh. The proxy keys saved answers on it,
// so a different account signed in on the same slot never reads the last
// one's data, and a routine refresh costs nothing.
const accountEpochs = new Map<string, number>();

export function pluginAccountEpoch(pluginId: string, memberId?: string): number {
  return accountEpochs.get(pluginAccountKey(pluginId, memberId)) ?? 0;
}

function bumpAccountEpoch(pluginId: string, memberId?: string): void {
  accountEpochs.set(pluginAccountKey(pluginId, memberId), pluginAccountEpoch(pluginId, memberId) + 1);
}

async function writeTokens(pluginId: string, tokens: PluginTokens, memberId?: string): Promise<void> {
  bumpTokenGeneration(pluginId, memberId);
  if (memberId === undefined) await tokenStoreFor(pluginId).write(tokens);
  else await writeMemberTokens(sanitizePluginId(pluginId), memberId, tokens);
}

/** Save a fresh sign-in. */
export async function savePluginTokens(pluginId: string, tokens: PluginTokens, memberId?: string): Promise<void> {
  await writeTokens(pluginId, tokens, memberId);
  bumpAccountEpoch(pluginId, memberId);
}

async function deletePluginTokens(pluginId: string, memberId?: string): Promise<void> {
  bumpTokenGeneration(pluginId, memberId);
  if (memberId === undefined) await tokenStoreFor(pluginId).remove().catch(() => {});
  else await removeMemberTokens(sanitizePluginId(pluginId), memberId);
  bumpAccountEpoch(pluginId, memberId);
}

/** Everything a plugin has signed in, for an uninstall: its own sign-in, each person's, and any half-finished ones. */
export async function deleteAllPluginAccounts(pluginId: string): Promise<void> {
  const safeId = sanitizePluginId(pluginId);
  await deletePluginTokens(safeId);
  await removeMemberTokens(safeId);
  const dir = path.join(process.cwd(), TOKENS_DIR);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  // A plugin id holds no dot, so the prefix cannot reach another plugin's files.
  await Promise.all(names
    .filter((name) => name.startsWith(`${safeId}.`) && name.endsWith('.pending.json'))
    .map((name) => fs.unlink(path.join(dir, name)).catch(() => {})));
}

/* ─── Pending flow state ─────────────────────── */

/**
 * State persisted between the start of a user-interactive flow and its
 * completion. On disk (not in-memory) so a process restart mid-flow doesn't
 * strand the user: auth flows are user-interactive and high-stakes.
 * Lives beside the tokens file as `<safeId>.pending.json`, or
 * `<safeId>.<hash of the person's id>.pending.json` for one person's sign-in,
 * so two people can be part way through at once.
 */
export type PendingAuthState =
  | { kind: 'authorization_code'; codeVerifier?: string; redirectUri: string; expiresAt: number }
  | { kind: 'device_code'; deviceCode: string; intervalMs: number; nextPollAt: number; expiresAt: number }
  | { kind: 'garmin_mfa'; mfa: GarminPendingMfa; expiresAt: number };

function pendingPath(pluginId: string, memberId?: string): string {
  const safeId = sanitizePluginId(pluginId);
  // Hashed: an older family's ids can hold any character at all.
  const person = memberId === undefined ? '' : `.${crypto.createHash('sha256').update(memberId).digest('hex').slice(0, 32)}`;
  return path.join(process.cwd(), TOKENS_DIR, `${safeId}${person}.pending.json`);
}

// Distributive omit so each union member keeps its own discriminant + fields.
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export async function savePendingAuth(
  pluginId: string,
  state: DistributiveOmit<PendingAuthState, 'expiresAt'>,
  ttlMs: number = PENDING_TTL_MS,
  memberId?: string,
): Promise<void> {
  const filePath = pendingPath(pluginId, memberId);
  // durableWriteFile rather than a hand-rolled temp+rename: it fsyncs the file
  // and the directory entry, and its temp name is pid+uuid so two auth starts
  // for the same plugin cannot collide on a shared `.tmp`.
  await durableWriteFile(
    filePath,
    JSON.stringify({ ...state, expiresAt: Date.now() + ttlMs }),
    0o600,
    0o700,
  );
}

/** Load pending state; expired or missing state returns null (and is cleaned up). */
export async function loadPendingAuth(pluginId: string, memberId?: string): Promise<PendingAuthState | null> {
  try {
    const raw = await fs.readFile(pendingPath(pluginId, memberId), 'utf-8');
    const state = JSON.parse(raw) as PendingAuthState;
    if (typeof state.expiresAt !== 'number' || Date.now() > state.expiresAt) {
      await deletePendingAuth(pluginId, memberId);
      return null;
    }
    return state;
  } catch {
    return null;
  }
}

export async function deletePendingAuth(pluginId: string, memberId?: string): Promise<void> {
  await fs.unlink(pendingPath(pluginId, memberId)).catch(() => {});
}

/* ─── HMAC-signed state parameter ────────────── */

// The shared OAuth callback URL carries the pluginId in an HMAC-signed
// `state` parameter (same signing pattern as signSession/verifySession in
// auth.ts). Reuses the session cookieSecret when auth is enabled; on
// password-less installs (cookieSecret null) a dedicated secret is generated
// once and persisted beside the tokens.
const STATE_SECRET_FILE = path.join(TOKENS_DIR, '.state-secret');

// Memoized so concurrent first-time callers collapse onto one generation.
// Without it this is a read-miss → generate → write race: two simultaneous
// auth starts each sign with their own secret while the file keeps only one,
// and the loser's flow fails timingSafeEqual at the callback.
let fileSecretPromise: Promise<string> | null = null;

async function getStateSigningSecret(): Promise<string> {
  const authState = await readAuthState();
  if (authState.cookieSecret) return authState.cookieSecret;

  if (!fileSecretPromise) {
    fileSecretPromise = readOrCreateFileSecret().catch((err) => {
      fileSecretPromise = null; // don't cache a failed generation
      throw err;
    });
  }
  return fileSecretPromise;
}

const STATE_SECRET_BYTES = 32;
/** A complete secret is exactly `STATE_SECRET_BYTES` of lowercase hex. */
const STATE_SECRET_RE = new RegExp(`^[0-9a-f]{${STATE_SECRET_BYTES * 2}}$`);

async function readOrCreateFileSecret(): Promise<string> {
  const filePath = path.join(process.cwd(), STATE_SECRET_FILE);
  try {
    const existing = (await fs.readFile(filePath, 'utf-8')).trim();
    // A truncated secret is worse than a missing one: it reads back fine, so
    // every callback then fails timingSafeEqual with nothing to indicate why.
    // Anything that is not a whole secret is treated as absent and regenerated,
    // which costs at most the auth flows already in flight.
    if (STATE_SECRET_RE.test(existing)) return existing;
  } catch {
    // fall through to generation
  }
  const secret = crypto.randomBytes(STATE_SECRET_BYTES).toString('hex');
  // Durable write: the old plain writeFile truncated in place, so losing power
  // mid-write left exactly the partial secret described above.
  await durableWriteFile(filePath, secret, 0o600, 0o700);
  return secret;
}

/** @internal exported for tests */
export async function signAuthFlowState(pluginId: string, memberId?: string): Promise<string> {
  return signPayload(
    { p: pluginId, ...(memberId === undefined ? {} : { m: memberId }), n: crypto.randomBytes(8).toString('hex'), iat: Date.now() },
    await getStateSigningSecret(),
  );
}

/** @internal exported for tests. Whose sign-in the state names, or null on any mismatch. */
export async function verifyAuthFlowState(state: string): Promise<{ pluginId: string; memberId?: string } | null> {
  const payload = verifySignedPayload(state, await getStateSigningSecret()) as { p?: unknown; m?: unknown; iat?: unknown } | null;
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.p !== 'string' || typeof payload.iat !== 'number') return null;
  if (Date.now() - payload.iat > PENDING_TTL_MS) return null;
  if (payload.m !== undefined && typeof payload.m !== 'string') return null;
  return { pluginId: payload.p, ...(payload.m === undefined ? {} : { memberId: payload.m }) };
}

/* ─── OAuth2 helpers ─────────────────────────── */

/** The single callback URL to register with providers, derived per-request
 *  from the origin the browser is actually using (`requestOrigin`), since the
 *  redirect must match it. */
export function getPluginAuthRedirectUri(request: Request): string {
  return `${requestOrigin(request)}/api/plugins/auth/callback`;
}

/** A connection was started before the keys it signs in with were saved. */
export class PluginKeysMissingError extends Error {
  constructor() {
    super('Add the connection credentials in the module settings first.');
    this.name = 'PluginKeysMissingError';
  }
}

async function getOAuthClientCredentials(
  pluginId: string,
  auth: OAuth2Auth,
): Promise<{ clientId: string; clientSecret: string | null }> {
  const clientId = auth.secrets.clientId ? await getPluginSecret(pluginId, auth.secrets.clientId) : null;
  if (!clientId) throw new PluginKeysMissingError();
  const clientSecret = auth.secrets.clientSecret
    ? await getPluginSecret(pluginId, auth.secrets.clientSecret)
    : null;
  return { clientId, clientSecret };
}

/** Look a dot path up in a parsed token response. */
function lookupPath(data: Record<string, unknown>, dotPath: string): unknown {
  return dotPath.split('.').reduce<unknown>(
    (acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined),
    data,
  );
}

/** Map a (possibly non-standard) token response onto PluginTokens. */
function parseTokenResponse(
  auth: OAuth2Auth,
  data: Record<string, unknown>,
  previous?: PluginTokens | null,
): PluginTokens {
  const tf = auth.tokenResponseTransform;
  const accessToken = lookupPath(data, tf?.accessTokenPath ?? 'access_token');
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new Error('The service did not return an access token.');
  }
  const refreshToken = lookupPath(data, tf?.refreshTokenPath ?? 'refresh_token');
  const expiresIn = lookupPath(data, tf?.expiresInPath ?? 'expires_in');
  const expiresMs = typeof expiresIn === 'number'
    ? (tf?.expiresInUnit === 'milliseconds' ? expiresIn : expiresIn * 1000)
    : 3600_000;
  return {
    access_token: accessToken,
    // Preserve the prior refresh token when the provider omits it on refresh
    // (same pattern as google-auth.ts).
    refresh_token: typeof refreshToken === 'string' && refreshToken
      ? refreshToken
      : previous?.refresh_token,
    token_type: typeof data.token_type === 'string' && data.token_type ? data.token_type : 'Bearer',
    expiry_date: Date.now() + expiresMs,
    scope: typeof data.scope === 'string' ? data.scope : previous?.scope,
  };
}

/** Apply the clientAuthentication setting to a token request. */
function applyClientAuth(
  auth: OAuth2Auth,
  clientId: string,
  clientSecret: string | null,
  params: Record<string, string>,
  headers: Record<string, string>,
): void {
  const mode = auth.clientAuthentication ?? 'body';
  if (mode === 'header') {
    headers.Authorization = 'Basic ' + Buffer.from(`${clientId}:${clientSecret ?? ''}`).toString('base64');
  } else {
    params.client_id = clientId;
    if (mode === 'body' && clientSecret) params.client_secret = clientSecret;
  }
}

/**
 * Post to the plugin's sign-in service. A plugin's maker chose the address
 * and gets to read one value out of the answer, so the request is held to
 * the rule the plugin's own requests are: public addresses only, or the home
 * network too for a plugin that says it talks to something there. A redirect
 * is not followed; it would carry the household's keys to a second address.
 */
async function postToService(
  pluginId: string,
  url: string,
  params: Record<string, string>,
  headers: Record<string, string>,
  format: 'form' | 'json' = 'form',
) {
  const manifest = await getPluginManifest(pluginId);
  const rule: AddressRule = manifest?.permissions?.includes('localNetwork') ? 'home-network' : 'public';
  // A written-out address never reaches the connection's own check.
  const { hostname } = new URL(url);
  if (isBlockedAddress(hostname, rule)) throw addressBlockedError(hostname);
  return postTokenRequest(url, params, headers, format, undefined, { fetchImpl: addressCheckedFetch(rule), redirect: 'manual' });
}

/* ─── Authorization Code flow ────────────────── */

export async function startAuthorizationCodeFlow(
  pluginId: string,
  auth: OAuth2Auth,
  request: Request,
  memberId?: string,
): Promise<{ authUrl: string; redirectUri: string }> {
  if (!auth.authorizationUrl) throw new Error('Plugin auth config is missing authorizationUrl');
  const { clientId } = await getOAuthClientCredentials(pluginId, auth);
  const redirectUri = getPluginAuthRedirectUri(request);
  const state = await signAuthFlowState(pluginId, memberId);

  const usePkce = auth.pkce !== false;
  let codeVerifier: string | undefined;
  const url = new URL(auth.authorizationUrl);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', auth.scopes.join(auth.scopeSeparator ?? ' '));
  url.searchParams.set('state', state);
  if (usePkce) {
    const verifier = crypto.randomBytes(32).toString('base64url');
    codeVerifier = verifier;
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  for (const [key, value] of Object.entries(auth.extraAuthParams ?? {})) {
    url.searchParams.set(key, value);
  }

  await savePendingAuth(pluginId, { kind: 'authorization_code', codeVerifier, redirectUri }, PENDING_TTL_MS, memberId);
  return { authUrl: url.toString(), redirectUri };
}

/**
 * Shared-callback handler: validates the signed state, exchanges the code,
 * and persists tokens. Returns the pluginId the flow belongs to.
 */
export async function handleAuthorizationCodeCallback(code: string, state: string): Promise<string> {
  const flow = await verifyAuthFlowState(state);
  if (!flow) throw new Error('This sign-in link is invalid or has expired. Start again from the editor.');
  const { pluginId, memberId } = flow;

  const manifest = await getPluginManifest(pluginId);
  // A sign-in begun before the hub's modules file turned the plugin off ends here, before any code is traded.
  if (manifest && !isPluginOffered(manifest.moduleType)) throw notOfferedError(pluginId);
  const auth = manifest?.auth;
  if (!auth || auth.type !== 'oauth2' || auth.flow !== 'authorization_code') {
    throw new Error('This plugin does not use a browser sign-in flow.');
  }

  const pending = await loadPendingAuth(pluginId, memberId);
  if (!pending || pending.kind !== 'authorization_code') {
    throw new Error('This sign-in attempt has expired. Start again from the editor.');
  }

  const { clientId, clientSecret } = await getOAuthClientCredentials(pluginId, auth);
  const params: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    ...(pending.codeVerifier ? { code_verifier: pending.codeVerifier } : {}),
    ...auth.extraTokenParams,
  };
  const headers: Record<string, string> = {};
  applyClientAuth(auth, clientId, clientSecret, params, headers);

  const result = await postToService(pluginId, auth.tokenUrl, params, headers);
  if (!result.ok) {
    const detail = typeof result.data.error_description === 'string'
      ? result.data.error_description
      : typeof result.data.error === 'string' ? result.data.error : `HTTP ${result.status}`;
    throw new Error(`The sign-in could not be completed: ${detail}`);
  }
  await savePluginTokens(pluginId, parseTokenResponse(auth, result.data), memberId);
  await deletePendingAuth(pluginId, memberId);
  return pluginId;
}

/* ─── Device Code flow ───────────────────────── */

export interface DeviceFlowStart {
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export async function startDeviceFlow(pluginId: string, auth: OAuth2Auth, memberId?: string): Promise<DeviceFlowStart> {
  if (!auth.authorizationUrl) throw new Error('Plugin auth config is missing authorizationUrl');
  const { clientId } = await getOAuthClientCredentials(pluginId, auth);

  const result = await postToService(pluginId, auth.authorizationUrl, {
    client_id: clientId,
    scope: auth.scopes.join(auth.scopeSeparator ?? ' '),
    ...auth.extraAuthParams,
  }, {});
  const start = parseDeviceCodeStart(result.ok, result.status, result.data);
  if (!start.ok || !start.grant.verificationUrl) {
    const detail = start.ok ? 'HTTP 200' : start.detail ?? `HTTP ${start.status}`;
    throw new Error(`Could not start the sign-in: ${detail}`);
  }
  const { deviceCode, userCode, verificationUrl } = start.grant;
  const expiresIn = start.grant.expiresIn ?? 600;
  const interval = start.grant.interval ?? 5;

  // Honor the provider's own code lifetime rather than a fixed 10-min window;
  // device codes commonly live 15-30 min, and a short host TTL would expire
  // the pending state (and the user's session) before the real code does.
  await savePendingAuth(pluginId, {
    kind: 'device_code',
    deviceCode,
    intervalMs: interval * 1000,
    nextPollAt: Date.now() + interval * 1000,
  }, expiresIn * 1000, memberId);
  return { userCode, verificationUrl, expiresIn, interval };
}

// Per-sign-in serialization of the device-poll read-modify-write. Two proxy
// callers polling at once would otherwise both clear the nextPollAt gate and
// both POST the token endpoint, tripping the provider's slow_down. This holds
// only within one process; a cross-worker race is self-correcting because
// the provider itself enforces the interval.
const pollInFlight = new Map<string, Promise<DeviceFlowPoll>>();

export type DeviceFlowPoll =
  /** `slowDown` when the provider asked for polls spaced further apart. */
  | { status: 'pending'; slowDown?: true }
  | { status: 'connected' }
  /** `code` names the refusal the editor phrases (`refusals.pluginAuth.*`); `error` is English for the log. */
  | { status: 'expired' | 'denied'; error: string; code?: 'pluginAuth.expired' | 'pluginAuth.notApproved' };

export function pollDeviceFlow(pluginId: string, auth: OAuth2Auth, memberId?: string): Promise<DeviceFlowPoll> {
  const key = pluginAccountKey(pluginId, memberId);
  const existing = pollInFlight.get(key);
  if (existing) return existing;
  const promise = pollDeviceFlowInner(pluginId, auth, memberId).finally(() => pollInFlight.delete(key));
  pollInFlight.set(key, promise);
  return promise;
}

async function pollDeviceFlowInner(pluginId: string, auth: OAuth2Auth, memberId?: string): Promise<DeviceFlowPoll> {
  const pending = await loadPendingAuth(pluginId, memberId);
  if (!pending || pending.kind !== 'device_code') {
    // The pending file may already be consumed by a concurrent poll that
    // succeeded: report connected if tokens exist.
    const tokens = await loadPluginTokens(pluginId, memberId);
    if (tokens) return { status: 'connected' };
    return { status: 'expired', error: 'The code expired. Start the sign-in again.', code: 'pluginAuth.expired' };
  }

  // Server-side enforcement of the provider's minimum poll interval: answer
  // "pending" from state without hitting the provider when polled too soon.
  if (Date.now() < pending.nextPollAt) return { status: 'pending' };

  const { clientId, clientSecret } = await getOAuthClientCredentials(pluginId, auth);
  const params: Record<string, string> = {
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: pending.deviceCode,
    ...auth.extraTokenParams,
  };
  const headers: Record<string, string> = {};
  applyClientAuth(auth, clientId, clientSecret, params, headers);

  let answer: DeviceTokenAnswer;
  try {
    const result = await postToService(pluginId, auth.tokenUrl, params, headers);
    answer = classifyDeviceTokenAnswer(result.status, result.data);
  } catch (err) {
    // The provider did not answer at all. The code on screen is still good
    // for its whole lifetime, so keep waiting rather than end a sign-in the
    // family may be halfway through.
    log.warn(`Device poll for plugin ${pluginId} got no answer:`, err instanceof Error ? err.message : err);
    answer = { kind: 'transient' };
  }

  switch (answer.kind) {
    case 'granted':
      await savePluginTokens(pluginId, parseTokenResponse(auth, answer.tokens), memberId);
      await deletePendingAuth(pluginId, memberId);
      return { status: 'connected' };
    case 'pending':
    case 'slowDown':
    case 'transient': {
      const intervalMs = answer.kind === 'slowDown' ? pending.intervalMs + SLOW_DOWN_STEP_MS : pending.intervalMs;
      // Preserve the provider's original code lifetime rather than resetting
      // the TTL to a fresh full window on every poll.
      await savePendingAuth(pluginId, {
        kind: 'device_code',
        deviceCode: pending.deviceCode,
        intervalMs,
        nextPollAt: Date.now() + intervalMs,
      }, Math.max(pending.expiresAt - Date.now(), 0), memberId);
      return answer.kind === 'slowDown' ? { status: 'pending', slowDown: true } : { status: 'pending' };
    }
    case 'expired':
      await deletePendingAuth(pluginId, memberId);
      return { status: 'expired', error: 'The code expired. Start the sign-in again.', code: 'pluginAuth.expired' };
    case 'denied':
      await deletePendingAuth(pluginId, memberId);
      if (!answer.declined) log.error(`Device sign-in for plugin ${pluginId} ended at the provider:`, answer.detail);
      return {
        status: 'denied',
        error: answer.declined || !answer.detail ? 'The sign-in was not approved.' : answer.detail,
        ...(answer.declined || !answer.detail ? { code: 'pluginAuth.notApproved' as const } : {}),
      };
  }
}

/* ─── Client Credentials flow ────────────────── */

export async function runClientCredentialsFlow(pluginId: string, auth: OAuth2Auth): Promise<void> {
  await savePluginTokens(pluginId, await mintClientCredentials(pluginId, auth));
}

/** One client_credentials token request; the caller decides whether to save. */
async function mintClientCredentials(pluginId: string, auth: OAuth2Auth): Promise<PluginTokens> {
  const { clientId, clientSecret } = await getOAuthClientCredentials(pluginId, auth);
  const params: Record<string, string> = {
    grant_type: 'client_credentials',
    scope: auth.scopes.join(auth.scopeSeparator ?? ' '),
    ...auth.extraTokenParams,
  };
  const headers: Record<string, string> = {};
  applyClientAuth(auth, clientId, clientSecret, params, headers);

  const result = await postToService(pluginId, auth.tokenUrl, params, headers);
  if (!result.ok) throw tokenEndpointFailure(result, 'Could not connect');
  return parseTokenResponse(auth, result.data);
}

/* ─── Password flow ──────────────────────────── */

/**
 * The token endpoint turned a username and password down. Beyond the OAuth
 * refusals, a plain 400, 401 or 403 counts: login endpoints that are not
 * OAuth answer a wrong password that way, and trying the same password
 * again on every poll is how an account gets locked.
 */
function isRefusedLogin(result: { status: number; data: Record<string, unknown> }): boolean {
  return isRefusedGrant(result.data) || result.status === 400 || result.status === 401 || result.status === 403;
}

/** Whether a password sign-in is renewed by logging in again and never by a refresh token. */
function renewsByLogin(auth: OAuth2Auth): boolean {
  return auth.flow === 'password' && auth.tokenRequestFormat === 'json';
}

export async function runPasswordFlow(pluginId: string, auth: OAuth2Auth): Promise<void> {
  await savePluginTokens(pluginId, await mintPasswordGrant(pluginId, auth));
}

/** One sign-in with the saved username and password; the caller decides whether to save. */
async function mintPasswordGrant(pluginId: string, auth: OAuth2Auth): Promise<PluginTokens> {
  const username = auth.secrets.username ? await getPluginSecret(pluginId, auth.secrets.username) : null;
  const password = auth.secrets.password ? await getPluginSecret(pluginId, auth.secrets.password) : null;
  if (!username || !password) throw new PluginKeysMissingError();

  const json = auth.tokenRequestFormat === 'json';
  const scope = auth.scopes.join(auth.scopeSeparator ?? ' ');
  const params: Record<string, string> = {
    ...(json ? {} : { grant_type: 'password' }),
    [auth.passwordFields?.username ?? 'username']: username,
    [auth.passwordFields?.password ?? 'password']: password,
    ...(!json && scope ? { scope } : {}),
    ...auth.extraTokenParams,
  };
  const headers: Record<string, string> = {};
  // A client id is optional here: many password sign-ins have no app to name.
  const clientId = auth.secrets.clientId ? await getPluginSecret(pluginId, auth.secrets.clientId) : null;
  if (clientId) {
    const clientSecret = auth.secrets.clientSecret ? await getPluginSecret(pluginId, auth.secrets.clientSecret) : null;
    applyClientAuth(auth, clientId, clientSecret, params, headers);
  }

  const result = await postToService(pluginId, auth.tokenUrl, params, headers, json ? 'json' : 'form');
  if (!result.ok) {
    const failure = tokenEndpointFailure(result, 'Could not sign in');
    throw isRefusedLogin(result) ? new TokenRenewalRefusedError(failure.message) : failure;
  }
  const tokens = parseTokenResponse(auth, result.data);
  // A JSON login renews by logging in again; a refresh token it happens to
  // answer with has its own endpoint the hub does not know.
  return renewsByLogin(auth) ? { ...tokens, refresh_token: undefined } : tokens;
}

/**
 * Renew a password sign-in: with its refresh token when it has one, and by
 * logging in again otherwise or when the refresh token is turned down. A
 * login the service turns down forgets the sign-in, so the next poll does
 * not send the same wrong password again; the household presses Connect
 * once the saved keys are right.
 */
async function renewPasswordGrant(pluginId: string, auth: OAuth2Auth, tokens: PluginTokens): Promise<PluginTokens> {
  if (tokens.refresh_token) {
    try {
      return await refreshWithToken(pluginId, auth, tokens);
    } catch (err) {
      if (!(err instanceof TokenRenewalRefusedError)) throw err;
    }
  }
  try {
    return await mintPasswordGrant(pluginId, auth);
  } catch (err) {
    if (err instanceof PluginKeysMissingError) {
      throw new TokenRenewalRefusedError(err.message);
    }
    if (err instanceof TokenRenewalRefusedError) await deletePluginTokens(pluginId);
    throw err;
  }
}

/**
 * A token endpoint's refusal as the error to throw: one no retry will fix
 * when the provider turned the grant or the app down, a plain one (an
 * outage) otherwise. The start routes show the message either way.
 */
function tokenEndpointFailure(
  result: { status: number; data: Record<string, unknown> },
  what: string,
): Error {
  const detail = typeof result.data.error_description === 'string'
    ? result.data.error_description
    : typeof result.data.error === 'string' ? result.data.error : `HTTP ${result.status}`;
  const message = `${what}: ${detail}`;
  return isRefusedGrant(result.data) ? new TokenRenewalRefusedError(message) : new Error(message);
}

/* ─── Token injection (provider → proxy seam) ── */

function isGarminHost(pattern: string): boolean {
  return pattern === 'garmin.com' || pattern.endsWith('.garmin.com');
}

/**
 * Where and how the proxy should attach a plugin's access token, returned as
 * plain data so the proxy stays provider-agnostic (it never learns Garmin's
 * hosts or an OAuth2 placement rule; it just applies this spec).
 *
 * Garmin: Bearer header, only on the plugin's garmin.com hosts (the token is
 * account-scoped, so it must never leak to an unrelated allowed domain).
 * OAuth2: caller-declared placement, restricted to the manifest's required
 * `tokenTargetDomains` so the bearer never fans out to an unrelated allowed
 * host (e.g. a CDN).
 */
export function tokenInjectionSpec(auth: PluginAuth, allowedDomains: string[]): TokenInjectionSpec {
  if (auth.type === 'garmin') {
    return { targetDomains: allowedDomains.filter(isGarminHost), placement: 'header' };
  }
  return {
    targetDomains: auth.tokenTargetDomains,
    placement: auth.tokenPlacement,
    paramName: auth.tokenParamName,
    headerName: auth.tokenHeaderName,
    prefix: auth.tokenPrefix,
  };
}

/* ─── Refresh + access-token resolution ──────── */

/**
 * The renewed grant, by adapter. Throws `TokenRenewalRefusedError` when no
 * retry will help (`resolveAccessToken` then answers null, and the proxy
 * asks the household to reconnect); any other throw is an outage the proxy
 * passes through as such.
 */
async function renewPluginTokens(pluginId: string, auth: PluginAuth, tokens: PluginTokens): Promise<PluginTokens> {
  if (auth.type === 'garmin') {
    if (!tokens.garmin_oauth1) {
      throw new TokenRenewalRefusedError('No Garmin sign-in credential stored. Reconnect the account.');
    }
    // The exchange refuses (TokenRenewalRefusedError) when Garmin turns the
    // credential away, and throws plainly when Garmin is down or unreachable.
    return refreshGarminTokens(tokens);
  }
  if (auth.flow === 'password') return renewPasswordGrant(pluginId, auth, tokens);
  if (!tokens.refresh_token) {
    // Only client_credentials grants reach here without a refresh token
    // (see `renewable` below): there are none in that flow, so mint anew.
    return mintClientCredentials(pluginId, auth);
  }
  return refreshWithToken(pluginId, auth, tokens);
}

/** One refresh_token round trip. */
async function refreshWithToken(pluginId: string, auth: OAuth2Auth, tokens: PluginTokens): Promise<PluginTokens> {
  let clientId: string | null = null;
  let clientSecret: string | null = null;
  // A password sign-in may have no app to name; every other flow has one.
  if (auth.flow !== 'password' || auth.secrets.clientId) {
    try {
      ({ clientId, clientSecret } = await getOAuthClientCredentials(pluginId, auth));
    } catch (err) {
      // The credentials to renew with are gone: a setup problem, not an outage.
      throw new TokenRenewalRefusedError(err instanceof Error ? err.message : String(err));
    }
  }
  const params: Record<string, string> = {
    // A provider that wants a fixed extra field on its token URL wants it on
    // a refresh too. Spread first: a refresh is always a refresh.
    ...auth.extraTokenParams,
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token!,
  };
  const headers: Record<string, string> = {};
  if (clientId) applyClientAuth(auth, clientId, clientSecret, params, headers);

  const result = await postToService(pluginId, auth.tokenUrl, params, headers);
  if (!result.ok) throw tokenEndpointFailure(result, 'Token refresh failed');
  return parseTokenResponse(auth, result.data, tokens);
}

/**
 * The proxy's entry point: a currently valid access token, renewed through
 * the same rule as the host's own grants (`resolveAccessToken`: single
 * flight per sign-in, a save that commits only while the grant it started
 * from is still on disk, an outage told apart from a refused grant). Null
 * when there is no usable grant; throws `TokenRenewalUnavailableError` when
 * a renewal could not happen right now and the current token has expired.
 * `force` renews even a fresh token, for the single retry after an upstream
 * 401.
 */
export async function getValidAccessToken(
  pluginId: string,
  opts?: { force?: boolean; memberId?: string },
): Promise<string | null> {
  const manifest = await getPluginManifest(pluginId);
  const auth = manifest?.auth;
  if (!auth) return null;

  const memberId = opts?.memberId;
  return resolveAccessToken<PluginTokens>({
    key: `plugin:${pluginAccountKey(pluginId, memberId)}`,
    log,
    load: () => loadPluginTokens(pluginId, memberId),
    save: (tokens) => writeTokens(pluginId, tokens, memberId),
    generation: () => tokenGeneration(pluginId, memberId),
    // Garmin re-mints from its stored credential, and client_credentials and
    // password sign in anew from the saved keys; every other grant needs a
    // refresh token to renew.
    renewable: (tokens) => auth.type === 'garmin' || auth.flow === 'client_credentials'
      || auth.flow === 'password' || Boolean(tokens.refresh_token),
    renew: (tokens) => renewPluginTokens(pluginId, auth, tokens),
    onRenewed: () => audit({ action: 'plugin_token_refresh', pluginId }),
    force: opts?.force,
  });
}

/* ─── Disconnect ─────────────────────────────── */

/** Best-effort revocation at the provider, then clear all local state. */
export async function disconnectPluginAuth(pluginId: string, memberId?: string): Promise<void> {
  const manifest = await getPluginManifest(pluginId);
  const auth = manifest?.auth;
  try {
    if (auth?.type === 'oauth2' && auth.revokeUrl) {
      const tokens = await loadPluginTokens(pluginId, memberId);
      const tokenValue = auth.revokeTokenType === 'refresh_token'
        ? tokens?.refresh_token
        : tokens?.access_token;
      if (tokens && tokenValue) {
        const { clientId, clientSecret } = await getOAuthClientCredentials(pluginId, auth);
        const params: Record<string, string> = { token: tokenValue };
        const headers: Record<string, string> = {};
        applyClientAuth(auth, clientId, clientSecret, params, headers);
        await postToService(pluginId, auth.revokeUrl, params, headers);
      }
    }
  } catch (err) {
    log.warn(`Token revocation failed for plugin ${pluginId} (continuing with local cleanup):`,
      err instanceof Error ? err.message : err);
  }
  await deletePluginTokens(pluginId, memberId);
  await deletePendingAuth(pluginId, memberId);
}

/* ─── Status ─────────────────────────────────── */

export async function getPluginAuthStatus(pluginId: string, memberId?: string): Promise<PluginAuthStatus> {
  const tokens = await loadPluginTokens(pluginId, memberId);
  if (tokens) {
    return { connected: true, expiresAt: tokens.expiry_date };
  }
  return { connected: false };
}

/** Everyone in the family, in family order, with whether each has signed in to this plugin. */
export async function getPluginAccountMembers(pluginId: string): Promise<PluginAccountMember[]> {
  const { members } = await readFamilyData();
  return Promise.all(members.map(async ({ id, name, color, emoji }) => ({
    id, name, color, ...(emoji ? { emoji } : {}), ...(await getPluginAuthStatus(pluginId, id)),
  })));
}

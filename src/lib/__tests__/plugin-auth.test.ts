import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

let tmpDir: string;
let origCwd: () => string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-plugin-auth-'));
  origCwd = process.cwd;
  process.cwd = () => tmpDir;
  vi.resetModules();
});

afterEach(async () => {
  process.cwd = origCwd;
  vi.unstubAllGlobals();
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

/** Seed a plugin manifest on disk so getPluginManifest/getPluginSecret resolve. */
async function seedManifest(pluginId: string, manifest: Record<string, unknown>) {
  const dir = path.join(tmpDir, 'data', 'plugins', pluginId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'manifest.json'),
    JSON.stringify({ id: pluginId, name: pluginId, version: '1.0.0', moduleType: 'w', category: 'c', ...manifest }),
  );
}

/** Write out-of-tree plugin secrets directly (bypasses manifest validation). */
async function seedSecret(pluginId: string, keyOrObj: string | Record<string, string>, value?: string) {
  const dir = path.join(tmpDir, 'data', 'plugin-secrets');
  await fs.mkdir(dir, { recursive: true });
  const obj = typeof keyOrObj === 'string' ? { [keyOrObj]: value as string } : keyOrObj;
  await fs.writeFile(path.join(dir, `${pluginId}.json`), JSON.stringify(obj));
}

function jsonResponse(body: unknown, init?: { status?: number; setCookie?: string[]; retryAfter?: string }): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const c of init?.setCookie ?? []) headers.append('set-cookie', c);
  if (init?.retryAfter !== undefined) headers.set('retry-after', init.retryAfter);
  return new Response(JSON.stringify(body), { status: init?.status ?? 200, headers });
}

/** A transient answer that asks for no wait, so fetchWithTimeout's retries pass at once. */
function outage(status: number, body: unknown): Response {
  return jsonResponse(body, { status, retryAfter: '0' });
}

const OAUTH_MANIFEST = {
  secrets: [{ key: 'client_id', label: 'Client ID', required: true }],
  allowedDomains: ['api.example.com'],
  auth: {
    type: 'oauth2',
    flow: 'authorization_code',
    authorizationUrl: 'https://auth.example.com/authorize',
    tokenUrl: 'https://auth.example.com/token',
    scopes: ['read'],
    tokenPlacement: 'header',
    tokenTargetDomains: ['api.example.com'],
    secrets: { clientId: 'client_id' },
  },
};

const DEVICE_MANIFEST = {
  secrets: [{ key: 'client_id', label: 'Client ID', required: true }],
  allowedDomains: ['api.example.com'],
  auth: {
    type: 'oauth2',
    flow: 'device_code',
    authorizationUrl: 'https://auth.example.com/device',
    tokenUrl: 'https://auth.example.com/token',
    scopes: ['read'],
    tokenPlacement: 'header',
    tokenTargetDomains: ['api.example.com'],
    secrets: { clientId: 'client_id' },
  },
};

const CLIENT_CREDS_MANIFEST = {
  secrets: [
    { key: 'client_id', label: 'Client ID', required: true },
    { key: 'client_secret', label: 'Client Secret', required: true },
  ],
  allowedDomains: ['api.example.com'],
  auth: {
    type: 'oauth2',
    flow: 'client_credentials',
    tokenUrl: 'https://auth.example.com/token',
    scopes: ['read'],
    tokenPlacement: 'header',
    tokenTargetDomains: ['api.example.com'],
    clientAuthentication: 'header',
    secrets: { clientId: 'client_id', clientSecret: 'client_secret' },
  },
};

describe('plugin-auth token storage', () => {
  it('saves, loads, and deletes tokens round-trip', async () => {
    const { savePluginTokens, loadPluginTokens, disconnectPluginAuth } = await import('../plugin-auth');
    const tokens = { access_token: 'a', refresh_token: 'r', token_type: 'Bearer', expiry_date: Date.now() + 100000 };
    await savePluginTokens('p1', tokens);
    expect(await loadPluginTokens('p1')).toMatchObject({ access_token: 'a', refresh_token: 'r' });
    await disconnectPluginAuth('p1');
    expect(await loadPluginTokens('p1')).toBeNull();
  });

  it('writes token files with 0600 permissions', async () => {
    const { savePluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'a', token_type: 'Bearer', expiry_date: Date.now() + 1000 });
    const stat = await fs.stat(path.join(tmpDir, 'data', 'plugin-tokens', 'p1.json'));
    expect(stat.mode & 0o777).toBe(0o600);
  });
});

describe('plugin-auth redirect URI derivation', () => {
  it('uses the Host header over the bind-address host in request.url', async () => {
    const { getPluginAuthRedirectUri } = await import('../plugin-auth');
    const request = new Request('http://0.0.0.0:3000/api/plugins/auth/strava/start', {
      headers: { host: '192.168.86.175:3000' },
    });
    expect(getPluginAuthRedirectUri(request)).toBe(
      'http://192.168.86.175:3000/api/plugins/auth/callback',
    );
  });

  it('prefers x-forwarded-host and x-forwarded-proto behind a trusted reverse proxy', async () => {
    const { getPluginAuthRedirectUri } = await import('../plugin-auth');
    const { VIA_TRUSTED_PROXY_HEADER } = await import('../client-ip');
    const request = new Request('http://0.0.0.0:3000/api/plugins/auth/strava/start', {
      headers: {
        host: '192.168.86.175:3000',
        'x-forwarded-host': 'screens.example.com',
        'x-forwarded-proto': 'https',
        [VIA_TRUSTED_PROXY_HEADER]: '1',
      },
    });
    expect(getPluginAuthRedirectUri(request)).toBe(
      'https://screens.example.com/api/plugins/auth/callback',
    );
  });

  it('ignores forwarded headers that did not come through a trusted proxy', async () => {
    const { getPluginAuthRedirectUri } = await import('../plugin-auth');
    const request = new Request('http://0.0.0.0:3000/api/plugins/auth/strava/start', {
      headers: {
        host: '192.168.86.175:3000',
        'x-forwarded-host': 'attacker.example',
        'x-forwarded-proto': 'https',
      },
    });
    expect(getPluginAuthRedirectUri(request)).toBe(
      'http://192.168.86.175:3000/api/plugins/auth/callback',
    );
  });

  it('falls back to the request URL host when no Host header is present', async () => {
    const { getPluginAuthRedirectUri } = await import('../plugin-auth');
    const request = new Request('http://localhost:3000/api/plugins/auth/strava/start');
    request.headers.delete('host');
    expect(getPluginAuthRedirectUri(request)).toBe(
      'http://localhost:3000/api/plugins/auth/callback',
    );
  });
});

describe('plugin-auth state signing', () => {
  it('signs and verifies a state parameter round-trip', async () => {
    const { signAuthFlowState, verifyAuthFlowState } = await import('../plugin-auth');
    const state = await signAuthFlowState('spotify');
    expect(await verifyAuthFlowState(state)).toEqual({ pluginId: 'spotify' });
  });

  it('rejects a tampered state', async () => {
    const { signAuthFlowState, verifyAuthFlowState } = await import('../plugin-auth');
    const state = await signAuthFlowState('spotify');
    const tampered = state.slice(0, -2) + (state.endsWith('AA') ? 'BB' : 'AA');
    expect(await verifyAuthFlowState(tampered)).toBeNull();
  });

  it('rejects a malformed state', async () => {
    const { verifyAuthFlowState } = await import('../plugin-auth');
    expect(await verifyAuthFlowState('not-a-real-state')).toBeNull();
  });

  it('regenerates a truncated secret instead of signing with it forever', async () => {
    // A power cut during the old plain writeFile left a partial secret. It read
    // back as a non-empty string, so every callback failed timingSafeEqual with
    // nothing on disk to indicate why. A secret that is not a whole one is now
    // treated as absent.
    const secretPath = path.join(tmpDir, 'data', 'plugin-tokens', '.state-secret');
    await fs.mkdir(path.dirname(secretPath), { recursive: true, mode: 0o700 });
    await fs.writeFile(secretPath, 'deadbeef', 'utf-8'); // 8 chars, not 64

    const { signAuthFlowState, verifyAuthFlowState } = await import('../plugin-auth');
    const state = await signAuthFlowState('spotify');
    expect(await verifyAuthFlowState(state)).toEqual({ pluginId: 'spotify' });

    const written = (await fs.readFile(secretPath, 'utf-8')).trim();
    expect(written).toMatch(/^[0-9a-f]{64}$/);
    expect(written).not.toBe('deadbeef');
  });

  it('keeps a well-formed secret across restarts', async () => {
    const secretPath = path.join(tmpDir, 'data', 'plugin-tokens', '.state-secret');
    const existing = 'a'.repeat(64);
    await fs.mkdir(path.dirname(secretPath), { recursive: true, mode: 0o700 });
    await fs.writeFile(secretPath, existing, 'utf-8');

    const { signAuthFlowState } = await import('../plugin-auth');
    await signAuthFlowState('spotify');

    expect((await fs.readFile(secretPath, 'utf-8')).trim()).toBe(existing);
  });

  it('concurrent first-time signs share one persisted secret', async () => {
    const { signAuthFlowState } = await import('../plugin-auth');
    // Both start before the .state-secret file exists. Un-serialized, each
    // read misses, each generates its own secret, and only one write
    // survives: the loser's state then fails verification at the callback.
    const [stateA, stateB] = await Promise.all([
      signAuthFlowState('spotify'),
      signAuthFlowState('garmin'),
    ]);

    // Verify through a fresh module instance so verification reads the
    // persisted file, not any in-memory memo. Both states must match what
    // actually landed on disk.
    vi.resetModules();
    const fresh = await import('../plugin-auth');
    expect(await fresh.verifyAuthFlowState(stateA)).toEqual({ pluginId: 'spotify' });
    expect(await fresh.verifyAuthFlowState(stateB)).toEqual({ pluginId: 'garmin' });
  });
});

describe('plugin-auth getValidAccessToken', () => {
  it('returns a fresh token without hitting the network', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await seedManifest('p1', OAUTH_MANIFEST);
    const { savePluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'fresh', refresh_token: 'r', token_type: 'Bearer', expiry_date: Date.now() + 3600_000 });
    expect(await getValidAccessToken('p1')).toBe('fresh');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes an expired token and preserves the refresh_token when the provider omits it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ access_token: 'renewed', expires_in: 3600 }), // no refresh_token in response
    );
    vi.stubGlobal('fetch', fetchMock);
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'stale', refresh_token: 'keep-me', token_type: 'Bearer', expiry_date: Date.now() - 1000 });

    expect(await getValidAccessToken('p1')).toBe('renewed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const stored = await loadPluginTokens('p1');
    expect(stored?.access_token).toBe('renewed');
    expect(stored?.refresh_token).toBe('keep-me'); // preserved across refresh
  });

  it('returns null and leaves nothing when there are no stored tokens', async () => {
    vi.stubGlobal('fetch', vi.fn());
    await seedManifest('p1', OAUTH_MANIFEST);
    const { getValidAccessToken } = await import('../plugin-auth');
    expect(await getValidAccessToken('p1')).toBeNull();
  });

  it('returns null and keeps the grant on disk when the provider refuses the refresh', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'invalid_grant' }, { status: 400 })));
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'stale', refresh_token: 'revoked', token_type: 'Bearer', expiry_date: Date.now() - 1000 });

    expect(await getValidAccessToken('p1')).toBeNull();
    expect((await loadPluginTokens('p1'))?.refresh_token).toBe('revoked');
  });

  it.each([
    ['the provider is down', () => outage(503, { error: 'temporarily_unavailable' })],
    ['the provider is rate limiting', () => outage(429, { error: 'rate_limited' })],
    ['the provider cannot be reached', () => { throw new TypeError('fetch failed'); }],
  ])('says the renewal is unavailable, not that the sign-in is gone, when %s', async (_, answer) => {
    vi.stubGlobal('fetch', vi.fn(async () => answer()));
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    const { TokenRenewalUnavailableError } = await import('../oauth-token-store');
    const grant = { access_token: 'expired', refresh_token: 'rt-1', token_type: 'Bearer', expiry_date: Date.now() - 1000 };
    await savePluginTokens('p1', grant);

    await expect(getValidAccessToken('p1')).rejects.toBeInstanceOf(TokenRenewalUnavailableError);
    expect(await loadPluginTokens('p1')).toEqual(grant);
  });

  it('keeps handing out the current token while it lasts when an early renewal fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'still-good', refresh_token: 'rt-1', token_type: 'Bearer', expiry_date: Date.now() + 30_000 });

    expect(await getValidAccessToken('p1')).toBe('still-good');
  });

  it('uses an access-token-only grant until it expires instead of renewing a minute early', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await seedManifest('p1', OAUTH_MANIFEST);
    const { savePluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'solo', token_type: 'Bearer', expiry_date: Date.now() + 30_000 });
    expect(await getValidAccessToken('p1')).toBe('solo');

    await savePluginTokens('p1', { access_token: 'solo', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    expect(await getValidAccessToken('p1')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('plugin-auth refresh racing a replaced grant', () => {
  /** A fetch that stays pending until the test releases it. */
  function deferredFetch(body: unknown) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = vi.fn().mockImplementation(() => gate.then(() => jsonResponse(body)));
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, release };
  }

  it('discards a refresh that finishes after a restore replaced the tokens', async () => {
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { fetchMock, release } = deferredFetch({ access_token: 'renewed-old', expires_in: 3600 });
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'stale', refresh_token: 'rt-old-account', token_type: 'Bearer', expiry_date: Date.now() - 1000 });

    const pending = getValidAccessToken('p1');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const restored = { access_token: 'at-restored', refresh_token: 'rt-restored', token_type: 'Bearer', expiry_date: Date.now() + 3600_000 };
    await savePluginTokens('p1', restored);
    release();

    expect(await pending).toBeNull();
    expect(await loadPluginTokens('p1')).toEqual(restored);
    // The restored grant serves from then on, with no second refresh.
    expect(await getValidAccessToken('p1')).toBe('at-restored');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the account disconnected when a refresh finishes after disconnect', async () => {
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { fetchMock, release } = deferredFetch({ access_token: 'renewed', expires_in: 3600 });
    const { savePluginTokens, getValidAccessToken, loadPluginTokens, disconnectPluginAuth } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'stale', refresh_token: 'rt-1', token_type: 'Bearer', expiry_date: Date.now() - 1000 });

    const pending = getValidAccessToken('p1');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await disconnectPluginAuth('p1');
    release();

    expect(await pending).toBeNull();
    expect(await loadPluginTokens('p1')).toBeNull();
  });

  it('client_credentials re-mint writes the tokens once and honours the same check', async () => {
    await seedManifest('p1', CLIENT_CREDS_MANIFEST);
    await seedSecret('p1', { client_id: 'cid', client_secret: 'sek' });
    const { fetchMock, release } = deferredFetch({ access_token: 'reminted', expires_in: 3600 });
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'old', token_type: 'Bearer', expiry_date: Date.now() - 1000 });

    const pending = getValidAccessToken('p1');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const restored = { access_token: 'at-restored', token_type: 'Bearer', expiry_date: Date.now() + 3600_000 };
    await savePluginTokens('p1', restored);
    release();

    expect(await pending).toBeNull();
    expect(await loadPluginTokens('p1')).toEqual(restored);
  });
});

describe('plugin refresh queued behind restore', () => {
  it.each(['journal', 'another-process'] as const)('does not overwrite a %s grant replacement', async (mode) => {
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    const { withDataTransaction, readTransactionFile, commitDataTransaction } = await import('../data-transaction');
    const tokensFile = 'data/plugin-tokens/p1.json';
    await savePluginTokens('p1', { access_token: 'old', refresh_token: 'old-refresh', token_type: 'Bearer', expiry_date: 0 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async () => { await gate; return jsonResponse({ access_token: 'refreshed-old', expires_in: 3600 }); });
    vi.stubGlobal('fetch', fetchMock);
    const pending = getValidAccessToken('p1');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const fresh = { access_token: 'restored', refresh_token: 'new-refresh', token_type: 'Bearer', expiry_date: Date.now() + 3_600_000 };
    await withDataTransaction(async () => {
      const before = await readTransactionFile(tokensFile);
      release();
      await new Promise<void>((resolve) => setImmediate(resolve));
      const after = JSON.stringify(fresh);
      if (mode === 'journal') await commitDataTransaction({ kind: 'backup-restore', changes: [{ path: tokensFile, before, after }] });
      else await fs.writeFile(path.join(tmpDir, tokensFile), after);
    });
    expect(await pending).toBeNull();
    expect(await loadPluginTokens('p1')).toEqual(fresh);
  });

  it('keeps a refresh that finished under a journal for some other file', async () => {
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    const { withDataTransaction, readTransactionFile, commitDataTransaction } = await import('../data-transaction');
    await savePluginTokens('p1', { access_token: 'old', refresh_token: 'old-refresh', token_type: 'Bearer', expiry_date: 0 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async () => { await gate; return jsonResponse({ access_token: 'refreshed-old', refresh_token: 'rotated', expires_in: 3600 }); });
    vi.stubGlobal('fetch', fetchMock);
    const pending = getValidAccessToken('p1');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    // A chore toggle's journal lands while the token response is in flight.
    const other = 'data/chore-completions.json';
    await withDataTransaction(async () => {
      const before = await readTransactionFile(other);
      await commitDataTransaction({ kind: 'chore-toggle', changes: [{ path: other, before, after: '{"completions":[]}' }] });
    });
    release();
    expect(await pending).toBe('refreshed-old');
    expect(await loadPluginTokens('p1')).toMatchObject({ access_token: 'refreshed-old', refresh_token: 'rotated' });
  });
});

describe('plugin-auth authorization_code callback', () => {
  it('applies tokenResponseTransform to a non-standard token response', async () => {
    await seedManifest('p1', {
      ...OAUTH_MANIFEST,
      auth: {
        ...OAUTH_MANIFEST.auth,
        tokenResponseTransform: { accessTokenPath: 'data.token', expiresInPath: 'data.ttl' },
      },
    });
    await seedSecret('p1', 'client_id', 'cid');
    const { signAuthFlowState, savePendingAuth, handleAuthorizationCodeCallback, loadPluginTokens } = await import('../plugin-auth');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ data: { token: 'nested-access', ttl: 7200 } }),
    ));
    await savePendingAuth('p1', { kind: 'authorization_code', redirectUri: 'http://localhost/api/plugins/auth/callback' });
    const state = await signAuthFlowState('p1');

    const pluginId = await handleAuthorizationCodeCallback('the-code', state);
    expect(pluginId).toBe('p1');
    const stored = await loadPluginTokens('p1');
    expect(stored?.access_token).toBe('nested-access');
    expect(stored?.expiry_date).toBeGreaterThan(Date.now() + 7000_000);
  });

  it('rejects a callback whose state fails verification', async () => {
    await seedManifest('p1', OAUTH_MANIFEST);
    const { handleAuthorizationCodeCallback } = await import('../plugin-auth');
    await expect(handleAuthorizationCodeCallback('code', 'bogus.state')).rejects.toThrow();
  });

  it('surfaces the provider error when the token exchange fails', async () => {
    await seedManifest('p1', OAUTH_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { signAuthFlowState, savePendingAuth, handleAuthorizationCodeCallback } = await import('../plugin-auth');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ error: 'invalid_grant', error_description: 'code used' }, { status: 400 }),
    ));
    await savePendingAuth('p1', { kind: 'authorization_code', redirectUri: 'http://localhost/api/plugins/auth/callback' });
    const state = await signAuthFlowState('p1');
    await expect(handleAuthorizationCodeCallback('the-code', state)).rejects.toThrow(/code used/);
  });

  it('rejects a callback with no matching pending state', async () => {
    await seedManifest('p1', OAUTH_MANIFEST);
    const { signAuthFlowState, handleAuthorizationCodeCallback } = await import('../plugin-auth');
    const state = await signAuthFlowState('p1');
    await expect(handleAuthorizationCodeCallback('the-code', state)).rejects.toThrow(/expired/i);
  });
});

describe('plugin-auth device_code flow', () => {
  it('starts the flow, honoring the provider code lifetime for the pending TTL', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      device_code: 'DC', user_code: 'WXYZ', verification_uri: 'https://ex/act', expires_in: 1800, interval: 5,
    })));
    const { startDeviceFlow, loadPendingAuth } = await import('../plugin-auth');
    const start = await startDeviceFlow('p1', DEVICE_MANIFEST.auth as never);
    expect(start).toMatchObject({ userCode: 'WXYZ', verificationUrl: 'https://ex/act', expiresIn: 1800 });
    const pending = await loadPendingAuth('p1');
    // Pending expiry follows the provider's 1800s code, not a fixed 10-min window.
    expect(pending?.expiresAt).toBeGreaterThan(Date.now() + 20 * 60 * 1000);
  });

  it('sends no sign-in to an address at home, unless the plugin says it talks to one', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({
      device_code: 'DC', user_code: 'WXYZ', verification_uri: 'https://ex/act', expires_in: 1800, interval: 5,
    }));
    vi.stubGlobal('fetch', fetchMock);
    await seedSecret('p1', 'client_id', 'cid');
    const { startDeviceFlow } = await import('../plugin-auth');
    const at = (authorizationUrl: string) => ({ ...DEVICE_MANIFEST.auth, authorizationUrl });

    await seedManifest('p1', DEVICE_MANIFEST);
    for (const url of ['http://192.168.1.1/device', 'http://localhost:3000/device', 'http://169.254.169.254/latest']) {
      await expect(startDeviceFlow('p1', at(url) as never)).rejects.toThrow();
    }
    expect(fetchMock).not.toHaveBeenCalled();

    await seedManifest('p1', { ...DEVICE_MANIFEST, permissions: ['localNetwork'] });
    await expect(startDeviceFlow('p1', at('http://169.254.169.254/latest') as never)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await startDeviceFlow('p1', at('http://192.168.1.1/device') as never)).toMatchObject({ userCode: 'WXYZ' });
    // A redirect would carry the household's keys to a second address.
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  it('answers "pending" without hitting the provider when polled before the interval', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    const { savePendingAuth, pollDeviceFlow } = await import('../plugin-auth');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() + 5000,
    });
    expect(await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never)).toEqual({ status: 'pending' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports pending on authorization_pending and backs off on slow_down', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePendingAuth, pollDeviceFlow, loadPendingAuth } = await import('../plugin-auth');
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() - 1,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'slow_down' }, { status: 400 })));
    expect(await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never)).toEqual({ status: 'pending', slowDown: true });
    const pending = await loadPendingAuth('p1');
    expect(pending?.kind === 'device_code' && pending.intervalMs).toBe(10000); // +5000
  });

  it.each([
    ['the provider is briefly down', () => outage(503, { error: 'temporarily_unavailable' })],
    ['the provider is rate limiting', () => outage(429, { error: 'rate_limited' })],
    ['the provider cannot be reached', () => { throw new TypeError('fetch failed'); }],
  ])('keeps the pending flow when %s, so finishing at the provider still connects', async (_, answer) => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePendingAuth, pollDeviceFlow, loadPendingAuth, loadPluginTokens } = await import('../plugin-auth');
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() - 1,
    });
    vi.stubGlobal('fetch', vi.fn(async () => answer()));

    expect(await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never)).toEqual({ status: 'pending' });
    const pending = await loadPendingAuth('p1');
    expect(pending?.kind).toBe('device_code');

    // The code on screen is still good: once the interval passes, the next
    // poll asks the provider again and takes the grant.
    await savePendingAuth('p1', { ...(pending as Extract<typeof pending, { kind: 'device_code' }>), nextPollAt: Date.now() - 1 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ access_token: 'AT', expires_in: 3600 })));
    expect(await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never)).toEqual({ status: 'connected' });
    expect((await loadPluginTokens('p1'))?.access_token).toBe('AT');
  });

  it('ends the flow with the provider\'s reason when the app itself is refused', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePendingAuth, pollDeviceFlow, loadPendingAuth } = await import('../plugin-auth');
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() - 1,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ error: 'invalid_client', error_description: 'No such app' }, { status: 401 }),
    ));
    expect(await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never)).toEqual({ status: 'denied', error: 'No such app' });
    expect(await loadPendingAuth('p1')).toBeNull();
  });

  it('stores tokens and clears pending on a successful poll', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePendingAuth, pollDeviceFlow, loadPluginTokens, loadPendingAuth } = await import('../plugin-auth');
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() - 1,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ access_token: 'AT', expires_in: 3600 })));
    expect(await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never)).toEqual({ status: 'connected' });
    expect((await loadPluginTokens('p1'))?.access_token).toBe('AT');
    expect(await loadPendingAuth('p1')).toBeNull();
  });

  it('reports expired on expired_token and clears pending', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePendingAuth, pollDeviceFlow, loadPendingAuth } = await import('../plugin-auth');
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() - 1,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'expired_token' }, { status: 400 })));
    const res = await pollDeviceFlow('p1', DEVICE_MANIFEST.auth as never);
    expect(res.status).toBe('expired');
    expect(await loadPendingAuth('p1')).toBeNull();
  });

  it('serializes concurrent polls into a single provider call', async () => {
    await seedManifest('p1', DEVICE_MANIFEST);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePendingAuth, pollDeviceFlow } = await import('../plugin-auth');
    await savePendingAuth('p1', {
      kind: 'device_code', deviceCode: 'DC', intervalMs: 5000, nextPollAt: Date.now() - 1,
    });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: 'authorization_pending' }, { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    const auth = DEVICE_MANIFEST.auth as never;
    await Promise.all([pollDeviceFlow('p1', auth), pollDeviceFlow('p1', auth), pollDeviceFlow('p1', auth)]);
    // Three concurrent polls collapse to one token-endpoint POST.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('plugin-auth client_credentials flow', () => {
  it('mints a token with HTTP Basic client auth (no refresh token)', async () => {
    await seedManifest('p1', CLIENT_CREDS_MANIFEST);
    await seedSecret('p1', { client_id: 'cid', client_secret: 'sek' });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ access_token: 'CC', expires_in: 3600 }));
    vi.stubGlobal('fetch', fetchMock);
    const { runClientCredentialsFlow, loadPluginTokens } = await import('../plugin-auth');
    await runClientCredentialsFlow('p1', CLIENT_CREDS_MANIFEST.auth as never);
    expect((await loadPluginTokens('p1'))?.access_token).toBe('CC');
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe('Basic ' + Buffer.from('cid:sek').toString('base64'));
  });

  it('re-mints via client_credentials when a token expires without a refresh token', async () => {
    await seedManifest('p1', CLIENT_CREDS_MANIFEST);
    await seedSecret('p1', { client_id: 'cid', client_secret: 'sek' });
    const { savePluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'old', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ access_token: 'reminted', expires_in: 3600 })));
    expect(await getValidAccessToken('p1')).toBe('reminted');
  });
});

const PASSWORD_MANIFEST = {
  secrets: [
    { key: 'user', label: 'Username', required: true },
    { key: 'pass', label: 'Password', required: true },
  ],
  allowedDomains: ['api.example.com'],
  auth: {
    type: 'oauth2',
    flow: 'password',
    tokenUrl: 'https://api.example.com/oauth/token',
    scopes: ['openid'],
    tokenPlacement: 'header',
    tokenTargetDomains: ['api.example.com'],
    secrets: { username: 'user', password: 'pass' },
  },
};

const JSON_LOGIN_MANIFEST = {
  ...PASSWORD_MANIFEST,
  auth: {
    ...PASSWORD_MANIFEST.auth,
    scopes: [],
    tokenRequestFormat: 'json',
    passwordFields: { username: 'userName' },
    tokenResponseTransform: { accessTokenPath: 'accessToken', expiresInPath: 'expiresIn' },
  },
};

/** The fields of the form or JSON body the mocked fetch was called with. */
function sentBody(fetchMock: ReturnType<typeof vi.fn>, call = 0): Record<string, string> {
  const body = fetchMock.mock.calls[call][1].body;
  return typeof body === 'string' ? JSON.parse(body) : Object.fromEntries(body as URLSearchParams);
}

describe('plugin-auth password flow', () => {
  it('signs in with the saved username and password as a password grant, with no client', async () => {
    await seedManifest('p1', PASSWORD_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com', pass: 'hunter2' });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ access_token: 'PW', expires_in: 3600 }));
    vi.stubGlobal('fetch', fetchMock);
    const { runPasswordFlow, loadPluginTokens } = await import('../plugin-auth');
    await runPasswordFlow('p1', PASSWORD_MANIFEST.auth as never);

    expect((await loadPluginTokens('p1'))?.access_token).toBe('PW');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.com/oauth/token');
    expect(sentBody(fetchMock)).toEqual({ grant_type: 'password', username: 'me@example.com', password: 'hunter2', scope: 'openid' });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('sends a JSON login with only the named fields and keeps no refresh token', async () => {
    await seedManifest('p1', JSON_LOGIN_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com', pass: 'hunter2' });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ accessToken: 'JT', refreshToken: 'x', refresh_token: 'y', expiresIn: 600 }));
    vi.stubGlobal('fetch', fetchMock);
    const { runPasswordFlow, loadPluginTokens } = await import('../plugin-auth');
    await runPasswordFlow('p1', JSON_LOGIN_MANIFEST.auth as never);

    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
    expect(sentBody(fetchMock)).toEqual({ userName: 'me@example.com', password: 'hunter2' });
    const stored = await loadPluginTokens('p1');
    expect(stored?.access_token).toBe('JT');
    expect(stored?.refresh_token).toBeUndefined();
  });

  it('asks for the keys when the username or password is not saved', async () => {
    await seedManifest('p1', PASSWORD_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { runPasswordFlow, PluginKeysMissingError } = await import('../plugin-auth');
    await expect(runPasswordFlow('p1', PASSWORD_MANIFEST.auth as never)).rejects.toBeInstanceOf(PluginKeysMissingError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs in again when the token expires and there is no refresh token', async () => {
    await seedManifest('p1', PASSWORD_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com', pass: 'hunter2' });
    const { savePluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'old', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ access_token: 'again', expires_in: 3600 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getValidAccessToken('p1')).toBe('again');
    expect(sentBody(fetchMock).grant_type).toBe('password');
  });

  it('renews with its refresh token first, and logs in again when that is turned down', async () => {
    await seedManifest('p1', PASSWORD_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com', pass: 'hunter2' });
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'old', refresh_token: 'rt', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'invalid_grant' }, { status: 400 }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'again', refresh_token: 'rt2', expires_in: 3600 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getValidAccessToken('p1')).toBe('again');
    expect(sentBody(fetchMock, 0)).toEqual({ grant_type: 'refresh_token', refresh_token: 'rt' });
    expect(sentBody(fetchMock, 1).grant_type).toBe('password');
    expect((await loadPluginTokens('p1'))?.refresh_token).toBe('rt2');
  });

  it.each([
    ['an OAuth refusal', { error: 'invalid_grant' }, 400],
    ['a plain 401', { message: 'Wrong password' }, 401],
  ])('forgets the sign-in after %s, so the same password is not sent again', async (_, body, status) => {
    await seedManifest('p1', PASSWORD_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com', pass: 'changed-elsewhere' });
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'old', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    const fetchMock = vi.fn(async () => jsonResponse(body, { status }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getValidAccessToken('p1')).toBeNull();
    expect(await loadPluginTokens('p1')).toBeNull();
    expect(await getValidAccessToken('p1')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the sign-in when the service is down', async () => {
    await seedManifest('p1', PASSWORD_MANIFEST);
    await seedSecret('p1', { user: 'me@example.com', pass: 'hunter2' });
    const { savePluginTokens, getValidAccessToken, loadPluginTokens } = await import('../plugin-auth');
    const { TokenRenewalUnavailableError } = await import('../oauth-token-store');
    await savePluginTokens('p1', { access_token: 'old', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    vi.stubGlobal('fetch', vi.fn(async () => outage(503, { error: 'temporarily_unavailable' })));

    await expect(getValidAccessToken('p1')).rejects.toBeInstanceOf(TokenRenewalUnavailableError);
    expect((await loadPluginTokens('p1'))?.access_token).toBe('old');
  });
});

describe('plugin-auth refresh request', () => {
  it('repeats extraTokenParams on a refresh and stays a refresh', async () => {
    const manifest = {
      ...OAUTH_MANIFEST,
      auth: { ...OAUTH_MANIFEST.auth, extraTokenParams: { action: 'requesttoken', grant_type: 'authorization_code' } },
    };
    await seedManifest('p1', manifest);
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'stale', refresh_token: 'rt', token_type: 'Bearer', expiry_date: Date.now() - 1000 });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ access_token: 'renewed', expires_in: 3600 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getValidAccessToken('p1')).toBe('renewed');
    expect(sentBody(fetchMock)).toEqual({ action: 'requesttoken', grant_type: 'refresh_token', refresh_token: 'rt', client_id: 'cid' });
  });
});

describe('plugin-auth disconnect', () => {
  it('revokes at the provider (with revokeUrl) then clears local state', async () => {
    await seedManifest('p1', {
      ...OAUTH_MANIFEST,
      auth: { ...OAUTH_MANIFEST.auth, revokeUrl: 'https://auth.example.com/revoke' },
    });
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, disconnectPluginAuth, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'AT', refresh_token: 'RT', token_type: 'Bearer', expiry_date: Date.now() + 1000 });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    await disconnectPluginAuth('p1');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/revoke');
    expect(fetchMock.mock.calls[0][1].body.toString()).toContain('token=AT');
    expect(await loadPluginTokens('p1')).toBeNull();
  });

  it('still clears local state when revocation errors', async () => {
    await seedManifest('p1', {
      ...OAUTH_MANIFEST,
      auth: { ...OAUTH_MANIFEST.auth, revokeUrl: 'https://auth.example.com/revoke' },
    });
    await seedSecret('p1', 'client_id', 'cid');
    const { savePluginTokens, disconnectPluginAuth, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('p1', { access_token: 'AT', token_type: 'Bearer', expiry_date: Date.now() + 1000 });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    await disconnectPluginAuth('p1');
    expect(await loadPluginTokens('p1')).toBeNull();
  });
});

describe('plugin-auth tokenInjectionSpec', () => {
  it('scopes a Garmin bearer to garmin.com hosts only', async () => {
    const { tokenInjectionSpec } = await import('../plugin-auth');
    const spec = tokenInjectionSpec({ type: 'garmin' }, ['connectapi.garmin.com', 'cdn.example.com']);
    expect(spec).toEqual({ targetDomains: ['connectapi.garmin.com'], placement: 'header' });
  });

  it('uses the declared target domains + placement for oauth2', async () => {
    const { tokenInjectionSpec } = await import('../plugin-auth');
    const spec = tokenInjectionSpec(
      { ...OAUTH_MANIFEST.auth, tokenPlacement: 'query', tokenParamName: 'token' } as never,
      ['api.example.com', 'cdn.example.com'],
    );
    expect(spec).toEqual({ targetDomains: ['api.example.com'], placement: 'query', paramName: 'token' });
  });

  it('carries a declared header name and prefix', async () => {
    const { tokenInjectionSpec } = await import('../plugin-auth');
    const spec = tokenInjectionSpec(
      { ...OAUTH_MANIFEST.auth, tokenHeaderName: 'X-Auth-Token', tokenPrefix: '' } as never,
      ['api.example.com'],
    );
    expect(spec).toEqual({ targetDomains: ['api.example.com'], placement: 'header', headerName: 'X-Auth-Token', prefix: '' });
  });
});

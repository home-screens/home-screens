import { describe, it, expect, vi } from 'vitest';

// One key saved, `api_key`; every other key the plugin names is not.
vi.mock('@/lib/plugin-secrets', () => ({
  getPluginSecret: vi.fn(async (_pluginId: string, key: string) => (key === 'api_key' ? 'KEY' : null)),
}));

import { checkProxyTarget, requestWithTokenRetry, resolveInjections, type FollowRedirectsResult, type TokenRetryOptions } from '../plugin-proxy';
import { TokenRenewalUnavailableError } from '../oauth-token-store';
import type { PluginManifest } from '@/types/plugins';

const answer = (status: number, headers: Record<string, string> = {}): FollowRedirectsResult => ({
  ok: true,
  response: new Response(null, { status, headers }),
});

/**
 * A request whose token comes from `tokens` (first the normal read, then the
 * forced one) and whose upstream answers `statuses` in turn. The token is
 * "sent" whenever there is one, as the route does on a target domain.
 */
function setup(over: {
  tokens?: Array<string | null | Error>;
  statuses?: number[];
  noAuth?: boolean;
  connected?: boolean;
  expired?: boolean;
  coolingDown?: boolean;
  send?: TokenRetryOptions['send'];
} = {}) {
  const tokens = [...(over.tokens ?? ['first', 'second'])];
  const statuses = [...(over.statuses ?? [200])];
  const getToken = vi.fn(async (_opts: { force: boolean }) => {
    const next = tokens.shift() ?? null;
    if (next instanceof Error) throw next;
    return next;
  });
  const send = vi.fn(over.send ?? (async (token: string | null) => ({
    followed: answer(statuses.shift() ?? 200),
    injected: token !== null,
  })));
  const hasStoredGrant = vi.fn(async () => over.connected ?? true);
  const looksExpired = vi.fn(() => over.expired ?? true);
  const cooldown = { active: vi.fn(() => over.coolingDown ?? false), start: vi.fn() };
  const run = () => requestWithTokenRetry({
    send,
    getToken: over.noAuth ? null : getToken,
    isRenewalOutage: (err) => err instanceof TokenRenewalUnavailableError,
    hasStoredGrant,
    looksExpired,
    cooldown,
  });
  return { run, send, getToken, hasStoredGrant, looksExpired, cooldown };
}

const statusOf = (result: Awaited<ReturnType<typeof requestWithTokenRetry>>) =>
  typeof result === 'object' && result.ok ? result.response.status : result;

describe('requestWithTokenRetry', () => {
  it('sends the token it resolved, once, when the upstream takes it', async () => {
    const t = setup();
    expect(statusOf(await t.run())).toBe(200);
    expect(t.getToken.mock.calls).toEqual([[{ force: false }]]);
    expect(t.send.mock.calls).toEqual([['first']]);
    expect(t.cooldown.start).not.toHaveBeenCalled();
  });

  it('renews once and sends again when the upstream says the token it was sent is bad', async () => {
    const t = setup({ statuses: [401, 200] });
    expect(statusOf(await t.run())).toBe(200);
    expect(t.getToken.mock.calls).toEqual([[{ force: false }], [{ force: true }]]);
    expect(t.send.mock.calls).toEqual([['first'], ['second']]);
    expect(t.cooldown.start).not.toHaveBeenCalled();
  });

  it('passes a 401 that outlives the renewal through, starts the cooldown and does not try a third time', async () => {
    const t = setup({ statuses: [401, 401, 200] });
    expect(statusOf(await t.run())).toBe(401);
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.getToken).toHaveBeenCalledTimes(2);
    expect(t.cooldown.start).toHaveBeenCalledTimes(1);
  });

  it('does not renew for a request that takes no token at all', async () => {
    const t = setup({ noAuth: true, statuses: [401] });
    expect(statusOf(await t.run())).toBe(401);
    expect(t.getToken).not.toHaveBeenCalled();
    expect(t.hasStoredGrant).not.toHaveBeenCalled();
    expect(t.send.mock.calls).toEqual([[null]]);
    expect(t.cooldown.active).not.toHaveBeenCalled();
  });

  it('does not renew when no token was put on the request', async () => {
    // Never connected: nothing to send, so nothing stale to refresh.
    const t = setup({ tokens: [null], connected: false, statuses: [401] });
    expect(statusOf(await t.run())).toBe(401);
    expect(t.getToken).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls).toEqual([[null]]);
  });

  it('does not renew when the request went out without the token it was handed', async () => {
    const t = setup({ send: async () => ({ followed: answer(401), injected: false }) });
    expect(statusOf(await t.run())).toBe(401);
    expect(t.getToken).toHaveBeenCalledTimes(1);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it('does not renew when the 401 is not about a stale token', async () => {
    const t = setup({ statuses: [401], expired: false });
    expect(statusOf(await t.run())).toBe(401);
    expect(t.getToken).toHaveBeenCalledTimes(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.cooldown.start).not.toHaveBeenCalled();
  });

  it('does not renew while a cooldown is running', async () => {
    const t = setup({ statuses: [401], coolingDown: true });
    expect(statusOf(await t.run())).toBe(401);
    expect(t.getToken).toHaveBeenCalledTimes(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.cooldown.start).not.toHaveBeenCalled();
  });

  it.each([403, 500])('does not renew on a %i', async (status) => {
    const t = setup({ statuses: [status] });
    expect(statusOf(await t.run())).toBe(status);
    expect(t.getToken).toHaveBeenCalledTimes(1);
    expect(t.looksExpired).not.toHaveBeenCalled();
  });

  it('does not renew when the request itself was refused', async () => {
    const refused: FollowRedirectsResult = { ok: false, error: Response.json({ error: 'blocked' }, { status: 403 }) as never };
    const t = setup({ send: async () => ({ followed: refused, injected: true }) });
    expect(await t.run()).toBe(refused);
    expect(t.getToken).toHaveBeenCalledTimes(1);
  });

  describe('no token to send', () => {
    it('goes on without one for a plugin that was never connected', async () => {
      const t = setup({ tokens: [null], connected: false });
      expect(statusOf(await t.run())).toBe(200);
      expect(t.send.mock.calls).toEqual([[null]]);
    });

    it('answers authExpired, without asking the upstream, when a connected plugin has none', async () => {
      const t = setup({ tokens: [null], connected: true });
      expect(await t.run()).toBe('authExpired');
      expect(t.send).not.toHaveBeenCalled();
    });

    it('answers renewalUnavailable, without asking the upstream or the grant, when the renewal could not happen', async () => {
      const t = setup({ tokens: [new TokenRenewalUnavailableError()] });
      expect(await t.run()).toBe('renewalUnavailable');
      expect(t.send).not.toHaveBeenCalled();
      expect(t.hasStoredGrant).not.toHaveBeenCalled();
    });

    it('lets any other failure through', async () => {
      const t = setup({ tokens: [new Error('disk')] });
      await expect(t.run()).rejects.toThrow('disk');
    });
  });

  describe('the forced renewal after a 401', () => {
    it('answers authExpired when the provider will not renew, whatever the grant file says', async () => {
      const t = setup({ tokens: ['first', null], statuses: [401], connected: false });
      expect(await t.run()).toBe('authExpired');
      expect(t.send).toHaveBeenCalledTimes(1);
      expect(t.cooldown.start).not.toHaveBeenCalled();
    });

    it('answers renewalUnavailable when the provider could not be reached', async () => {
      const t = setup({ tokens: ['first', new TokenRenewalUnavailableError()], statuses: [401] });
      expect(await t.run()).toBe('renewalUnavailable');
      expect(t.send).toHaveBeenCalledTimes(1);
      expect(t.cooldown.start).not.toHaveBeenCalled();
    });

    it('lets any other failure through', async () => {
      const t = setup({ tokens: ['first', new Error('disk')], statuses: [401] });
      await expect(t.run()).rejects.toThrow('disk');
    });
  });
});

describe('checkProxyTarget', () => {
  const manifest = (over: Partial<PluginManifest>) => ({ id: 'p', allowedDomains: ['api.example.com'], ...over }) as PluginManifest;

  it('refuses a plugin that declares no domains, without an audit entry', async () => {
    expect(await checkProxyTarget(manifest({ allowedDomains: [] }), { url: 'https://api.example.com/x' })).toEqual({
      ok: false, status: 403, error: 'Plugin has no allowedDomains declared: proxy requests denied',
    });
    expect(await checkProxyTarget(manifest({ allowedDomains: undefined }), { url: 'https://api.example.com/x' })).toMatchObject({ ok: false, status: 403 });
  });

  it('refuses a wildcard without the localNetwork permission', async () => {
    expect(await checkProxyTarget(manifest({ allowedDomains: ['*'] }), { url: 'https://api.example.com/x' })).toEqual({
      ok: false, status: 403, error: 'Wildcard allowedDomains requires the "localNetwork" permission',
    });
  });

  it('refuses a host outside the list and names it for the audit log', async () => {
    expect(await checkProxyTarget(manifest({}), { url: 'https://attacker.test/x' })).toEqual({
      ok: false, status: 403, error: 'Upstream domain not in plugin allowedDomains', audit: 'domain_not_allowed',
    });
  });

  it('refuses an allowed name that is a blocked address, and names it for the audit log', async () => {
    // An IP literal needs no DNS: the cloud-metadata address stays blocked even with localNetwork and a wildcard.
    const lan = manifest({ allowedDomains: ['*'], permissions: ['localNetwork'] as PluginManifest['permissions'] });
    const result = await checkProxyTarget(lan, { url: 'http://169.254.169.254/latest/meta-data/' });
    expect(result).toMatchObject({ ok: false, status: 403 });
    expect((result as { audit?: string }).audit).toBeDefined();
  });

  it('lets a home-network address through only with the localNetwork permission', async () => {
    const lan = manifest({ allowedDomains: ['*'], permissions: ['localNetwork'] as PluginManifest['permissions'] });
    expect(await checkProxyTarget(lan, { url: 'http://192.168.1.20:8123/api' })).toMatchObject({ ok: true, allowLan: true, allowedDomains: ['*'] });
    expect(await checkProxyTarget(manifest({ allowedDomains: ['192.168.1.20'] }), { url: 'http://192.168.1.20:8123/api' })).toMatchObject({ ok: false, status: 403 });
  });

  it('refuses a listed home-network address without localNetwork for that reason, not for the list', async () => {
    const listed = manifest({ allowedDomains: ['192.168.1.20', '127.0.0.1', 'localhost'] });
    for (const url of ['http://192.168.1.20:8123/api', 'http://127.0.0.1:47209/', 'http://localhost:47209/']) {
      expect(await checkProxyTarget(listed, { url })).toEqual({
        ok: false, status: 403, audit: 'ssrf_blocked',
        error: 'Upstream URL is on the home network, which needs the "localNetwork" permission',
      });
    }
  });

  it('calls a listed cloud-metadata address blocked, with or without localNetwork', async () => {
    for (const permissions of [undefined, ['localNetwork'] as PluginManifest['permissions']]) {
      const listed = manifest({ allowedDomains: ['169.254.169.254'], ...(permissions ? { permissions } : {}) });
      expect(await checkProxyTarget(listed, { url: 'http://169.254.169.254/latest/meta-data/' })).toEqual({
        ok: false, status: 403, audit: 'ssrf_blocked', error: 'Upstream URL resolves to a blocked address',
      });
    }
  });
});

describe('resolveInjections', () => {
  it('fills in the saved keys the request names', async () => {
    const result = await resolveInjections('p', {
      url: 'https://api.example.com/x',
      secretInjections: { header: { 'X-Api-Key': '{{api_key}}' }, query: { key: '{{api_key}}' } },
    });
    expect(result).toEqual({
      ok: true,
      url: 'https://api.example.com/x?key=KEY',
      headers: { 'X-Api-Key': 'KEY' },
      secretHeaderNames: ['X-Api-Key'],
      secretInQuery: true,
    });
  });

  it('builds one HTTP Basic header from a username and password', async () => {
    const result = await resolveInjections('p', {
      url: 'https://api.example.com/x',
      headers: { authorization: 'the plugin set this', Accept: 'application/json' },
      secretInjections: { basic: { username: 'admin', password: '{{api_key}}' } },
    });
    expect(result).toEqual({
      ok: true,
      url: 'https://api.example.com/x',
      headers: { Accept: 'application/json', Authorization: `Basic ${Buffer.from('admin:KEY').toString('base64')}` },
      secretHeaderNames: ['Authorization'],
      secretInQuery: false,
    });
  });

  it('names a key that is not saved instead of throwing', async () => {
    expect(await resolveInjections('p', {
      url: 'https://api.example.com/x',
      secretInjections: { basic: { username: '{{user}}', password: '{{api_key}}' } },
    })).toEqual({ ok: false, missingKey: 'user' });
    for (const secretInjections of [{ header: { Authorization: 'Bearer {{ha_token}}' } }, { query: { token: '{{ha_token}}' } }]) {
      expect(await resolveInjections('p', { url: 'https://api.example.com/x', secretInjections })).toEqual({ ok: false, missingKey: 'ha_token' });
    }
  });
});

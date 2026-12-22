import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import { NextRequest } from 'next/server';

/** Plugin sign-ins held per person, end to end on a real data folder. */

let tmpDir: string;
let origCwd: () => string;
const FILE = 'data/plugin-member-tokens.json';
const at = (relative: string) => path.join(tmpDir, relative);
const exists = (relative: string) => fs.access(at(relative)).then(() => true, () => false);
const tokens = (access_token: string, life = 3600_000) => ({ access_token, refresh_token: `r-${access_token}`, token_type: 'Bearer', expiry_date: Date.now() + life });

const MANIFEST = {
  id: 'fit', name: 'Fit', version: '1.0.0', moduleType: 'fit', category: 'c',
  secrets: [{ key: 'client_id', label: 'Client ID', required: true }],
  allowedDomains: ['api.example.com'],
  auth: {
    type: 'oauth2', perPerson: true, flow: 'authorization_code',
    authorizationUrl: 'https://auth.example.com/authorize', tokenUrl: 'https://auth.example.com/token',
    scopes: ['read'], tokenPlacement: 'header', tokenTargetDomains: ['api.example.com'],
    secrets: { clientId: 'client_id' },
  },
};

async function seed(relative: string, value: unknown) {
  await fs.mkdir(path.dirname(at(relative)), { recursive: true });
  await fs.writeFile(at(relative), JSON.stringify(value));
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-plugin-accounts-'));
  origCwd = process.cwd;
  process.cwd = () => tmpDir;
  vi.resetModules();
  const now = '2026-01-01T00:00:00.000Z';
  await seed('data/family.json', { migrated: true, members: ['mia', 'dad'].map((id) => ({ id, name: id, color: '#f472b6', createdAt: now, updatedAt: now })) });
  await seed('data/plugins/fit/manifest.json', MANIFEST);
  await seed('data/plugins/installed.json', { schemaVersion: 1, plugins: [{ id: 'fit', version: '1.0.0', installedAt: 'x', enabled: true, moduleType: 'fit' }] });
  await seed('data/plugin-secrets/fit.json', { client_id: 'cid' });
});

afterEach(async () => {
  process.cwd = origCwd;
  vi.unstubAllGlobals();
  await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

async function removeFromFamily(id: string) {
  const { readFamilyData, familyRevision, replaceFamilyMembers } = await import('../family-data');
  const family = await readFamilyData();
  await replaceFamilyMembers({ members: family.members.filter((m) => m.id !== id), revision: familyRevision(family), removedIds: [id] });
}

/** A token endpoint that waits to be let go, so something can happen mid-renewal. */
function heldTokenEndpoint() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const called = new Promise<void>((resolve) => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      resolve();
      await gate;
      return Response.json({ access_token: 'renewed', refresh_token: 'rotated', expires_in: 3600 });
    }));
  });
  return { called, release };
}

describe('one sign-in per person', () => {
  it('keeps each person and the shared sign-in apart, in a private file', async () => {
    const { savePluginTokens, loadPluginTokens, disconnectPluginAuth } = await import('../plugin-auth');
    await savePluginTokens('fit', tokens('shared'));
    await savePluginTokens('fit', tokens('mia'), 'mia');
    await savePluginTokens('fit', tokens('dad'), 'dad');
    expect((await fs.stat(at(FILE))).mode & 0o777).toBe(0o600);

    await disconnectPluginAuth('fit', 'mia');
    expect(await loadPluginTokens('fit', 'mia')).toBeNull();
    expect((await loadPluginTokens('fit', 'dad'))?.access_token).toBe('dad');
    expect((await loadPluginTokens('fit'))?.access_token).toBe('shared');
  });

  it('forgets a person\'s sign-ins when they leave the family, and keeps the file private', async () => {
    const { savePluginTokens, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('fit', tokens('mia'), 'mia');
    await savePluginTokens('fit', tokens('dad'), 'dad');
    await removeFromFamily('mia');
    expect(await fs.readFile(at(FILE), 'utf8')).not.toContain('mia');
    expect((await loadPluginTokens('fit', 'dad'))?.access_token).toBe('dad');
    expect((await fs.stat(at(FILE))).mode & 0o777).toBe(0o600);
  });

  it('does not save a sign-in that finishes after its person was removed', async () => {
    const { savePluginTokens } = await import('../plugin-auth');
    await removeFromFamily('mia');
    await expect(savePluginTokens('fit', tokens('mia'), 'mia')).rejects.toMatchObject({ code: 'family.memberRemoved' });
    expect(await exists(FILE)).toBe(false);
  });

  it('keeps one person\'s renewal when somebody else is removed during it', async () => {
    const { savePluginTokens, loadPluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('fit', tokens('mia'), 'mia');
    await savePluginTokens('fit', tokens('dad', -1000), 'dad');
    const endpoint = heldTokenEndpoint();
    const renewal = getValidAccessToken('fit', { memberId: 'dad' });
    await endpoint.called;
    await removeFromFamily('mia');
    endpoint.release();
    expect(await renewal).toBe('renewed');
    // The provider already retired the old refresh token, so losing this would mean signing in again.
    expect((await loadPluginTokens('fit', 'dad'))?.refresh_token).toBe('rotated');
  });

  it('throws away a person\'s own renewal when they are removed during it', async () => {
    const { savePluginTokens, loadPluginTokens, getValidAccessToken } = await import('../plugin-auth');
    await savePluginTokens('fit', tokens('dad', -1000), 'dad');
    const endpoint = heldTokenEndpoint();
    const renewal = getValidAccessToken('fit', { memberId: 'dad' });
    await endpoint.called;
    await removeFromFamily('dad');
    endpoint.release();
    expect(await renewal).toBeNull();
    expect(await loadPluginTokens('fit', 'dad')).toBeNull();
  });

  it('lets two people sign in at once, each callback landing on its own person', async () => {
    const { startAuthorizationCodeFlow, handleAuthorizationCodeCallback, loadPluginTokens } = await import('../plugin-auth');
    const request = new Request('http://hub.local/start', { headers: { host: 'hub.local' } });
    const auth = MANIFEST.auth as unknown as Parameters<typeof startAuthorizationCodeFlow>[1];
    const state = async (memberId: string) =>
      new URL((await startAuthorizationCodeFlow('fit', auth, request, memberId)).authUrl).searchParams.get('state')!;
    const [mia, dad] = [await state('mia'), await state('dad')];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: { toString(): string } }) =>
      Response.json({ access_token: `for-${new URLSearchParams(init.body.toString()).get('code')}`, expires_in: 3600 })));

    await handleAuthorizationCodeCallback('dads-code', dad);
    await handleAuthorizationCodeCallback('mias-code', mia);
    expect((await loadPluginTokens('fit', 'mia'))?.access_token).toBe('for-mias-code');
    expect((await loadPluginTokens('fit', 'dad'))?.access_token).toBe('for-dads-code');
    expect(await loadPluginTokens('fit')).toBeNull();
  });

  it('refuses to start a sign-in for somebody not in the family', async () => {
    const { POST } = await import('@/app/api/plugins/auth/[pluginId]/start/route');
    const res = await POST(new NextRequest('http://localhost/api/plugins/auth/fit/start?memberId=ghost', { method: 'POST' }), { params: Promise.resolve({ pluginId: 'fit' }) });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'family.memberRemoved' });
  });

  it('an uninstall forgets everyone\'s sign-in and any half-finished one, and nobody else\'s plugin', async () => {
    const { savePluginTokens, savePendingAuth, loadPluginTokens } = await import('../plugin-auth');
    await savePluginTokens('fit', tokens('shared'));
    await savePluginTokens('fit', tokens('mia'), 'mia');
    await savePluginTokens('fit-two', tokens('other'), 'mia');
    await savePendingAuth('fit', { kind: 'authorization_code', redirectUri: 'x' }, undefined, 'dad');
    await savePendingAuth('fit-two', { kind: 'authorization_code', redirectUri: 'x' }, undefined, 'dad');
    const { deleteAllPluginAccounts } = await import('../plugin-auth');
    await deleteAllPluginAccounts('fit');
    expect(await loadPluginTokens('fit')).toBeNull();
    expect(await loadPluginTokens('fit', 'mia')).toBeNull();
    expect((await loadPluginTokens('fit-two', 'mia'))?.access_token).toBe('other');
    const left = await fs.readdir(at('data/plugin-tokens'));
    expect(left.filter((name) => name.endsWith('.pending.json'))).toEqual([expect.stringMatching(/^fit-two\./)]);
  });
});

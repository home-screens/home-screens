import { describe, it, expect, beforeEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';

import {
  collectCredentials,
  listPluginCredentialIds,
  planCredentialRestore,
} from '@/lib/backup-credentials';
import { commitDataTransaction, withDataTransaction } from '@/lib/data-transaction';
import { readSecrets, writeSecrets } from '@/lib/secrets';
import { googleCalendarTokenStore, googlePickerTokenStore } from '@/lib/google-token-stores';
import { clearAuthCache, readAuthState } from '@/lib/auth';
import { seedDataFile } from '@/test-utils';
import type { CredentialApplyResult, CredentialPayload } from '@/lib/backup-credentials-types';

const SECRETS_DIR = path.join('data', 'plugin-secrets');
const TOKENS_DIR = path.join('data', 'plugin-tokens');

async function writeRaw(dir: string, name: string, body: unknown): Promise<void> {
  const full = path.join(process.cwd(), dir);
  await fs.mkdir(full, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(full, name), JSON.stringify(body), 'utf-8');
}

async function readRaw(dir: string, name: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(process.cwd(), dir, name), 'utf-8'));
  } catch {
    return null;
  }
}

/** Wipe every store this suite touches back to empty. */
async function resetStores(): Promise<void> {
  await writeSecrets({});
  await seedDataFile('data/icloud-accounts.json', { accounts: [] });
  await seedDataFile('data/plugin-member-tokens.json', { plugins: {} });
  await googleCalendarTokenStore.saveTokens({});
  await googlePickerTokenStore.saveTokens({});
  await seedDataFile('data/auth.json', { passwordHash: null, salt: null, cookieSecret: null });
  for (const dir of [SECRETS_DIR, TOKENS_DIR, path.join('data', 'plugins')]) {
    await fs.rm(path.join(process.cwd(), dir), { recursive: true, force: true });
  }
}

/** Plan and commit a restore the way the backup route does. */
async function restore(payload: CredentialPayload, clientIp = '', memberIds: ReadonlySet<string> = new Set()): Promise<CredentialApplyResult> {
  return withDataTransaction(async () => {
    const planned = await planCredentialRestore(payload, clientIp, memberIds);
    await commitDataTransaction({ kind: 'credential-test', changes: planned.changes });
    return planned.result;
  });
}

beforeEach(resetStores);

describe('journaled credential restore locations and permissions', () => {
  it('uses the OAuth stores own paths and creates private plugin directories', async () => {
    await withDataTransaction(async () => {
      const planned = await planCredentialRestore({
        oauthTokens: { google: { access_token: 'new-calendar' }, googlePicker: { access_token: 'new-picker' } },
        pluginSecrets: { demo: { api_key: 'sample' } },
        pluginTokens: { demo: { access_token: 'sample', token_type: 'Bearer', expiry_date: 0 } },
      }, '127.0.0.1', new Set());
      expect(planned.changes.map((change) => path.join(process.cwd(), change.path))).toEqual(expect.arrayContaining([
        googleCalendarTokenStore.filePath, googlePickerTokenStore.filePath,
      ]));
      await commitDataTransaction({ kind: 'credential-test', changes: planned.changes });
    });
    expect(await googleCalendarTokenStore.loadTokens()).toEqual({ access_token: 'new-calendar' });
    for (const dir of [SECRETS_DIR, TOKENS_DIR]) {
      expect((await fs.stat(path.join(process.cwd(), dir))).mode & 0o777).toBe(0o700);
      expect((await fs.stat(path.join(process.cwd(), dir, 'demo.json'))).mode & 0o777).toBe(0o600);
    }
  });

  it('plans nothing and writes nothing for an empty payload', async () => {
    await writeSecrets({ openweathermap_key: 'keep-me' });
    const planned = await withDataTransaction(() => planCredentialRestore({}, '127.0.0.1', new Set()));
    expect(planned.changes).toEqual([]);
    expect(planned.result).toEqual({ applied: [], skipped: [] });
    expect(await readSecrets()).toEqual({ openweathermap_key: 'keep-me' });
  });

  it('records what each file held before, so the journal can put it back', async () => {
    await writeSecrets({ openweathermap_key: 'before' });
    const planned = await withDataTransaction(() => planCredentialRestore({ secrets: { openweathermap_key: 'after' } }, '127.0.0.1', new Set()));
    expect(planned.changes).toHaveLength(1);
    expect(JSON.parse(planned.changes[0].before!)).toEqual({ openweathermap_key: 'before' });
    expect(JSON.parse(planned.changes[0].after!)).toEqual({ openweathermap_key: 'after' });
    // Planning alone leaves the disk as it was.
    expect(await readSecrets()).toEqual({ openweathermap_key: 'before' });
  });
});

describe('listPluginCredentialIds', () => {
  it('returns an empty list when the directory does not exist', async () => {
    await expect(listPluginCredentialIds(TOKENS_DIR)).resolves.toEqual([]);
  });

  it('lists plugin json files, sorted', async () => {
    await writeRaw(TOKENS_DIR, 'zulu.json', { access_token: 'z' });
    await writeRaw(TOKENS_DIR, 'alpha.json', { access_token: 'a' });
    await expect(listPluginCredentialIds(TOKENS_DIR)).resolves.toEqual(['alpha', 'zulu']);
  });

  // Pending auth state is a 10-minute in-flight OAuth handshake. Carrying it
  // into a backup would restore a handshake that expired long ago.
  it('skips pending auth state and non-json files', async () => {
    await writeRaw(TOKENS_DIR, 'strava.json', { access_token: 'a' });
    await writeRaw(TOKENS_DIR, 'strava.pending.json', { expiresAt: 1 });
    await fs.writeFile(path.join(process.cwd(), TOKENS_DIR, '.state-secret'), 'abc', 'utf-8');
    await expect(listPluginCredentialIds(TOKENS_DIR)).resolves.toEqual(['strava']);
  });

  it('skips filenames that are not legal plugin ids', async () => {
    await writeRaw(TOKENS_DIR, 'ok-plugin.json', { access_token: 'a' });
    await writeRaw(TOKENS_DIR, 'Not A Plugin.json', { access_token: 'b' });
    await expect(listPluginCredentialIds(TOKENS_DIR)).resolves.toEqual(['ok-plugin']);
  });
});

describe('collectCredentials', () => {
  it('omits every section on a bare install', async () => {
    await expect(collectCredentials()).resolves.toEqual({});
  });

  it('collects every section that holds something', async () => {
    await writeSecrets({ openweathermap_key: 'owm-1' });
    await seedDataFile('data/icloud-accounts.json', {
      accounts: [{ id: 'a1', appleId: 'me@example.com', appPassword: 'aaaa-bbbb' }],
    });
    await googleCalendarTokenStore.saveTokens({ access_token: 'cal', refresh_token: 'r1' });
    await writeRaw(SECRETS_DIR, 'weather-plus.json', { api_key: 'plugin-key' });
    await writeRaw(TOKENS_DIR, 'weather-plus.json', { access_token: 'plugin-token' });
    await seedDataFile('data/auth.json', { passwordHash: 'h', salt: 's', cookieSecret: 'c' });

    const payload = await collectCredentials();

    expect(payload.secrets).toEqual({ openweathermap_key: 'owm-1' });
    expect(payload.icloudAccounts?.accounts[0].appPassword).toBe('aaaa-bbbb');
    expect(payload.oauthTokens?.google).toEqual({ access_token: 'cal', refresh_token: 'r1' });
    expect(payload.pluginSecrets).toEqual({ 'weather-plus': { api_key: 'plugin-key' } });
    expect(payload.pluginTokens).toEqual({ 'weather-plus': { access_token: 'plugin-token' } });
    expect(payload.auth).toMatchObject({ passwordHash: 'h', salt: 's' });
  });

  // Whoever opens a backup could otherwise sign their own sign-in cookie.
  it('leaves the secret that signs sign-ins, and when everyone was signed out, on the hub', async () => {
    await seedDataFile('data/auth.json', { passwordHash: 'h', salt: 's', cookieSecret: 'c', sessionEpoch: 7, displayToken: 'wall' });
    const payload = await collectCredentials();
    expect(payload.auth).toEqual({ passwordHash: 'h', salt: 's', displayToken: 'wall' });
    expect(JSON.stringify(payload)).not.toContain('cookieSecret');
  });

  // A grant that has expired but still holds a refresh token is exactly what a
  // backup needs to carry; loadPluginTokens would drop it.
  it('keeps a plugin grant that has only a refresh token left', async () => {
    await writeRaw(TOKENS_DIR, 'strava.json', { access_token: '', refresh_token: 'still-good' });
    const payload = await collectCredentials();
    expect(payload.pluginTokens?.strava).toEqual({ access_token: '', refresh_token: 'still-good' });
  });

  // disconnect() writes `{}` rather than deleting the file, so a bare
  // truthiness check would have carried a disconnected account as a grant.
  it('ignores a disconnected OAuth grant left as an empty object', async () => {
    await googleCalendarTokenStore.saveTokens({});
    await googlePickerTokenStore.saveTokens({ access_token: 'real' });
    const payload = await collectCredentials();
    expect(payload.oauthTokens).toEqual({ googlePicker: { access_token: 'real' } });
  });

  it('carries auth when only IP rules are set, with no password', async () => {
    await seedDataFile('data/auth.json', {
      passwordHash: null,
      salt: null,
      cookieSecret: null,
      ipAllowlist: ['192.168.1.0/24'],
    });
    const payload = await collectCredentials();
    expect(payload.auth?.ipAllowlist).toEqual(['192.168.1.0/24']);
  });
});

describe('planCredentialRestore', () => {
  it('is a faithful inverse of collect', async () => {
    await writeSecrets({ openweathermap_key: 'owm-1', todoist_token: 'td' });
    await seedDataFile('data/icloud-accounts.json', {
      accounts: [{ id: 'a1', appleId: 'me@example.com', appPassword: 'aaaa-bbbb' }],
    });
    await googlePickerTokenStore.saveTokens({ access_token: 'pick' });
    await writeRaw(SECRETS_DIR, 'weather-plus.json', { api_key: 'plugin-key' });
    await writeRaw(TOKENS_DIR, 'weather-plus.json', { access_token: 'plugin-token' });
    await seedDataFile('data/auth.json', { passwordHash: 'h', salt: 's', cookieSecret: 'c' });

    const collected = await collectCredentials();
    await resetStores();
    expect(await collectCredentials()).toEqual({});

    const result = await restore(collected);
    expect(result.skipped).toEqual([]);
    expect(await collectCredentials()).toEqual(collected);
  });

  it('brings back each person\'s own plugin sign-in, for the people in the restored family', async () => {
    const mia = { access_token: 'm', token_type: 'Bearer', expiry_date: 1 };
    await seedDataFile('data/plugin-member-tokens.json', { plugins: { garmin: { mia, gone: { ...mia, access_token: 'x' } } } });
    const collected = await collectCredentials();
    expect(Object.keys(collected.pluginMemberTokens!.garmin)).toEqual(['mia', 'gone']);

    // A plugin the backup says nothing about keeps what it has.
    await seedDataFile('data/plugin-member-tokens.json', { plugins: { strava: { mia } } });
    const result = await restore(collected, '', new Set(['mia']));
    expect(result.applied).toContain('pluginMemberTokens');
    expect((await collectCredentials()).pluginMemberTokens).toEqual({ strava: { mia }, garmin: { mia } });
    expect((await fs.stat(path.join(process.cwd(), 'data/plugin-member-tokens.json'))).mode & 0o777).toBe(0o600);
  });

  it('leaves sections absent from the payload untouched', async () => {
    await writeSecrets({ openweathermap_key: 'keep-me' });
    await restore({ icloudAccounts: { accounts: [] } });
    expect(await readSecrets()).toEqual({ openweathermap_key: 'keep-me' });
  });

  it('drops secret keys this version does not recognize', async () => {
    await restore({
      secrets: { openweathermap_key: 'good', not_a_real_key: 'bad' } as Record<string, string>,
    });
    expect(await readSecrets()).toEqual({ openweathermap_key: 'good' });
  });

  it('drops plugin entries whose id is not a legal plugin id', async () => {
    await restore({
      pluginSecrets: { 'ok-plugin': { k: 'v' }, '../escape': { k: 'v' } },
    });
    expect(await readRaw(SECRETS_DIR, 'ok-plugin.json')).toEqual({ k: 'v' });
    await expect(listPluginCredentialIds(SECRETS_DIR)).resolves.toEqual(['ok-plugin']);
  });

  it('only adds plugin credentials, never removing files the bundle does not mention', async () => {
    await writeRaw(SECRETS_DIR, 'untouched.json', { k: 'v' });
    await restore({ pluginSecrets: { added: { k: 'v' } } });
    await expect(listPluginCredentialIds(SECRETS_DIR)).resolves.toEqual(['added', 'untouched']);
  });

  // `payload.auth` is untrusted JSON only *typed* as AuthState. `{}` and `[]`
  // agree at "hash and salt both absent", so without a shape check they would
  // be written verbatim: wiping cookieSecret, displayToken, sessionEpoch and
  // the IP allowlist in one go, and silently disabling the editor password.
  it.each([
    ['an empty object', {}],
    ['an array', []],
    ['a string', 'nope'],
    // The gate and the guards read a hash that is not text as a password
    // nobody can enter, so restoring one would lock the household out.
    ['a hash that is not text', { passwordHash: 5, salt: 's', cookieSecret: 'c' }],
  ])('refuses %s as an auth state', async (_label, value) => {
    await seedDataFile('data/auth.json', {
      passwordHash: 'existing',
      salt: 'existing',
      cookieSecret: 'secret',
      displayToken: 'token',
      ipAllowlist: ['10.0.0.0/24'],
    });
    const result = await restore({ auth: value as never });
    expect(result.skipped).toContain('auth');
    expect(result.applied).not.toContain('auth');

    const state = await readAuthState();
    expect(state.passwordHash).toBe('existing');
    expect(state.cookieSecret).toBe('secret');
    expect(state.displayToken).toBe('token');
    expect(state.ipAllowlist).toEqual(['10.0.0.0/24']);
  });

  it('leaves out allowed-network entries the save route would refuse', async () => {
    const result = await restore({
      auth: {
        passwordHash: null, salt: null, cookieSecret: null,
        ipAllowlist: ['10.0.0.0/24', '192.168.1.0/', 'foo/24', 7 as never, '10.0.0.0/8/32'],
      },
    });
    expect(result.applied).toContain('auth');
    expect((await readAuthState()).ipAllowlist).toEqual(['10.0.0.0/24']);
  });

  // A real auth state with only IP rules and no password is legitimate.
  it('accepts an auth state carrying only IP rules', async () => {
    const result = await restore({
      auth: { passwordHash: null, salt: null, cookieSecret: null, ipAllowlist: ['10.0.0.0/24'] },
    });
    expect(result.applied).toContain('auth');
    expect((await readAuthState()).ipAllowlist).toEqual(['10.0.0.0/24']);
  });

  it('sanitizes a null oauthTokens section instead of throwing', async () => {
    await googleCalendarTokenStore.saveTokens({ access_token: 'keep' });
    const result = await restore({ oauthTokens: null as never });
    expect(result.applied).not.toContain('oauthTokens');
    // The existing grant is untouched, and nothing threw.
    expect((await collectCredentials()).oauthTokens?.google).toEqual({ access_token: 'keep' });
  });

  it('drops OAuth entries for providers it does not know', async () => {
    const result = await restore({
      oauthTokens: { google: { access_token: 'ok' }, dropbox: { access_token: 'no' } } as never,
    });
    expect(result.applied).toContain('oauthTokens');
    expect((await collectCredentials()).oauthTokens).toEqual({ google: { access_token: 'ok' } });
  });

  it('clears a grant the bundle lists as null, the way disconnect does', async () => {
    await googleCalendarTokenStore.saveTokens({ access_token: 'signed-in' });
    const result = await restore({ oauthTokens: { google: null } });
    expect(result.applied).toContain('oauthTokens');
    expect(await googleCalendarTokenStore.loadTokens()).toEqual({});
    expect((await collectCredentials()).oauthTokens).toBeUndefined();
  });

  it('refuses an auth state whose password hash and salt disagree', async () => {
    await seedDataFile('data/auth.json', { passwordHash: 'existing', salt: 'existing', cookieSecret: 'c' });
    const result = await restore({
      auth: { passwordHash: 'orphan', salt: null, cookieSecret: 'c' },
    });
    expect(result.skipped).toContain('auth');
    expect(result.applied).not.toContain('auth');
    // The device's own password is untouched, not replaced by an unusable one.
    expect((await readAuthState()).passwordHash).toBe('existing');
  });

  describe('the secret that signs sign-ins', () => {
    const plan = (payload: CredentialPayload) => withDataTransaction(() => planCredentialRestore(payload, '127.0.0.1', new Set()));
    const restoredOver = async (here: object | null, brought: object) => {
      if (here) await seedDataFile('data/auth.json', here);
      clearAuthCache();
      const { endsSignIns } = await plan({ auth: brought as never });
      await restore({ auth: brought as never });
      return { endsSignIns, state: await readAuthState() };
    };

    it('is made new for a backup that carries none, and the restored password works with it', async () => {
      const { endsSignIns, state } = await restoredOver(null, { passwordHash: 'h', salt: 's' });
      expect(state.passwordHash).toBe('h');
      expect(state.cookieSecret).toMatch(/^[0-9a-f]{64}$/);
      expect(state.sessionEpoch).toBeUndefined();
      expect(endsSignIns).toBe(true);
    });

    it('is never the one an older backup holds', async () => {
      const { state } = await restoredOver(null, { passwordHash: 'h', salt: 's', cookieSecret: 'from-the-backup', sessionEpoch: 5 });
      expect(state.cookieSecret).toMatch(/^[0-9a-f]{64}$/);
      expect(state.sessionEpoch).toBeUndefined();
    });

    it('is made new when the backup brings another password, so everybody signs in again', async () => {
      const { endsSignIns, state } = await restoredOver(
        { passwordHash: 'now', salt: 'now', cookieSecret: 'mine', sessionEpoch: 9 },
        { passwordHash: 'h', salt: 's', cookieSecret: 'mine', sessionEpoch: 9 },
      );
      expect(state.cookieSecret).not.toBe('mine');
      expect(state.cookieSecret).toMatch(/^[0-9a-f]{64}$/);
      expect(endsSignIns).toBe(true);
    });

    it('stays this hub\'s own when the backup brings the password already in force, and nobody is signed out', async () => {
      const { endsSignIns, state } = await restoredOver(
        { passwordHash: 'h', salt: 's', cookieSecret: 'mine', sessionEpoch: 9 },
        { passwordHash: 'h', salt: 's', cookieSecret: 'from-the-backup', sessionEpoch: 5 },
      );
      expect(state.cookieSecret).toBe('mine');
      expect(state.sessionEpoch).toBe(9);
      expect(endsSignIns).toBe(false);
    });

    it('is none for a backup with no password', async () => {
      const { state } = await restoredOver({ passwordHash: 'h', salt: 's', cookieSecret: 'mine' }, { passwordHash: null, salt: null, ipAllowlist: ['10.0.0.0/24'] });
      expect(state.cookieSecret).toBeNull();
    });
  });

  describe('a restore that brings the first password', () => {
    const plan = (payload: CredentialPayload) => withDataTransaction(() => planCredentialRestore(payload, '127.0.0.1', new Set()));
    const withPassword: CredentialPayload = { auth: { passwordHash: 'h', salt: 's', cookieSecret: 'c' } };

    it('says so for a hub with no password', async () => {
      expect((await plan(withPassword)).bringsFirstPassword).toBe(true);
    });

    it('does not for a hub that already has one', async () => {
      await seedDataFile('data/auth.json', { passwordHash: 'existing', salt: 'existing', cookieSecret: 'c' });
      expect((await plan(withPassword)).bringsFirstPassword).toBe(false);
    });

    it('does not for a backup with no password, or none that is usable', async () => {
      expect((await plan({ auth: { passwordHash: null, salt: null, cookieSecret: null, ipAllowlist: ['10.0.0.0/24'] } })).bringsFirstPassword).toBe(false);
      expect((await plan({ auth: { passwordHash: 'orphan', salt: null, cookieSecret: 'c' } })).bringsFirstPassword).toBe(false);
      expect((await plan({ secrets: {} })).bringsFirstPassword).toBe(false);
    });
  });

  describe('when phones were last signed out', () => {
    const PASSWORD = { passwordHash: 'h', salt: 's', cookieSecret: 'c' };
    const restored = async (here: object, brought: object) => {
      await seedDataFile('data/auth.json', here);
      clearAuthCache();
      await restore({ auth: { ...PASSWORD, ...brought } });
      return (await readAuthState()).phonesSignedOutAt;
    };

    it('is now when the restore signs everybody out', async () => {
      const before = Date.now();
      expect(await restored({ ...PASSWORD, passwordHash: 'other', phonesSignedOutAt: 5 }, { phonesSignedOutAt: 9 })).toBeGreaterThanOrEqual(before);
    });

    it('is otherwise the later of the two, leaving out one that is no moment or still to come', async () => {
      const none = { passwordHash: null, salt: null, cookieSecret: null };
      expect(await restored(none, { phonesSignedOutAt: 9 })).toBe(9);
      expect(await restored({ ...none, phonesSignedOutAt: 12 }, { phonesSignedOutAt: 9 })).toBe(12);
      expect(await restored({ ...PASSWORD, phonesSignedOutAt: 12 }, {})).toBe(12);
      for (const phonesSignedOutAt of ['9', null, Date.now() + 9e9]) expect(await restored({ ...none, phonesSignedOutAt: 12 }, { phonesSignedOutAt })).toBe(12);
      expect(await restored(none, {})).toBeUndefined();
    });
  });

  describe('IP lockout guard', () => {
    const restrictedAuth: CredentialPayload = {
      auth: {
        passwordHash: 'h',
        salt: 's',
        cookieSecret: 'c',
        ipAllowlist: ['10.0.0.0/24'],
        ipRestrictAccess: true,
      },
    };

    it('holds back ipRestrictAccess when this device is not on the restored list', async () => {
      const result = await restore(restrictedAuth, '192.168.1.50');
      expect(result.applied).toContain('auth');
      expect(result.skipped).toContain('auth.ipRestrictAccess');

      const state = await readAuthState();
      expect(state.ipRestrictAccess).toBe(false);
      // The list itself survives, so the user can add this device and re-enable.
      expect(state.ipAllowlist).toEqual(['10.0.0.0/24']);
      expect(state.passwordHash).toBe('h');
    });

    it('applies ipRestrictAccess when this device is on the restored list', async () => {
      const result = await restore(restrictedAuth, '10.0.0.7');
      expect(result.skipped).toEqual([]);
      expect((await readAuthState()).ipRestrictAccess).toBe(true);
    });

    it('holds back ipRestrictAccess when the request IP is unknown', async () => {
      const result = await restore(restrictedAuth, '');
      expect(result.skipped).toContain('auth.ipRestrictAccess');
      expect((await readAuthState()).ipRestrictAccess).toBe(false);
    });
  });
});

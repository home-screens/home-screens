import { describe, it, expect } from 'vitest';
import {
  afterCredentialCode,
  isCredentialErrorCode,
  restoreNotices,
  restorePrompts,
  restoreRequestBody,
} from '@/lib/backup-restore-flow';
import type { BackupContentsSummary } from '@/lib/auto-backup-types';

function summary(over: Partial<BackupContentsSummary> = {}): BackupContentsSummary {
  return {
    hasCredentials: false,
    credentialsEncrypted: false,
    hasCustomIcons: false,
    usesCustomIcons: false,
    pictures: { count: 0, bytes: 0, skipped: 0 },
    ...over,
  };
}

const everything = summary({
  hasCredentials: true,
  usesCustomIcons: true,
  pictures: { count: 3, bytes: 900, skipped: 0 },
});

describe('restorePrompts', () => {
  it('asks nothing of a plain backup', () => {
    for (const kind of ['json', 'archive', 'auto'] as const) expect(restorePrompts(summary(), kind)).toEqual([]);
  });

  it('asks about pictures first, then icons, then keys', () => {
    expect(restorePrompts(everything, 'archive')).toEqual(['pictures', 'noIcons', 'plainKeys']);
  });

  it('ends at the password when the keys are locked, and never asks about plain keys then', () => {
    expect(restorePrompts({ ...everything, credentialsEncrypted: true }, 'archive')).toEqual(['pictures', 'noIcons', 'needsPassword']);
    expect(restorePrompts(summary({ hasCredentials: true, credentialsEncrypted: true }), 'json')).toEqual(['needsPassword']);
  });

  it('asks the icons question only when the backup uses icons it does not carry', () => {
    expect(restorePrompts(summary({ usesCustomIcons: true, hasCustomIcons: true }), 'json')).toEqual([]);
    expect(restorePrompts(summary({ usesCustomIcons: true }), 'json')).toEqual(['noIcons']);
    expect(restorePrompts(summary({ hasCustomIcons: true }), 'json')).toEqual([]);
  });

  it('does not ask a kept copy about its pictures or its plain keys: it was confirmed where it was picked', () => {
    expect(restorePrompts(everything, 'auto')).toEqual(['noIcons']);
  });

  it('still asks a kept copy for its password', () => {
    expect(restorePrompts({ ...everything, credentialsEncrypted: true }, 'auto')).toEqual(['noIcons', 'needsPassword']);
  });
});

describe('restoreRequestBody', () => {
  const bundle = { _type: 'home-screens-backup', config: { a: 1 }, credentials: { locked: true } };

  it('posts a JSON bundle as it was read', () => {
    expect(restoreRequestBody({ kind: 'json', bundle })).toEqual(bundle);
  });

  it('adds a typed password, and leaves an empty one out', () => {
    expect(restoreRequestBody({ kind: 'json', bundle }, { password: 'pw' })).toEqual({ ...bundle, _passphrase: 'pw' });
    expect(restoreRequestBody({ kind: 'json', bundle }, { password: '' })).toEqual(bundle);
    expect(restoreRequestBody({ kind: 'archive', id: 'abc' }, { password: 'pw' })).toEqual({ _archive: 'abc', _passphrase: 'pw' });
  });

  it('drops the keys from a JSON bundle itself, without changing the bundle it was given', () => {
    expect(restoreRequestBody({ kind: 'json', bundle }, { withoutKeys: true })).toEqual({ _type: 'home-screens-backup', config: { a: 1 } });
    expect(bundle.credentials).toEqual({ locked: true });
  });

  it('asks the hub to drop the keys of a backup it holds', () => {
    expect(restoreRequestBody({ kind: 'archive', id: 'abc' }, { withoutKeys: true })).toEqual({ _archive: 'abc', _withoutKeys: true });
    expect(restoreRequestBody({ kind: 'auto', name: 'copy.zip', hasSavedPassword: true }, { withoutKeys: true })).toEqual({ _auto: 'copy.zip', _withoutKeys: true });
  });

  it('names a kept copy, and asks for the saved password only when told to', () => {
    const source = { kind: 'auto', name: 'copy.json', hasSavedPassword: true } as const;
    expect(restoreRequestBody(source)).toEqual({ _auto: 'copy.json' });
    expect(restoreRequestBody(source, { useSavedPassword: true })).toEqual({ _auto: 'copy.json', _useSavedPassword: true });
  });
});

describe('afterCredentialCode', () => {
  it('is done when the hub refused nothing', () => {
    for (const attempt of ['first', 'typed', 'saved'] as const) expect(afterCredentialCode(null, attempt)).toEqual({ kind: 'done' });
  });

  it('opens the password window when the first post is asked for a password', () => {
    expect(afterCredentialCode('passphrase_required', 'first')).toEqual({ kind: 'askPassword' });
  });

  it('calls any other refusal of the first post damaged keys', () => {
    expect(afterCredentialCode('invalid_credentials', 'first')).toEqual({ kind: 'alert', message: 'damagedKeys' });
    expect(afterCredentialCode('bad_passphrase', 'first')).toEqual({ kind: 'alert', message: 'damagedKeys' });
  });

  it('keeps a wrong typed password in the window', () => {
    expect(afterCredentialCode('bad_passphrase', 'typed')).toEqual({ kind: 'passwordError', message: 'wrongPassword' });
    expect(afterCredentialCode('passphrase_required', 'typed')).toEqual({ kind: 'passwordError', message: 'wrongPassword' });
  });

  it('says the saved password is the wrong one when that was what was tried', () => {
    expect(afterCredentialCode('bad_passphrase', 'saved')).toEqual({ kind: 'passwordError', message: 'savedPasswordWrong' });
    expect(afterCredentialCode('passphrase_required', 'saved')).toEqual({ kind: 'passwordError', message: 'savedPasswordWrong' });
  });

  it('says damaged keys in the window, whichever password was tried', () => {
    expect(afterCredentialCode('invalid_credentials', 'typed')).toEqual({ kind: 'passwordError', message: 'damagedKeys' });
    expect(afterCredentialCode('invalid_credentials', 'saved')).toEqual({ kind: 'passwordError', message: 'damagedKeys' });
  });
});

describe('isCredentialErrorCode', () => {
  it('knows the three codes and nothing else', () => {
    expect(isCredentialErrorCode('passphrase_required')).toBe(true);
    expect(isCredentialErrorCode('bad_passphrase')).toBe(true);
    expect(isCredentialErrorCode('invalid_credentials')).toBe(true);
    expect(isCredentialErrorCode('backup.notABackup')).toBe(false);
    expect(isCredentialErrorCode(undefined)).toBe(false);
  });
});

describe('restoreNotices', () => {
  it('has nothing to say about a clean restore', () => {
    expect(restoreNotices({ restored: { config: true }, missingIcons: 0, missingPictures: 0, plugins: { restored: 2, awaiting: [] } }))
      .toEqual({ notices: [], awaiting: 0, signInAgain: false });
  });

  it('lists what is missing in a fixed order', () => {
    const told = restoreNotices({
      missingIcons: 2,
      missingPictures: 1,
      plugins: { awaiting: [{ moduleType: 'radar', name: 'Radar' }, { moduleType: 'tides', name: 'Tides' }] },
      credentials: { applied: ['secrets'] as never, skipped: ['auth', 'auth.ipRestrictAccess'] },
    });
    expect(told.notices).toEqual([
      { kind: 'missingIcons' },
      { kind: 'missingPictures' },
      { kind: 'pluginsAwaiting', count: 2, names: 'Radar, Tides' },
      { kind: 'ipRulesNotRestored' },
      { kind: 'loginNotRestored' },
    ]);
    expect(told.awaiting).toBe(2);
    expect(told.signInAgain).toBe(false);
  });

  it('names no plugin unless it can name every one', () => {
    const told = restoreNotices({ plugins: { awaiting: [{ moduleType: 'radar', name: 'Radar' }, { moduleType: 'tides' }] } });
    expect(told.notices).toEqual([{ kind: 'pluginsAwaitingUnnamed', count: 2 }]);
    expect(told.awaiting).toBe(2);
  });

  it('sends the browser to sign in again only when the password itself was restored', () => {
    expect(restoreNotices({ credentials: { applied: ['auth'] as never, skipped: [] } }).signInAgain).toBe(true);
    expect(restoreNotices({ credentials: { applied: [], skipped: ['auth'] } }).signInAgain).toBe(false);
    expect(restoreNotices({}).signInAgain).toBe(false);
  });

  it('takes no notice of the steps the hub could not finish', () => {
    expect(restoreNotices({ warnings: ['missingIcons'] })).toEqual({ notices: [], awaiting: 0, signInAgain: false });
  });
});

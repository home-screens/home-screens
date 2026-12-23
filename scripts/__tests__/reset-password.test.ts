import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import os from 'os';
import path from 'path';

/**
 * `home-screens-reset-password`, installed from scripts/reset-password.sh.
 *
 * It clears the password and keeps the display key and allowed networks.
 * People run it with sudo, so the file it writes is handed to the account
 * that owns the data folder: a root-owned auth.json with mode 600 is one
 * Home Screens cannot read, and then nobody can sign in. Becoming root is
 * not possible here, so the handover is run on its own with `chown` stood
 * in for, and the whole script is run as the folder's owner.
 */

const SCRIPT = path.join(process.cwd(), 'scripts', 'reset-password.sh');
const SOURCE = readFileSync(SCRIPT, 'utf-8');

/** A function's whole definition out of reset-password.sh. */
function definition(name: string): string {
  const start = SOURCE.indexOf(`${name}() {`);
  if (start < 0) throw new Error(`no ${name} in reset-password.sh`);
  const end = SOURCE.indexOf('\n}\n', start);
  return SOURCE.slice(start, end + 3);
}

const SAVED = {
  passwordHash: 'hash',
  salt: 'salt',
  cookieSecret: 'secret',
  displayToken: 'display-key',
  sessionEpoch: 1700000000,
  ipAllowlist: ['192.168.1.0/24'],
  ipBypassAuth: true,
  ipRestrictAccess: false,
};

let root: string;
let data: string;
let bin: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'reset-password-'));
  data = path.join(root, 'data');
  bin = path.join(root, 'bin');
  mkdirSync(data);
  mkdirSync(bin);
  writeFileSync(path.join(data, 'auth.json'), JSON.stringify(SAVED, null, 2));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A `chown` that writes its arguments to a file and exits with `status`. */
function standInChown(status: number): string {
  const calls = path.join(root, 'chown-calls');
  writeFileSync(path.join(bin, 'chown'), `#!/usr/bin/env bash\necho "$*" >> '${calls}'\nexit ${status}\n`);
  chmodSync(path.join(bin, 'chown'), 0o755);
  return calls;
}

function runScript(env: Record<string, string> = {}) {
  return spawnSync('bash', [SCRIPT], {
    encoding: 'utf-8',
    env: { ...process.env, HS_DATA_DIR: data, ...env },
  });
}

function savedAuth(): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(data, 'auth.json'), 'utf-8'));
}

describe('reset-password.sh', () => {
  it('clears the password and keeps the display key and allowed networks', () => {
    const result = runScript();
    expect(result.status, result.stderr).toBe(0);
    expect(savedAuth()).toEqual({
      passwordHash: null,
      salt: null,
      cookieSecret: null,
      displayToken: 'display-key',
      ipAllowlist: ['192.168.1.0/24'],
      ipBypassAuth: true,
      ipRestrictAccess: false,
      // Phones have to sign in to the account again from here on.
      phonesSignedOutAt: expect.closeTo(Date.now(), -5),
    });
    const written = statSync(path.join(data, 'auth.json'));
    expect(written.mode & 0o777).toBe(0o600);
    const folder = statSync(data);
    expect([written.uid, written.gid]).toEqual([folder.uid, folder.gid]);
    expect(readdirSync(data)).toEqual(['auth.json']);
  });

  it('signs no phone out when there was no password', () => {
    writeFileSync(path.join(data, 'auth.json'), JSON.stringify({ passwordHash: null, salt: null, cookieSecret: null, phonesSignedOutAt: 7 }));
    expect(runScript().status).toBe(0);
    expect(savedAuth().phonesSignedOutAt).toBe(7);
  });

  it('hands the new file to the account that owns the data folder', () => {
    const calls = standInChown(0);
    const file = path.join(data, '.auth.json.reset.1');
    writeFileSync(file, '{}');
    // As root, the folder's owner is somebody else; the stand-in owner says so.
    const result = spawnSync('bash', ['-c', [
      'set -euo pipefail',
      definition('hs_give_to_data_owner'),
      'hs_owner_of() { printf "1000:1000"; }',
      `hs_give_to_data_owner '${file}' '${data}'`,
    ].join('\n')], { encoding: 'utf-8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(calls, 'utf-8').trim()).toBe(`1000:1000 ${file}`);
  });

  it('reads the owner and group of the data folder as numbers', () => {
    const result = spawnSync('bash', ['-c', `${definition('hs_owner_of')}\nhs_owner_of '${data}'`], { encoding: 'utf-8' });
    const folder = statSync(data);
    expect(result.stdout).toBe(`${folder.uid}:${folder.gid}`);
  });

  it('leaves auth.json as it was when the new file cannot be handed over', () => {
    standInChown(1);
    const before = readFileSync(path.join(data, 'auth.json'), 'utf-8');
    const result = runScript({ PATH: `${bin}:${process.env.PATH}` });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Run this again with sudo/);
    expect(readFileSync(path.join(data, 'auth.json'), 'utf-8')).toBe(before);
    expect(readdirSync(data)).toEqual(['auth.json']);
  });
});

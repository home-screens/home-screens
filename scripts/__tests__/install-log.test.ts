import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import os from 'os';
import path from 'path';

/**
 * The installer keeps a log in the home folder so a failed install can be
 * shared. A retry with a mistyped option is turned away before the log is
 * started, so the log of the failure survives it. An unknown option is the
 * one path install.sh can take off a Pi: it stops at the option check, before
 * anything is installed.
 */

const INSTALL = path.join(process.cwd(), 'scripts', 'install.sh');

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'install-log-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('install.sh log', () => {
  it('keeps the last install log when an option is not understood', () => {
    const log = path.join(home, 'home-screens-install.log');
    writeFileSync(log, 'the install that failed\n');
    const result = spawnSync('bash', [INSTALL, '--help'], {
      encoding: 'utf-8',
      env: { ...process.env, HOME: home },
    });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/Unknown option: --help/);
    expect(readFileSync(log, 'utf-8')).toBe('the install that failed\n');
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { failedReadinessChecks } from '../readiness';
import { getDataRoot } from '../data-transaction';
import { getLatestSchemaVersion } from '../migrations';

/**
 * Real files in the test sandbox: the point of these checks is what the
 * account the hub runs as may open, which a mocked fs cannot say.
 */
const dataDir = path.join(getDataRoot(), 'data');
const configFile = path.join(dataDir, 'config.json');
const locked = path.join(dataDir, 'readiness-locked.json');
const lockedDir = path.join(dataDir, 'readiness-locked-dir');
// Root opens anything, so a refused file cannot be staged in a root shell.
const canRefuse = process.getuid?.() !== 0;

function saveConfig(config: unknown) {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(configFile, typeof config === 'string' ? config : JSON.stringify(config));
}

beforeEach(() => {
  saveConfig({ version: getLatestSchemaVersion(), settings: {}, screens: [] });
});
afterEach(() => {
  for (const target of [locked, lockedDir]) {
    try { chmodSync(target, 0o700); } catch { /* not made in this test */ }
    rmSync(target, { recursive: true, force: true });
  }
  rmSync(configFile, { force: true });
});

describe('failedReadinessChecks', () => {
  it('passes on settings this release reads', async () => {
    expect(await failedReadinessChecks()).toEqual([]);
  });

  it('passes on a hub that has never saved', async () => {
    rmSync(configFile, { force: true });
    expect(await failedReadinessChecks()).toEqual([]);
  });

  it('passes on settings an older release saved, once they are brought up', async () => {
    saveConfig({ version: 1, settings: {}, screens: [] });
    expect(await failedReadinessChecks()).toEqual([]);
  });

  it('passes on settings a newer release saved, which are shown and never changed', async () => {
    saveConfig({ version: getLatestSchemaVersion() + 5, settings: {}, screens: [] });
    expect(await failedReadinessChecks()).toEqual([]);
  });

  it('fails config when the settings are not JSON', async () => {
    saveConfig('{"version": 3, "screens": [');
    expect(await failedReadinessChecks()).toEqual(['config']);
  });

  it.runIf(canRefuse)('fails both checks when the settings file cannot be opened', async () => {
    chmodSync(configFile, 0o000);
    try {
      expect(await failedReadinessChecks()).toEqual(['config', 'data-files']);
    } finally {
      chmodSync(configFile, 0o600);
    }
  });

  it.runIf(canRefuse)('fails data-files when another file in the data folder cannot be opened', async () => {
    writeFileSync(locked, '{}');
    chmodSync(locked, 0o000);
    expect(await failedReadinessChecks()).toEqual(['data-files']);
  });

  it.runIf(canRefuse)('fails data-files when a folder in the data folder cannot be entered', async () => {
    mkdirSync(lockedDir);
    chmodSync(lockedDir, 0o000);
    expect(await failedReadinessChecks()).toEqual(['data-files']);
  });

  it.runIf(canRefuse)('leaves a half-written file alone', async () => {
    const tmp = `${locked}.123.tmp`;
    writeFileSync(tmp, '');
    chmodSync(tmp, 0o000);
    try {
      expect(await failedReadinessChecks()).toEqual([]);
    } finally {
      rmSync(tmp, { force: true });
    }
  });
});

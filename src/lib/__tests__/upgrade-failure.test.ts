import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { UPDATE_NEEDS_MB, readUpgradeFailure, stoppedBeforeAnyChange } from '../upgrade-failure';

describe('readUpgradeFailure', () => {
  it('reads a reason the update window has words for', () => {
    expect(readUpgradeFailure({ ok: false, error: 'x', code: 'offline' })).toEqual({ code: 'offline' });
    expect(readUpgradeFailure({ code: 'low-space', freeMb: 120.7, needMb: 400 })).toEqual({ code: 'low-space', freeMb: 120, needMb: 400 });
  });

  it('names nothing for a reason this release does not know, so the script\'s own line is shown', () => {
    expect(readUpgradeFailure({ code: 'sunspots' })).toBeUndefined();
    expect(readUpgradeFailure({ ok: false, error: 'x' })).toBeUndefined();
    expect(readUpgradeFailure(null)).toBeUndefined();
    expect(readUpgradeFailure('offline')).toBeUndefined();
  });

  it('names nothing for low room without the two numbers its sentence is made of', () => {
    expect(readUpgradeFailure({ code: 'low-space' })).toBeUndefined();
    expect(readUpgradeFailure({ code: 'low-space', freeMb: '120', needMb: 400 })).toBeUndefined();
  });

  it('keeps the numbers off every other reason', () => {
    expect(readUpgradeFailure({ code: 'download', freeMb: 1, needMb: 2 })).toEqual({ code: 'download' });
  });
});

describe('stoppedBeforeAnyChange', () => {
  it('is true only for the steps that leave the running version alone', () => {
    expect(['preflight', 'backup', 'download'].every(stoppedBeforeAnyChange)).toBe(true);
    expect(['migrate', 'deploy', 'setup-system', 'restart', 'error', ''].some(stoppedBeforeAnyChange)).toBe(false);
  });
});

describe('the room an update needs', () => {
  it('is the number upgrade.sh checks and reports', () => {
    const script = readFileSync(path.join(process.cwd(), 'scripts/upgrade.sh'), 'utf8');
    expect(script).toContain(`"\${available_kb}" -lt ${UPDATE_NEEDS_MB * 1024} ]`);
    expect(script).toContain(`\\"needMb\\":${UPDATE_NEEDS_MB}`);
  });
});

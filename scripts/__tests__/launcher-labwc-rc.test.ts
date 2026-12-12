import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import path from 'path';

/**
 * A display-only Pi's rc.xml was written once by install.sh with no touch
 * settings, so a rotated touchscreen there had its picture turned and its
 * touch not. The display launcher now hands the file to scripts/labwc-rc.sh,
 * the writer the hub uses. This pins when it may replace a file it did not
 * write: always, unless someone has put touch settings of their own in it.
 */

const LAUNCHER = readFileSync(path.join(process.cwd(), 'scripts', 'kiosk-launcher-display.sh'), 'utf-8');

function block(): string {
  const start = LAUNCHER.indexOf('if [ -f "${APP_DIR}/scripts/labwc-rc.sh" ]; then');
  const end = LAUNCHER.indexOf('labwc_at_least() {', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return LAUNCHER.slice(start, end);
}

function run(rc: string | null, helper = true): string[] {
  const root = mkdtempSync(path.join(tmpdir(), 'launcher-labwc-rc-'));
  try {
    const app = path.join(root, 'app');
    const home = path.join(root, 'home');
    const log = path.join(root, 'calls.log');
    mkdirSync(path.join(app, 'scripts'), { recursive: true });
    mkdirSync(path.join(home, '.config', 'labwc'), { recursive: true });
    if (helper) writeFileSync(path.join(app, 'scripts', 'labwc-rc.sh'), `echo "labwc-rc.sh $*" >> "${log}"\n`);
    const rcPath = path.join(home, '.config', 'labwc', 'rc.xml');
    if (rc !== null) writeFileSync(rcPath, rc);
    const script = `APP_DIR="${app}"\nLABWC_RC="${rcPath}"\n${block()}`;
    const r = spawnSync('bash', ['-c', script], { encoding: 'utf-8', env: { ...process.env, HOME: home } });
    expect(r.status, r.stderr).toBe(0);
    return existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n').map((l) => l.trim()) : [];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const OLD_INSTALLER_RC = '<?xml version="1.0"?>\n<labwc_config>\n  <windowRules>\n  </windowRules>\n</labwc_config>\n';

describe('the display launcher and rc.xml', () => {
  it("replaces the file an older install.sh wrote, so touch turns with the picture", () => {
    expect(run(OLD_INSTALLER_RC)).toEqual(['labwc-rc.sh --create']);
  });

  it('writes one where there is none', () => {
    expect(run(null)).toEqual(['labwc-rc.sh --create']);
  });

  it("leaves a file with someone's own touch settings to labwc-rc.sh's own rule", () => {
    // Without --create the script only rewrites a file that carries its mark.
    const own = OLD_INSTALLER_RC.replace('</labwc_config>', '  <libinput>\n    <device category="touch"><calibrationMatrix>0 1 0 -1 0 1</calibrationMatrix></device>\n  </libinput>\n</labwc_config>');
    expect(run(own)).toEqual(['labwc-rc.sh']);
  });

  it('does nothing until the script has arrived with an update', () => {
    expect(run(OLD_INSTALLER_RC, false)).toEqual([]);
  });
});

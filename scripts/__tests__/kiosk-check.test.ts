import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import path from 'path';

/**
 * scripts/system-files/kiosk-check.sh names the missing link when a wall is
 * black: the sign-in, labwc and Chromium run in no systemd unit, so the
 * service reads healthy the whole time. Each made-up Pi here is missing one
 * link, and the answer has to name that one and not the ones after it.
 */

const SCRIPT = path.join(process.cwd(), 'scripts', 'system-files', 'kiosk-check.sh');

interface Pi {
  autologin?: boolean;
  getty?: boolean;
  service?: boolean;
  signedIn?: boolean;
  labwc?: boolean;
  browser?: boolean;
  /** Output name to plugged in. Empty object: the kernel lists no outputs. */
  outputs?: Record<string, boolean>;
  previous?: string;
}

function check(pi: Pi): { report: string; reason: string; result: string; logged: string[] } {
  const root = mkdtempSync(path.join(tmpdir(), 'kiosk-check-'));
  try {
    const bin = path.join(root, 'bin');
    mkdirSync(bin);
    const log = path.join(root, 'logger.log');
    const stub = (name: string, body: string) => {
      writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(path.join(bin, name), 0o755);
    };
    const up = (v: boolean | undefined) => (v === false ? 'exit 3' : 'exit 0');
    stub('systemctl', `case "$*" in *getty@tty1*) ${up(pi.getty)} ;; *home-screens.service*) ${up(pi.service)} ;; esac; exit 3`);
    stub('pgrep', `case "$*" in *"-t tty1"*) ${up(pi.signedIn)} ;; *"-x labwc"*) ${up(pi.labwc)} ;; *chrom*) ${up(pi.browser)} ;; esac; exit 1`);
    stub('logger', `shift 2; echo "$*" >> "${log}"`);
    const autologin = path.join(root, 'autologin.conf');
    if (pi.autologin !== false) {
      writeFileSync(autologin, '[Service]\nExecStart=\nExecStart=-/sbin/agetty --autologin hs --noclear %I $TERM\n');
    }
    const drm = path.join(root, 'drm');
    mkdirSync(drm);
    for (const [name, connected] of Object.entries(pi.outputs ?? { 'HDMI-A-1': true, 'HDMI-A-2': false, 'Writeback-1': false })) {
      mkdirSync(path.join(drm, `card1-${name}`));
      writeFileSync(path.join(drm, `card1-${name}`, 'status'), connected ? 'connected\n' : 'disconnected\n');
    }
    const out = path.join(root, 'kiosk-check.txt');
    if (pi.previous) writeFileSync(out, `result: ok\n${pi.previous}\n`);
    const r = spawnSync('bash', [SCRIPT], {
      encoding: 'utf-8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HS_KIOSK_CHECK_FILE: out, HS_AUTOLOGIN_CONF: autologin, HS_DRM_ROOT: drm },
    });
    expect(r.status, r.stderr).toBe(0);
    const report = readFileSync(out, 'utf-8');
    const lines = report.split('\n');
    return {
      report,
      result: lines[0].replace('result: ', ''),
      reason: lines[1],
      logged: existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n') : [],
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('kiosk-check.sh', () => {
  it('says so when the whole chain is running', () => {
    const r = check({});
    expect(r.result).toBe('ok');
    expect(r.reason).toBe("The screen's browser is running.");
    expect(r.report).toContain('screen plugged in: yes (HDMI-A-1)');
    expect(r.report).toContain('signs in by itself as: hs');
  });

  it('names the sign-in when it is not running', () => {
    const r = check({ getty: false, signedIn: false, labwc: false, browser: false });
    expect(r.result).toBe('problem');
    expect(r.reason).toMatch(/sign-in on the screen is not running/);
  });

  it('names the automatic sign-in when nobody is signed in', () => {
    expect(check({ signedIn: false, labwc: false, browser: false }).reason).toMatch(/Nobody is signed in/);
  });

  it('names labwc when the user is signed in and it is not there', () => {
    expect(check({ labwc: false, browser: false }).reason).toMatch(/window system \(labwc\) is not running/);
  });

  it('names the browser when labwc runs without it', () => {
    expect(check({ browser: false }).reason).toMatch(/browser \(Chromium\) is not/);
  });

  it('names the service when the browser has nothing to show', () => {
    expect(check({ service: false }).reason).toMatch(/Home Screens service is not/);
  });

  it('names the screen when everything runs and nothing is plugged in', () => {
    const r = check({ outputs: { 'HDMI-A-1': false, 'HDMI-A-2': false } });
    expect(r.result).toBe('problem');
    expect(r.reason).toMatch(/no screen is plugged in/);
  });

  it('gives each answer a code the editor can say in any language', () => {
    const code = (pi: Pi) => /^code: (\S+)$/m.exec(check(pi).report)?.[1];
    expect(code({})).toBe('ok');
    expect(code({ autologin: false })).toBe('not-set-up');
    expect(code({ getty: false, signedIn: false, labwc: false, browser: false })).toBe('no-sign-in');
    expect(code({ signedIn: false, labwc: false, browser: false })).toBe('not-signed-in');
    expect(code({ labwc: false, browser: false })).toBe('no-desktop');
    expect(code({ browser: false })).toBe('no-browser');
    expect(code({ service: false })).toBe('no-service');
    expect(code({ outputs: { 'HDMI-A-1': false } })).toBe('no-screen');
  });

  it('does not blame the screen on a computer that lists no outputs', () => {
    expect(check({ outputs: {} }).result).toBe('ok');
  });

  it('says a computer with no automatic sign-in is not set up as a screen', () => {
    const r = check({ autologin: false });
    expect(r.result).toBe('not-set-up');
    expect(r.report).toContain('signs in by itself as: nobody');
  });

  it('writes to the journal when the answer changes, and only then', () => {
    expect(check({ browser: false }).logged).toEqual(['problem: The window system is running but the browser (Chromium) is not. It may be stopping as soon as it starts.']);
    expect(check({ previous: "The screen's browser is running." }).logged).toEqual([]);
    expect(check({ previous: 'The window system is running but the browser (Chromium) is not. It may be stopping as soon as it starts.' }).logged).toEqual(["ok: The screen's browser is running."]);
  });
});

import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'fs';
import { spawnSync } from 'child_process';
import { tmpdir } from 'os';
import path from 'path';

/**
 * scripts/splash-orientation.sh keeps one word on the kernel command line so
 * the startup picture is turned the way the screen is. The file it edits is
 * the one a Pi cannot start without, so what it may and may not do to that
 * line is pinned here against a made-up Pi.
 */

const SCRIPT = path.join(process.cwd(), 'scripts', 'splash-orientation.sh');
const BASE = 'console=tty1 root=PARTUUID=b704a5dd-02 rootwait quiet splash';

function fn(call: string): string {
  const r = spawnSync('bash', ['-c', `source "${SCRIPT}"; ${call}`], { encoding: 'utf-8' });
  return r.stdout.replace(/\n$/, '');
}

interface Pi {
  cmdline?: string | null;
  /** Output name to whether a screen is plugged in, in the kernel's order. */
  outputs?: Record<string, boolean>;
  kioskConf?: string;
  env?: Record<string, string>;
}

function run(pi: Pi, args: string[] = []): { status: number | null; out: string; cmdline: string | null } {
  const root = mkdtempSync(path.join(tmpdir(), 'splash-orientation-'));
  try {
    const app = path.join(root, 'app');
    mkdirSync(path.join(app, 'scripts'), { recursive: true });
    mkdirSync(path.join(app, 'data'), { recursive: true });
    writeFileSync(path.join(app, 'scripts', 'splash-orientation.sh'), readFileSync(SCRIPT));
    if (pi.kioskConf !== undefined) writeFileSync(path.join(app, 'data', 'kiosk.conf'), pi.kioskConf);
    const drm = path.join(root, 'drm');
    mkdirSync(drm);
    for (const [name, connected] of Object.entries(pi.outputs ?? { 'HDMI-A-1': true, 'HDMI-A-2': false })) {
      mkdirSync(path.join(drm, `card1-${name}`));
      writeFileSync(path.join(drm, `card1-${name}`, 'status'), connected ? 'connected\n' : 'disconnected\n');
    }
    const cmdline = path.join(root, 'cmdline.txt');
    if (pi.cmdline !== null) writeFileSync(cmdline, `${pi.cmdline ?? BASE}\n`);
    const r = spawnSync('bash', [path.join(app, 'scripts', 'splash-orientation.sh'), ...args], {
      encoding: 'utf-8',
      env: { ...process.env, HS_CHROOT: '', HS_CMDLINE_FILE: cmdline, HS_DRM_ROOT: drm, ...pi.env },
    });
    let after: string | null = null;
    try { after = readFileSync(cmdline, 'utf-8'); } catch { /* no file */ }
    return { status: r.status, out: r.stdout.trim(), cmdline: after };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('which word goes with which rotation', () => {
  it.each([
    ['90', 'left_side_up'],
    ['180', 'upside_down'],
    ['270', 'right_side_up'],
    ['normal', ''],
    ['', ''],
    ['flipped-90', ''],
    ['sideways', ''],
  ])('%s is %s', (transform, word) => {
    expect(fn(`hs_panel_orientation_for_transform "${transform}"`)).toBe(word);
  });
});

describe('editing the command line', () => {
  const apply = (text: string, connector: string, word: string) => fn(`hs_apply_splash_orientation "${text}" "${connector}" "${word}"`);

  it('adds the word at the end', () => {
    expect(apply(BASE, 'HDMI-A-1', 'left_side_up')).toBe(`${BASE} video=HDMI-A-1:panel_orientation=left_side_up`);
  });

  it('replaces an older word and leaves one', () => {
    const before = `${BASE} video=HDMI-A-1:panel_orientation=left_side_up`;
    expect(apply(before, 'HDMI-A-1', 'right_side_up')).toBe(`${BASE} video=HDMI-A-1:panel_orientation=right_side_up`);
  });

  it('takes the word out when there is no rotation', () => {
    expect(apply(`${BASE} video=HDMI-A-1:panel_orientation=left_side_up`, '', '')).toBe(BASE);
  });

  it("leaves someone's own video setting alone", () => {
    const own = `${BASE} video=HDMI-A-1:1920x1080@60`;
    expect(apply(own, 'HDMI-A-1', 'left_side_up')).toBe(`${own} video=HDMI-A-1:panel_orientation=left_side_up`);
    expect(apply(`${BASE} video=HDMI-A-1:1920x1080@60,panel_orientation=left_side_up`, '', '')).toContain('1920x1080@60,panel_orientation');
  });

  it('keeps a star or a glob in the line as written', () => {
    expect(apply(`${BASE} foo=*`, '', '')).toBe(`${BASE} foo=*`);
  });
});

describe('splash-orientation.sh', () => {
  it('names the screen that is plugged in', () => {
    const r = run({ outputs: { 'HDMI-A-1': false, 'HDMI-A-2': true } }, ['90']);
    expect(r.cmdline).toBe(`${BASE} video=HDMI-A-2:panel_orientation=left_side_up\n`);
    expect(r.out).toBe('changed');
  });

  it('reads the rotation from kiosk.conf when none is given', () => {
    const r = run({ kioskConf: 'DISPLAY_MODE="1920x1080"\nDISPLAY_TRANSFORM="270"\n' });
    expect(r.cmdline).toBe(`${BASE} video=HDMI-A-1:panel_orientation=right_side_up\n`);
  });

  it('says nothing and writes nothing on a second run', () => {
    const already = `${BASE} video=HDMI-A-1:panel_orientation=left_side_up`;
    const r = run({ cmdline: already }, ['90']);
    expect(r.out).toBe('');
    expect(r.cmdline).toBe(`${already}\n`);
  });

  it('takes the word out when the screen goes back to landscape', () => {
    const r = run({ cmdline: `${BASE} video=HDMI-A-1:panel_orientation=left_side_up`, kioskConf: 'DISPLAY_MODE="1920x1080"\n' });
    expect(r.cmdline).toBe(`${BASE}\n`);
  });

  it('leaves a landscape Pi that never had the word byte for byte', () => {
    // The stock line starts with a space on some images; an untouched Pi keeps it.
    const r = run({ cmdline: ` ${BASE}` }, ['normal']);
    expect(r.cmdline).toBe(` ${BASE}\n`);
    expect(r.out).toBe('');
  });

  it('changes nothing when no screen is plugged in', () => {
    const r = run({ outputs: { 'HDMI-A-1': false } }, ['90']);
    expect(r.cmdline).toBe(`${BASE}\n`);
    expect(r.status).toBe(0);
  });

  it('does not run code from kiosk.conf', () => {
    const r = run({ kioskConf: 'DISPLAY_TRANSFORM="$(touch /tmp/splash-orientation-pwned)90"\n' });
    expect(r.cmdline).toBe(`${BASE}\n`);
  });

  it('does nothing in an image build, or with no command line file', () => {
    expect(run({ env: { HS_CHROOT: '1' } }, ['90']).cmdline).toBe(`${BASE}\n`);
    const missing = run({ cmdline: null }, ['90']);
    expect(missing.status).toBe(0);
    expect(missing.cmdline).toBeNull();
  });

  it('never writes an empty line', () => {
    const r = run({ cmdline: 'video=HDMI-A-1:panel_orientation=left_side_up' }, ['normal']);
    expect(r.cmdline).toBe('video=HDMI-A-1:panel_orientation=left_side_up\n');
  });
});

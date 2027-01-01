import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import { OLD, NEW, CONFIG, boot, kernels, at, calls, state, config, flag, stub, run } from './helpers/made-up-pi';

/**
 * scripts/system-update.sh, run whole against a made-up Pi, up to the restart.
 * What matters most is what it must never do, and that the Pi can start at
 * every point where the power could go.
 */

describe('check', () => {
  it('counts the updates, adds up the download and lists the versions', () => {
    const answer = run('check').answer();
    expect(answer).toMatchObject({ ok: true, count: 2, bytes: 1_500_000 });
    expect(answer.packages[0]).toEqual({ name: 'openssl', from: '3.5.7', to: '3.5.10' });
    expect(answer.packages[2]).toEqual({ name: `linux-image-${NEW}`, from: '', to: '6.18.65' });
  });

  it('says it could not look, rather than that nothing is waiting, with no connection', () => {
    flag('lists-fail', 'Err:1 http://archive.raspberrypi.com trixie InRelease\n  Temporary failure resolving\n');
    expect(run('check').answer()).toEqual({ ok: false, reason: 'offline' });
  });

  it('does not blame the connection for a broken source or another installer', () => {
    flag('lists-fail', 'Hit:1 http://archive.raspberrypi.com trixie InRelease\nErr:2 https://added.example stable InRelease\n  NO_PUBKEY 1234\n');
    expect(run('check').answer().reason).toBe('source');
    flag('lists-fail', 'E: Could not get lock /var/lib/apt/lists/lock. It is held by process 1\n');
    expect(run('check').answer().reason).toBe('busy');
  });
});

describe('start', () => {
  it('runs in a unit of its own that nothing kills', () => {
    expect(run('start').answer()).toEqual({ ok: true });
    const call = calls().find((c) => c.includes('systemd-run'))!;
    expect(call).toContain('KillMode=process');
    expect(call).toContain('SendSIGKILL=no');
  });

  it('refuses while one is running or a Home Screens update is settling', () => {
    flag('unit-active');
    expect(run('start').answer().reason).toBe('running');
    rmSync(at('unit-active'));
    flag('finalizing', 'home-screens-finalize-1.service\n');
    expect(run('start').answer().reason).toBe('app-update');
  });
});

describe('run', () => {
  it('installs, then starts the new kernel once with tryboot', () => {
    run('run');
    expect(state()).toMatchObject({ stage: 'restart', count: 2, total: 3, trial: true, bytes: 1_500_000 });
    expect(calls().at(-1)).toBe('reboot [0 tryboot]');
    const tryboot = readFileSync(path.join(boot, 'tryboot.txt'), 'utf-8');
    expect(tryboot).toContain('os_prefix=hs-try/');
    expect(tryboot).toContain('kernel_watchdog_timeout=60');
    expect(tryboot).not.toMatch(/^auto_initramfs/m);
    expect(readFileSync(path.join(boot, 'hs-try/cmdline.txt'), 'utf-8')).toBe('root=PARTUUID=1 rootwait panic=10 hs_update_try=1\n');
    expect(readFileSync(path.join(boot, 'hs-try/kernel8.img'), 'utf-8')).toBe('new kernel');
    expect(config()).toContain('os_prefix=hs-old/');
    expect(readFileSync(path.join(boot, 'hs-old/kernel8.img'), 'utf-8')).toBe('old kernel');
  });

  it('starts from the copy of the old boot files already while installing', () => {
    run('run');
    expect(readFileSync(at('config-during'), 'utf-8')).toContain('os_prefix=hs-old/');
    expect(readFileSync(at('old-during/kernel8.img'), 'utf-8')).toBe('old kernel');
    expect(readFileSync(at('old-during/overlays/README'), 'utf-8')).toBe('overlays');
    expect(JSON.parse(readFileSync(at('state-during'), 'utf-8'))).toMatchObject({ stage: 'install', touched: true });
  });

  it('never removes anything and puts no time limit on the install', () => {
    run('run');
    const all = calls().join('\n');
    expect(all).not.toMatch(/full-upgrade|dist-upgrade|autoremove|allow-releaseinfo-change/);
    const install = calls().filter((c) => c.startsWith('sudo env') && c.includes(' upgrade ') && !/ -s | --print-uris | --download-only /.test(c));
    expect(install).toHaveLength(1);
    expect(install[0]).not.toContain('timeout ');
    expect(install[0]).toContain('--force-confold');
  });

  it('restarts the plain way when no boot file changed', () => {
    flag('same-kernel');
    run('run');
    expect(state()).toMatchObject({ stage: 'restart', trial: false });
    expect(calls().at(-1)).toBe('reboot []');
    expect(config()).toBe(CONFIG);
  });

  it.each([
    ['no room', () => flag('free', '1000'), 'space'],
    ['no room for boot files', () => flag('boot-free', '1000'), 'boot-space'],
    ['a package would be removed', () => flag('plan', 'Remv vim [9]\nInst a [1] (2 x)\n'), 'would-remove'],
    ['a kernel of the owner\'s own', () => writeFileSync(path.join(boot, 'config.txt'), 'kernel=mine.img\n'), 'unusual-boot'],
    ['a kernel we do not know', () => flag('uname', '6.18.34-custom'), 'unusual-boot'],
    ['a newer kernel already waiting for a restart', () => writeFileSync(path.join(boot, 'kernel8.img'), 'newer'), 'restart-first'],
    ['no connection', () => flag('lists-fail', 'Err:1 http://a InRelease\n'), 'offline'],
    ['another installer at work', () => { flag('dpkg-lock'); flag('locks', `1: POSIX ADVISORY WRITE 1 b3:02:${statSync(at('dpkg-lock')).ino} 0 EOF\n`); }, 'busy'],
    ['a start somebody set up with tryboot', () => writeFileSync(path.join(boot, 'tryboot.txt'), 'kernel=mine\n'), 'unusual-boot'],
    ['a start somebody set up with autoboot', () => writeFileSync(path.join(boot, 'autoboot.txt'), '[all]\n'), 'unusual-boot'],
    ['a trial start nobody finished', () => flag('cmdline', 'root=1 hs_update_try=1\n'), 'restart-first'],
    ['the download stops', () => flag('download-fails'), 'download'],
    ['somebody presses Stop', () => flag('press-stop'), 'stopped'],
  ])('changes nothing when there is %s', (_name, arrange, reason) => {
    arrange();
    const before = config();
    run('run');
    expect(state()).toMatchObject({ stage: 'finished', result: 'failed', reason, touched: false });
    expect(config()).toBe(before);
    expect(existsSync(at('config-during'))).toBe(false);
    expect(calls().join('\n')).not.toContain('reboot');
  });

  it.each([
    ['the install fails', 'install-fails', 'install'],
    ['a package is left waiting for another', 'install-breaks', 'install'],
    ['the new kernel did not reach the boot partition', 'boot-not-written', 'boot-files'],
  ])('does not restart when %s, and still starts from the copy', (_name, file, reason) => {
    flag(file, 'x');
    run('run');
    expect(state()).toMatchObject({ result: 'failed', reason, touched: true });
    expect(calls().join('\n')).not.toContain('reboot');
    expect(config()).toContain('os_prefix=hs-old/');
  });

  it('finishes an interrupted install even with nothing left to download', () => {
    flag('install-fails');
    run('run');
    rmSync(at('install-fails'));
    flag('plan', '');
    run('run');
    expect(calls().join('\n')).toContain('dpkg --configure -a');
    expect(state()).toMatchObject({ stage: 'restart', trial: true });
    expect(readFileSync(path.join(boot, 'hs-old/kernel8.img'), 'utf-8')).toBe('old kernel');
  });

  it('puts right a package cut off from its other half, and then goes on', () => {
    flag('install-breaks');
    run('run');
    rmSync(at('install-breaks'));
    run('run');
    expect(calls().some((c) => / -f install /.test(c) && !/ -s /.test(c))).toBe(true);
    expect(state()).toMatchObject({ stage: 'restart', trial: true, again: true });
  });

  it('never lets a repair remove a package', () => {
    flag('unmet');
    flag('fix-plan', 'Remv chromium [1]\n');
    run('run');
    expect(calls().some((c) => / -f install /.test(c) && !/ -s /.test(c))).toBe(false);
    expect(state()).toMatchObject({ reason: 'broken-package', touched: false });
  });

  it('leaves a Pi as it was when a program was broken before and cannot be repaired', () => {
    flag('unmet');
    flag('cannot-fix');
    run('run');
    expect(state()).toMatchObject({ result: 'failed', reason: 'broken-package', touched: false });
    expect(config()).toBe(CONFIG);
    expect(existsSync(path.join(boot, 'hs-old'))).toBe(false);
    expect(existsSync(at('config-during'))).toBe(false);
  });

  it('copies the working boot files before a repair, which can write a new kernel', () => {
    flag('unmet');
    flag('fix-brings-kernel');
    flag('plan', '');
    run('run');
    expect(readFileSync(at('config-during-repair'), 'utf-8')).toContain('os_prefix=hs-old/');
    expect(JSON.parse(readFileSync(at('state-during-repair'), 'utf-8'))).toMatchObject({ stage: 'repair', touched: true });
    expect(readFileSync(path.join(boot, 'hs-old/kernel8.img'), 'utf-8')).toBe('old kernel');
    expect(state()).toMatchObject({ stage: 'restart', trial: true });
    expect(calls().at(-1)).toBe('reboot [0 tryboot]');
  });

  it('can finish after the running kernel was put out again under the same version', () => {
    flag('install-fails');
    run('run');
    writeFileSync(path.join(kernels, `vmlinuz-${OLD}`), 'old kernel, built again');
    rmSync(at('install-fails'));
    run('run');
    expect(state()).toMatchObject({ stage: 'restart', trial: true });
  });

  it('does not trust a copy that is no longer whole', () => {
    flag('install-fails');
    run('run');
    writeFileSync(path.join(boot, 'hs-old/kernel8.img'), 'damaged');
    run('run');
    expect(state()).toMatchObject({ result: 'failed', reason: 'unusual-boot' });
  });

  it('obeys a Stop pressed just before installing', () => {
    // The last thing that runs in the download stage.
    flag('wall');
    stub('sleep', 'touch "$A/data/system-update.stop"');
    run('run');
    expect(state()).toMatchObject({ reason: 'stopped', touched: false });
    expect(config()).toBe(CONFIG);
    expect(existsSync(at('config-during'))).toBe(false);
  });

  it('asks for room to install even when everything is downloaded', () => {
    // 3000 KB of packages, 50000 KB of a new one and the margin.
    flag('free', '204000');
    run('run');
    expect(state()).toMatchObject({ reason: 'space', freeKb: 204000 });
    expect(state().needKb).toBeGreaterThanOrEqual(3000 + 50000 + 153600);
  });

  it('removes the packages it installed and no others, and keeps them while the install is unfinished', () => {
    const files = ['openssl_3.5.10_arm64.deb', 'linux-image-rpi-v8_1%3a6.18.65-1+rpt1_arm64.deb', 'tzdata_2026b_all.deb'];
    const others = ['openssl_3.5.7_arm64.deb', 'vim_9_arm64.deb'];
    mkdirSync(at('archives'));
    for (const file of [...files, ...others]) writeFileSync(at('archives', file), 'deb');
    flag('plan', 'Inst openssl [3.5.7] (3.5.10 Raspberry Pi:stable [arm64])\nInst linux-image-rpi-v8:arm64 [1:6.18.34] (1:6.18.65-1+rpt1 Raspberry Pi:stable [arm64]) []\nInst tzdata (2026b Debian:13/stable [all])\n');
    flag('install-fails');
    run('run');
    expect(readdirSync(at('archives'))).toHaveLength(5);
    rmSync(at('install-fails'));
    run('run');
    expect(readdirSync(at('archives')).sort()).toEqual(others);
  });

  it('does not restart when the record cannot be written', () => {
    stub('mv', 'case "$*" in *system-update.json*) grep -q \'"stage":"restart"\' "$A/data/system-update.json.tmp" && exit 1 ;; esac; exec /bin/mv "$@"');
    run('run');
    expect(calls().join('\n')).not.toContain('reboot');
  });
});

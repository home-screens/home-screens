import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { OLD, NEW, CONFIG, app, boot, kernels, at, calls, state, config, flag, stub, run, restart } from './helpers/made-up-pi';

/**
 * scripts/system-update.sh after the restart: keep the new kernel or go back.
 * Apart from system-update.test.ts so the two run side by side.
 */

describe('settle', () => {
  it('keeps the new kernel once Home Screens answers, and leaves nothing behind', () => {
    run('run');
    restart('trial');
    flag('healthy');
    run('settle');
    expect(state()).toMatchObject({ stage: 'finished', result: 'ok' });
    expect(config()).toBe(CONFIG);
    for (const left of ['hs-old', 'hs-try', 'tryboot.txt']) expect(existsSync(path.join(boot, left))).toBe(false);
    expect(existsSync(at('units/home-screens-system-update-settle.service'))).toBe(false);
  });

  it('waits for the wall too when there was one', () => {
    flag('wall');
    run('run');
    restart('trial');
    flag('healthy');
    rmSync(at('wall'));
    run('settle');
    expect(calls().at(-1)).toBe('reboot []');
  });

  it('wants to hear from the wall again when it did before, not only see the browser', () => {
    const beat = path.join(app, 'data/system-update-wall');
    flag('wall');
    stub('sleep', `touch ${JSON.stringify(beat)}`);
    run('run');
    expect(state().beat).toBe(true);
    restart('trial');
    flag('healthy');
    stub('sleep', ':');
    run('settle');
    expect(calls().at(-1)).toBe('reboot []');

    stub('sleep', `touch ${JSON.stringify(beat)}`);
    run('settle');
    expect(state().result).toBe('ok');
  });

  it('does not keep a kernel that lost a network card', () => {
    run('run');
    expect(state().nets).toBe('wlan0');
    restart('trial');
    flag('healthy');
    rmSync(at('net/wlan0'), { recursive: true });
    run('settle');
    expect(calls().at(-1)).toBe('reboot []');
    expect(config()).toContain('os_prefix=hs-old/');
  });

  it('is not satisfied with one good look', () => {
    run('run');
    restart('trial');
    stub('curl', 'n=$(cat "$R/looks" 2>/dev/null || echo 0); echo $((n+1)) > "$R/looks"; [ $((n % 2)) -eq 0 ] && printf 200 || printf 000');
    run('settle');
    expect(calls().at(-1)).toBe('reboot []');
  });

  it('calls it done when the power went while tidying up after a good trial', () => {
    run('run');
    writeFileSync(path.join(boot, 'config.txt'), CONFIG);
    restart('plain');
    flag('uname', NEW);
    run('settle');
    expect(state()).toMatchObject({ stage: 'finished', result: 'ok' });
    expect(existsSync(path.join(boot, 'hs-old'))).toBe(false);
    expect(existsSync(path.join(app, 'data/system-update-failed-kernel'))).toBe(false);
  });

  it('judges a trial start even when the record never said it was coming', () => {
    run('run');
    const file = path.join(app, 'data/system-update.json');
    writeFileSync(file, readFileSync(file, 'utf-8').replace('"stage":"restart"', '"stage":"install"').replace('"trial":true', '"trial":false'));
    restart('trial');
    flag('healthy');
    run('settle');
    expect(state()).toMatchObject({ stage: 'finished', result: 'ok' });
    expect(config()).toBe(CONFIG);
  });

  it('goes back when Home Screens never answers, offers one more try, and then leaves that kernel alone', () => {
    run('run');
    restart('trial');
    run('settle');
    expect(calls().at(-1)).toBe('reboot []');
    expect(config()).toContain('os_prefix=hs-old/');

    restart('plain');
    flag('boot-id', 'boot-three\n');
    flag('healthy');
    run('settle');
    expect(state()).toMatchObject({ stage: 'finished', result: 'went-back', reason: 'once' });
    expect(config()).toContain('os_prefix=hs-old/');
    expect(existsSync(path.join(boot, 'tryboot.txt'))).toBe(false);

    // Nothing is left to install, but the kernel still waits for its start.
    flag('plan', '');
    expect(run('check').answer()).toMatchObject({ count: 1, packages: [{ name: 'linux-image', from: OLD, to: NEW }] });
    run('run');
    expect(state()).toMatchObject({ stage: 'restart', trial: true });
    flag('boot-id', 'boot-four\n');
    run('settle');
    expect(state()).toMatchObject({ stage: 'finished', result: 'went-back', reason: '' });

    expect(run('check').answer().count).toBe(0);
    run('run');
    expect(state()).toMatchObject({ stage: 'finished', result: 'ok', reason: 'nothing' });
    expect(config()).toContain('os_prefix=hs-old/');

    // The same version built again is another kernel.
    writeFileSync(path.join(kernels, `vmlinuz-${NEW}`), 'newer build');
    writeFileSync(path.join(boot, 'kernel8.img'), 'newer build');
    expect(run('check').answer().count).toBe(1);
  });

  it('says it went back when the new kernel crashed by itself', () => {
    run('run');
    restart('plain');
    run('settle');
    expect(state().result).toBe('went-back');
  });

  it('keeps an edit made to config.txt in between', () => {
    run('run');
    writeFileSync(path.join(boot, 'config.txt'), `${config()}dtoverlay=mine\n`);
    restart('trial');
    flag('healthy');
    run('settle');
    expect(config()).toBe(`${CONFIG}dtoverlay=mine\n`);
  });

  it('does nothing before the restart has happened', () => {
    run('run');
    run('settle');
    expect(state().stage).toBe('restart');
  });
});

describe('stop', () => {
  it('works while downloading and not while installing', () => {
    run('run');
    const file = path.join(app, 'data/system-update.json');
    const saved = readFileSync(file, 'utf-8');
    writeFileSync(file, saved.replace('"stage":"restart"', '"stage":"download"'));
    expect(run('stop').answer()).toEqual({ ok: true });
    rmSync(path.join(app, 'data/system-update.stop'));
    writeFileSync(file, saved.replace('"stage":"restart"', '"stage":"install"'));
    expect(run('stop').answer()).toEqual({ ok: false, reason: 'too-late' });
    expect(existsSync(path.join(app, 'data/system-update.stop'))).toBe(false);
  });
});

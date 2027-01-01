import { beforeEach, afterEach } from 'vitest';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import os from 'os';
import path from 'path';

/**
 * A made-up Pi for the tests of scripts/system-update.sh: a boot partition
 * in a folder, and stubs for apt-get, dpkg, sudo, systemd and reboot. Importing
 * this gives each test a fresh one.
 */

export const OLD = '6.18.34+rpt-rpi-v8';
export const NEW = '6.18.65+rpt-rpi-v8';
export const CONFIG = '# mine\ndtparam=audio=on\nauto_initramfs=1\n\n[pi4]\narm_boost=1\n';

export let root: string;
export let app: string;
export let bin: string;
export let boot: string;
export let kernels: string;

export const at = (...parts: string[]) => path.join(root, ...parts);
export const calls = () => (existsSync(at('calls')) ? readFileSync(at('calls'), 'utf-8').trim().split('\n') : []);
export const state = () => JSON.parse(readFileSync(path.join(app, 'data/system-update.json'), 'utf-8'));
export const config = () => readFileSync(path.join(boot, 'config.txt'), 'utf-8');
export const flag = (name: string, value = '') => writeFileSync(at(name), value);

export function stub(name: string, body: string) {
  writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path.join(bin, name), 0o755);
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'system-update-'));
  app = at('current');
  bin = at('bin');
  boot = at('firmware');
  kernels = at('boot');
  for (const dir of [path.join(app, 'data'), path.join(app, 'scripts/lib'), bin, path.join(boot, 'overlays'), kernels, at('units'), at('net/wlan0/device')]) {
    mkdirSync(dir, { recursive: true });
  }
  cpSync('scripts/system-update.sh', path.join(app, 'scripts/system-update.sh'));
  cpSync('scripts/lib/common.sh', path.join(app, 'scripts/lib/common.sh'));

  writeFileSync(path.join(boot, 'config.txt'), CONFIG);
  writeFileSync(path.join(boot, 'cmdline.txt'), 'root=PARTUUID=1 rootwait\n');
  writeFileSync(path.join(boot, 'kernel8.img'), 'old kernel');
  writeFileSync(path.join(boot, 'initramfs8'), 'old initramfs');
  writeFileSync(path.join(boot, 'bcm2711-rpi-4-b.dtb'), 'old dtb');
  writeFileSync(path.join(boot, 'overlays/README'), 'overlays');
  writeFileSync(path.join(kernels, `vmlinuz-${OLD}`), 'old kernel');
  writeFileSync(path.join(kernels, `initrd.img-${OLD}`), 'old initramfs');
  flag('boot-id', 'boot-one\n');
  flag('cmdline', 'root=PARTUUID=1\n');
  flag('uname', OLD);
  flag('plan', `Inst openssl [3.5.7] (3.5.10 Raspberry Pi:stable [arm64])\nInst linux-image-rpi-v8 [6.18.34] (6.18.65 Raspberry Pi:stable [arm64])\nInst linux-image-${NEW} (6.18.65 Raspberry Pi:stable [arm64])\n`);

  stub('sudo', 'while [[ "${1:-}" == -* ]]; do shift; done; echo "sudo $*" >> "$R/calls"; exec "$@"');
  stub('timeout', 'shift; exec "$@"');
  stub('uname', '[ "${1:-}" = "-r" ] && cat "$R/uname" || echo Linux');
  stub('df', 'f=8000000; case "$*" in *firmware*) [ -e "$R/boot-free" ] && f=$(cat "$R/boot-free");; *) [ -e "$R/free" ] && f=$(cat "$R/free");; esac; printf "Avail\\n%s\\n" "$f"');
  stub('pgrep', '[ -e "$R/wall" ]');
  stub('pkill', 'echo "pkill $*" >> "$R/calls"');
  stub('sync', ':');
  stub('sleep', ':');
  stub('curl', 'if [ -e "$R/healthy" ]; then printf 200; else printf 000; fi');
  stub('reboot', 'echo "reboot [$*]" >> "$R/calls"');
  stub('systemctl', '[ "$1" = "is-active" ] && { [ -e "$R/unit-active" ]; exit; }; [ "$1" = "list-units" ] && { cat "$R/finalizing" 2>/dev/null; exit 0; }; exit 0');
  stub('systemd-run', 'exit 0');
  stub('dpkg', '[ "$1" = "--audit" ] && cat "$R/audit" 2>/dev/null; exit 0');
  stub('apt-cache', 'echo "Package: openssl"; echo "Size: 1024000"; echo "Installed-Size: 9000000"; echo "Package: linux-image-6.18.65+rpt-rpi-v8"; echo "Size: 2048000"; echo "Installed-Size: 50000"');
  stub('apt-get', [
    'case " $* " in',
    '  *" update "*) [ ! -e "$R/lists-fail" ] || { cat "$R/lists-fail"; exit 100; } ;;',
    '  *" check "*) [ ! -e "$R/unmet" ] || exit 100 ;;',
    '  *" -s -f "*) cat "$R/fix-plan" 2>/dev/null ;;',
    // What a repair can do: set up a kernel that was only unpacked.
    '  *" -f install "*)',
    '    cp "$HS_BOOT_DIR/config.txt" "$R/config-during-repair"; cp "$A/data/system-update.json" "$R/state-during-repair"',
    '    [ -e "$R/cannot-fix" ] || rm -f "$R/unmet" "$R/audit"',
    `    if [ -e "$R/fix-brings-kernel" ]; then printf "new kernel" > "$HS_KERNEL_DIR/vmlinuz-${NEW}"; printf "new initramfs" > "$HS_KERNEL_DIR/initrd.img-${NEW}"; printf "new kernel" > "$HS_BOOT_DIR/kernel8.img"; printf "new initramfs" > "$HS_BOOT_DIR/initramfs8"; fi ;;`,
    '  *" -s "*) cat "$R/plan" ;;',
    '  *" --print-uris "*) echo "\'http://a/x.deb\' x.deb 1000000 SHA256:1"; echo "\'http://a/y.deb\' y.deb 500000 SHA256:2" ;;',
    '  *" --download-only "*)',
    '    [ -e "$R/press-stop" ] && touch "$A/data/system-update.stop"',
    '    [ -e "$R/download-fails" ] && exit 100',
    '    echo "dlstatus:1:54.8:Retrieving file 1 of 2" ;;',
    '  *)',
    // What a power cut would find at this moment.
    '    cp "$HS_BOOT_DIR/config.txt" "$R/config-during"; cp -r "$HS_BOOT_DIR/hs-old" "$R/old-during"',
    '    cp "$A/data/system-update.json" "$R/state-during"',
    '    [ -e "$R/install-breaks" ] && { touch "$R/unmet"; exit 100; }',
    '    [ -e "$R/install-fails" ] && exit 100',
    '    echo "pmstatus:openssl:40.0:Installing"; echo "Setting up openssl (3.5.10) ..."; echo "Setting up linux-image (6.18.65) ..."',
    `    if [ ! -e "$R/same-kernel" ]; then`,
    `      printf "new kernel" > "$HS_KERNEL_DIR/vmlinuz-${NEW}"; printf "new initramfs" > "$HS_KERNEL_DIR/initrd.img-${NEW}"`,
    '      printf "new initramfs" > "$HS_BOOT_DIR/initramfs8"',
    '      [ -e "$R/boot-not-written" ] || printf "new kernel" > "$HS_BOOT_DIR/kernel8.img"',
    '    fi ;;',
    'esac',
    'echo "apt-get $*" >> "$R/calls"',
  ].join('\n'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

export function run(action: string) {
  const result = spawnSync('bash', [path.join(app, 'scripts/system-update.sh'), action], {
    encoding: 'utf-8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      R: root,
      A: app,
      HS_BOOT_DIR: boot,
      HS_KERNEL_DIR: kernels,
      HS_UNIT_DIR: at('units'),
      HS_BOOT_ID_PATH: at('boot-id'),
      HS_CMDLINE_PATH: at('cmdline'),
      HS_SETTLE_ATTEMPTS: '6',
      HS_SETTLE_GOOD: '3',
      HS_NET_DIR: at('net'),
      HS_ARCHIVES_DIR: at('archives'),
      HS_DPKG_LOCK: at('dpkg-lock'),
      HS_LOCKS_PATH: at('locks'),
    },
  });
  return { ...result, answer: () => JSON.parse(result.stdout.trim().split('\n').pop()!) };
}

/** The Pi comes up again: on the files the firmware would choose. */
export function restart(kind: 'trial' | 'plain') {
  flag('boot-id', 'boot-two\n');
  flag('cmdline', kind === 'trial' ? readFileSync(path.join(boot, 'hs-try/cmdline.txt'), 'utf-8') : 'root=PARTUUID=1\n');
  flag('uname', kind === 'trial' ? NEW : OLD);
}

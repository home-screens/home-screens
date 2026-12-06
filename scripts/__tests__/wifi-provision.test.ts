import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The image's WiFi step joins the network named in wifi.txt, or the one typed
 * into Raspberry Pi Imager, which arrives as cloud-init network config in one
 * of two layouts. The script lives inside the image build's final stage, so
 * these tests lift it out and run it against a made-up boot drive, with
 * `nmcli`, `raspi-config`, `logger` and `chown` stood in on PATH.
 */
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const finalize = readFileSync(path.join(repo, 'image-creation/scripts/99-finalize.sh'), 'utf8');
const script = /<< 'WPEOF'\n([\s\S]*?)\nWPEOF\n/.exec(finalize)?.[1] ?? '';

const CABLE_ONLY = 'network:\n  version: 2\n  ethernets:\n    eth0:\n      dhcp4: true\n      dhcp6: true\n      optional: true\n';

let directory: string;
let boot: string;
let conns: string;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'hs-wifi-'));
  boot = path.join(directory, 'boot');
  conns = path.join(directory, 'conns');
  const bin = path.join(directory, 'bin');
  for (const dir of [boot, bin, path.join(directory, 'run')]) mkdirSync(dir);
  writeFileSync(path.join(directory, 'wifi-provision.sh'), script);
  // One argument per line, so a name with spaces is still one argument.
  writeFileSync(
    path.join(bin, 'nmcli'),
    `#!/bin/sh\nif [ "$1" = "--offline" ]; then printf '%s\\n' "$@" > "${directory}/nmcli.args"; echo "[connection]"; fi\nexit 0\n`,
    { mode: 0o755 },
  );
  writeFileSync(path.join(bin, 'raspi-config'), `#!/bin/sh\necho "$@" > "${directory}/country"\n`, { mode: 0o755 });
  writeFileSync(path.join(bin, 'logger'), `#!/bin/sh\nshift 2\necho "$@" >> "${directory}/journal"\n`, { mode: 0o755 });
  writeFileSync(path.join(bin, 'chown'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function run() {
  const result = spawnSync('bash', [path.join(directory, 'wifi-provision.sh')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${path.join(directory, 'bin')}:${process.env.PATH}`,
      HS_WIFI_BOOT_DIR: boot,
      HS_WIFI_CONN_DIR: conns,
      HS_WIFI_RUN_DIR: path.join(directory, 'run'),
    },
  });
  expect(result.status).toBe(0);
  const read = (name: string) => (existsSync(path.join(directory, name)) ? readFileSync(path.join(directory, name), 'utf8') : '');
  const args = read('nmcli.args').split('\n');
  const after = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  return {
    saved: existsSync(path.join(conns, 'preconfigured.nmconnection')),
    ssid: after('ssid'),
    psk: after('wifi-sec.psk'),
    hidden: after('802-11-wireless.hidden'),
    country: read('country').trim(),
    journal: read('journal'),
    networkConfig: read('boot/network-config'),
  };
}

/** What Imager 2.x writes: under `network:`, with the cable beside it. */
function imager2(ssid: string, rest: string[], country = 'GB') {
  return [
    'network:', '  version: 2', '  ethernets:', '    eth0:', '      dhcp4: true', '      dhcp6: true', '      optional: true',
    '  wifis:', '    wlan0:', '      dhcp4: true', `      regulatory-domain: "${country}"`,
    '      access-points:', `        ${ssid}:`, ...rest.map((line) => `          ${line}`), '      optional: true', '',
  ].join('\n');
}

it('carries the script', () => {
  expect(script).toContain('imager_wifi()');
});

describe('WiFi typed into Raspberry Pi Imager', () => {
  it('joins the network from Imager 2.x and takes the password off the card', () => {
    writeFileSync(path.join(boot, 'network-config'), imager2('"Our House"', ['password: "correct horse"']));
    const result = run();
    expect(result).toMatchObject({ saved: true, ssid: 'Our House', psk: 'correct horse', hidden: undefined });
    expect(result.country).toBe('nonint do_wifi_country GB');
    expect(result.networkConfig).toBe(CABLE_ONLY);
    expect(result.journal).toContain("Saved network 'Our House' and took it out of network-config");
  });

  it('joins the network from Imager 1.x, with the country from the kernel command line', () => {
    const psk = 'a'.repeat(64);
    writeFileSync(
      path.join(boot, 'network-config'),
      ['version: 2', 'wifis:', '  renderer: networkd', '  wlan0:', '    dhcp4: true', '    optional: true',
        '    access-points:', '      "Attic":', `        password: "${psk}"`, '        hidden: true', ''].join('\n'),
    );
    writeFileSync(path.join(boot, 'cmdline.txt'), 'console=tty1 root=PARTUUID=1 rootwait cfg80211.ieee80211_regdom=DK quiet\n');
    const result = run();
    expect(result).toMatchObject({ saved: true, ssid: 'Attic', psk, hidden: 'yes' });
    expect(result.country).toBe('nonint do_wifi_country DK');
  });

  it('keeps quotes, backslashes, spaces and accents in the name and password', () => {
    writeFileSync(
      path.join(boot, 'network-config'),
      imager2('" Café \\"5G\\" \\\\ = "', ['password: "p\\"a\\\\ss wörd "']),
    );
    expect(run()).toMatchObject({ saved: true, ssid: ' Café "5G" \\ = ', psk: 'p"a\\ss wörd ' });
  });

  it('joins a network with no password', () => {
    writeFileSync(path.join(boot, 'network-config'), imager2('"Guest"', ['auth:', '  key-management: none']));
    expect(run()).toMatchObject({ saved: true, ssid: 'Guest', psk: undefined });
  });

  it('leaves a password of the wrong length on the card and says so', () => {
    const file = imager2('"Our House"', ['password: "short"']);
    writeFileSync(path.join(boot, 'network-config'), file);
    const result = run();
    expect(result.saved).toBe(false);
    expect(result.networkConfig).toBe(file);
    expect(result.journal).toContain('Leaving the WiFi from Raspberry Pi Imager in place');
  });

  it('leaves a file it cannot read in place and points at wifi.txt', () => {
    const file = 'network:\n  wifis:\n    wlan0:\n      dhcp4: true\n';
    writeFileSync(path.join(boot, 'network-config'), file);
    const result = run();
    expect(result.saved).toBe(false);
    expect(result.networkConfig).toBe(file);
    expect(result.journal).toContain('Use wifi.txt instead');
  });

  it('does nothing with the cable-only file the image ships', () => {
    writeFileSync(path.join(boot, 'network-config'), CABLE_ONLY);
    expect(run()).toMatchObject({ saved: false, journal: '', networkConfig: CABLE_ONLY });
  });
});

describe('wifi.txt', () => {
  it('still joins its network and is removed', () => {
    writeFileSync(path.join(boot, 'wifi.txt'), 'SSID=Our House\r\nPASSWORD=correct horse\r\nCOUNTRY=dk\r\nHIDDEN=true');
    const result = run();
    expect(result).toMatchObject({ saved: true, ssid: 'Our House', psk: 'correct horse', hidden: 'yes' });
    expect(result.country).toBe('nonint do_wifi_country DK');
    expect(existsSync(path.join(boot, 'wifi.txt'))).toBe(false);
  });

  it('wins over Imager, whose network stays on the card untouched', () => {
    const file = imager2('"From Imager"', ['password: "imager-password"']);
    writeFileSync(path.join(boot, 'network-config'), file);
    writeFileSync(path.join(boot, 'wifi.txt'), 'SSID=From File\nPASSWORD=file-password\n');
    const result = run();
    expect(result).toMatchObject({ saved: true, ssid: 'From File', psk: 'file-password', networkConfig: file });
  });
});

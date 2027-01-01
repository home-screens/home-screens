import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import os from 'os';
import path from 'path';

/**
 * scripts/system-files/wifi-watchdog.sh, which setup-system installs at
 * /usr/local/bin/wifi-watchdog.sh and a timer runs every two minutes.
 *
 * When the gateway does not answer, or the WiFi is down altogether, it
 * escalates: NetworkManager reconnect, then an interface cycle, then a driver
 * reload. Run here against stubs that log every call and answer as the test
 * says.
 */

const WATCHDOG = path.join(process.cwd(), 'scripts', 'system-files', 'wifi-watchdog.sh');

let root: string;
let bin: string;
let log: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'wifi-watchdog-'));
  bin = path.join(root, 'bin');
  log = path.join(root, 'calls.log');
  mkdirSync(bin);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function stub(name: string, body: string) {
  writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`);
  chmodSync(path.join(bin, name), 0o755);
}

const HOME = '11111111-1111-1111-1111-111111111111';
const CABIN = '22222222-2222-2222-2222-222222222222';
const KITCHEN = 'AA:AA:AA:AA:AA:01';
const ATTIC = 'AA:AA:AA:AA:AA:02';
const WIFI_ROUTE = 'default via 192.168.1.1 dev wlan0 proto dhcp metric 600';
const CABLE_ROUTE = 'default via 192.168.1.1 dev eth0 proto dhcp metric 100';

interface Scene {
  /** What each successive look at the default route finds; the last one stays. '' is none. */
  routes?: string[];
  /** What each successive ping answers (true for reachable); after the last one, unreachable. */
  pings?: boolean[];
  /** nmcli's UUID:TYPE:DEVICE lines for what is connected now. */
  active?: string[];
  /** nmcli's TIMESTAMP:UUID:TYPE:AUTOCONNECT lines for what is saved. */
  saved?: string[];
  devices?: string[];
  radio?: 'enabled' | 'disabled';
  reason?: string;
  /** When the editor's pause ends, in seconds from now. */
  pausedFor?: number;
  /** lsmod's last column for brcmfmac: what keeps it in use. */
  driverUsedBy?: string;
  driverStays?: boolean;
  /** How long ago each drop was, in seconds. */
  drops?: number[];
  dropReason?: string;
  signal?: number;
  /** Whether the Pi is on an access point at all. */
  linked?: boolean | 'not known';
  /** nmcli's BSSID:SIGNAL:SSID lines for what is in range. */
  near?: string[];
  /** What the connection is held to, in memory or on the card; left as the last run had it when not given. */
  heldTo?: string;
  boot?: string;
}

/** Run the watchdog once. Its state folder stays for a second run in the same test. */
function run({
  routes = [WIFI_ROUTE],
  pings = [],
  active = [`${HOME}:802-11-wireless:wlan0`],
  saved = [`100:${HOME}:802-11-wireless:yes`],
  devices = ['eth0:ethernet', 'wlan0:wifi', 'lo:loopback'],
  radio = 'enabled',
  reason = '0 (No reason given)',
  pausedFor,
  driverUsedBy = '',
  driverStays = false,
  drops = [],
  dropReason = 'reason=3 locally_generated=1',
  signal = -63,
  linked = true,
  near = [`${KITCHEN}:80:Home`, `${ATTIC}:72:Home`],
  heldTo,
  boot = 'boot-1',
}: Scene = {}) {
  const file = (name: string, lines: string[]) => {
    writeFileSync(path.join(root, name), lines.map((line) => `${line}\n`).join(''));
    return path.join(root, name);
  };
  const pauseFile = path.join(root, 'pause');
  rmSync(pauseFile, { force: true });
  rmSync(log, { force: true });
  if (pausedFor !== undefined) writeFileSync(pauseFile, String(Date.now() + pausedFor * 1000));

  const routeFile = file('routes', routes);
  const pingFile = file('pings', pings.map((ok) => (ok ? '0' : '1')));
  // Takes the first line off a file; `keep` leaves the last one there.
  const next = (from: string, keep: boolean) =>
    `line=$(head -n 1 "${from}"); ${keep ? `[ "$(wc -l < "${from}")" -gt 1 ] && ` : ''}{ tail -n +2 "${from}" > "${from}.next"; mv "${from}.next" "${from}"; }`;
  stub('ip', `${next(routeFile, true)}; [ -n "$line" ] && echo "$line"; exit 0`);
  stub('ping', `${next(pingFile, false)}; exit "\${line:-1}"`);
  // The journal answers by the time it is asked from, as the real one does.
  const now = Math.floor(Date.now() / 1000);
  const dropFile = file('drops', drops.map((ago) => `${now - ago} wlan0: CTRL-EVENT-DISCONNECTED bssid=aa ${dropReason}`));
  stub('journalctl', `for a in "$@"; do case "$a" in @*) from="\${a#@}" ;; esac; done; awk -v from="$from" '$1 >= from {sub(/^[0-9]+ /, ""); print}' "${dropFile}"`);
  if (linked === 'not known') stub('iw', 'exit 1');
  else stub('iw', !linked ? 'echo "Not connected."' : `printf 'Connected to ${KITCHEN.toLowerCase()} (on wlan0)\\n\\tSSID: Home\\n\\tsignal: ${signal} dBm\\n'`);
  const held = path.join(root, 'held');
  if (heldTo !== undefined) writeFileSync(held, heldTo);
  const escaped = `sed 's/:/\\\\:/g' "${held}" 2>/dev/null`;
  stub('nmcli', `case "$*" in
  "connection modify "*) printf '%s' "\${@: -1}" > "${held}" ;;
  "-g 802-11-wireless.bssid connection show "*) ${escaped} ;;
  "-g 802-11-wireless.ssid connection show "*) echo Home ;;
  "-t -e no -f BSSID,SIGNAL,SSID device wifi list ifname wlan0 --rescan no") cat "${file('near', near)}" ;;
  "-t -f DEVICE,TYPE device") cat "${file('devices', devices)}" ;;
  "-t -f WIFI radio") echo "${radio}" ;;
  "-g GENERAL.REASON device show wlan0") echo "${reason}" ;;
  "-t -f UUID,TYPE,DEVICE connection show --active") cat "${file('active', active)}" ;;
  "-t -f TIMESTAMP,UUID,TYPE,AUTOCONNECT connection show") cat "${file('saved', saved)}" ;;
esac
exit 0`);
  stub('lsmod', `echo "brcmfmac 393216 1 ${driverUsedBy}"; echo "brcmutil 49152 1 brcmfmac"`);
  stub('modprobe', driverStays ? '[ "$1" != "-r" ]' : '');
  for (const name of ['logger', 'sleep']) stub(name, '');

  const result = spawnSync('bash', [WATCHDOG], {
    encoding: 'utf-8',
    env: {
      ...process.env,
      PATH: `${bin}:/usr/bin:/bin`,
      WIFI_WATCHDOG_STATE_DIR: root,
      WIFI_WATCHDOG_PAUSE_FILE: pauseFile,
      WIFI_WATCHDOG_HOLD_FILE: path.join(root, 'hold'),
      WIFI_WATCHDOG_BOOT_ID_FILE: file('boot', [boot]),
    },
  });
  const calls = existsSync(log) ? readFileSync(log, 'utf-8').trim().split('\n') : [];
  return {
    status: result.status,
    stderr: result.stderr,
    /** What it did to the network, without what it only looked at. */
    acts: calls.filter((c) => /^(modprobe|nmcli (connection up|connection modify|device (disconnect|connect|set)))/.test(c)).map((c) => c.trimEnd()),
    /** The access point the connection is held to now. */
    held: existsSync(held) ? readFileSync(held, 'utf-8') : '',
    messages: calls.filter((c) => c.startsWith('logger ')).map((c) => c.replace(/^logger -t wifi-watchdog /, '')),
  };
}

const UP = `nmcli connection up uuid ${HOME}`;
const CYCLE = ['nmcli device disconnect wlan0', 'nmcli device connect wlan0', 'nmcli device set wlan0 autoconnect yes'];
const RELOAD = ['modprobe -r brcmfmac', 'modprobe brcmfmac'];
const BY_A_PERSON = '39 (Device disconnected by user or client)';

describe('wifi-watchdog.sh', () => {
  it('is quiet while the gateway answers', () => {
    expect(run({ pings: [true] })).toEqual({ status: 0, stderr: '', acts: [], held: '', messages: [] });
  });

  it('asks a second time before it reconnects, so a busy moment cuts nobody off', () => {
    expect(run({ pings: [false, true] })).toMatchObject({ status: 0, acts: [], messages: [] });
  });

  it('asks a second time also when it cannot tell whether it is on an access point', () => {
    expect(run({ linked: 'not known', pings: [false, true] }).acts).toEqual([]);
  });

  it('does not wait for a second answer when it is on no access point', () => {
    expect(run({ linked: false, pings: [false, true] }).acts).toEqual([UP]);
  });

  it('reconnects through NetworkManager first', () => {
    const { status, acts, messages } = run({ pings: [false, false, true] });
    expect(status).toBe(0);
    expect(acts).toEqual([UP]);
    expect(messages).toEqual(['Gateway unreachable, attempting NM reconnect', 'Reconnected via NM']);
  });

  it('cycles the interface when the reconnect did not help', () => {
    const { status, acts, messages } = run({ pings: [false, false, false, true] });
    expect(status).toBe(0);
    expect(acts).toEqual([UP, ...CYCLE]);
    expect(messages.at(-1)).toBe('Reconnected via interface cycle');
  });

  it('reloads the driver as the last resort and brings the connection up again', () => {
    const { acts, messages } = run();
    expect(acts).toEqual([UP, ...CYCLE, ...RELOAD, UP]);
    expect(messages).toEqual([
      'Gateway unreachable, attempting NM reconnect',
      'NM reconnect failed, cycling wlan0',
      'Interface cycle failed, reloading brcmfmac',
      'Driver reloaded, connection attempt sent',
    ]);
  });

  it('takes out what keeps the driver in use first', () => {
    expect(run({ driverUsedBy: 'brcmfmac_cyw' }).acts).toContain('modprobe -r brcmfmac_cyw brcmfmac');
    rmSync(path.join(root, 'wifi-watchdog-reloaded'));
    expect(run({ driverUsedBy: 'brcmfmac_cyw,brcmfmac_wcc' }).acts).toContain('modprobe -r brcmfmac_cyw brcmfmac_wcc brcmfmac');
  });

  it('says so when the driver could not be reloaded, and connects all the same', () => {
    const { acts, messages } = run({ driverStays: true });
    expect(acts).toEqual([UP, ...CYCLE, ...RELOAD, UP]);
    expect(messages.at(-1)).toBe('Driver could not be reloaded, connection attempt sent');
  });

  it('does not reload the driver again within ten minutes', () => {
    run();
    expect(run().acts).toEqual([UP, ...CYCLE]);
    writeFileSync(path.join(root, 'wifi-watchdog-reloaded'), String(Math.floor(Date.now() / 1000) - 601));
    expect(run().acts).toEqual([UP, ...CYCLE, ...RELOAD, UP]);
  });

  it('gives up with an error when there is no WiFi connection to bring up', () => {
    const { status, acts } = run({ active: [], saved: [`100:${HOME}:802-3-ethernet:yes`] });
    expect(status).toBe(1);
    expect(acts).toEqual([]);
  });

  describe('with the WiFi down altogether', () => {
    const down: Scene = { routes: [''], active: [] };

    it('brings it up again', () => {
      const { status, acts, messages } = run({ ...down, routes: ['', '', WIFI_ROUTE], pings: [true] });
      expect(status).toBe(0);
      expect(acts).toEqual([UP]);
      expect(messages).toEqual(['WiFi is down, attempting NM reconnect', 'Reconnected via NM']);
    });

    it('goes on to the next steps when that did not help', () => {
      expect(run(down).acts).toEqual([UP, ...CYCLE, ...RELOAD, UP]);
    });

    it('leaves it alone when it comes up by itself a moment later', () => {
      expect(run({ ...down, routes: ['', WIFI_ROUTE] })).toMatchObject({ status: 0, acts: [], messages: [] });
    });

    it('leaves it alone when somebody disconnected it', () => {
      expect(run({ ...down, reason: BY_A_PERSON })).toMatchObject({ status: 0, acts: [] });
    });

    it('goes on trying when it was the watchdog that disconnected it', () => {
      run(down);
      expect(run({ ...down, reason: BY_A_PERSON }).acts).toEqual([UP, ...CYCLE]);
    });

    it('takes a disconnect as a person\'s again once the WiFi has worked', () => {
      run(down);
      run({ pings: [true] });
      expect(run({ ...down, reason: BY_A_PERSON }).acts).toEqual([]);
    });

    it('leaves it alone when WiFi is turned off', () => {
      expect(run({ ...down, radio: 'disabled' })).toMatchObject({ status: 0, acts: [] });
    });

    it('does nothing on a machine without WiFi', () => {
      expect(run({ ...down, devices: ['eth0:ethernet'] })).toMatchObject({ status: 0, acts: [] });
    });
  });

  describe('with two saved networks', () => {
    const saved = [`100:${HOME}:802-11-wireless:yes`, `900:${CABIN}:802-11-wireless:yes`, '950:33333333-3333-3333-3333-333333333333:802-11-wireless:no'];

    it('reconnects the one in use', () => {
      expect(run({ saved, pings: [false, false, true] }).acts).toEqual([UP]);
      expect(run({ saved, active: [`${CABIN}:802-11-wireless:wlan0`], pings: [false, false, true] }).acts).toEqual([`nmcli connection up uuid ${CABIN}`]);
    });

    it('with none in use, takes the last one used that may connect by itself', () => {
      expect(run({ saved, active: [], routes: ['', '', WIFI_ROUTE], pings: [true] }).acts).toEqual([`nmcli connection up uuid ${CABIN}`]);
    });
  });

  it('leaves a Pi on a cable alone', () => {
    expect(run({ routes: [CABLE_ROUTE] })).toMatchObject({ status: 0, acts: [], messages: [] });
  });

  describe('while the editor changes the network', () => {
    it('stands down', () => {
      expect(run({ pausedFor: 180 })).toMatchObject({ status: 0, acts: [], messages: [] });
    });

    it('carries on once the pause has run out', () => {
      expect(run({ pausedFor: -1, pings: [false, false, true] }).acts).toEqual([UP]);
    });

    it('does not take a pause no editor would write', () => {
      expect(run({ pausedFor: 86_400, pings: [false, false, true] }).acts).toEqual([UP]);
    });
  });

  describe('between two access points', () => {
    const HOLD = `nmcli connection modify --temporary ${HOME} 802-11-wireless.bssid ${KITCHEN}`;
    const FREE = `nmcli connection modify ${HOME} 802-11-wireless.bssid`;
    const restless: Scene = { pings: [true, true], drops: [3000, 1500, 60] };
    const aWhileAgo = (name: string, seconds: number) =>
      writeFileSync(path.join(root, name), String(Math.floor(Date.now() / 1000) - seconds));

    it('stays with the one it is on after three drops in an hour', () => {
      const { acts, held, messages } = run(restless);
      expect(acts).toEqual([HOLD, UP]);
      expect(held).toBe(KITCHEN);
      expect(messages).toEqual([`WiFi dropped 3 times in an hour, staying with access point ${KITCHEN}`]);
    });

    it.each<[string, Scene]>([
      ['after two drops', { drops: [1500, 60] }],
      ['when one of three was longer ago', { drops: [3700, 1500, 60] }],
      ['when it was the access point that ended it', { dropReason: 'reason=7' }],
      ['with only one access point in range', { near: [`${KITCHEN}:80:Home`, `${ATTIC}:90:Home: upstairs`] }],
      ['with a weak signal', { signal: -71 }],
      ['when somebody chose an access point', { heldTo: ATTIC }],
      ['on a cable', { routes: [CABLE_ROUTE] }],
      ['while the editor changes the network', { pausedFor: 180 }],
    ])('does not stay %s', (_, scene) => {
      expect(run({ ...restless, ...scene }).acts).toEqual([]);
    });

    it('does not count what it did itself', () => {
      aWhileAgo('wifi-watchdog-acted', 1000);
      expect(run(restless).acts).toEqual([]);
    });

    it('lets go at once when the one it stays with does not answer after all', () => {
      const { acts, held } = run({ ...restless, pings: [true, false] });
      expect(acts).toEqual([HOLD, UP, FREE, UP]);
      expect(held).toBe('');
    });

    it('is quiet while that one works', () => {
      run(restless);
      expect(run({ pings: [true] })).toMatchObject({ acts: [], held: KITCHEN, messages: [] });
    });

    it('lets go before anything else when the WiFi is down', () => {
      run(restless);
      const { acts, held, messages } = run({ routes: ['', '', WIFI_ROUTE], active: [], pings: [true] });
      expect(acts).toEqual([FREE, UP]);
      expect(held).toBe('');
      expect(messages[0]).toBe(`Letting go of access point ${KITCHEN}: WiFi is down`);
    });

    it('lets go when the router does not answer', () => {
      run(restless);
      expect(run({ pings: [false, false, true] })).toMatchObject({ acts: [FREE, UP], held: '' });
    });

    it('stays free for an hour after letting go', () => {
      run(restless);
      run({ pings: [false, false, true] });
      rmSync(path.join(root, 'wifi-watchdog-acted'));
      expect(run(restless).acts).toEqual([]);
      aWhileAgo('wifi-watchdog-let-go', 3601);
      expect(run(restless).acts).toEqual([HOLD, UP]);
    });

    it('lets go of one that is weak three times in a row', () => {
      run(restless);
      const weak: Scene = { pings: [true], signal: -76 };
      expect(run(weak).acts).toEqual([]);
      expect(run(weak).acts).toEqual([]);
      expect(run({ pings: [true] }).acts).toEqual([]);
      expect(run(weak).acts).toEqual([]);
      expect(run(weak).acts).toEqual([]);
      expect(run(weak).acts).toEqual([FREE, UP]);
    });

    it('starts free after a restart, also when a saved change put the hold on the card', () => {
      run(restless);
      expect(run({ pings: [true], boot: 'boot-2' })).toMatchObject({ acts: [FREE], held: '' });
      expect(run({ pings: [true], boot: 'boot-2' }).acts).toEqual([]);
    });

    it('leaves a choice somebody made since alone', () => {
      run(restless);
      expect(run({ pings: [true], heldTo: ATTIC })).toMatchObject({ acts: [], held: ATTIC });
      expect(run({ pings: [false, false, true] })).toMatchObject({ acts: [UP], held: ATTIC });
    });

    it('frees the connection it held when another network is in use', () => {
      run(restless);
      expect(run({ pings: [true], active: [`${CABIN}:802-11-wireless:wlan0`] })).toMatchObject({ acts: [FREE], held: '' });
    });
  });
});

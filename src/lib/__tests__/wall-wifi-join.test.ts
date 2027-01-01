/**
 * The hub's side of Wi-Fi setup on its own touchscreen: who may ask, which
 * adapter is used, and what a failed join leaves behind.
 *
 * `wall-request` is the real one here (the route's own tests mock it), so
 * "the hub's own screen" is read from the stamped headers a request really
 * carries. The hub's address, sudo, the install's abilities and nmcli are
 * mocked.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { facts } = vi.hoisted(() => ({
  facts: { lanAddress: null as string | null, sudoReady: true, systemSettings: true, hubScreen: true },
}));

vi.mock('../hub-address', () => ({ pickLanIpv4: vi.fn(() => facts.lanAddress) }));
vi.mock('../sudo-grant', () => ({
  ensureSudo: vi.fn(async () => (facts.sudoReady ? { ok: true } : { ok: false, needsPassword: true, error: 'needs password' })),
}));
vi.mock('../host-capabilities', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host-capabilities')>()),
  getHostCapabilities: vi.fn(() => ({
    install: 'device', selfUpdate: true, restartApp: true, restartDevice: true,
    hubScreen: facts.hubScreen, systemSettings: facts.systemSettings,
  })),
}));
vi.mock('../network-commands', () => ({
  nmcli: vi.fn(async () => ''),
  nmcliSudo: vi.fn(async () => ''),
  listWifiProfiles: vi.fn(async () => []),
  readConnectionIpv4Settings: vi.fn(async () => ({ method: 'auto' })),
}));
const scan = vi.hoisted(() => ({ networks: [] as { ssid: string; security: string; signal: number }[], fails: false }));
vi.mock('../wifi-scan', () => ({
  scanWifi: vi.fn(async () => {
    if (scan.fails) throw new Error('no scan');
    return scan.networks;
  }),
}));
vi.mock('child_process', () => ({
  execFile: () => ({
    stdin: { write: vi.fn(), end: vi.fn() },
    on: (event: string, handler: () => void) => {
      if (event === 'close') queueMicrotask(handler);
    },
  }),
}));

import { CLIENT_IP_HEADER, FORWARDED_HEADER } from '../client-ip';
import { REMOTE_HEADER } from '../remote-request';
import { nmcli, nmcliSudo, listWifiProfiles } from '../network-commands';
import { ensureSudo } from '../sudo-grant';
import { findWifiAdapter, joinFromWall, wallWifiRefusal } from '../wall-wifi-join';

const mockNmcli = vi.mocked(nmcli);
const mockNmcliSudo = vi.mocked(nmcliSudo);
const mockListProfiles = vi.mocked(listWifiProfiles);

const NEW_UUID = '11111111-2222-3333-4444-555555555555';
const EXISTING_UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

/** A request as the server stamps it: the real peer address, and whether a proxy passed it on. */
function requestFrom(ip: string | null, over: { forwarded?: string | null; remote?: string; extra?: Record<string, string> } = {}): Request {
  const headers = new Headers(over.extra);
  if (ip !== null) headers.set(CLIENT_IP_HEADER, ip);
  const forwarded = over.forwarded === undefined ? '0' : over.forwarded;
  if (forwarded !== null) headers.set(FORWARDED_HEADER, forwarded);
  headers.set(REMOTE_HEADER, over.remote ?? '0');
  return new Request('http://localhost/api/display/wifi', { method: 'POST', headers });
}

const ownScreen = () => requestFrom('127.0.0.1');

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(facts, { lanAddress: null, sudoReady: true, systemSettings: true, hubScreen: true });
  mockListProfiles.mockResolvedValue([]);
  Object.assign(scan, { networks: [], fails: false });
  mockNmcliSudo.mockImplementation(async (args: string[]) =>
    args[1] === 'add' ? `Connection 'x' (${NEW_UUID}) successfully added.\n` : '',
  );
});

describe('wallWifiRefusal', () => {
  it('lets the screen plugged into a hub with no network set up Wi-Fi', async () => {
    expect(await wallWifiRefusal(ownScreen())).toBeNull();
    expect(await wallWifiRefusal(requestFrom('::1'))).toBeNull();
  });

  it.each([
    ['another device on the home network', requestFrom('192.168.1.50')],
    ['a request a proxy on the hub passed on', requestFrom('127.0.0.1', { forwarded: '1' })],
    ['a request nobody stamped', requestFrom(null, { forwarded: null })],
    ['a request that came through the remote door', requestFrom('127.0.0.1', { remote: '1' })],
    ['a caller that only says it is the hub', requestFrom('192.168.1.50', { extra: { 'x-forwarded-for': '127.0.0.1', 'x-real-ip': '127.0.0.1', host: 'localhost' } })],
  ])('refuses %s as not this screen, and never tries sudo for it', async (_who, request) => {
    expect(await wallWifiRefusal(request)).toBe('wifi.notThisScreen');
    expect(vi.mocked(ensureSudo)).not.toHaveBeenCalled();
  });

  it('refuses every caller where the hub has no screen of its own, a loopback one included', async () => {
    // A Docker hub's port forwarding can present outside callers as local.
    facts.hubScreen = false;
    expect(await wallWifiRefusal(ownScreen())).toBe('wifi.notThisScreen');
  });

  it('refuses its own screen once the hub is on the home network: Settings, behind the sign-in, is the way then', async () => {
    facts.lanAddress = '192.168.1.20';
    expect(await wallWifiRefusal(ownScreen())).toBe('wifi.alreadyOnline');
    expect(vi.mocked(ensureSudo)).not.toHaveBeenCalled();
  });

  it('refuses where the install may not change its computer, without trying sudo', async () => {
    facts.systemSettings = false;
    expect(await wallWifiRefusal(ownScreen())).toBe('wifi.cannot');
    expect(vi.mocked(ensureSudo)).not.toHaveBeenCalled();
  });

  it('refuses while sudo is not ready', async () => {
    facts.sudoReady = false;
    expect(await wallWifiRefusal(ownScreen())).toBe('wifi.cannot');
  });

  it('answers "not this screen" before it says anything about the hub', async () => {
    // Whether the hub is online or can change its network is not a stranger's to learn.
    Object.assign(facts, { lanAddress: '192.168.1.20', sudoReady: false, systemSettings: false });
    expect(await wallWifiRefusal(requestFrom('192.168.1.50'))).toBe('wifi.notThisScreen');
  });
});

describe('findWifiAdapter', () => {
  it('finds the Wi-Fi device among the others, whatever it is called', async () => {
    mockNmcli.mockResolvedValue('lo:loopback\nend0:ethernet\np2p-dev-wlx0:wifi-p2p\nwlx00c0ca123456:wifi\nwlan1:wifi\n');
    expect(await findWifiAdapter()).toBe('wlx00c0ca123456');
    expect(mockNmcli).toHaveBeenCalledWith(['-t', '-f', 'DEVICE,TYPE', 'device', 'status']);
    expect(mockNmcliSudo).not.toHaveBeenCalled();
  });

  it('answers null for a computer with no Wi-Fi, or with no nmcli', async () => {
    mockNmcli.mockResolvedValue('lo:loopback\neth0:ethernet\np2p-dev-wlan0:wifi-p2p\n');
    expect(await findWifiAdapter()).toBeNull();
    mockNmcli.mockResolvedValue('');
    expect(await findWifiAdapter()).toBeNull();
    mockNmcli.mockRejectedValue(new Error('spawn nmcli ENOENT'));
    expect(await findWifiAdapter()).toBeNull();
  });
});

describe('joinFromWall', () => {
  const failUp = (stderr = 'Error: Connection activation failed: Secrets were required, but not provided.') => {
    const error = Object.assign(new Error('Command failed'), { stderr });
    mockNmcliSudo.mockImplementation(async (args: string[]) => {
      if (args[1] === 'add') return `Connection 'x' (${NEW_UUID}) successfully added.\n`;
      if (args.includes('up')) throw error;
      return '';
    });
    return error;
  };
  const calls = () => mockNmcliSudo.mock.calls.map(([args]) => args.join(' '));

  it('makes the profile and brings it up by its id', async () => {
    await joinFromWall('wlan0', { ssid: 'HomeNet', password: 'password1', security: 'WPA2' });
    expect(calls()).toEqual([
      'connection add type wifi ifname wlan0 con-name HomeNet (wlan0) ssid HomeNet connection.autoconnect-priority 10 wifi-sec.key-mgmt wpa-psk wifi-sec.psk password1',
      `--wait 45 connection up uuid ${NEW_UUID}`,
    ]);
  });

  it('forgets a profile it made when the join fails, and throws what nmcli said', async () => {
    const error = failUp();
    await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' })).rejects.toBe(error);
    expect(calls().at(-1)).toBe(`connection delete uuid ${NEW_UUID}`);
  });

  it('keeps a profile the hub already had when the join fails', async () => {
    mockListProfiles.mockResolvedValue([
      { name: 'HomeNet (wlan0)', uuid: EXISTING_UUID, ssid: 'HomeNet', iface: 'wlan0', autoconnect: true, timestamp: 1 },
    ]);
    const error = failUp();
    await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' })).rejects.toBe(error);
    expect(calls().some((c) => c.includes('delete'))).toBe(false);
    expect(calls().at(-1)).toBe(`--wait 45 connection up uuid ${EXISTING_UUID}`);
  });

  it('throws the join failure, not the cleanup failure, when forgetting fails too', async () => {
    const error = Object.assign(new Error('Command failed'), { stderr: 'Error: Timeout expired (45 seconds)' });
    mockNmcliSudo.mockImplementation(async (args: string[]) => {
      if (args[1] === 'add') return `Connection 'x' (${NEW_UUID}) successfully added.\n`;
      if (args.includes('up')) throw error;
      throw new Error('delete failed');
    });
    await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'password1', security: 'WPA2' })).rejects.toBe(error);
  });

  it('treats an empty password as none, so an open network joins without security', async () => {
    await joinFromWall('wlan0', { ssid: 'OpenCafe', password: '', security: 'Open' });
    expect(calls()[0]).not.toMatch(/wifi-sec/);
    expect(calls()[1]).toBe(`--wait 45 connection up uuid ${NEW_UUID}`);
  });

  it('brings nothing up and deletes nothing when the profile could not be made', async () => {
    mockNmcliSudo.mockResolvedValue('');
    await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'password1', security: 'WPA2' })).rejects.toThrow(/did not report/);
    expect(calls()).toHaveLength(1);
  });

  describe('a network the hub already knew', () => {
    const known = () => mockListProfiles.mockResolvedValue([
      { name: 'HomeNet (wlan0)', uuid: EXISTING_UUID, ssid: 'HomeNet', iface: 'wlan0', autoconnect: true, timestamp: 1 },
    ]);
    /** nmcli with a saved profile: its security can be read, and bringing it up fails. */
    const wrongPasswordOver = (savedLines: string) => {
      const error = Object.assign(new Error('Command failed'), { stderr: 'Error: Secrets were required, but not provided.' });
      mockNmcliSudo.mockImplementation(async (args: string[]) => {
        if (args.includes('show')) return savedLines;
        if (args.includes('up')) throw error;
        return '';
      });
      return error;
    };

    it('puts the saved password back when a wrong one typed at the wall does not join', async () => {
      known();
      const error = wrongPasswordOver('wpa-psk\nthe-right-one\nno\n');
      await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' })).rejects.toBe(error);
      expect(calls()[0]).toBe(`-s -e no -g 802-11-wireless-security.key-mgmt,802-11-wireless-security.psk,802-11-wireless.hidden connection show uuid ${EXISTING_UUID}`);
      expect(calls().at(-1)).toBe(`connection modify ${EXISTING_UUID} 802-11-wireless-security.key-mgmt wpa-psk 802-11-wireless-security.psk the-right-one 802-11-wireless.hidden no`);
      expect(calls().some((c) => c.includes('delete'))).toBe(false);
    });

    it('puts an open network back to open', async () => {
      known();
      wrongPasswordOver('\n\nno\n');
      await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' })).rejects.toThrow();
      expect(calls().slice(-2)).toEqual([
        `connection modify ${EXISTING_UUID} remove 802-11-wireless-security`,
        `connection modify ${EXISTING_UUID} 802-11-wireless.hidden no`,
      ]);
    });

    it('changes nothing back after a join that worked', async () => {
      known();
      mockNmcliSudo.mockImplementation(async (args: string[]) => (args.includes('show') ? 'wpa-psk\nold-password\nno\n' : ''));
      await joinFromWall('wlan0', { ssid: 'HomeNet', password: 'new-password', security: 'WPA2' });
      expect(calls().at(-1)).toBe(`--wait 45 connection up uuid ${EXISTING_UUID}`);
    });

    it('never joins it as a network with no password, which anybody in range could put up under the same name', async () => {
      known();
      mockNmcliSudo.mockImplementation(async (args: string[]) => (args.includes('show') ? 'wpa-psk\nthe-right-one\nno\n' : ''));
      await expect(joinFromWall('wlan0', { ssid: 'HomeNet', security: '' })).rejects.toThrow(/needs a password/);
      // The saved profile was read and nothing else was run: it is as it was.
      expect(calls()).toHaveLength(1);
      // The same for a name typed by hand that a look around sees as open.
      mockNmcliSudo.mockClear();
      scan.networks = [{ ssid: 'HomeNet', security: '', signal: 90 }];
      await expect(joinFromWall('wlan0', { ssid: 'HomeNet', hidden: true })).rejects.toThrow(/needs a password/);
      expect(calls().some((c) => c.includes('modify') || c.includes('up'))).toBe(false);
    });

    it('puts the saved password back when the profile could not be changed all the way', async () => {
      known();
      const broken = new Error('modify failed');
      let modifies = 0;
      mockNmcliSudo.mockImplementation(async (args: string[]) => {
        if (args.includes('show')) return 'wpa-psk\nthe-right-one\nno\n';
        // The change to the new password fails; putting the old one back works.
        if (args.includes('modify') && ++modifies === 1) throw broken;
        return '';
      });
      await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' })).rejects.toBe(broken);
      expect(calls().at(-1)).toBe(`connection modify ${EXISTING_UUID} 802-11-wireless-security.key-mgmt wpa-psk 802-11-wireless-security.psk the-right-one 802-11-wireless.hidden no`);
      expect(calls().some((c) => c.includes(' up '))).toBe(false);
    });

    it('still throws the join failure when the saved password could not be read', async () => {
      known();
      const error = Object.assign(new Error('Command failed'), { stderr: 'Error: Secrets were required' });
      mockNmcliSudo.mockImplementation(async (args: string[]) => {
        if (args.includes('show')) throw new Error('not allowed');
        if (args.includes('up')) throw error;
        return '';
      });
      await expect(joinFromWall('wlan0', { ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' })).rejects.toBe(error);
      expect(calls().at(-1)).toBe(`--wait 45 connection up uuid ${EXISTING_UUID}`);
    });
  });

  describe('a network typed by name, which comes with no security', () => {
    it('joins an open one the look around can see, with no password', async () => {
      scan.networks = [{ ssid: 'Guest', security: '', signal: 40 }];
      await joinFromWall('wlan0', { ssid: 'Guest', hidden: true });
      expect(calls()[0]).not.toMatch(/wifi-sec/);
      expect(calls()[0]).toMatch(/802-11-wireless\.hidden yes|hidden/);
    });

    it('uses the security the look around says, so a WPA3 network gets its own key management', async () => {
      scan.networks = [{ ssid: 'NewRouter', security: 'WPA3', signal: 40 }];
      await joinFromWall('wlan0', { ssid: 'NewRouter', password: 'password1', hidden: true });
      expect(calls()[0]).toMatch(/wifi-sec\.key-mgmt sae/);
    });

    it('goes by the password for a network that is not seen, or when no look is possible', async () => {
      await joinFromWall('wlan0', { ssid: 'Unseen', password: 'password1', hidden: true });
      expect(calls()[0]).toMatch(/wifi-sec\.key-mgmt wpa-psk/);
      mockNmcliSudo.mockClear();
      scan.fails = true;
      await joinFromWall('wlan0', { ssid: 'Unseen', hidden: true });
      expect(calls()[0]).not.toMatch(/wifi-sec/);
    });

    it('never looks around for a network picked from the list', async () => {
      const { scanWifi } = await import('../wifi-scan');
      await joinFromWall('wlan0', { ssid: 'HomeNet', password: 'password1', security: 'WPA2' });
      expect(scanWifi).not.toHaveBeenCalled();
    });
  });
});

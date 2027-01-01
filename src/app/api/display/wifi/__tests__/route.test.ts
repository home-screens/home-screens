/**
 * Route-level tests for `GET` and `POST /api/display/wifi`: Wi-Fi setup on the
 * hub's own touchscreen. This route changes the computer's network with no
 * sign-in, so who it answers is the first thing tested.
 *
 * The nmcli plumbing (`network-commands`) is mocked, along with the four
 * facts the route's gate reads: whose screen asked (`wall-request`), whether
 * the hub has an address (`hub-address`), whether sudo is ready (`sudo-grant`)
 * and what the install may do (`host-capabilities`). The real gate
 * (`wall-wifi-join`), scan, join and profile builders run, so what is asserted
 * is the nmcli command the Pi would see. Display auth is stubbed open, which
 * is the worst case: a caller with display access and nothing else.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { gate } = vi.hoisted(() => ({
  gate: { ownScreen: true, lanAddress: null as string | null, sudoReady: true, systemSettings: true },
}));

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {}),
  requireDisplayAuth: vi.fn(async () => {}),
  hasEditorSession: vi.fn(async () => false),
}));

vi.mock('@/lib/wall-request', () => ({
  isHubOwnScreen: vi.fn(() => gate.ownScreen),
}));

vi.mock('@/lib/hub-address', () => ({
  pickLanIpv4: vi.fn(() => gate.lanAddress),
}));

vi.mock('@/lib/sudo-grant', () => ({
  ensureSudo: vi.fn(async () => (gate.sudoReady ? { ok: true } : { ok: false, needsPassword: true, error: 'needs password' })),
}));

vi.mock('@/lib/host-capabilities', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/host-capabilities')>()),
  getHostCapabilities: vi.fn(() => ({
    install: 'device', selfUpdate: true, restartApp: true, restartDevice: true, hubScreen: true,
    systemSettings: gate.systemSettings,
  })),
}));

vi.mock('@/lib/network-commands', () => ({
  nmcli: vi.fn(async () => ''),
  nmcliSudo: vi.fn(async () => ''),
  listWifiProfiles: vi.fn(async () => []),
  readConnectionIpv4Settings: vi.fn(async () => ({ method: 'auto' })),
}));

// The cloud-init drop-in uses execFile callback form with a stdin pipe.
const { teeCalls } = vi.hoisted(() => ({ teeCalls: [] as string[][] }));
vi.mock('child_process', () => ({
  execFile: (_cmd: string, args: string[]) => {
    teeCalls.push(args);
    return {
      stdin: { write: vi.fn(), end: vi.fn() },
      on: (event: string, handler: () => void) => {
        if (event === 'close') queueMicrotask(handler);
      },
    };
  },
}));

import { NextRequest } from 'next/server';
import { GET, POST } from '../route';
import { nmcli, nmcliSudo, listWifiProfiles } from '@/lib/network-commands';
import { ensureSudo } from '@/lib/sudo-grant';
import { isHubOwnScreen } from '@/lib/wall-request';
import { WALL_WIFI_MAX_NETWORKS } from '@/lib/wall-wifi';

const mockNmcli = vi.mocked(nmcli);
const mockNmcliSudo = vi.mocked(nmcliSudo);
const mockListProfiles = vi.mocked(listWifiProfiles);

const NEW_UUID = '11111111-2222-3333-4444-555555555555';
const EXISTING_UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SECRETS_REQUIRED = 'Error: Connection activation failed: Secrets were required, but not provided.';

let iface = 'wlan0';
let scanOutput = '';

function getRequest(): NextRequest {
  return new NextRequest('http://localhost/api/display/wifi', { method: 'GET' });
}

function postRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/display/wifi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Every privileged nmcli invocation, in order, as space-joined strings. */
function sudoCalls(): string[] {
  return mockNmcliSudo.mock.calls.map(([args]) => args.join(' '));
}

/** nmcli as a Pi with one Wi-Fi adapter answers: the device list, then the scan. */
function answerNmcli() {
  mockNmcli.mockImplementation(async (args: string[]) => {
    const j = args.join(' ');
    if (j.includes('device status')) return `lo:loopback\neth0:ethernet\n${iface}:wifi\np2p-dev-${iface}:wifi-p2p\n`;
    if (j.includes('device wifi list')) return scanOutput;
    return '';
  });
  mockNmcliSudo.mockImplementation(async (args: string[]) =>
    args[0] === 'connection' && args[1] === 'add' ? `Connection 'x' (${NEW_UUID}) successfully added.\n` : '',
  );
}

/** The activation fails the way nmcli fails it; everything else answers as usual. */
function failTheJoin(stderr: string) {
  mockNmcliSudo.mockImplementation(async (args: string[]) => {
    if (args[1] === 'add') return `Connection 'x' (${NEW_UUID}) successfully added.\n`;
    if (args.includes('up')) throw Object.assign(new Error('Command failed'), { stderr });
    return '';
  });
}

/** Nothing on this computer was asked to change, and nobody looked for networks. */
function expectNothingTouched() {
  expect(mockNmcliSudo).not.toHaveBeenCalled();
  expect(mockListProfiles).not.toHaveBeenCalled();
  expect(teeCalls).toEqual([]);
}

let testNumber = 0;

beforeEach(() => {
  vi.clearAllMocks();
  teeCalls.length = 0;
  Object.assign(gate, { ownScreen: true, lanAddress: null, sudoReady: true, systemSettings: true });
  // The scan remembers its last answer per adapter for 15 s; a fresh adapter name keeps tests apart.
  iface = `wlan${testNumber++}`;
  scanOutput = '';
  mockListProfiles.mockResolvedValue([]);
  answerNmcli();
});

afterEach(() => {
  vi.useRealTimers();
});

// Drive the scan past its 4 s wait for the radio.
async function runGet() {
  vi.useFakeTimers();
  const promise = GET(getRequest());
  await vi.runAllTimersAsync();
  return promise;
}

const goodJoin = { ssid: 'HomeNet', password: 'password1', security: 'WPA2' };

describe('/api/display/wifi: who may ask', () => {
  const refusals: Array<[string, () => void, number, string]> = [
    ['anything but the hub\'s own screen', () => { gate.ownScreen = false; }, 403, 'wifi.notThisScreen'],
    ['the own screen of a hub that is on the home network', () => { gate.lanAddress = '192.168.1.20'; }, 409, 'wifi.alreadyOnline'],
    ['an install that may not change its computer\'s network', () => { gate.systemSettings = false; }, 409, 'wifi.cannot'],
    ['a hub whose sudo is not ready', () => { gate.sudoReady = false; }, 409, 'wifi.cannot'],
  ];

  describe.each(refusals)('%s', (_who, arrange, status, code) => {
    it(`is refused the list with ${status} ${code}, and nothing is run`, async () => {
      arrange();
      const res = await GET(getRequest());
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(code);
      expect(body.networks).toBeUndefined();
      expectNothingTouched();
      // Not even the unprivileged look for an adapter.
      expect(mockNmcli).not.toHaveBeenCalled();
    });

    it(`is refused a join with ${status} ${code}, and nothing is run`, async () => {
      arrange();
      const res = await POST(postRequest(goodJoin));
      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(code);
      expect(body.ok).toBeUndefined();
      expectNothingTouched();
      expect(mockNmcli).not.toHaveBeenCalled();
    });
  });

  it('asks whose screen it is of the request itself', async () => {
    const request = postRequest(goodJoin);
    await POST(request);
    expect(vi.mocked(isHubOwnScreen)).toHaveBeenCalledWith(request);
  });

  it('says "not this screen" first, whatever else is also true', async () => {
    Object.assign(gate, { ownScreen: false, lanAddress: '192.168.1.20', sudoReady: false, systemSettings: false });
    expect((await (await POST(postRequest(goodJoin))).json()).code).toBe('wifi.notThisScreen');
    expect((await (await GET(getRequest())).json()).code).toBe('wifi.notThisScreen');
  });

  it('never tries sudo for a caller it is going to refuse anyway', async () => {
    // The sudo check can repair the grant; a stranger must not be able to set that off.
    gate.ownScreen = false;
    await POST(postRequest(goodJoin));
    gate.ownScreen = true;
    gate.lanAddress = '192.168.1.20';
    await POST(postRequest(goodJoin));
    gate.lanAddress = null;
    gate.systemSettings = false;
    await GET(getRequest());
    expect(vi.mocked(ensureSudo)).not.toHaveBeenCalled();
  });

  it('refuses with wifi.noAdapter when the computer has no Wi-Fi, before anything privileged', async () => {
    mockNmcli.mockResolvedValue('lo:loopback\neth0:ethernet\n');
    for (const res of [await GET(getRequest()), await POST(postRequest(goodJoin))]) {
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('wifi.noAdapter');
    }
    expectNothingTouched();
  });

  it('refuses with wifi.noAdapter when there is no nmcli at all', async () => {
    mockNmcli.mockRejectedValue(Object.assign(new Error('spawn nmcli ENOENT'), { code: 'ENOENT' }));
    const res = await POST(postRequest(goodJoin));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('wifi.noAdapter');
    expectNothingTouched();
  });

  it('does not take a Wi-Fi Direct device for the adapter', async () => {
    mockNmcli.mockResolvedValue('p2p-dev-wlan0:wifi-p2p\neth0:ethernet\n');
    expect((await (await POST(postRequest(goodJoin))).json()).code).toBe('wifi.noAdapter');
    expectNothingTouched();
  });
});

describe('GET /api/display/wifi', () => {
  it('lists the networks the adapter sees as the wall shows them, strongest first', async () => {
    scanOutput =
      'Neighbor:11\\:22\\:33\\:44\\:55\\:66:40:WPA3:5180 MHz:\n' +
      ':AA\\:AA\\:AA\\:AA\\:AA\\:AA:99:WPA2:2412 MHz:\n' +
      'HomeNet:AA\\:BB\\:CC\\:DD\\:EE\\:FF:80:WPA2:2412 MHz:\n' +
      'Cafe:22\\:22\\:22\\:22\\:22\\:22:55::2437 MHz:\n';

    const res = await runGet();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      networks: [
        { ssid: 'HomeNet', bars: 4, secured: true, security: 'WPA2' },
        { ssid: 'Cafe', bars: 3, secured: false, security: 'Open' },
        { ssid: 'Neighbor', bars: 2, secured: true, security: 'WPA3' },
      ],
    });
    expect(sudoCalls()).toEqual([`device wifi rescan ifname ${iface}`]);
  });

  it('lists no more than fit on the wall', async () => {
    scanOutput = Array.from({ length: WALL_WIFI_MAX_NETWORKS + 4 }, (_, i) => `Net${i}:AA\\:BB\\:CC\\:DD\\:EE\\:0${i % 10}:${20 + i}:WPA2:2412 MHz:`).join('\n');
    const body = await (await runGet()).json();
    expect(body.networks).toHaveLength(WALL_WIFI_MAX_NETWORKS);
    expect(body.networks[0].ssid).toBe(`Net${WALL_WIFI_MAX_NETWORKS + 3}`);
  });

  it('answers an empty list, not an error, when the scan finds nothing', async () => {
    const res = await runGet();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ networks: [] });
  });
});

describe('POST /api/display/wifi: what is refused before nmcli', () => {
  it.each([
    ['an empty name', { ssid: '', password: 'password1' }, 'wifi.badName'],
    ['no name at all', { password: 'password1' }, 'wifi.badName'],
    ['a name that is not words', { ssid: ['HomeNet'], password: 'password1' }, 'wifi.badName'],
    ['a name longer than 32 bytes', { ssid: 'n'.repeat(33), password: 'password1' }, 'wifi.badName'],
    ['a name with a null byte', { ssid: 'Home\u0000Net', password: 'password1' }, 'wifi.badName'],
    ['a five-character password', { ssid: 'HomeNet', password: 'short' }, 'wifi.badPassword'],
    ['a 64-character password', { ssid: 'HomeNet', password: 'p'.repeat(64) }, 'wifi.badPassword'],
    ['a password that is not words', { ssid: 'HomeNet', password: 12345678 }, 'wifi.badPassword'],
    ['a security hint that is not a short string', { ssid: 'HomeNet', password: 'password1', security: 'x'.repeat(65) }, 'wifi.badName'],
    ['a security hint that is not words', { ssid: 'HomeNet', password: 'password1', security: { $ne: '' } }, 'wifi.badName'],
  ])('refuses %s', async (_what, body, code) => {
    const res = await POST(postRequest(body));
    expect(res.status).toBe(400);
    const answer = await res.json();
    expect(answer.code).toBe(code);
    expect(answer.ok).toBeUndefined();
    expectNothingTouched();
  });

  it('refuses a body that is not JSON', async () => {
    const res = await POST(postRequest('{"ssid":'));
    expect(res.status).toBe(400);
    expectNothingTouched();
  });

  it('runs nothing for a body that is JSON but not a join', async () => {
    for (const body of ['null', '[]', '"HomeNet"']) {
      const res = await POST(postRequest(body));
      expect(res.ok, body).toBe(false);
      expect((await res.json()).ok, body).toBeUndefined();
    }
    expectNothingTouched();
  });

  it('asks for a password when a secured network is joined without one and none is saved', async () => {
    for (const body of [{ ssid: 'HomeNet', security: 'WPA2' }, { ssid: 'HomeNet', password: '', security: 'WPA2' }]) {
      const res = await POST(postRequest(body));
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('wifi.passwordNeeded');
    }
    expect(mockNmcliSudo).not.toHaveBeenCalled();
  });
});

describe('POST /api/display/wifi: joining', () => {
  it('adds a profile pinned to the adapter, brings it up, and answers ok', async () => {
    const res = await POST(postRequest(goodJoin));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mockNmcliSudo).toHaveBeenCalledTimes(2);
    expect(mockNmcliSudo.mock.calls[0][0]).toEqual([
      'connection', 'add', 'type', 'wifi', 'ifname', iface, 'con-name', `HomeNet (${iface})`, 'ssid', 'HomeNet',
      'connection.autoconnect-priority', '10', 'wifi-sec.key-mgmt', 'wpa-psk', 'wifi-sec.psk', 'password1',
    ]);
    expect(mockNmcliSudo.mock.calls[1][0]).toEqual(['--wait', '45', 'connection', 'up', 'uuid', NEW_UUID]);
    // The activation gets a longer exec timeout than the default so nmcli's own wait wins.
    expect(mockNmcliSudo.mock.calls[1][1]).toEqual({ timeoutMs: 55_000 });
  });

  it('tells cloud-init to leave the network alone after a join, so the Wi-Fi is still there after a restart', async () => {
    await POST(postRequest(goodJoin));
    expect(teeCalls).toEqual([['tee', '/etc/cloud/cloud.cfg.d/99-home-screens-network.cfg']]);
  });

  it('joins an open network with no password and no security arguments', async () => {
    for (const body of [{ ssid: 'OpenCafe', security: 'Open' }, { ssid: 'OpenCafe', password: '', security: 'Open' }]) {
      mockNmcliSudo.mockClear();
      const res = await POST(postRequest(body));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      const add = mockNmcliSudo.mock.calls[0][0];
      expect(add.slice(0, 2)).toEqual(['connection', 'add']);
      expect(add.join(' ')).not.toMatch(/wifi-sec/);
      expect(mockNmcliSudo.mock.calls[1][0]).toEqual(['--wait', '45', 'connection', 'up', 'uuid', NEW_UUID]);
    }
  });

  it('hands nmcli the name and password as single arguments, exactly as typed', async () => {
    const ssid = "Bob's Wi-Fi; rm -rf /";
    const password = ' pa$$ `w0rd` "x" ';
    const res = await POST(postRequest({ ssid, password, security: 'WPA2' }));
    expect(res.status).toBe(200);
    const add = mockNmcliSudo.mock.calls[0][0];
    expect(add[add.indexOf('ssid') + 1]).toBe(ssid);
    expect(add[add.indexOf('wifi-sec.psk') + 1]).toBe(password);
  });

  it('marks a network whose name was typed by hand as hidden, and only for a real true', async () => {
    await POST(postRequest({ ...goodJoin, hidden: true }));
    expect(mockNmcliSudo.mock.calls[0][0].slice(-2)).toEqual(['802-11-wireless.hidden', 'yes']);
    mockNmcliSudo.mockClear();
    await POST(postRequest({ ...goodJoin, hidden: 'yes' }));
    expect(mockNmcliSudo.mock.calls[0][0]).not.toContain('802-11-wireless.hidden');
  });

  it('uses the adapter the computer has, never one the request names', async () => {
    await POST(postRequest({ ...goodJoin, iface: 'eth0' }));
    const add = mockNmcliSudo.mock.calls[0][0];
    expect(add[add.indexOf('ifname') + 1]).toBe(iface);
  });

  it('never runs `device wifi connect`', async () => {
    await POST(postRequest(goodJoin));
    for (const call of sudoCalls()) expect(call).not.toMatch(/device wifi connect/);
  });
});

describe('POST /api/display/wifi: a join that does not work', () => {
  it('says the password was wrong and forgets the profile it had just made', async () => {
    failTheJoin(SECRETS_REQUIRED);

    const res = await POST(postRequest({ ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' }));

    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.code).toBe('wifi.wrongPassword');
    expect(body.ok).toBeUndefined();
    expect(sudoCalls().map((c) => c.split(' ').slice(0, 2).join(' '))).toEqual(['connection add', '--wait 45', 'connection delete']);
    expect(mockNmcliSudo.mock.calls[2][0]).toEqual(['connection', 'delete', 'uuid', NEW_UUID]);
    // A join that failed is not made to last.
    expect(teeCalls).toEqual([]);
  });

  it('keeps a profile that was there before the attempt', async () => {
    mockListProfiles.mockResolvedValue([
      { name: `HomeNet (${iface})`, uuid: EXISTING_UUID, ssid: 'HomeNet', iface, autoconnect: true, timestamp: 1 },
    ]);
    failTheJoin(SECRETS_REQUIRED);

    const res = await POST(postRequest({ ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' }));

    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe('wifi.wrongPassword');
    expect(sudoCalls().some((c) => c.includes(`connection up uuid ${EXISTING_UUID}`))).toBe(true);
    expect(sudoCalls().some((c) => c.includes('delete'))).toBe(false);
  });

  it('leaves every other saved network alone when it forgets the one it made', async () => {
    mockListProfiles.mockResolvedValue([
      { name: 'Grandma', uuid: EXISTING_UUID, ssid: 'Grandma', iface, autoconnect: true, timestamp: 1 },
      { name: 'preconfigured', uuid: 'cccccccc-0000-0000-0000-000000000000', ssid: 'HomeNet', autoconnect: true, timestamp: 1 },
    ]);
    failTheJoin(SECRETS_REQUIRED);

    await POST(postRequest({ ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' }));

    const deletes = sudoCalls().filter((c) => c.includes('delete'));
    expect(deletes).toEqual([`connection delete uuid ${NEW_UUID}`]);
  });

  it('still answers wrong password when forgetting the profile fails too', async () => {
    mockNmcliSudo.mockImplementation(async (args: string[]) => {
      if (args[1] === 'add') return `Connection 'x' (${NEW_UUID}) successfully added.\n`;
      if (args.includes('up')) throw Object.assign(new Error('x'), { stderr: SECRETS_REQUIRED });
      throw Object.assign(new Error('x'), { stderr: 'Error: unknown connection' });
    });
    const res = await POST(postRequest({ ssid: 'HomeNet', password: 'wrongpass1', security: 'WPA2' }));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe('wifi.wrongPassword');
  });

  it.each([
    ['Error: Connection activation failed: No network with SSID \'HomeNet\' found.', 'wifi.notFound'],
    ['Error: Timeout expired (45 seconds)', 'wifi.timedOut'],
    ['Error: Connection activation failed: IP configuration could not be reserved.', 'wifi.failed'],
  ])('names the failure %j as %s', async (stderr, code) => {
    failTheJoin(stderr);
    const res = await POST(postRequest(goodJoin));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe(code);
  });

  it('never answers with the password or with what nmcli said', async () => {
    failTheJoin(`${SECRETS_REQUIRED} psk=supersecret1`);
    const res = await POST(postRequest({ ssid: 'HomeNet', password: 'supersecret1', security: 'WPA2' }));
    const text = await res.text();
    expect(text).not.toContain('supersecret1');
    expect(text).not.toContain('Secrets were required');
  });

  it('answers a failure, and brings nothing up, when nmcli does not say which profile it made', async () => {
    mockNmcliSudo.mockResolvedValue('');
    const res = await POST(postRequest(goodJoin));
    expect(res.ok).toBe(false);
    expect((await res.json()).ok).toBeUndefined();
    expect(sudoCalls().some((c) => c.includes('connection up'))).toBe(false);
  });
});

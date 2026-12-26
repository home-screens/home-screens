import { describe, it, expect, vi } from 'vitest';
import type os from 'os';
import { homeAddresses, pickLanIpv4 } from '../hub-address';

type Info = os.NetworkInterfaceInfo;

function v4(address: string, internal = false): Info {
  return { address, netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal, cidr: `${address}/24` };
}
function v6(address: string, internal = false): Info {
  return { address, netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:00', internal, cidr: `${address}/64`, scopeid: 0 };
}

describe('pickLanIpv4', () => {
  it('prefers wired over Wi-Fi over anything else, and skips loopback and IPv6', () => {
    expect(pickLanIpv4({
      lo: [v4('127.0.0.1', true), v6('::1', true)],
      wlan0: [v4('192.168.1.40'), v6('fe80::1')],
      eth0: [v4('192.168.1.20')],
    })).toBe('192.168.1.20');
    expect(pickLanIpv4({
      lo: [v4('127.0.0.1', true)],
      wlan0: [v4('192.168.1.40')],
      usb0: [v4('10.42.0.1')],
    })).toBe('192.168.1.40');
  });

  it('never picks a container bridge, a tunnel, or a link-local address', () => {
    expect(pickLanIpv4({
      lo: [v4('127.0.0.1', true)],
      docker0: [v4('172.17.0.1')],
      'br-1a2b3c': [v4('172.18.0.1')],
      tailscale0: [v4('100.64.0.5')],
      eth0: [v4('169.254.10.10')],
    })).toBeNull();
    expect(pickLanIpv4({
      docker0: [v4('172.17.0.1')],
      end0: [v4('192.168.1.21')],
    })).toBe('192.168.1.21');
  });

  it('returns null with no interfaces at all', () => {
    expect(pickLanIpv4({})).toBeNull();
  });
});

describe('homeAddresses', () => {
  const pi = { ip: '192.168.1.20', name: 'kitchen', named: true, port: 3000, docker: false, set: null as string | null };

  it('gives the address on the home network, then the name, both in plain http on the hub\'s own port', () => {
    expect(homeAddresses(pi)).toEqual(['http://192.168.1.20:3000', 'http://kitchen.local:3000']);
    expect(homeAddresses({ ...pi, port: 8080 })).toEqual(['http://192.168.1.20:8080', 'http://kitchen.local:8080']);
  });

  it('takes the name as the computer says it, whatever it has after it', () => {
    for (const name of ['Kitchen', 'kitchen.local', 'kitchen.local.', 'kitchen.lan', 'kitchen.home.example.com']) {
      expect(homeAddresses({ ...pi, ip: null, name }), name).toEqual(['http://kitchen.local:3000']);
    }
  });

  it('leaves the name out when nothing answers for it, or it is not one the app takes', () => {
    expect(homeAddresses({ ...pi, named: false })).toEqual(['http://192.168.1.20:3000']);
    expect(homeAddresses({ ...pi, name: 'my_pi' })).toEqual(['http://192.168.1.20:3000']);
    expect(homeAddresses({ ...pi, name: '' })).toEqual(['http://192.168.1.20:3000']);
  });

  it('leaves out an address that is not a home one', () => {
    // A computer with an address of its own on the internet: the app would refuse it.
    expect(homeAddresses({ ...pi, ip: '8.8.8.8' })).toEqual(['http://kitchen.local:3000']);
    expect(homeAddresses({ ...pi, ip: null, named: false })).toEqual([]);
  });

  it('tells nothing from inside a container, where both are the container\'s own', () => {
    expect(homeAddresses({ ...pi, ip: '172.17.0.2', docker: true })).toEqual([]);
  });

  it('in a container gives what the household set, when that is a home address, and nothing else', () => {
    const box = { ...pi, ip: '172.17.0.2', docker: true };
    expect(homeAddresses({ ...box, set: 'http://192.168.1.50:3000' })).toEqual(['http://192.168.1.50:3000']);
    expect(homeAddresses({ ...box, set: 'http://nas.local:8080' })).toEqual(['http://nas.local:8080']);
    // Not ones the app takes at home: https, a name on the internet, an address on the internet.
    for (const set of ['https://192.168.1.50', 'https://home.example.com', 'http://home.example.com', 'http://8.8.8.8:3000']) {
      expect(homeAddresses({ ...box, set }), set).toEqual([]);
    }
  });

  it('puts what the household set beside its own, each once, a number before a name', () => {
    expect(homeAddresses({ ...pi, set: 'http://kitchen.local:3000' })).toEqual(['http://192.168.1.20:3000', 'http://kitchen.local:3000']);
    expect(homeAddresses({ ...pi, set: 'http://10.0.0.7:8080' })).toEqual(['http://10.0.0.7:8080', 'http://192.168.1.20:3000', 'http://kitchen.local:3000']);
    expect(homeAddresses({ ...pi, set: 'https://home.example.com' })).toEqual(['http://192.168.1.20:3000', 'http://kitchen.local:3000']);
  });

  it('reads what the household set from HS_PUBLIC_URL, and in a container gives that or nothing', () => {
    vi.stubEnv('HS_INSTALL_TYPE', 'docker');
    try {
      vi.stubEnv('HS_PUBLIC_URL', 'http://192.168.1.50:3000/');
      expect(homeAddresses()).toEqual(['http://192.168.1.50:3000']);
      vi.stubEnv('HS_PUBLIC_URL', 'http://nas.local:8080');
      expect(homeAddresses()).toEqual(['http://nas.local:8080']);
      for (const set of ['https://home.example.com', 'http://8.8.8.8:3000', 'not an address', '']) {
        vi.stubEnv('HS_PUBLIC_URL', set);
        expect(homeAddresses(), set).toEqual([]);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

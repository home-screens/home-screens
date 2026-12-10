import { describe, it, expect } from 'vitest';
import { parseDefaultGateway, publicOrigin } from '../hub-address';

describe('publicOrigin', () => {
  it('reads the address the household set, down to its origin', () => {
    expect(publicOrigin({ HS_PUBLIC_URL: 'http://192.168.1.20:8080/editor' })).toBe('http://192.168.1.20:8080');
    expect(publicOrigin({ HS_PUBLIC_URL: ' https://home.example ' })).toBe('https://home.example');
  });

  it('is null when unset or not a web address', () => {
    expect(publicOrigin({})).toBeNull();
    expect(publicOrigin({ HS_PUBLIC_URL: '192.168.1.20:3000' })).toBeNull();
    expect(publicOrigin({ HS_PUBLIC_URL: 'ftp://192.168.1.20' })).toBeNull();
    expect(publicOrigin({ HS_PUBLIC_URL: 'not an address' })).toBeNull();
  });
});

describe('parseDefaultGateway', () => {
  const table = [
    'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
    'eth0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0',
    'eth0\t00000000\t010011AC\t0003\t0\t0\t0\t00000000\t0\t0\t0',
  ].join('\n');

  it('reads the default route, which the kernel writes back to front', () => {
    expect(parseDefaultGateway(table)).toBe('172.17.0.1');
  });

  it('is null with no default route', () => {
    expect(parseDefaultGateway(table.split('\n').slice(0, 2).join('\n'))).toBeNull();
    expect(parseDefaultGateway('')).toBeNull();
  });
});

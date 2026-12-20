import { describe, it, expect } from 'vitest';
import { guessKey } from '../guess-key';

const from = (ip: string | null, remote: boolean) => ({
  headers: {
    get: (name: string) => (name === 'x-hs-client-ip' ? ip : name === 'x-hs-remote' ? (remote ? '1' : '0') : null),
  },
});

describe('guessKey', () => {
  it('counts a caller at home by its address', () => {
    expect(guessKey(from('192.168.1.50', false))).toBe('192.168.1.50');
    expect(guessKey(from('fd00::1234', false))).toBe('fd00::1234');
    expect(guessKey(from(null, false))).toBe('unknown');
  });

  it('counts a caller from outside apart, even one that names a home address', () => {
    expect(guessKey(from('203.0.113.9', true))).toBe('remote:203.0.113.9');
    expect(guessKey(from('192.168.1.50', true))).not.toBe(guessKey(from('192.168.1.50', false)));
    expect(guessKey(from('unknown', true))).toBe('remote:unknown');
    expect(guessKey(from(null, true))).toBe('remote:unknown');
  });

  it('counts every address on one IPv6 network from outside as one caller', () => {
    const a = guessKey(from('2001:db8:1:2:aaaa:bbbb:cccc:dddd', true));
    expect(a).toBe('remote:2001:db8:1:2::/64');
    expect(guessKey(from('2001:db8:1:2::1', true))).toBe(a);
    expect(guessKey(from('2001:0db8:0001:0002:0:0:0:9', true))).toBe(a);
    expect(guessKey(from('2001:db8:1:3::1', true))).not.toBe(a);
    expect(guessKey(from('2001:db8::1', true))).toBe('remote:2001:db8:0:0::/64');
    expect(guessKey(from('::1', true))).toBe('remote:0:0:0:0::/64');
  });
});

import { describe, it, expect } from 'vitest';
import { homeAddressInWords, homeAddressesForApp, phoneAppJoinLink } from '../phone-app';

/** The home address the app would keep for a text, or null: what the code for it would hold. */
function homeAddress(text: string): string | null {
  const link = phoneAppJoinLink(text);
  if (link === null) return null;
  expect(link.startsWith('homescreens://join?at=')).toBe(true);
  return link.slice('homescreens://join?at='.length);
}

/**
 * The hub shows the phone app a code and an address only when the app would
 * take them. The rule is the app's, and so are these examples: they are the
 * "home" cases of its `docs/vectors/addresses.json` and the "join" cases of
 * `docs/vectors/app-links.json`. When the app's rule changes, copy its
 * examples here again.
 */
describe('the home address rule, through the link the code holds', () => {
  it('takes what the app takes, as the origin the app keeps', () => {
    const cases: [string, string][] = [
      ['http://192.168.1.20:3000', 'http://192.168.1.20:3000'],
      ['http://192.168.1.20:3000/remote?tab=lists', 'http://192.168.1.20:3000'],
      ['HTTP://192.168.1.20:3000/', 'http://192.168.1.20:3000'],
      ['http://192.168.1.20', 'http://192.168.1.20'],
      ['http://192.168.0.0:8080', 'http://192.168.0.0:8080'],
      ['http://192.168.255.255:3000', 'http://192.168.255.255:3000'],
      ['http://10.0.0.5:3000', 'http://10.0.0.5:3000'],
      ['http://10.255.255.255:65535', 'http://10.255.255.255:65535'],
      ['http://172.16.0.9:3000', 'http://172.16.0.9:3000'],
      ['http://172.31.255.254:3000', 'http://172.31.255.254:3000'],
      ['http://169.254.10.20:3000', 'http://169.254.10.20:3000'],
      ['http://kitchen.local:3000', 'http://kitchen.local:3000'],
      ['http://Home-Screens.LOCAL:3000/remote', 'http://home-screens.local:3000'],
      ['http://kitchen.local', 'http://kitchen.local'],
      ['http://pi.den.local:3000', 'http://pi.den.local:3000'],
      ['http://4.local:3000', 'http://4.local:3000'],
    ];
    for (const [text, origin] of cases) expect(homeAddress(text), text).toBe(origin);
  });

  it('refuses everything else', () => {
    const refused = [
      '',
      '192.168.1.20:3000', // no scheme: that is for a person typing, not for a code
      'kitchen.local',
      'https://192.168.1.20:3000', // an https address is never a home address
      'https://kitchen.local:3000',
      'https://smith.homescreens.link',
      'http://smith.homescreens.link',
      'http://8.8.8.8:3000',
      'http://172.15.0.1:3000',
      'http://172.32.0.1:3000',
      'http://192.169.1.20:3000',
      'http://192.168.01.20:3000', // a zero in front
      'http://192.168.1.256:3000',
      'http://192.168.1:3000',
      'http://localhost:4600',
      'http://127.0.0.1:4600',
      'http://kitchen:3000', // a name with no dot
      'http://kitchen.lan:3000',
      'http://kitchen.local.evil.org',
      'http://kitchen.local.:3000',
      'http://my_pi.local:3000',
      'http://.local:3000',
      'http://[::1]:3000',
      'http://user@192.168.1.20:3000',
      'http://user:pass@kitchen.local',
      'http://192.168.1.20:3000@evil.org/remote',
      'http://192.168.1.20:0',
      'http://192.168.1.20:65536',
      'http://192.168.1.20:',
      'http://192.168.1.20:3000 and more',
      'ftp://192.168.1.20',
      'javascript:alert(1)',
      'homescreens://settings',
    ];
    for (const text of refused) expect(homeAddress(text), text).toBeNull();
  });
});

describe('phoneAppJoinLink', () => {
  it('is the app\'s own link with the address and nothing else in it', () => {
    expect(phoneAppJoinLink('http://192.168.1.20:3000')).toBe('homescreens://join?at=http://192.168.1.20:3000');
    expect(phoneAppJoinLink('http://kitchen.local:3000')).toBe('homescreens://join?at=http://kitchen.local:3000');
    expect(phoneAppJoinLink('http://10.0.0.5:3000')).toBe('homescreens://join?at=http://10.0.0.5:3000');
    // Whatever came after the address is not carried into the code.
    expect(phoneAppJoinLink('http://Kitchen.local:3000/remote?tab=lists#top')).toBe('homescreens://join?at=http://kitchen.local:3000');
  });

  it('is not made for an address the app would refuse', () => {
    for (const address of ['', 'https://smith.homescreens.link', 'http://smith.homescreens.link', 'http://8.8.8.8:3000', 'http://localhost:4600', 'javascript:alert(1)', '192.168.1.20:3000']) {
      expect(phoneAppJoinLink(address), address).toBeNull();
    }
  });
});

describe('homeAddressInWords', () => {
  it('is the address as the app shows its example, without the scheme', () => {
    expect(homeAddressInWords('http://192.168.1.20:3000')).toBe('192.168.1.20:3000');
    expect(homeAddressInWords('http://kitchen.local:3000')).toBe('kitchen.local:3000');
    expect(homeAddressInWords('http://kitchen.local')).toBe('kitchen.local');
  });

  it('is something the app reads back as the same address when it is typed', () => {
    for (const address of ['http://192.168.1.20:3000', 'http://kitchen.local:3000', 'http://10.0.0.5']) {
      expect(homeAddress(`http://${homeAddressInWords(address)}`)).toBe(address);
    }
  });
});

describe('homeAddressesForApp', () => {
  it('keeps only home addresses, each once, a number before a name', () => {
    expect(homeAddressesForApp([
      'http://kitchen.local:3000',
      'http://192.168.1.20:3000',
      'http://192.168.1.20:3000/',
      'http://KITCHEN.local:3000',
      'https://home.example.com',
      'http://localhost:3000',
      '',
      null,
      undefined,
    ])).toEqual(['http://192.168.1.20:3000', 'http://kitchen.local:3000']);
  });

  it('is empty when the page knows no home address', () => {
    expect(homeAddressesForApp(['http://localhost:3000', 'https://home.example.com', null])).toEqual([]);
  });
});

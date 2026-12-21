import { describe, it, expect } from 'vitest';
import {
  mayTryFamilyAddress, parseRemoteAccessOffered, remoteAccessOffered, remoteServiceUrl, remoteSiteFallback,
} from '../remote-access-offer';

describe('whether a hub offers remote access', () => {
  it('is off unless the switch says 1', () => {
    expect(remoteAccessOffered({})).toBe(false);
    expect(remoteAccessOffered({ HS_REMOTE_ACCESS: '' })).toBe(false);
    expect(remoteAccessOffered({ HS_REMOTE_ACCESS: '0' })).toBe(false);
    expect(remoteAccessOffered({ HS_REMOTE_ACCESS: 'true' })).toBe(false);
    expect(remoteAccessOffered({ HS_REMOTE_ACCESS: '1' })).toBe(true);
    expect(remoteAccessOffered({ HS_REMOTE_ACCESS: ' 1 ' })).toBe(true);
  });

  it('is not switched on by the remote door, which is a separate thing', () => {
    expect(remoteAccessOffered({ HS_REMOTE_DOOR: '1' })).toBe(false);
  });

  it('has no service address unless the hub is told one', () => {
    expect(remoteServiceUrl({})).toBeNull();
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: '  ' })).toBeNull();
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: 'https://account.example' })).toBe('https://account.example');
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: 'http://127.0.0.1:8787/' })).toBe('http://127.0.0.1:8787');
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: 'https://account.example/api/' })).toBe('https://account.example/api');
  });

  it('takes only a plain web address for the service', () => {
    for (const bad of ['account.example', 'ftp://account.example', 'javascript:alert(1)', 'https://user:pw@account.example', 'https://account.example/?x=1', 'https://account.example/#x']) {
      expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: bad }), bad).toBeNull();
    }
  });

  it('takes plain http only for a service at home, where a stand-in can be tried out', () => {
    for (const home of [
      'http://127.0.0.1:8787', 'http://localhost:8787', 'http://192.168.86.20:8787', 'http://10.0.0.5', 'http://172.16.4.4', 'http://172.31.255.1',
      'http://169.254.10.10', 'http://macbook.local:8787', 'http://macbook:8787', 'http://[::1]:8787',
    ]) {
      expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: home }), home).toBe(home);
    }
  });

  it('refuses plain http to anywhere on the internet, where the hub\'s key would cross in the open', () => {
    for (const out of [
      'http://account.example', 'http://8.8.8.8', 'http://172.32.0.1', 'http://172.15.0.1', 'http://192.169.1.1', 'http://11.0.0.1',
      'http://evil.local.example', 'http://127.0.0.1.example',
    ]) {
      expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: out }), out).toBeNull();
    }
    expect(remoteSiteFallback({ HS_REMOTE_SERVICE_URL: 'https://api.example', HS_REMOTE_SITE_URL: 'http://www.example' })).toBe('https://api.example');
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: 'https://smith.example' })).toBe('https://smith.example');
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: 'ftp://192.168.1.1' })).toBeNull();
    expect(remoteServiceUrl({ HS_REMOTE_SERVICE_URL: 'not an address' })).toBeNull();
  });

  it('tries a family address only when it is an ordinary https name out on the internet', () => {
    const service = 'https://api.example';
    expect(mayTryFamilyAddress('https://smith.example', service)).toBe(true);
    expect(mayTryFamilyAddress('https://smith.homescreens.example/', service)).toBe(true);
    for (const refused of [
      // The router, the hub itself, and anything else at home: the hub is never sent to ask those.
      'http://192.168.1.1/cgi-bin/reboot?x=', 'https://192.168.1.1', 'http://localhost:3001', 'https://localhost', 'http://127.0.0.1:3001',
      'https://nas.local', 'https://nas', 'https://[::1]', 'https://10.0.0.5',
      // A number is not a family's address, nor is a port or a sign-in part of one.
      'https://8.8.8.8', 'https://[2001:db8::1]', 'https://0x7f000001', 'https://2130706433', 'https://smith.example:8443', 'https://someone:secret@smith.example',
      // In the open.
      'http://smith.example', 'ftp://smith.example', 'not an address', '',
    ]) {
      expect(mayTryFamilyAddress(refused, service), refused).toBe(false);
    }
  });

  it('tries an address at home only for a service that is itself at home, which is somebody trying things out', () => {
    expect(mayTryFamilyAddress('http://127.0.0.1:3001', 'http://127.0.0.1:8787')).toBe(true);
    expect(mayTryFamilyAddress('http://macbook.local:3001', 'http://macbook.local:8787')).toBe(true);
    expect(mayTryFamilyAddress('http://127.0.0.1:3001', 'https://api.example')).toBe(false);
    expect(mayTryFamilyAddress('http://127.0.0.1:3001', null)).toBe(false);
    expect(mayTryFamilyAddress('http://someone:secret@127.0.0.1:3001', 'http://127.0.0.1:8787')).toBe(false);
  });

  it('falls back to the website it is told, then to the origin the service is on', () => {
    expect(remoteSiteFallback({})).toBeNull();
    expect(remoteSiteFallback({ HS_REMOTE_SERVICE_URL: 'https://account.example/api' })).toBe('https://account.example');
    expect(remoteSiteFallback({ HS_REMOTE_SERVICE_URL: 'https://api.example', HS_REMOTE_SITE_URL: 'https://www.example/account' }))
      .toBe('https://www.example');
  });

  it('reads the editor header as offered only for 1', () => {
    expect(parseRemoteAccessOffered('1')).toBe(true);
    for (const raw of [null, undefined, '', '0', 'true']) expect(parseRemoteAccessOffered(raw)).toBe(false);
  });
});

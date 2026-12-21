import { describe, it, expect } from 'vitest';
import {
  parseRemoteAccessOffered, remoteAccessOffered, remoteServiceUrl, remoteSiteFallback,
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

import { describe, it, expect } from 'vitest';
import { remotePasswordProblem, REMOTE_MIN_PASSWORD_LENGTH } from '../remote-password';

describe('the password a hub needs before it opens to the outside', () => {
  it('asks for twelve characters', () => {
    expect(REMOTE_MIN_PASSWORD_LENGTH).toBe(12);
    expect(remotePasswordProblem('')).toBe('short');
    expect(remotePasswordProblem('blue-kettle')).toBe('short');
    expect(remotePasswordProblem('blue-kettle7')).toBeNull();
  });

  it('counts characters the way a person sees them', () => {
    // Eleven letters and one emoji is twelve typed characters, not thirteen.
    expect(remotePasswordProblem('blue-kettl😀')).toBe('short');
    expect(remotePasswordProblem('blue-kettle😀')).toBeNull();
  });

  it.each([
    'aaaaaaaaaaaa',
    '121212121212',
    '123456789012',
    '098765432109',
    'abcdefghijkl',
    'qwertyuiopas',
    'QWERTYUIOPAS',
    'abcabcabcabc',
    'passwordpassword',
    'PasswordPassword1',
    'password1234',
    'Password123!',
    'P@ssword1234'.replace('@', 'a'),
    'iloveyou2026!',
    '1234letmein!',
    'welcome12345',
    'homescreens1',
    'raspberrypi4!',
    'qwertyuiop12',
    'administrator1',
  ])('refuses %s as one people reach for', (password) => {
    expect(remotePasswordProblem(password)).toBe('common');
  });

  it.each([
    'correct horse battery',
    'tiQsTo8Pbo3o2zg0o3PXhZ3',
    'the kettle is blue',
    'Lake-Cabin-1987',
    'sieben kleine Fische',
    '4 kids & 2 dogs',
    'my password is long',
    '740293851662',
  ])('takes %s', (password) => {
    expect(remotePasswordProblem(password)).toBeNull();
  });
});

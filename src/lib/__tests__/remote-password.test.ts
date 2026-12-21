import { describe, it, expect } from 'vitest';
import { outsidePasswordStanding, remotePasswordProblem, REMOTE_MIN_PASSWORD_LENGTH } from '../remote-password';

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

describe('how a password stands for the outside, from the notes a hub keeps', () => {
  const salt = 'ab'.repeat(32);

  it('is none with no password, whatever notes are lying about', () => {
    expect(outsidePasswordStanding({ set: false, salt: null })).toBe('none');
    expect(outsidePasswordStanding({ set: false, salt, fitForOutside: salt })).toBe('none');
  });

  it('is ok, short or common when a note names this password', () => {
    expect(outsidePasswordStanding({ set: true, salt, fitForOutside: salt })).toBe('ok');
    expect(outsidePasswordStanding({ set: true, salt, unfitForOutside: { salt, why: 'short' } })).toBe('short');
    expect(outsidePasswordStanding({ set: true, salt, unfitForOutside: { salt, why: 'common' } })).toBe('common');
  });

  it('is not known when no note names this password', () => {
    expect(outsidePasswordStanding({ set: true, salt })).toBe('unknown');
    expect(outsidePasswordStanding({ set: true, salt, fitForOutside: 'cd'.repeat(32) })).toBe('unknown');
    expect(outsidePasswordStanding({ set: true, salt, unfitForOutside: { salt: 'cd'.repeat(32), why: 'short' } })).toBe('unknown');
    expect(outsidePasswordStanding({ set: true, salt: '', fitForOutside: '' })).toBe('unknown');
  });

  it('reads a note it does not understand as no note', () => {
    for (const note of [null, 'short', 7, [], { salt }, { salt, why: 'long' }]) {
      expect(outsidePasswordStanding({ set: true, salt, unfitForOutside: note }), JSON.stringify(note)).toBe('unknown');
    }
  });
});

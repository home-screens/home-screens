import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { doorOf, SESSION_COOKIES, sessionCookieIn, sessionCookieName, sessionSetCookie } from '../session-cookie';

const from = (remote: string | null) => ({ headers: { get: (name: string) => (name === 'x-hs-remote' ? remote : null) } });

describe('the door a request came through', () => {
  it('is the remote one only on the hub\'s own stamp', () => {
    expect(doorOf(from('1'))).toBe('remote');
    for (const stamp of ['0', null, 'true', '']) expect(doorOf(from(stamp)), String(stamp)).toBe('home');
  });
});

describe('the name of the sign-in cookie', () => {
  it('is plain at home and one only the exact address can set from outside', () => {
    expect(sessionCookieName('home')).toBe('hs-session');
    expect(sessionCookieName('remote')).toBe('__Host-hs-session');
    expect(SESSION_COOKIES).toEqual({ home: 'hs-session', remote: '__Host-hs-session' });
  });

  it('is read at each door under that door\'s name and no other', () => {
    expect(sessionCookieIn('hs-session=a.b', 'home')).toBe('a.b');
    expect(sessionCookieIn('__Host-hs-session=a.b', 'remote')).toBe('a.b');
    // A cookie another address under the same parent could have set.
    expect(sessionCookieIn('hs-session=a.b', 'remote')).toBeNull();
    expect(sessionCookieIn('x=1; hs-session=a.b; y=2', 'remote')).toBeNull();
    expect(sessionCookieIn('__Host-hs-session=a.b', 'home')).toBeNull();
    expect(sessionCookieIn('hs-session=planted; __Host-hs-session=real.one', 'remote')).toBe('real.one');
    expect(sessionCookieIn('__Host-hs-session=outside; hs-session=home.one', 'home')).toBe('home.one');
    for (const header of ['', '__Host-hs-session=', 'my__Host-hs-session=x', '__host-hs-session=a.b', '__Secure-hs-session=a.b']) {
      expect(sessionCookieIn(header, 'remote'), header).toBeNull();
    }
  });
});

describe('the Set-Cookie for a sign-in', () => {
  it('is as it always was at home', () => {
    expect(sessionSetCookie('home', 'tok', 60, false)).toBe('hs-session=tok; HttpOnly; SameSite=Lax; Path=/; Max-Age=60');
    expect(sessionSetCookie('home', 'tok', 60, true)).toBe('hs-session=tok; HttpOnly; SameSite=Lax; Path=/; Max-Age=60; Secure');
  });

  it('from outside has everything a browser asks of the name: Secure, Path=/, no Domain', () => {
    for (const https of [true, false]) {
      const parts = sessionSetCookie('remote', 'tok', 60, https).split('; ');
      expect(parts).toEqual(['__Host-hs-session=tok', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=60', 'Secure']);
      expect(parts.some((part) => /^domain/i.test(part))).toBe(false);
    }
  });

  it('takes the cookie away under the same name and with the same attributes', () => {
    expect(sessionSetCookie('remote', '', 0, false)).toBe('__Host-hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure');
    expect(sessionSetCookie('home', '', 0, false)).toBe('hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  });
});

describe('who names the sign-in cookie', () => {
  const SRC = path.join(__dirname, '..', '..');
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : files(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });

  it('is session-cookie.ts and nothing else, so no reader or writer can pick the wrong door\'s name', () => {
    // In code, not in a comment: a quoted or templated name is how a second copy starts.
    const named = /['"`=](?:__Host-)?hs-session\b/;
    const offenders = files(SRC)
      .filter((file) => path.relative(SRC, file) !== path.join('lib', 'session-cookie.ts'))
      .filter((file) => readFileSync(file, 'utf8').split('\n').some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && named.test(line.replace(/\/\/.*$/, ''))))
      .map((file) => path.relative(SRC, file));
    expect(offenders, 'Ask sessionCookieName(doorOf(request)) or sessionCookieIn(header, door) in src/lib/session-cookie.ts for the name.').toEqual([]);
  });
});

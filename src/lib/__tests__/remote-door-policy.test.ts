import { describe, it, expect } from 'vitest';
import {
  REMOTE_OPEN_ROUTES,
  decideAtDoor,
  headersForHub,
  headersForVisitor,
  parseTarget,
  type DoorRequest,
} from '../remote-door-policy';
import { DOOR_SECRET_HEADER } from '../remote-request';

const stranger = (over: Partial<DoorRequest>): DoorRequest => ({
  method: 'GET',
  rawUrl: '/',
  accept: 'text/html',
  password: 'ok',
  signedIn: false,
  ...over,
});

describe('what the remote door leaves open', () => {
  it('is exactly the sign-in page and what it needs', () => {
    // Adding a line here is a decision about what a stranger on the internet
    // may have. Each entry needs a reason, and none may tell a stranger
    // anything about the household.
    expect(REMOTE_OPEN_ROUTES.map((route) => `${route.methods.join('|')} ${route.path}`)).toEqual([
      'GET|HEAD /login',
      'GET|HEAD /_next/static/',
      'GET|HEAD /favicon.ico',
      'GET|HEAD /icon.svg',
      'GET|HEAD /icons/',
      'GET|HEAD /manifest/',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'GET|HEAD /api/auth/status',
      'GET|HEAD /api/i18n/',
      'GET|HEAD /api/plugins/auth/callback',
    ]);
    for (const route of REMOTE_OPEN_ROUTES) expect(route.reason.length).toBeGreaterThan(10);
  });
});

describe('decideAtDoor', () => {
  it('lets a stranger reach the sign-in page and sign in', () => {
    expect(decideAtDoor(stranger({ rawUrl: '/login?from=%2Feditor' }))).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
    expect(decideAtDoor(stranger({ rawUrl: '/_next/static/chunks/app.js', accept: '*/*' }))).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
    expect(decideAtDoor(stranger({ method: 'POST', rawUrl: '/api/auth/login', accept: '*/*' }))).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
    expect(decideAtDoor(stranger({ rawUrl: '/api/i18n/en-US', accept: '*/*' }))).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
  });

  it('refuses what the home network gives away with no sign-in', () => {
    for (const rawUrl of [
      '/api/chores',
      '/api/rewards',
      '/api/rewards/ledger',
      '/api/grown-up-code',
      '/api/display/kiosk-bundle?display=main',
      '/api/display/kiosk-bootstrap?display=main',
      '/api/health',
      '/api/system/ready',
      '/api/backup/latest?token=abc',
      '/backgrounds/holiday.jpg',
      '/_next/image?url=%2Fbackgrounds%2Fholiday.jpg&w=640&q=75',
    ]) {
      expect(decideAtDoor(stranger({ rawUrl, accept: '*/*' })), rawUrl).toEqual({ action: 'refuse', status: 401 });
    }
    for (const rawUrl of ['/api/chores', '/api/chores/grab', '/api/rewards', '/api/grown-up-code/unlock', '/api/display/claim', '/api/display/hw-stats', '/api/plugins/proxy/some-plugin']) {
      expect(decideAtDoor(stranger({ method: 'POST', rawUrl, accept: '*/*' })), rawUrl).toEqual({ action: 'refuse', status: 401 });
    }
  });

  it('sends a browser asking for a page to the sign-in page, remembering where it was going', () => {
    expect(decideAtDoor(stranger({ rawUrl: '/chores' }))).toEqual({ action: 'sign-in', location: '/login?from=%2Fchores' });
    expect(decideAtDoor(stranger({ rawUrl: '/display/kitchen' }))).toEqual({ action: 'sign-in', location: '/login?from=%2Fdisplay%2Fkitchen' });
    expect(decideAtDoor(stranger({ rawUrl: '/editor?section=security' }))).toEqual({
      action: 'sign-in',
      location: '/login?from=%2Feditor%3Fsection%3Dsecurity',
    });
  });

  it('opens only the exact method of an open route', () => {
    expect(decideAtDoor(stranger({ method: 'GET', rawUrl: '/api/auth/login', accept: '*/*' }))).toEqual({ action: 'refuse', status: 401 });
    expect(decideAtDoor(stranger({ method: 'POST', rawUrl: '/login', accept: '*/*' }))).toEqual({ action: 'refuse', status: 401 });
    expect(decideAtDoor(stranger({ method: 'DELETE', rawUrl: '/api/i18n/en-US', accept: '*/*' }))).toEqual({ action: 'refuse', status: 401 });
  });

  it('does not open a prefix by itself or a path that only starts like an open one', () => {
    for (const rawUrl of ['/_next/static/', '/icons/', '/loginx', '/login/extra', '/api/auth/status/more', '/api/i18n/']) {
      expect(decideAtDoor(stranger({ rawUrl, accept: '*/*' })).action, rawUrl).toBe('refuse');
    }
  });

  it('never treats a path that could be read two ways as open', () => {
    for (const rawUrl of [
      '/_next/static/..%2f..%2fapi/chores',
      '/_next/static/%2e%2e/%2e%2e/api/chores',
      '/_next/static/..%5c..%5capi%5cchores',
      '/icons//../api/chores',
      '/icons/./../api/chores',
      '/login/.',
      '/icons/a/../../api/chores',
      '/_next/static/../../api/chores',
    ]) {
      expect(decideAtDoor(stranger({ rawUrl, accept: '*/*' })).action, rawUrl).not.toBe('pass');
    }
  });

  it('will not read a target that names another host or does not start with one slash', () => {
    for (const rawUrl of ['//evil.example/login', 'http://evil.example/login', 'login', '', undefined, '/\\evil.example/login']) {
      expect(decideAtDoor(stranger({ rawUrl })), String(rawUrl)).toEqual({ action: 'refuse', status: 400 });
    }
  });

  it('lets a signed-in grown-up through to everything', () => {
    for (const rawUrl of ['/editor', '/remote', '/chores', '/display', '/api/config', '/api/chores', '/backgrounds/holiday.jpg']) {
      expect(decideAtDoor(stranger({ rawUrl, signedIn: true })), rawUrl).toEqual({ action: 'pass' });
    }
    expect(decideAtDoor(stranger({ method: 'PUT', rawUrl: '/api/config', signedIn: true }))).toEqual({ action: 'pass' });
  });

  it('closes everything on a hub with no password, the sign-in page and a signed-in cookie included', () => {
    for (const rawUrl of ['/login', '/_next/static/chunks/app.js', '/api/auth/status', '/editor', '/api/chores']) {
      expect(decideAtDoor(stranger({ rawUrl, password: 'none', signedIn: true })), rawUrl).toEqual({ action: 'no-password' });
    }
  });

  it('closes everything the same way while the password is too easy for the outside', () => {
    for (const rawUrl of ['/login', '/_next/static/chunks/app.js', '/api/auth/status', '/editor', '/api/chores']) {
      for (const method of ['GET', 'POST']) {
        expect(decideAtDoor(stranger({ method, rawUrl, password: 'weak', signedIn: true })), rawUrl).toEqual({ action: 'weak-password' });
      }
    }
  });
});

describe('parseTarget', () => {
  it('reads the path and the query apart', () => {
    expect(parseTarget('/editor?section=security')).toEqual({ pathname: '/editor', search: '?section=security', rawPath: '/editor' });
  });

  it('folds plain dot segments the way the hub will', () => {
    expect(parseTarget('/login/../api/chores')?.pathname).toBe('/api/chores');
  });
});

describe('headersForHub', () => {
  it('takes nothing a caller that is not the tunnel says about who the visitor is, and names no address in its place', () => {
    const out = headersForHub({
      host: 'home.example',
      'x-forwarded-for': '192.168.1.10',
      'X-Forwarded-Host': 'elsewhere.example',
      'x-forwarded-proto': 'https',
      'x-real-ip': '192.168.1.10',
      forwarded: 'for=192.168.1.10',
    }, 's3cret', false);
    expect(out).toEqual({ host: 'home.example', [DOOR_SECRET_HEADER]: 's3cret' });
  });

  it('passes the visitor\'s own headers and adds the secret', () => {
    const out = headersForHub({ host: 'home.example', cookie: 'hs-session=abc', rsc: '1', 'next-router-state-tree': 'x', 'x-forwarded-for': '203.0.113.9' }, 's3cret');
    expect(out).toEqual({
      host: 'home.example',
      cookie: 'hs-session=abc',
      rsc: '1',
      'next-router-state-tree': 'x',
      'x-forwarded-for': '203.0.113.9',
      [DOOR_SECRET_HEADER]: 's3cret',
    });
  });

  it('drops the hub\'s own stamps and Next\'s internal headers, whatever the visitor sent', () => {
    const out = headersForHub({
      'x-hs-client-ip': '127.0.0.1',
      'x-hs-remote': '0',
      'x-hs-forwarded': '0',
      'x-hs-door': 'guess',
      'x-middleware-subrequest': 'src/proxy:src/proxy:src/proxy',
      'x-invoke-path': '/api/chores',
      accept: '*/*',
    }, 's3cret');
    expect(out).toEqual({ accept: '*/*', [DOOR_SECRET_HEADER]: 's3cret' });
  });

  it('drops the headers that belong to one connection, and any the visitor names in Connection', () => {
    const out = headersForHub({
      connection: 'keep-alive, X-Sneaky',
      'keep-alive': 'timeout=5',
      'transfer-encoding': 'chunked',
      upgrade: 'websocket',
      te: 'trailers',
      expect: '100-continue',
      'proxy-authorization': 'Basic abc',
      'x-sneaky': '1',
      'content-type': 'application/json',
    }, 's3cret');
    expect(out).toEqual({ 'content-type': 'application/json', [DOOR_SECRET_HEADER]: 's3cret' });
  });
});

const cacheRule = (pathname: string, value: string | undefined) =>
  headersForVisitor(pathname, value === undefined ? {} : { 'cache-control': value })['cache-control'];

describe('the cache rule an answer leaves with', () => {
  it('leaves the app\'s own build files alone', () => {
    expect(cacheRule('/_next/static/chunks/app.js', 'public, max-age=31536000, immutable')).toBe('public, max-age=31536000, immutable');
  });

  it('forbids any shared copy of an answer that says nothing', () => {
    expect(cacheRule('/backgrounds/holiday.jpg', undefined)).toBe('private, no-store');
    expect(cacheRule('/api/config', '')).toBe('private, no-store');
  });

  it('turns public into private and keeps what the family\'s own browser may do', () => {
    expect(cacheRule('/backgrounds/holiday.jpg', 'public, max-age=3600')).toBe('private, max-age=3600');
    expect(cacheRule('/api/backgrounds/serve', 'public, s-maxage=600, max-age=60')).toBe('private, max-age=60');
    expect(cacheRule('/display', 'private, no-cache, no-store, max-age=0, must-revalidate')).toBe('private, no-cache, no-store, max-age=0, must-revalidate');
    expect(cacheRule('/api/weather', 'no-cache')).toBe('private, no-cache');
    expect(cacheRule('/x', 'PUBLIC')).toBe('private, no-store');
  });
});

describe('headersForVisitor', () => {
  it('rewrites the cache rule and drops headers that would speak to a shared cache past it', () => {
    const out = headersForVisitor('/backgrounds/holiday.jpg', {
      'content-type': 'image/jpeg',
      'cache-control': 'public, max-age=0',
      'cdn-cache-control': 'max-age=86400',
      'surrogate-control': 'max-age=86400',
      connection: 'keep-alive',
      'keep-alive': 'timeout=5',
      'set-cookie': ['a=1', 'b=2'],
    });
    expect(out).toEqual({ 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=0', 'set-cookie': ['a=1', 'b=2'] });
  });

  it('adds the rule where the hub sent none', () => {
    expect(headersForVisitor('/api/config', { 'content-type': 'application/json' })).toEqual({
      'content-type': 'application/json',
      'cache-control': 'private, no-store',
    });
  });
});

import { describe, it, expect } from 'vitest';
import {
  REMOTE_OPEN_ROUTES,
  REMOTE_PHONE_ROUTES,
  decideAtDoor,
  headersForHub,
  headersForVisitor,
  parseTarget,
  type DoorRequest,
} from '../remote-door-policy';
import { DOOR_DIRECT_HEADER, DOOR_SECRET_HEADER } from '../remote-request';

const stranger = (over: Partial<DoorRequest>): DoorRequest => ({
  method: 'GET',
  rawUrl: '/',
  accept: 'text/html',
  password: 'ok',
  signedIn: null,
  phoneKey: 'none',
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
      'GET|HEAD /api/phone/hello',
      'POST /api/phone/hello',
      'POST /api/phone/sign-in',
    ]);
    for (const route of REMOTE_OPEN_ROUTES) expect(route.reason.length).toBeGreaterThan(10);
  });
});

describe('what a phone\'s key opens from outside', () => {
  const phone = (method: string, rawUrl: string, phoneKey: DoorRequest['phoneKey'] = 'good') => decideAtDoor(stranger({ method, rawUrl, phoneKey, accept: '*/*' }));
  const small = { action: 'pass', maxBodyBytes: 8 * 1024 };

  it('is exactly the phone app\'s own routes, each with a limit on what it may send', () => {
    // Adding a line here is a decision about what a stolen phone key is worth.
    expect(REMOTE_PHONE_ROUTES.map((route) => `${route.method} ${route.path} ${route.maxBodyBytes}`)).toEqual([
      'POST /api/phone/session 8192',
      'GET /api/phone/today 8192',
      'GET /api/phone/dinner-photo 8192',
      'POST /api/phone/requests/:id 8192',
      'POST /api/phone/shopping 8192',
      'POST /api/phone/shopping/:itemId 8192',
      'POST /api/phone/timer 8192',
      'GET /api/phone/walls 8192',
      'POST /api/phone/photos 11534336',
      'GET /api/phone/me 8192',
      'PUT /api/phone/me 8192',
      'DELETE /api/phone/me 8192',
      'PUT /api/phone/push 8192',
      'PUT /api/phone/view 8192',
      // A stolen key for outside gets a key that is good at home only, for the same phone, and ends the one the phone had.
      'POST /api/phone/home 8192',
      'DELETE /api/phone/home 8192',
      // Worth nothing to anybody: the route refuses it from outside itself, in words the app can show.
      'PUT /api/phone/kid-pin 8192',
    ]);
  });

  it('lets a good key through to them, by their exact path and method', () => {
    for (const route of REMOTE_PHONE_ROUTES) {
      expect(phone(route.method, route.path.replace(/:\w+/, 'abc-123')), route.path).toEqual({ action: 'pass', maxBodyBytes: route.maxBodyBytes });
    }
    expect(phone('GET', '/api/phone/today?day=2026-07-01')).toEqual(small);
  });

  it('is worth nothing anywhere else', () => {
    for (const [method, url] of [
      ['GET', '/api/config'], ['PUT', '/api/config'], ['GET', '/api/phones'], ['DELETE', '/api/phones/abc'], ['POST', '/api/phone/keys'], ['POST', '/api/backgrounds'],
      ['HEAD', '/api/phone/me'], ['PATCH', '/api/phone/me'], ['GET', '/api/phone/session'], ['GET', '/api/phone/photos'], ['GET', '/api/phone/push'],
      ['GET', '/api/phone/me/'], ['GET', '/api/phone/me/x'], ['GET', '/api/phone/meals'], ['POST', '/api/phone/shopping/'], ['POST', '/api/phone/shopping/a/b'], ['POST', '/api/phone/requests'],
      ['GET', '/API/phone/me'], ['GET', '/x/api/phone/me'],
    ]) expect(phone(method, url), `${method} ${url}`).toEqual({ action: 'refuse', status: 401 });
    expect(decideAtDoor(stranger({ rawUrl: '/remote', phoneKey: 'good' }))).toEqual({ action: 'sign-in', location: '/login?from=%2Fremote' });
  });

  it('is worth nothing on a path that could be read two ways', () => {
    for (const url of ['/api/phone/shopping/..%2f..%2fconfig', '/api/phone/shopping/%2e%2e', '/api/phone/shopping/../../config', '/api/phone//me', '/api/phone/./me', '/api/phone\\me', '/api/phone/shopping/a%5cb']) {
      expect(phone('POST', url).action, url).toBe('refuse');
      expect(phone('GET', url).action, url).toBe('refuse');
    }
  });

  // The app sends no key to a hub that has not proved itself first, and it asks before anybody is signed in
  // to the hub's pages. A release whose door does not let that question through is one no phone can use from
  // outside, and nothing else would notice: the route's own tests call the route, not the door.
  it('lets the phone app ask a hub to prove itself, with no sign-in and a small body, and nothing else on that path', () => {
    expect(REMOTE_OPEN_ROUTES.filter((route) => route.path === '/api/phone/hello').flatMap((route) => route.methods).sort()).toEqual(['GET', 'HEAD', 'POST']);
    expect(decideAtDoor(stranger({ method: 'POST', rawUrl: '/api/phone/hello', accept: '*/*' }))).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
    expect(decideAtDoor(stranger({ method: 'GET', rawUrl: '/api/phone/hello', accept: '*/*' }))).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      expect(decideAtDoor(stranger({ method, rawUrl: '/api/phone/hello', accept: '*/*' })), method).toEqual({ action: 'refuse', status: 401 });
    }
    expect(decideAtDoor(stranger({ method: 'POST', rawUrl: '/api/phone/hello/more', accept: '*/*' }))).toEqual({ action: 'refuse', status: 401 });
  });

  it('turns a bad key away in words of its own, there and nowhere else', () => {
    expect(phone('GET', '/api/phone/me', { waitMs: 0 })).toEqual({ action: 'phone-unknown' });
    expect(phone('GET', '/api/phone/me', { waitMs: 5000 })).toEqual({ action: 'phone-wait', waitMs: 5000 });
    expect(phone('GET', '/api/config', { waitMs: 0 })).toEqual({ action: 'refuse', status: 401 });
    expect(phone('GET', '/api/phone/me', 'none')).toEqual({ action: 'refuse', status: 401 });
  });

  it('never calls a key bad while the list of phones cannot be read, on a route of its own', () => {
    expect(phone('GET', '/api/phone/me', 'unreadable')).toEqual({ action: 'phone-unreadable' });
    expect(phone('GET', '/api/config', 'unreadable')).toEqual({ action: 'refuse', status: 401 });
  });

  it('opens nothing on a hub with no password or one too short', () => {
    expect(decideAtDoor(stranger({ rawUrl: '/api/phone/me', password: 'none', phoneKey: 'good' }))).toEqual({ action: 'no-password' });
    expect(decideAtDoor(stranger({ rawUrl: '/api/phone/me', password: 'weak', phoneKey: 'good' }))).toEqual({ action: 'weak-password' });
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
      '/api/display/wifi',
      '/api/health',
      '/api/system/ready',
      '/api/backup/latest?token=abc',
      '/backgrounds/holiday.jpg',
      '/_next/image?url=%2Fbackgrounds%2Fholiday.jpg&w=640&q=75',
    ]) {
      expect(decideAtDoor(stranger({ rawUrl, accept: '*/*' })), rawUrl).toEqual({ action: 'refuse', status: 401 });
    }
    for (const rawUrl of ['/api/chores', '/api/chores/grab', '/api/rewards', '/api/grown-up-code/unlock', '/api/display/claim', '/api/display/hw-stats', '/api/display/wifi', '/api/plugins/proxy/some-plugin']) {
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
      expect(decideAtDoor(stranger({ rawUrl, signedIn: 'password' })), rawUrl).toEqual({ action: 'pass' });
    }
    expect(decideAtDoor(stranger({ method: 'PUT', rawUrl: '/api/config', signedIn: 'password' }))).toEqual({ action: 'pass' });
  });

  it('closes everything on a hub with no password, the sign-in page and a signed-in cookie included', () => {
    for (const rawUrl of ['/login', '/_next/static/chunks/app.js', '/api/auth/status', '/editor', '/api/chores']) {
      expect(decideAtDoor(stranger({ rawUrl, password: 'none', signedIn: 'password' })), rawUrl).toEqual({ action: 'no-password' });
    }
  });

  it('closes everything the same way while the password is too easy for the outside', () => {
    for (const rawUrl of ['/login', '/_next/static/chunks/app.js', '/api/auth/status', '/editor', '/api/chores']) {
      for (const method of ['GET', 'POST']) {
        expect(decideAtDoor(stranger({ method, rawUrl, password: 'weak', signedIn: 'password' })), rawUrl).toEqual({ action: 'weak-password' });
      }
    }
  });
});

describe('a phone\'s own sign-in at the door', () => {
  const at = (signedIn: DoorRequest['signedIn'], method: string, rawUrl: string, over: Partial<DoorRequest> = {}) =>
    decideAtDoor(stranger({ signedIn, method, rawUrl, accept: rawUrl.startsWith('/api/') ? '*/*' : 'text/html', ...over }));

  it('opens the family\'s pages and what they ask for, and says what the rest takes', () => {
    expect(at('phone', 'GET', '/remote')).toEqual({ action: 'pass' });
    expect(at('phone', 'PUT', '/api/family')).toEqual({ action: 'pass' });
    for (const [method, url] of [['GET', '/api/secrets'], ['PUT', '/api/config'], ['POST', '/api/plugins/install'], ['PUT', '/api/system/network'], ['GET', '/backgrounds/holiday.jpg'], ['GET', '/_next/image?url=%2Fbackgrounds%2Fholiday.jpg&w=640&q=75']]) {
      expect(at('phone', method, url, { accept: '*/*' }), url).toMatchObject({ action: 'limited', body: { code: 'auth.passwordSignInNeeded' } });
    }
    expect(at('phone', 'GET', '/editor?section=plugins')).toEqual({ action: 'limited-page', location: '/login?from=%2Feditor%3Fsection%3Dplugins&needs=password' });
  });

  it('opens the kids\' page alone in kid view', () => {
    expect(at('kid', 'GET', '/chores').action).toBe('pass');
    expect(at('kid', 'POST', '/api/chores').action).toBe('pass');
    // The sign-in page is open to anybody here, and the page gate behind the door sends a child's phone on.
    // Signing in is open here in the same way, and the route refuses it.
    for (const url of ['/remote', '/editor']) expect(at('kid', 'GET', url), url).toEqual({ action: 'limited-page', location: '/chores' });
    for (const [method, url] of [['PUT', '/api/family'], ['POST', '/api/rewards/requests/x'], ['POST', '/api/phone/keys']]) {
      expect(at('kid', method, url), url).toMatchObject({ action: 'limited', body: { code: 'phone.kidView' } });
    }
  });

  it('is never fooled by a path that could be read two ways', () => {
    for (const kind of ['phone', 'kid', 'setup'] as const) {
      for (const url of ['/api/chores/../secrets', '/api/chores/%2e%2e/secrets', '/api//chores', '/api/notes/..%2f..%2fsecrets/x', '/chores/..%5ceditor', '/_next/static/..%2f..%2fapi/secrets']) {
        expect(at(kind, 'GET', url, { accept: '*/*' }).action, `${kind} ${url}`).not.toBe('pass');
      }
    }
  });

  it('leaves the app\'s key to speak for itself on its own routes', () => {
    for (const kind of ['phone', 'kid'] as const) expect(at(kind, 'GET', '/api/phone/me', { phoneKey: 'good' }), kind).toEqual({ action: 'pass', maxBodyBytes: 8192 });
  });
});

describe('an app too old for this hub, at the door', () => {
  const OLD = 'HomeScreensApp/0 (0.9; build 3; iOS)';
  const old = (over: Partial<DoorRequest>) => decideAtDoor(stranger({ accept: '*/*', userAgent: OLD, ...over }));

  it('is told that in place of every refusal on the app\'s own routes: a key the hub does not know, too many tries, no key, a sign-in that is not for this', () => {
    expect(old({ rawUrl: '/api/phone/me', phoneKey: { waitMs: 0 } })).toEqual({ action: 'app-too-old' });
    expect(old({ rawUrl: '/api/phone/me', phoneKey: { waitMs: 60_000 } })).toEqual({ action: 'app-too-old' });
    expect(old({ rawUrl: '/api/phone/me' })).toEqual({ action: 'app-too-old' });
    expect(old({ method: 'POST', rawUrl: '/api/phone/keys' })).toEqual({ action: 'app-too-old' });
    expect(old({ rawUrl: '/api/phone/walls', signedIn: 'kid' })).toEqual({ action: 'app-too-old' });
    // A hub with no password closes everything, and still says what an update would mend.
    expect(old({ rawUrl: '/api/phone/hello', password: 'none' })).toEqual({ action: 'app-too-old' });
    expect(old({ rawUrl: '/api/phone/hello', password: 'weak' })).toEqual({ action: 'app-too-old' });
  });

  it('is left to the route when the door lets the request through', () => {
    expect(old({ rawUrl: '/api/phone/hello' })).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
    expect(old({ rawUrl: '/api/phone/me', phoneKey: 'good' })).toEqual({ action: 'pass', maxBodyBytes: 8 * 1024 });
  });

  it('changes nothing anywhere else, or for an app that is new enough or anything that is not the app', () => {
    expect(old({ rawUrl: '/api/chores' })).toEqual({ action: 'refuse', status: 401 });
    expect(old({ rawUrl: '/api/phone/../chores' })).toEqual({ action: 'refuse', status: 401 });
    expect(old({ rawUrl: '/remote', accept: 'text/html' })).toEqual({ action: 'sign-in', location: '/login?from=%2Fremote' });
    for (const userAgent of ['HomeScreensApp/1', 'curl/8.4.0', undefined]) {
      expect(decideAtDoor(stranger({ accept: '*/*', rawUrl: '/api/phone/me', phoneKey: { waitMs: 0 }, userAgent })), String(userAgent)).toEqual({ action: 'phone-unknown' });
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
    // And the hub is told that it was not the tunnel asking.
    expect(out).toEqual({ host: 'home.example', [DOOR_SECRET_HEADER]: 's3cret', [DOOR_DIRECT_HEADER]: '1' });
  });

  it('never lets a visitor say for itself whether it came by the tunnel', () => {
    expect(headersForHub({ host: 'home.example', [DOOR_DIRECT_HEADER]: '0' }, 's3cret', false)).toEqual({ host: 'home.example', [DOOR_SECRET_HEADER]: 's3cret', [DOOR_DIRECT_HEADER]: '1' });
    expect(headersForHub({ host: 'home.example', [DOOR_DIRECT_HEADER]: '1' }, 's3cret', true)).toEqual({ host: 'home.example', [DOOR_SECRET_HEADER]: 's3cret' });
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

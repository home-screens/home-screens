import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import {
  createRemoteDoor, cameFromTunnel, tunnelCheckFrom, RemoteDoorPortClash, startRemoteDoor, type RemoteDoorOptions,
  closeRemoteDoorForAccess, closeWhenHubStops, doorIsWhereServiceSends, expectReachCheck, openRemoteDoorForAccess, reachCheckArrived, remoteDoorFacts, REACH_CHECK_HEADER,
} from '../remote-door';
import { DOOR_DIRECT_HEADER, DOOR_SECRET_HEADER, REMOTE_HEADER, cameStraightToDoor, getDoorSecret, isRemoteRequest, setDoorSecret } from '../remote-request';
import { CLIENT_IP_HEADER, FORWARDED_HEADER, VIA_TRUSTED_PROXY_HEADER, remoteVisitorIp } from '../client-ip';
import { stampClientIp } from '../server-ip-patch';
import { PHONE_REFUSALS } from '../phone-refusals';

const SECRET = 'door-secret-for-tests';

interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; bodyBytes: number }

let hub: http.Server;
let door: http.Server;
let doorPort = 0;
let password: 'none' | 'weak' | 'ok' = 'ok';
const seen: Seen[] = [];

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

interface Answer { status: number; headers: http.IncomingHttpHeaders; body: string }

function ask(path: string, init: { method?: string; headers?: Record<string, string>; body?: Buffer } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: doorPort, path, method: init.method ?? 'GET', headers: init.headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}

beforeAll(async () => {
  // A made-up hub: it reports what reached it, and serves one picture the
  // way a file under public/ is served.
  hub = http.createServer((req, res) => {
    let bodyBytes = 0;
    req.on('data', (chunk: Buffer) => { bodyBytes += chunk.length; });
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, bodyBytes });
      if (req.url === '/backgrounds/holiday.jpg') {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=0' });
        res.end('jpeg');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ bodyBytes }));
    });
  });
  const hubPort = await listen(hub);
  door = createRemoteDoor({
    appPort: hubPort,
    secret: SECRET,
    password: async () => password,
    // Takes the cookie under either name, so that it is the door itself that is seen to ask about one only.
    signedIn: async (headers) => /hs-session=good(?:;|$)/.test(headers.get('cookie') ?? '') ? 'password' : null,
  });
  doorPort = await listen(door);
});

afterAll(async () => {
  door.closeAllConnections();
  hub.closeAllConnections();
  await Promise.all([new Promise((r) => door.close(r)), new Promise((r) => hub.close(r))]);
});

afterEach(() => {
  seen.length = 0;
  password = 'ok';
});

describe('where the door is', () => {
  it('is port 3001 unless it was moved, which is where the remote access service sends every visitor', () => {
    expect(doorIsWhereServiceSends({})).toBe(true);
    expect(doorIsWhereServiceSends({ HS_REMOTE_PORT: '3001' })).toBe(true);
    expect(doorIsWhereServiceSends({ HS_REMOTE_PORT: '3002' })).toBe(false);
  });

  it('is not where the service sends visitors once it is moved', () => {
    expect(doorIsWhereServiceSends({ HS_REMOTE_PORT: '4100' })).toBe(false);
    // A port that is no port is not a move.
    expect(doorIsWhereServiceSends({ HS_REMOTE_PORT: 'kitchen' })).toBe(true);
  });
});

describe('what the door says itself to the phone app', () => {
  let german: http.Server;
  let port = 0;
  let wait = 0;
  let good = false;
  /** The list of phones cannot be read: the door cannot make its check. */
  let broken = false;
  /** Set to ask a door that was given no words to say. */
  let askPort = 0;
  let plain: http.Server;
  let plainPort = 0;
  const askGerman = (path: string, init: { method?: string; agent?: string; body?: Buffer; noKey?: boolean } = {}) => new Promise<Answer>((resolve, reject) => {
    const headers = { ...(init.noKey ? {} : { authorization: 'Bearer not-a-good-key' }), ...(init.agent ? { 'user-agent': init.agent } : {}) };
    const req = http.request({ host: '127.0.0.1', port: askPort || port, path, method: init.method ?? 'GET', headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
  beforeAll(async () => {
    german = createRemoteDoor({
      appPort: 1,
      secret: SECRET,
      password: async () => 'ok',
      signedIn: async () => null,
      phoneKey: async () => {
        if (broken) throw new Error('EACCES: phone-keys.json');
        return good ? { ok: true } : { ok: false, waitMs: wait };
      },
      phoneWords: async (body) => (body.code === 'broken' ? Promise.reject(new Error('no words')) : { ...body, error: `auf Deutsch: ${String(body.code)}` }),
    });
    port = await listen(german);
    plain = createRemoteDoor({
      appPort: 1,
      secret: SECRET,
      password: async () => 'ok',
      signedIn: async () => null,
      phoneKey: async () => {
        if (broken) throw new Error('EACCES: phone-keys.json');
        return good ? { ok: true } : { ok: false, waitMs: wait };
      },
    });
    plainPort = await listen(plain);
  });
  afterAll(async () => {
    german.closeAllConnections();
    plain.closeAllConnections();
    await Promise.all([new Promise((r) => german.close(r)), new Promise((r) => plain.close(r))]);
  });
  afterEach(() => { wait = 0; good = false; broken = false; askPort = 0; });

  /** Every answer the door words itself on the app's routes: what sets it up, what is asked, and the status it comes with. */
  const OWN_ANSWERS: { name: string; setUp?: () => void; path?: string; init?: Parameters<typeof askGerman>[1]; status: number; code: string }[] = [
    { name: 'no key sent', init: { noKey: true }, status: 401, code: 'auth.signInNeeded' },
    { name: 'no key sent to a route no key opens', path: '/api/phone/keys', init: { noKey: true, method: 'POST' }, status: 401, code: 'auth.signInNeeded' },
    { name: 'a key nobody has', status: 401, code: 'phone.unknown' },
    { name: 'too many wrong keys', setUp: () => { wait = 90_000; }, status: 429, code: 'rate_limited' },
    { name: 'an app too old', init: { agent: 'HomeScreensApp/0' }, status: 426, code: 'app.tooOld' },
    { name: 'too much sent', setUp: () => { good = true; }, init: { method: 'PUT', body: Buffer.alloc(9 * 1024, 'a') }, status: 413, code: 'phone.tooLarge' },
    { name: 'the hub not answering', setUp: () => { good = true; }, status: 502, code: 'phone.notAnswering' },
    { name: 'a check that could not be made', setUp: () => { broken = true; }, status: 502, code: 'phone.notAnswering' },
  ];

  it.each(OWN_ANSWERS)('never answers the app without a code it knows, in the household\'s language: $name', async ({ setUp, path, init, status, code }) => {
    setUp?.();
    const answer = await askGerman(path ?? '/api/phone/me', init);
    const body = JSON.parse(answer.body) as { error?: string; code?: string };
    expect([answer.status, body.code, body.error]).toEqual([status, code, `auf Deutsch: ${code}`]);
    // The code is one the contract lists, with this status, so the app has it to decide by.
    expect(PHONE_REFUSALS[code]?.status).toBe(status);
    expect(answer.headers['cache-control']).toBe('private, no-store');
  });

  it.each(OWN_ANSWERS)('carries the code even when it has no words but English: $name', async ({ setUp, path, init, status, code }) => {
    setUp?.();
    askPort = plainPort;
    const answer = await askGerman(path ?? '/api/phone/me', init);
    const body = JSON.parse(answer.body) as { error?: string; code?: string };
    expect([answer.status, body.code]).toEqual([status, code]);
    expect(body.error).toEqual(expect.any(String));
  });

  it('does not tell a phone whose key it could not check that it is not signed in', async () => {
    broken = true;
    const answer = await askGerman('/api/phone/me');
    // `phone.unknown` and a plain 401 both make the app give its key up. The key may be perfectly good.
    expect(answer.status).not.toBe(401);
    expect(JSON.parse(answer.body).code).toBe('phone.notAnswering');
    // Anywhere else a check that could not be made is the same no as before.
    const elsewhere = await askGerman('/api/config');
    expect([elsewhere.status, JSON.parse(elsewhere.body)]).toEqual([401, { error: 'Authentication required' }]);
  });

  it('is in the household\'s language on the app\'s own routes, with the code and the rest unchanged', async () => {
    const unknown = await askGerman('/api/phone/me');
    expect([unknown.status, JSON.parse(unknown.body)]).toEqual([401, { error: 'auf Deutsch: phone.unknown', code: 'phone.unknown' }]);
    wait = 90_000;
    const later = await askGerman('/api/phone/me');
    expect([later.status, later.headers['retry-after'], JSON.parse(later.body)]).toEqual([429, '90', { error: 'auf Deutsch: rate_limited', code: 'rate_limited', retryAfterSeconds: 90 }]);
  });

  it('stays as it was anywhere else', async () => {
    expect(JSON.parse((await askGerman('/api/config')).body)).toEqual({ error: 'Authentication required' });
    expect(JSON.parse((await askGerman('/api/config', { agent: 'HomeScreensApp/0' })).body)).toEqual({ error: 'Authentication required' });
    expect(JSON.parse((await askGerman('/api/config', { noKey: true })).body)).toEqual({ error: 'Authentication required' });
  });

  it('tells an app too old for this hub to update, and not that its key is unknown or that it has to wait', async () => {
    const tooOld = [426, { error: 'auf Deutsch: app.tooOld', code: 'app.tooOld', params: { min: 1 } }];
    const unknown = await askGerman('/api/phone/me', { agent: 'HomeScreensApp/0' });
    expect([unknown.status, JSON.parse(unknown.body)]).toEqual(tooOld);
    expect(unknown.headers['cache-control']).toBe('private, no-store');
    wait = 90_000;
    const later = await askGerman('/api/phone/me', { agent: 'HomeScreensApp/0 HomeScreensSeveral/1' });
    expect([later.status, later.headers['retry-after'], JSON.parse(later.body)]).toEqual([...tooOld.slice(0, 1), undefined, tooOld[1]]);
    wait = 0;
    expect((await askGerman('/api/phone/me', { agent: 'HomeScreensApp/1' })).status).toBe(401);
  });

  it('gives too much sent on the app\'s own routes the code the route gives it, in the household\'s language', async () => {
    good = true;
    const answer = await askGerman('/api/phone/me', { method: 'PUT', body: Buffer.alloc(9 * 1024, 'a') });
    expect([answer.status, JSON.parse(answer.body)]).toEqual([413, { error: 'auf Deutsch: phone.tooLarge', code: 'phone.tooLarge' }]);
  });
});

describe('the remote door', () => {
  it('refuses a stranger and never troubles the hub', async () => {
    const answer = await ask('/api/chores');
    expect(answer.status).toBe(401);
    expect(answer.headers['cache-control']).toBe('private, no-store');
    expect(seen).toEqual([]);
  });

  it('takes the sign-in cookie only under the name no other address can set', async () => {
    // A plain `hs-session` can be set for every address under the same parent, so here it is nobody's.
    expect((await ask('/api/config', { headers: { cookie: 'hs-session=good' } })).status).toBe(401);
    expect((await ask('/remote', { headers: { accept: 'text/html', cookie: 'other=1; hs-session=good' } })).status).toBe(307);
    expect(seen).toEqual([]);
    expect((await ask('/api/config', { headers: { cookie: 'hs-session=planted; __Host-hs-session=good' } })).status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it('refuses a made-up sign-in, a wall cookie and the display key', async () => {
    expect((await ask('/api/chores', { headers: { cookie: '__Host-hs-session=made-up' } })).status).toBe(401);
    expect((await ask('/api/config', { headers: { cookie: 'hs-display=some-wall.secret' } })).status).toBe(401);
    expect((await ask('/api/config', { headers: { authorization: 'Bearer the-display-key' } })).status).toBe(401);
    expect((await ask('/api/display/commands?display=main&token=the-display-key')).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it('sends a browser asking for a page to the sign-in page', async () => {
    const answer = await ask('/chores', { headers: { accept: 'text/html,application/xhtml+xml' } });
    expect(answer.status).toBe(307);
    expect(answer.headers.location).toBe('/login?from=%2Fchores');
    expect(seen).toEqual([]);
  });

  it('lets the sign-in page through with no sign-in', async () => {
    expect((await ask('/login?from=%2Feditor')).status).toBe(200);
    expect(seen.map((s) => s.url)).toEqual(['/login?from=%2Feditor']);
  });

  it('passes a signed-in request on unchanged, marked with the secret and nothing the visitor forged', async () => {
    const answer = await ask('/api/config?display=main', {
      headers: {
        cookie: '__Host-hs-session=good',
        host: 'home.example',
        'x-forwarded-for': '198.51.100.7, 203.0.113.9',
        'x-forwarded-proto': 'https',
        'x-hs-remote': '0',
        'x-hs-client-ip': '127.0.0.1',
        'x-hs-door': 'a-guess',
        'x-middleware-subrequest': 'src/proxy',
      },
    });
    expect(answer.status).toBe(200);
    expect(seen).toHaveLength(1);
    const got = seen[0];
    expect(got.url).toBe('/api/config?display=main');
    expect(got.headers.host).toBe('home.example');
    expect(got.headers['x-forwarded-for']).toBe('198.51.100.7, 203.0.113.9');
    expect(got.headers['x-forwarded-proto']).toBe('https');
    expect(got.headers[DOOR_SECRET_HEADER]).toBe(SECRET);
    expect(got.headers['x-hs-remote']).toBeUndefined();
    expect(got.headers['x-hs-client-ip']).toBeUndefined();
    expect(got.headers['x-middleware-subrequest']).toBeUndefined();
  });

  it('streams a large upload through', async () => {
    const body = Buffer.alloc(3 * 1024 * 1024, 7);
    const answer = await ask('/api/backgrounds', { method: 'POST', headers: { cookie: '__Host-hs-session=good', 'content-length': String(body.length) }, body });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ bodyBytes: body.length });
  });

  it('forbids a shared copy of a family picture', async () => {
    const answer = await ask('/backgrounds/holiday.jpg', { headers: { cookie: '__Host-hs-session=good' } });
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('private, max-age=0');
  });

  it('gives a stranger no picture at all', async () => {
    expect((await ask('/backgrounds/holiday.jpg')).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it('closes everything while the hub has no password', async () => {
    password = 'none';
    const page = await ask('/login', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(403);
    expect(page.body).toContain('needs a password first');
    expect((await ask('/api/config', { headers: { cookie: '__Host-hs-session=good' } })).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it('closes everything while the password is too easy for the outside, and says what to do at home', async () => {
    password = 'weak';
    const page = await ask('/login', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(403);
    expect(page.body).toContain('12 or more characters');
    expect(page.body).not.toContain('needs a password first');
    expect((await ask('/api/auth/login', { method: 'POST', body: Buffer.from('{"password":"guess"}') })).status).toBe(403);
    expect((await ask('/api/config', { headers: { cookie: '__Host-hs-session=good' } })).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it('hangs up on a request to switch protocol', async () => {
    const closed = await new Promise<boolean>((resolve) => {
      const socket = net.connect(doorPort, '127.0.0.1', () => {
        socket.write('GET /login HTTP/1.1\r\nHost: home.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
      });
      let got = '';
      socket.on('data', (chunk) => { got += chunk.toString(); });
      socket.on('close', () => resolve(got === ''));
      socket.on('error', () => resolve(true));
    });
    expect(closed).toBe(true);
    expect(seen).toEqual([]);
  });

  it('answers 502 when the hub is not there', async () => {
    const lonely = createRemoteDoor({ appPort: 1, secret: SECRET, password: async () => 'ok' as const, signedIn: async () => 'password' });
    const port = await listen(lonely);
    const answer = await new Promise<number>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/config', agent: false, headers: { cookie: '__Host-hs-session=good' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on('error', reject);
    });
    lonely.closeAllConnections();
    await new Promise((r) => lonely.close(r));
    expect(answer).toBe(502);
  });

  it('says so in plain words, with no code, when the hub is not there for anything but the phone app', async () => {
    const lonely = createRemoteDoor({ appPort: 1, secret: SECRET, password: async () => 'ok' as const, signedIn: async () => 'password' });
    const port = await listen(lonely);
    const body = await new Promise<string>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/config', agent: false, headers: { cookie: '__Host-hs-session=good' } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }).on('error', reject);
    });
    lonely.closeAllConnections();
    await new Promise((r) => lonely.close(r));
    expect(JSON.parse(body)).toEqual({ error: 'Home Screens is not answering right now.' });
  });
});

describe('the remote stamp', () => {
  function request(headers: http.IncomingHttpHeaders, remoteAddress = '127.0.0.1'): http.IncomingMessage {
    return { headers, socket: { remoteAddress, localAddress: '127.0.0.1' } } as unknown as http.IncomingMessage;
  }
  const asRequest = (req: http.IncomingMessage) => ({ headers: { get: (name: string) => (req.headers[name] as string | undefined) ?? null } });

  afterEach(() => setDoorSecret(null));

  it('marks a request that carries the open door\'s secret, and names the visitor the tunnel named', () => {
    setDoorSecret(SECRET);
    const req = request({ [DOOR_SECRET_HEADER]: SECRET, 'x-forwarded-for': '10.0.0.1, 203.0.113.9' });
    expect(stampClientIp(req, [])).toBe(true);
    expect(req.headers[REMOTE_HEADER]).toBe('1');
    expect(isRemoteRequest(asRequest(req))).toBe(true);
    expect(req.headers[CLIENT_IP_HEADER]).toBe('203.0.113.9');
    expect(req.headers[FORWARDED_HEADER]).toBe('1');
    expect(req.headers[VIA_TRUSTED_PROXY_HEADER]).toBe('1');
    expect(req.headers[DOOR_SECRET_HEADER]).toBeUndefined();
  });

  it('says whether the door was reached without the tunnel on the door\'s word alone', () => {
    setDoorSecret(SECRET);
    const straight = request({ [DOOR_SECRET_HEADER]: SECRET, [DOOR_DIRECT_HEADER]: '1' });
    expect(stampClientIp(straight, [])).toBe(true);
    expect(cameStraightToDoor(asRequest(straight))).toBe(true);
    const byTunnel = request({ [DOOR_SECRET_HEADER]: SECRET });
    expect(stampClientIp(byTunnel, [])).toBe(true);
    expect([byTunnel.headers[DOOR_DIRECT_HEADER], cameStraightToDoor(asRequest(byTunnel))]).toEqual(['0', false]);
    // At home it is nobody's to say, and means nothing.
    const atHome = request({ [DOOR_DIRECT_HEADER]: '1' }, '192.168.1.50');
    expect(stampClientIp(atHome, [])).toBe(true);
    expect([atHome.headers[DOOR_DIRECT_HEADER], cameStraightToDoor(asRequest(atHome))]).toEqual(['0', false]);
    const guessed = request({ [DOOR_SECRET_HEADER]: 'a-guess', [DOOR_DIRECT_HEADER]: '1' });
    expect(stampClientIp(guessed, [])).toBe(false);
    expect(guessed.headers[DOOR_DIRECT_HEADER]).toBeUndefined();
  });

  // A secret that does not prove the door says nothing about which door the
  // request came in at. A phone's key and the proof it is shown are each good
  // at one door, so such a request is neither: it goes no further, and every
  // mark it sent in the hub's place is removed.
  const marks = [REMOTE_HEADER, CLIENT_IP_HEADER, FORWARDED_HEADER, VIA_TRUSTED_PROXY_HEADER, DOOR_SECRET_HEADER];
  const madeUp = { [REMOTE_HEADER]: '0', [CLIENT_IP_HEADER]: '127.0.0.1', [VIA_TRUSTED_PROXY_HEADER]: '1', 'x-forwarded-for': '203.0.113.9' };

  it('passes a request with a wrong secret on to nothing, and still removes the header', () => {
    setDoorSecret(SECRET);
    const req = request({ ...madeUp, [DOOR_SECRET_HEADER]: 'a-guess' });
    expect(stampClientIp(req, [])).toBe(false);
    expect(marks.map((mark) => req.headers[mark])).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('does not take the secret from another computer', () => {
    setDoorSecret(SECRET);
    const req = request({ ...madeUp, [DOOR_SECRET_HEADER]: SECRET }, '192.168.1.50');
    expect(stampClientIp(req, [])).toBe(false);
    expect(marks.map((mark) => req.headers[mark])).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('never takes a request the door passed on for one from home because the door closed behind it', () => {
    expect(getDoorSecret()).toBeNull();
    const req = request({ [DOOR_SECRET_HEADER]: SECRET });
    expect(stampClientIp(req, [])).toBe(false);
    expect(isRemoteRequest(asRequest(req))).toBe(false);
    expect(req.headers[REMOTE_HEADER]).toBeUndefined();
    expect(req.headers[DOOR_SECRET_HEADER]).toBeUndefined();
  });

  it('takes a secret sent twice, or one that is not text, for no secret at all', () => {
    setDoorSecret(SECRET);
    expect(stampClientIp(request({ [DOOR_SECRET_HEADER]: [SECRET, SECRET] as unknown as string }), [])).toBe(false);
  });

  it('overwrites a mark the caller sent on an ordinary request', () => {
    const req = request({ [REMOTE_HEADER]: '1' }, '192.168.1.50');
    expect(stampClientIp(req, [])).toBe(true);
    expect(req.headers[REMOTE_HEADER]).toBe('0');
  });
});

describe('remoteVisitorIp', () => {
  it('takes the address the tunnel added, never one the visitor wrote', () => {
    expect(remoteVisitorIp('203.0.113.9')).toBe('203.0.113.9');
    expect(remoteVisitorIp('127.0.0.1, 203.0.113.9')).toBe('203.0.113.9');
    expect(remoteVisitorIp('192.168.1.1,10.0.0.1, 2001:db8::7')).toBe('2001:db8::7');
    expect(remoteVisitorIp('1.1.1.1, ::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it('answers unknown for anything that is not an address', () => {
    expect(remoteVisitorIp(undefined)).toBe('unknown');
    expect(remoteVisitorIp('')).toBe('unknown');
    expect(remoteVisitorIp('203.0.113.9, not-an-address')).toBe('unknown');
    expect(remoteVisitorIp('203.0.113.9,')).toBe('203.0.113.9');
  });
});

describe('who connected to the door', () => {
  const from = (remoteAddress: string | undefined) => ({ socket: { remoteAddress } }) as Pick<http.IncomingMessage, 'socket'>;
  const options = (isTunnel?: RemoteDoorOptions['isTunnel']): RemoteDoorOptions => ({
    appPort: 0,
    secret: SECRET,
    password: async () => 'ok' as const,
    signedIn: async () => null,
    isTunnel,
  });

  it('takes the hub itself for the tunnel', async () => {
    expect(await cameFromTunnel(from('127.0.0.1'), options())).toBe(true);
    expect(await cameFromTunnel(from('::1'), options())).toBe(true);
    expect(await cameFromTunnel(from('::ffff:127.0.0.1'), options())).toBe(true);
  });

  it('takes no other address for the tunnel unless it is named as one', async () => {
    expect(await cameFromTunnel(from('192.168.1.50'), options())).toBe(false);
    expect(await cameFromTunnel(from('::ffff:172.18.0.3'), options(async (peer) => peer === '172.18.0.3'))).toBe(true);
    expect(await cameFromTunnel(from('172.18.0.4'), options(async (peer) => peer === '172.18.0.3'))).toBe(false);
    expect(await cameFromTunnel(from(undefined), options(async () => true))).toBe(false);
  });
});

describe('what a stranger may send', () => {
  it('turns away a body that says it is too big, and the hub never hears of it', async () => {
    const answer = await ask('/api/auth/login', { method: 'POST', body: Buffer.alloc(9 * 1024, 'a') });
    expect(answer.status).toBe(413);
    // Only the phone app's own routes are given a code for it.
    expect(JSON.parse(answer.body)).toEqual({ error: 'That is too much to send.' });
    expect(seen).toHaveLength(0);
  });

  it('turns away a body sent in pieces once it goes over', async () => {
    const answer = await new Promise<Answer>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: doorPort, path: '/api/auth/login', method: 'POST', agent: false }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: '' }));
      });
      // The door hangs up once it has answered; the pieces still on their way fail.
      req.on('error', () => {});
      req.on('close', () => reject(new Error('closed with no answer')));
      for (let i = 0; i < 64; i++) req.write(Buffer.alloc(1024, 'a'));
      req.end();
    });
    expect(answer.status).toBe(413);
    expect(seen).toHaveLength(0);
  });

  it('lets a sign-in of ordinary size through', async () => {
    const answer = await ask('/api/auth/login', { method: 'POST', body: Buffer.from(JSON.stringify({ password: 'x'.repeat(200) })) });
    expect(answer.status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it.each<[string, string, Record<string, string>, boolean]>([
    ['a sign-in', '/api/auth/login', {}, true],
    ['a request of somebody signed in', '/api/backgrounds/upload', { cookie: '__Host-hs-session=good' }, false],
  ])('gives a body a quarter of a minute, bar one of somebody signed in: %s', async (_what, path, headers, ends) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const real = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    const socket = net.connect(doorPort, '127.0.0.1');
    let closed = false;
    socket.on('close', () => { closed = true; });
    socket.on('error', () => {});
    socket.on('data', () => {});
    try {
      const sent = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('');
      socket.write(`POST ${path} HTTP/1.1\r\nhost: smith.example\r\n${sent}content-type: application/json\r\ncontent-length: 20\r\n\r\n{`);
      for (let turn = 0; turn < 50; turn += 1) await real();
      await vi.advanceTimersByTimeAsync(14_000);
      for (let turn = 0; turn < 50; turn += 1) await real();
      expect(closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1_100);
      for (let turn = 0; turn < 50; turn += 1) await real();
      expect(closed).toBe(ends);
    } finally {
      vi.useRealTimers();
      socket.destroy();
    }
  });

  it('holds so many connections at once and no more', () => {
    expect(door.maxConnections).toBe(256);
  });

  it('does not limit someone who has signed in', async () => {
    const answer = await ask('/api/auth/login', { method: 'POST', headers: { cookie: '__Host-hs-session=good' }, body: Buffer.alloc(64 * 1024, 'a') });
    expect(answer.status).toBe(200);
    expect(seen[0].bodyBytes).toBe(64 * 1024);
  });
});

describe('starting the door', () => {
  it('refuses to share the hub\'s own port', async () => {
    await expect(startRemoteDoor({ PORT: '3001' })).rejects.toBeInstanceOf(RemoteDoorPortClash);
    await expect(startRemoteDoor({ PORT: '4100', HS_REMOTE_PORT: '4100' })).rejects.toBeInstanceOf(RemoteDoorPortClash);
  });
});

describe('what the door tells the hub about who came through', () => {
  const told = { arrived: [] as Array<string | undefined>, signedIn: 0 };
  let watched: http.Server;
  let watchedPort = 0;
  const askWatched = (path: string, headers: Record<string, string> = {}) => {
    const before = doorPort;
    doorPort = watchedPort;
    return ask(path, { headers }).finally(() => { doorPort = before; });
  };

  beforeAll(async () => {
    watched = createRemoteDoor({
      appPort: (hub.address() as AddressInfo).port,
      secret: SECRET,
      password: async () => password,
      signedIn: async (headers) => headers.get('cookie')?.includes('hs-session=good') ? 'password' : null,
      arrived: (reachCheck) => { told.arrived.push(reachCheck); },
      passedSignedIn: () => { told.signedIn += 1; },
    });
    watchedPort = await listen(watched);
  });
  afterAll(async () => {
    watched.closeAllConnections();
    await new Promise((r) => watched.close(r));
  });
  afterEach(() => {
    told.arrived.length = 0;
    told.signedIn = 0;
  });

  it('counts a signed-in request and not one that only reached the sign-in page', async () => {
    await askWatched('/login', { accept: 'text/html' });
    await askWatched('/api/auth/status');
    await askWatched('/api/config');
    await askWatched('/api/config', { cookie: '__Host-hs-session=bad' });
    expect(told.signedIn).toBe(0);
    await askWatched('/api/config', { cookie: '__Host-hs-session=good' });
    expect(told.signedIn).toBe(1);
  });

  it('counts nobody while the password is not fit for outside', async () => {
    password = 'weak';
    expect((await askWatched('/api/config', { cookie: '__Host-hs-session=good' })).status).toBe(403);
    expect(told.signedIn).toBe(0);
  });

  it('hears the number a check of the address carries on every request, refused or not', async () => {
    await askWatched('/api/auth/status', { [REACH_CHECK_HEADER]: 'abc123' });
    password = 'none';
    await askWatched('/api/config', { [REACH_CHECK_HEADER]: 'def456' });
    await askWatched('/api/config');
    expect(told.arrived).toEqual(['abc123', 'def456', undefined]);
  });

  it('lets nothing through on the strength of that number', async () => {
    expect((await askWatched('/api/config', { [REACH_CHECK_HEADER]: 'abc123' })).status).toBe(401);
    expect(seen).toHaveLength(0);
  });
});

describe('the door opened by remote access', () => {
  const freePort = async () => {
    const probe = net.createServer();
    const port = await new Promise<number>((resolve) => probe.listen(0, '127.0.0.1', () => resolve((probe.address() as AddressInfo).port)));
    await new Promise((r) => probe.close(r));
    return port;
  };
  const answers = (port: number) => new Promise<boolean>((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/auth/status', agent: false }, (res) => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.end();
  });
  const knock = (port: number, nonce: string) => new Promise<void>((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/auth/status', headers: { [REACH_CHECK_HEADER]: nonce }, agent: false }, (res) => { res.resume(); res.on('end', resolve); });
    req.on('error', () => resolve());
    req.end();
  });

  afterEach(async () => {
    await closeRemoteDoorForAccess();
  });

  it('opens on the hub itself, says so, and closes again', async () => {
    const port = await freePort();
    const env = { PORT: '3000', HS_REMOTE_PORT: String(port) };
    expect(remoteDoorFacts()).toEqual({ open: false, port: null, lastSignedInAt: null });
    expect(await openRemoteDoorForAccess(env)).toEqual({ ok: true, port });
    expect(remoteDoorFacts()).toMatchObject({ open: true, port });
    expect(getDoorSecret()).toEqual(expect.any(String));
    expect(await answers(port)).toBe(true);
    // A second ask, and two at once, find the same door.
    expect(await Promise.all([openRemoteDoorForAccess(env), openRemoteDoorForAccess(env)])).toEqual([{ ok: true, port }, { ok: true, port }]);
    await closeRemoteDoorForAccess();
    expect(remoteDoorFacts()).toMatchObject({ open: false, port: null });
    // No door, no secret: nothing still carrying the old one can prove it came through a door.
    expect(getDoorSecret()).toBeNull();
    expect(await answers(port)).toBe(false);
    // And it opens again afterwards.
    expect(await openRemoteDoorForAccess(env)).toEqual({ ok: true, port });
  });

  it('opens once for two asks that arrive together', async () => {
    const port = await freePort();
    const env = { PORT: '3000', HS_REMOTE_PORT: String(port) };
    expect(await Promise.all([openRemoteDoorForAccess(env), openRemoteDoorForAccess(env)])).toEqual([{ ok: true, port }, { ok: true, port }]);
  });

  it('says so when something else has its port, and opens nothing', async () => {
    const squatter = net.createServer();
    const port = await new Promise<number>((resolve) => squatter.listen(0, '127.0.0.1', () => resolve((squatter.address() as AddressInfo).port)));
    try {
      expect(await openRemoteDoorForAccess({ PORT: '3000', HS_REMOTE_PORT: String(port) })).toEqual({ ok: false, reason: 'portTaken', port });
      expect(remoteDoorFacts().open).toBe(false);
    } finally {
      await new Promise((r) => squatter.close(r));
    }
  });

  it('answers, where the switch would stop the hub, when it is given the hub\'s own port', async () => {
    expect(await openRemoteDoorForAccess({ PORT: '4100', HS_REMOTE_PORT: '4100' })).toEqual({ ok: false, reason: 'samePort', port: 4100 });
    expect(remoteDoorFacts().open).toBe(false);
  });

  it('knows a check of the address arrived only by the number it was told to expect', async () => {
    const port = await freePort();
    await openRemoteDoorForAccess({ PORT: '3000', HS_REMOTE_PORT: String(port) });
    await knock(port, 'never-expected');
    expect(reachCheckArrived('never-expected')).toBe(false);
    expectReachCheck('the-right-number');
    await knock(port, 'the-wrong-number');
    expect(reachCheckArrived('the-right-number')).toBe(false);
    expect(reachCheckArrived('the-wrong-number')).toBe(false);
    await knock(port, 'the-right-number');
    expect(reachCheckArrived('the-right-number')).toBe(true);
    // A new try forgets the old number.
    expectReachCheck('the-next-number');
    expect(reachCheckArrived('the-right-number')).toBe(false);
    expect(reachCheckArrived('the-next-number')).toBe(false);
  });

  it('listens on the hub itself only, in a container too, where only the switch\'s door is for a tunnel beside it', async () => {
    type DoorState = { server?: http.Server; openedBy?: string; port?: number };
    const doorState = (globalThis as unknown as Record<symbol, DoorState>)[Symbol.for('home-screens.remote-door.v1')];
    const listeningOn = () => (doorState.server?.address() as AddressInfo).address;
    const port = await freePort();
    const env = { PORT: '3000', HS_REMOTE_PORT: String(port), HS_INSTALL_TYPE: 'docker' };
    expect(await openRemoteDoorForAccess(env)).toEqual({ ok: true, port });
    expect(listeningOn()).toBe('127.0.0.1');
    await closeRemoteDoorForAccess();
    await startRemoteDoor(env);
    try {
      expect(listeningOn()).toBe('0.0.0.0');
    } finally {
      doorState.server?.closeAllConnections();
      await new Promise((r) => doorState.server?.close(r));
      doorState.server = undefined;
      doorState.openedBy = undefined;
      doorState.port = undefined;
    }
  });

  it('leaves a door the switch opened open, and uses it as it is', async () => {
    const port = await freePort();
    const env = { PORT: '3000', HS_REMOTE_PORT: String(port) };
    await startRemoteDoor(env);
    try {
      expect(await openRemoteDoorForAccess(env)).toEqual({ ok: true, port });
      await closeRemoteDoorForAccess();
      expect(remoteDoorFacts().open).toBe(true);
      expect(await answers(port)).toBe(true);
    } finally {
      // The switch's door has no way to close, so the test reaches in for it.
      const doorState = (globalThis as unknown as Record<symbol, { server?: http.Server; openedBy?: string; port?: number }>)[Symbol.for('home-screens.remote-door.v1')];
      doorState.server?.closeAllConnections();
      await new Promise((r) => doorState.server?.close(r));
      doorState.server = undefined;
      doorState.openedBy = undefined;
      doorState.port = undefined;
    }
  });
});

describe('tunnelCheckFrom', () => {
  it('names nothing when the setting is empty', async () => {
    expect(await tunnelCheckFrom(undefined)('172.18.0.3')).toBe(false);
    expect(await tunnelCheckFrom(' , ')('172.18.0.3')).toBe(false);
  });

  it('matches an address written out', async () => {
    const isTunnel = tunnelCheckFrom('172.18.0.3, ::ffff:10.0.0.9');
    expect(await isTunnel('172.18.0.3')).toBe(true);
    expect(await isTunnel('10.0.0.9')).toBe(true);
    expect(await isTunnel('172.18.0.4')).toBe(false);
  });

  it('looks a name up, keeps the answer a while, and matches nothing for a name it cannot find', async () => {
    let asked = 0;
    const isTunnel = tunnelCheckFrom('cloudflared, gone', async (name) => {
      asked++;
      if (name === 'gone') throw new Error('ENOTFOUND');
      return ['172.18.0.3'];
    });
    expect(await isTunnel('172.18.0.3')).toBe(true);
    expect(await isTunnel('192.168.1.50')).toBe(false);
    expect(asked).toBe(2);
  });
});

describe('the hub being told to stop', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('ends a stream still open through the door, so the hub is not kept running by it', async () => {
    // Next waits for every request it is answering before it exits; this one never ends by itself.
    let hubSideClosed: () => void = () => {};
    const letGo = new Promise<void>((resolve) => { hubSideClosed = resolve; });
    const streaming = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': hello\n\n');
      res.on('close', hubSideClosed);
    });
    const appPort = await listen(streaming);
    const ours = createRemoteDoor({ appPort, secret: SECRET, password: async () => 'ok', signedIn: async () => 'password' });
    const port = await listen(ours);
    const signals = new EventEmitter();
    closeWhenHubStops(ours, signals);

    const visitorCutOff = new Promise<void>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/system/status', headers: { cookie: '__Host-hs-session=x' }, agent: false }, (res) => {
        res.once('data', () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          signals.emit('SIGTERM');
          // What is under way gets a moment first, and well under the ten seconds Docker allows.
          expect(res.destroyed).toBe(false);
          vi.advanceTimersByTime(5_000);
          vi.useRealTimers();
        });
        res.on('error', () => {});
        res.on('close', resolve);
      });
      req.on('error', reject);
      req.end();
    });
    await visitorCutOff;
    await letGo;
    expect(ours.listening).toBe(false);
    expect(signals.listenerCount('SIGTERM') + signals.listenerCount('SIGINT')).toBe(0);
    await new Promise((resolve) => streaming.close(resolve));
  });
});

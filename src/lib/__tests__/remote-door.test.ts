import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { createRemoteDoor, cameFromTunnel, tunnelCheckFrom, RemoteDoorPortClash, startRemoteDoor, type RemoteDoorOptions } from '../remote-door';
import { DOOR_SECRET_HEADER, REMOTE_HEADER, getDoorSecret, isRemoteRequest, setDoorSecret } from '../remote-request';
import { CLIENT_IP_HEADER, FORWARDED_HEADER, VIA_TRUSTED_PROXY_HEADER, remoteVisitorIp } from '../client-ip';
import { stampClientIp } from '../server-ip-patch';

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
    signedIn: async (cookie) => /(?:^|;\s*)hs-session=good(?:;|$)/.test(cookie),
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

describe('the remote door', () => {
  it('refuses a stranger and never troubles the hub', async () => {
    const answer = await ask('/api/chores');
    expect(answer.status).toBe(401);
    expect(answer.headers['cache-control']).toBe('private, no-store');
    expect(seen).toEqual([]);
  });

  it('refuses a made-up sign-in, a wall cookie and the display key', async () => {
    expect((await ask('/api/chores', { headers: { cookie: 'hs-session=made-up' } })).status).toBe(401);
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
        cookie: 'hs-session=good',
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
    const answer = await ask('/api/backgrounds', { method: 'POST', headers: { cookie: 'hs-session=good', 'content-length': String(body.length) }, body });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ bodyBytes: body.length });
  });

  it('forbids a shared copy of a family picture', async () => {
    const answer = await ask('/backgrounds/holiday.jpg', { headers: { cookie: 'hs-session=good' } });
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
    expect((await ask('/api/config', { headers: { cookie: 'hs-session=good' } })).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it('closes everything while the password is too easy for the outside, and says what to do at home', async () => {
    password = 'weak';
    const page = await ask('/login', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(403);
    expect(page.body).toContain('12 or more characters');
    expect(page.body).not.toContain('needs a password first');
    expect((await ask('/api/auth/login', { method: 'POST', body: Buffer.from('{"password":"guess"}') })).status).toBe(403);
    expect((await ask('/api/config', { headers: { cookie: 'hs-session=good' } })).status).toBe(403);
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
    const lonely = createRemoteDoor({ appPort: 1, secret: SECRET, password: async () => 'ok' as const, signedIn: async () => true });
    const port = await listen(lonely);
    const answer = await new Promise<number>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/config', agent: false, headers: { cookie: 'hs-session=good' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on('error', reject);
    });
    lonely.closeAllConnections();
    await new Promise((r) => lonely.close(r));
    expect(answer).toBe(502);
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
    stampClientIp(req, []);
    expect(req.headers[REMOTE_HEADER]).toBe('1');
    expect(isRemoteRequest(asRequest(req))).toBe(true);
    expect(req.headers[CLIENT_IP_HEADER]).toBe('203.0.113.9');
    expect(req.headers[FORWARDED_HEADER]).toBe('1');
    expect(req.headers[VIA_TRUSTED_PROXY_HEADER]).toBe('1');
    expect(req.headers[DOOR_SECRET_HEADER]).toBeUndefined();
  });

  it('marks nothing remote on a wrong secret, and still removes the header', () => {
    setDoorSecret(SECRET);
    const req = request({ [DOOR_SECRET_HEADER]: 'a-guess', [REMOTE_HEADER]: '1' });
    stampClientIp(req, []);
    expect(req.headers[REMOTE_HEADER]).toBe('0');
    expect(req.headers[CLIENT_IP_HEADER]).toBe('127.0.0.1');
    expect(req.headers[DOOR_SECRET_HEADER]).toBeUndefined();
  });

  it('does not take the secret from another computer', () => {
    setDoorSecret(SECRET);
    const req = request({ [DOOR_SECRET_HEADER]: SECRET }, '192.168.1.50');
    stampClientIp(req, []);
    expect(req.headers[REMOTE_HEADER]).toBe('0');
    expect(req.headers[CLIENT_IP_HEADER]).toBe('192.168.1.50');
  });

  it('marks nothing remote while no door is open', () => {
    expect(getDoorSecret()).toBeNull();
    const req = request({ [DOOR_SECRET_HEADER]: SECRET, [REMOTE_HEADER]: '1' });
    stampClientIp(req, []);
    expect(req.headers[REMOTE_HEADER]).toBe('0');
    expect(isRemoteRequest(asRequest(req))).toBe(false);
  });

  it('overwrites a mark the caller sent on an ordinary request', () => {
    const req = request({ [REMOTE_HEADER]: '1' }, '192.168.1.50');
    stampClientIp(req, []);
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
    signedIn: async () => false,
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

  it('does not limit someone who has signed in', async () => {
    const answer = await ask('/api/auth/login', { method: 'POST', headers: { cookie: 'hs-session=good' }, body: Buffer.alloc(64 * 1024, 'a') });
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

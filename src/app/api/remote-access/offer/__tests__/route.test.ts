import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { clearAuthCache, createSessionCookie, readAuthState, setPassword } from '@/lib/auth';
import { sessionCookieName } from '@/lib/session-cookie';
import { takeUpKeptOffer } from '@/lib/remote-access-kept-offer';
import { silenceConsole } from '@/test-utils';
import { GET as STATUS } from '../../route';
import { POST } from '../route';

/**
 * The link a family is sent to start offering remote access on their own
 * hub: the real handler over a sandboxed data folder, on a hub that starts
 * without the setting. The service is made up, behind `fetch`.
 */

const DATA = () => path.join(process.cwd(), 'data');
const FILE = () => path.join(DATA(), 'remote-access-offer.json');
const GOOD_PASSWORD = 'the kettle is blue';
/** Where a hub that was told nothing else asks. */
const OUR_REMOTE_SERVICE_URL = 'https://account.homescreens.dev';

silenceConsole();

interface Sent { remote?: boolean; signedIn?: boolean; body?: string; type?: string | null }

async function request(sent: Sent = {}, method = 'POST', url = '/api/remote-access/offer'): Promise<NextRequest> {
  const headers = new Headers();
  if (sent.type !== null) headers.set('content-type', sent.type ?? 'application/json');
  if (sent.remote) {
    headers.set('x-hs-remote', '1');
    headers.set('host', 'smith.example');
  }
  if (sent.signedIn !== false) {
    const state = await readAuthState();
    if (state.cookieSecret) headers.set('cookie', `${sessionCookieName(sent.remote ? 'remote' : 'home')}=${createSessionCookie(state.cookieSecret, false, state.sessionEpoch, sent.remote ? 'smith.example' : undefined)}`);
  }
  return new NextRequest(`http://localhost${url}`, { method, headers, ...(method === 'POST' ? { body: sent.body ?? '{"on":true}' } : {}) });
}

function freshController(): void {
  const state = (globalThis as Record<symbol, Record<string, unknown> | undefined>)[Symbol.for('home-screens.remote-access.v1')];
  if (state) for (const name of ['controller', 'helper', 'service']) delete state[name];
}

const kept = () => fs.readFile(FILE(), 'utf8').then((text) => JSON.parse(text) as { on: boolean; at: number }, () => null);

beforeEach(async () => {
  await fs.mkdir(DATA(), { recursive: true });
  await Promise.all(['auth.json', 'remote-access.json', 'remote-access-offer.json'].map((name) => fs.rm(path.join(DATA(), name), { force: true })));
  clearAuthCache();
  freshController();
  // A hub nobody set anything on. Stubbed, so what the handler writes into the environment is taken out again.
  vi.stubEnv('HS_REMOTE_ACCESS', '');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', '');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
});

afterEach(() => {
  freshController();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the link that makes a hub offer remote access', () => {
  it('turns the offer on at once, keeps it, and points the hub at our service', async () => {
    await setPassword(GOOD_PASSWORD);
    expect((await STATUS(await request({}, 'GET', '/api/remote-access'))).status).toBe(404);

    const res = await POST(await request());
    expect([res.status, await res.json()]).toEqual([200, { offered: true }]);
    expect(await kept()).toMatchObject({ on: true });
    expect([process.env.HS_REMOTE_ACCESS, process.env.HS_REMOTE_SERVICE_URL]).toEqual(['1', OUR_REMOTE_SERVICE_URL]);
    // The page a grown-up is sent on to is there without a restart.
    expect((await STATUS(await request({}, 'GET', '/api/remote-access'))).status).toBe(200);
  });

  it('counts again after a restart', async () => {
    await POST(await request());
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    vi.stubEnv('HS_REMOTE_SERVICE_URL', '');
    await takeUpKeptOffer();
    expect([process.env.HS_REMOTE_ACCESS, process.env.HS_REMOTE_SERVICE_URL]).toEqual(['1', OUR_REMOTE_SERVICE_URL]);
  });

  it('leaves the service an installer named', async () => {
    vi.stubEnv('HS_REMOTE_SERVICE_URL', 'https://account.example');
    await POST(await request());
    expect(process.env.HS_REMOTE_SERVICE_URL).toBe('https://account.example');
  });

  it('writes nothing on a hub that offers it already', async () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    const res = await POST(await request());
    expect([res.status, await kept()]).toEqual([200, null]);
  });

  it('is for a signed-in grown-up at home, who sends JSON that says on', async () => {
    await setPassword(GOOD_PASSWORD);
    const refused: Array<[Sent, number]> = [
      [{ signedIn: false }, 401],
      [{ remote: true }, 403],
      [{ type: 'text/plain' }, 415],
      [{ type: null }, 415],
      [{ body: '{"on":false}' }, 400],
      [{ body: '{}' }, 400],
      [{ body: 'on' }, 400],
    ];
    for (const [sent, status] of refused) {
      expect((await POST(await request(sent))).status, JSON.stringify(sent)).toBe(status);
    }
    expect([await kept(), process.env.HS_REMOTE_ACCESS]).toEqual([null, '']);
  });

  it('is not turned on at the start by a file that does not say so', async () => {
    for (const text of ['', '{', 'null', '{"on":false}', '{"on":"yes"}', '[]']) {
      await fs.writeFile(FILE(), text);
      await takeUpKeptOffer();
      expect(process.env.HS_REMOTE_ACCESS, text).toBe('');
    }
  });
});

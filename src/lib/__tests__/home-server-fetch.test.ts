import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { NextRequest } from 'next/server';

// Real requests against two servers on this machine, which is the only way to
// see which headers a redirect really carries. Nothing here leaves the
// machine. The suite's setup swaps the address-checked fetch for the global
// one; these tests are about the real thing.
vi.unmock('@/lib/pinned-fetch');

const secrets = vi.hoisted(() => ({ values: {} as Record<string, string | undefined> }));
vi.mock('../secrets', () => ({
  getSecret: vi.fn(async (key: string) => secrets.values[key] ?? null),
  onSecretChange: vi.fn(),
}));

// The real fetch, watched, so a refused address can be shown to have sent nothing.
vi.mock('../api-utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('../api-utils')>();
  return { ...real, fetchWithTimeout: vi.fn(real.fetchWithTimeout) };
});

vi.mock('@/lib/auth', () => ({
  hasEditorSession: vi.fn().mockResolvedValue(true),
  requireDisplayAuth: vi.fn(),
  requireSession: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

let radarServerUrl: string | undefined;
vi.mock('@/lib/config', () => ({
  readConfig: vi.fn(async () => ({ settings: { weather: { provider: 'open-meteo', units: 'imperial', radarServerUrl } } })),
}));

import { fetchWithTimeout } from '../api-utils';
import { fetchHomeServer } from '../home-server-fetch';
import { __closePinnedFetchForTests } from '../pinned-fetch';
import { isAddressBlockedError } from '../url-safety';
import { MealieError, mealieFetch, validateMealieConnection } from '../mealie';
import { immichFetch, validateImmichConnection } from '../immich';
import { GET, cache as rainMapCache } from '@/app/api/rain-map/route';

const METADATA = 'http://169.254.169.254';

interface Seen { path: string; method: string; headers: http.IncomingHttpHeaders; body: string }

/** The household's server: answers, or redirects wherever `?to=` says with the status `?status=` names. */
let home: http.Server;
/** Some other server a redirect points at. */
let elsewhere: http.Server;
let homeUrl: string;
let elsewhereUrl: string;
let seenAtHome: Seen[];
let seenElsewhere: Seen[];

function listen(seen: () => Seen[]): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen().push({ path: req.url ?? '', method: req.method ?? '', headers: req.headers, body });
      const query = new URL(req.url ?? '/', 'http://x').searchParams;
      // A redirect a caller can ask for with the path alone.
      const away = /^\/to-(elsewhere|metadata)(\/.*)$/.exec(req.url ?? '');
      const to = away ? `${away[1] === 'metadata' ? METADATA : elsewhereUrl}${away[2]}` : query.get('to');
      if (to) {
        res.writeHead(Number(query.get('status') ?? 302), { location: to });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: 'v3.29.0', from: req.headers.host }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const urlOf = (server: http.Server, host: string) => `http://${host}:${(server.address() as AddressInfo).port}`;
const redirectTo = (target: string, status = 302) => `/start?status=${status}&to=${encodeURIComponent(target)}`;

beforeAll(async () => {
  home = await listen(() => seenAtHome);
  elsewhere = await listen(() => seenElsewhere);
  // Both listen on this machine; the port alone makes them two origins.
  homeUrl = urlOf(home, '127.0.0.1');
  elsewhereUrl = urlOf(elsewhere, '127.0.0.1');
});

afterAll(async () => {
  await __closePinnedFetchForTests();
  await Promise.all([home, elsewhere].map((server) => new Promise((resolve) => server.close(resolve))));
});

beforeEach(() => {
  seenAtHome = [];
  seenElsewhere = [];
  secrets.values = {};
  radarServerUrl = undefined;
  vi.mocked(fetchWithTimeout).mockClear();
});

describe('fetchHomeServer', () => {
  it('reaches a server on this machine by address and by the name localhost', async () => {
    const byAddress = await fetchHomeServer(`${homeUrl}/api/app/about`, { headers: { Authorization: 'Bearer key' } }, ['authorization']);
    expect(byAddress.status).toBe(200);
    const byName = await fetchHomeServer(`${urlOf(home, 'localhost')}/api/app/about`, { retries: 0 });
    expect(byName.status).toBe(200);
    expect(seenAtHome.map((r) => r.path)).toEqual(['/api/app/about', '/api/app/about']);
    expect(seenAtHome[0].headers.authorization).toBe('Bearer key');
  });

  it('keeps the key on a redirect that stays on the same server', async () => {
    const res = await fetchHomeServer(`${homeUrl}${redirectTo('/moved')}`, { headers: { 'x-api-key': 'key' } }, ['x-api-key']);
    expect(res.status).toBe(200);
    expect(seenAtHome.map((r) => [r.path.split('?')[0], r.headers['x-api-key']])).toEqual([['/start', 'key'], ['/moved', 'key']]);
  });

  it('drops the key, and only the key, once a redirect leaves the server', async () => {
    const res = await fetchHomeServer(
      `${homeUrl}${redirectTo(`${elsewhereUrl}/landing`)}`,
      { headers: { Authorization: 'Bearer key', Accept: 'application/json' } },
      ['authorization'],
    );
    expect(res.status).toBe(200);
    expect(seenElsewhere).toHaveLength(1);
    expect(seenElsewhere[0].headers.authorization).toBeUndefined();
    expect(seenElsewhere[0].headers.accept).toBe('application/json');
  });

  it('repeats a write on a 307 and turns it into a read on a 303', async () => {
    const write = { method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' }, retries: 0 };
    await fetchHomeServer(`${homeUrl}${redirectTo('/kept', 307)}`, write);
    await fetchHomeServer(`${homeUrl}${redirectTo('/seen', 303)}`, write);
    const landed = seenAtHome.filter((r) => !r.path.startsWith('/start'));
    expect(landed.map((r) => [r.path, r.method, r.body])).toEqual([['/kept', 'POST', '{"a":1}'], ['/seen', 'GET', '']]);
  });

  it('refuses the cloud metadata address before sending anything', async () => {
    const refused = await fetchHomeServer(`${METADATA}/latest/meta-data/`).catch((error: unknown) => error);
    expect(isAddressBlockedError(refused)).toBe(true);
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it.each(['http://0.0.0.0:9000', 'http://[::]:9000', 'http://[fd00:ec2::254]', 'http://[::ffff:169.254.169.254]'])(
    'refuses %s',
    async (address) => {
      expect(isAddressBlockedError(await fetchHomeServer(`${address}/`).catch((error: unknown) => error))).toBe(true);
      expect(fetchWithTimeout).not.toHaveBeenCalled();
    },
  );

  it('refuses a redirect to the cloud metadata address', async () => {
    const refused = await fetchHomeServer(`${homeUrl}${redirectTo(`${METADATA}/latest/meta-data/`)}`).catch((error: unknown) => error);
    expect(isAddressBlockedError(refused)).toBe(true);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it('gives up on a server that redirects in a circle', async () => {
    const circling = http.createServer((req, res) => { res.writeHead(302, { location: req.url ?? '/' }); res.end(); });
    await new Promise<void>((resolve) => circling.listen(0, '127.0.0.1', resolve));
    try {
      await expect(fetchHomeServer(`${urlOf(circling, '127.0.0.1')}/again`)).rejects.toThrow('Too many redirects');
    } finally {
      await __closePinnedFetchForTests();
      await new Promise((resolve) => circling.close(resolve));
    }
  });
});

describe('the Mealie client', () => {
  it('does not carry the key to another server a redirect points at', async () => {
    secrets.values = { mealie_url: homeUrl, mealie_api_key: 'mealie-key' };
    const res = await mealieFetch(redirectTo(`${elsewhereUrl}/landing`));
    expect(res.status).toBe(200);
    expect(seenAtHome[0].headers.authorization).toBe('Bearer mealie-key');
    expect(seenElsewhere).toHaveLength(1);
    expect(seenElsewhere[0].headers.authorization).toBeUndefined();
  });

  it('refuses the cloud metadata address as an address that did not answer', async () => {
    secrets.values = { mealie_url: METADATA, mealie_api_key: 'mealie-key' };
    const failure = await mealieFetch('/api/users/self').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MealieError);
    expect((failure as MealieError).failure).toBe('unreachable');
    expect(await validateMealieConnection()).toEqual({ ok: false, failure: 'unreachable', url: METADATA });
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});

describe('the Immich client', () => {
  it('does not carry the key to another server a redirect points at', async () => {
    secrets.values = { immich_url: homeUrl, immich_api_key: 'immich-key' };
    const res = await immichFetch(redirectTo(`${elsewhereUrl}/landing`));
    expect(res.status).toBe(200);
    expect(seenAtHome[0].headers['x-api-key']).toBe('immich-key');
    expect(seenElsewhere).toHaveLength(1);
    expect(seenElsewhere[0].headers['x-api-key']).toBeUndefined();
  });

  it('refuses the cloud metadata address', async () => {
    secrets.values = { immich_url: METADATA, immich_api_key: 'immich-key' };
    expect(isAddressBlockedError(await immichFetch('/api/albums').catch((error: unknown) => error))).toBe(true);
    expect(await validateImmichConnection()).toEqual({ reachable: false, authenticated: false });
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});

describe('the rain map route', () => {
  const request = new NextRequest('http://localhost/api/rain-map');

  beforeEach(() => rainMapCache.clear());

  it('reads the index from a radar server at home, following its redirect', async () => {
    radarServerUrl = `${homeUrl}/to-elsewhere`;
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect((await response.json()).host).toBe(radarServerUrl);
    expect(seenElsewhere.map((r) => r.path)).toEqual(['/public/weather-maps.json']);
  });

  it('refuses a radar server set to the cloud metadata address and hands nothing back', async () => {
    radarServerUrl = METADATA;
    const response = await GET(request);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: 'Failed to fetch rain map data' });
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it('refuses a radar server that redirects to the cloud metadata address', async () => {
    radarServerUrl = `${homeUrl}/to-metadata`;
    const response = await GET(request);
    expect(response.status).toBe(500);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  });
});

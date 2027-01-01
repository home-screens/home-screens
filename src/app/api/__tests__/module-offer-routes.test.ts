import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { readSource, sourceFiles } from '@/__tests__/source-guards';
import { silenceConsole } from '@/test-utils';
import { parseManifest } from '@/lib/module-manifest';
import { setModuleManifestForTests } from '@/lib/module-manifest-file';

vi.mock('@/lib/auth', () => ({
  hasEditorSession: vi.fn().mockResolvedValue(true),
  requireDisplayAuth: vi.fn(),
  requireSession: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

silenceConsole();

/**
 * Hiding a module is not enough for a hub run for somebody else: an old tab
 * or a script can still call its route. So every route built with
 * `cachedProxyRoute` says what it needs the hub to offer (`offer`), or is
 * named here with the reason it does not.
 */
const NO_OFFER_FIELD: Record<string, string> = {
  'src/app/api/calendar/route.ts': 'Calendars are accounts and links the household adds itself, not a service in the table.',
  'src/app/api/weather/route.ts': 'Which source it calls is in the request, so it checks that one itself (tested below).',
};

const proxyRoutes = sourceFiles(['src/app/api'], /^route\.ts$/).filter((file) => /\bcachedProxyRoute[<(]/.test(readSource(file)));

/** A modules file that offers no outside service and no module at all. */
function offerNothing(): void {
  const parsed = parseManifest({ version: 1, modules: { only: [] }, sources: { only: [] } });
  if (!parsed.ok) throw new Error(parsed.error);
  setModuleManifestForTests(parsed.manifest);
}

afterEach(() => {
  setModuleManifestForTests(null);
  vi.restoreAllMocks();
});

describe('a route that proxies an outside service', () => {
  it('is found, so the walk has not gone stale', () => {
    expect(proxyRoutes.length).toBeGreaterThanOrEqual(15);
  });

  it('says what it needs the hub to offer', () => {
    const offenders = proxyRoutes.filter((file) => !NO_OFFER_FIELD[file] && !/\n\s*offer: \{/.test(readSource(file)));
    expect(
      offenders,
      `These routes call an outside service but name no \`offer\` on cachedProxyRoute, so a hub's modules file cannot turn them off. Add the service to MODULE_SOURCES (src/lib/module-sources.ts) and name it:\n${offenders.join('\n')}`,
    ).toEqual([]);
    const stale = Object.keys(NO_OFFER_FIELD).filter((file) => !proxyRoutes.includes(file));
    expect(stale).toEqual([]);
  });

  const guarded = proxyRoutes.filter((file) => !NO_OFFER_FIELD[file]);

  it.each(guarded)('%s refuses and calls nothing when the hub offers nothing', async (file) => {
    offerNothing();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('the service was called'));
    const route = (await import(`@/${file.replace(/^src\//, '').replace(/\.ts$/, '')}`)) as { GET: (request: NextRequest) => Promise<Response> };
    const path = file.replace(/^src\/app/, '').replace(/\/route\.ts$/, '');
    const res = await route.GET(new NextRequest(`http://localhost${path}`));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('module.notOffered');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the weather route refuses a source that is off, whoever names it', async () => {
    const parsed = parseManifest({ version: 1, sources: { except: ['open-meteo'] } });
    if (!parsed.ok) throw new Error(parsed.error);
    setModuleManifestForTests(parsed.manifest);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('the service was called'));
    const { GET } = await import('@/app/api/weather/route');
    const res = await GET(new NextRequest('http://localhost/api/weather?provider=open-meteo&lat=44.7&lon=-93.4'));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('module.notOffered');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/**
 * The routes that reach an outside service some other way than
 * `cachedProxyRoute`: each refuses before anything leaves the hub.
 */
const OTHER_ROUTES: Array<{ file: string; method: 'GET' | 'POST'; query?: string; body?: unknown }> = [
  { file: 'todoist/close', method: 'POST', body: { taskId: 'abc123' } },
  { file: 'immich/albums', method: 'GET' },
  { file: 'immich/people', method: 'GET' },
  { file: 'immich/validate', method: 'GET' },
  { file: 'immich/serve', method: 'GET', query: '?id=3fa85f64-5717-4562-b3fc-2c963f66afa6' },
  { file: 'immich/video', method: 'GET', query: '?id=3fa85f64-5717-4562-b3fc-2c963f66afa6' },
  { file: 'onedrive/status', method: 'GET' },
  { file: 'onedrive/folders', method: 'GET' },
  { file: 'onedrive/auth', method: 'POST', body: { action: 'start' } },
  { file: 'icloud/serve', method: 'GET', query: '?link=https://www.icloud.com/sharedalbum/%23B0abcdefgh&id=abc' },
  { file: 'icloud/video', method: 'GET', query: '?link=https://www.icloud.com/sharedalbum/%23B0abcdefgh&id=abc' },
  { file: 'icloud/import', method: 'POST', body: { link: 'https://www.icloud.com/sharedalbum/#B0abcdefgh' } },
];

describe('a route that reaches an outside service by itself', () => {
  it.each(OTHER_ROUTES)('$method /api/$file refuses and calls nothing when the hub offers nothing', async ({ file, method, query = '', body }) => {
    offerNothing();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('the service was called'));
    const route = (await import(`@/app/api/${file}/route`)) as Record<string, (request: NextRequest) => Promise<Response>>;
    const res = await route[method](new NextRequest(`http://localhost/api/${file}${query}`, {
      method,
      ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'http://localhost' } } : {}),
    }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('module.notOffered');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import worker from './worker';

let stored: Response[];
let waited: Promise<unknown>[];

const ctx = {
  waitUntil: (p: Promise<unknown>) => { waited.push(p); },
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function github(answer: () => Response | Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
}

const ask = (path = '/version', method = 'GET') =>
  worker.fetch(new Request(`https://version.example${path}`, { method }), undefined, ctx);

beforeEach(() => {
  stored = [];
  waited = [];
  vi.stubGlobal('caches', {
    default: {
      match: async () => undefined,
      put: async (_key: Request, res: Response) => { stored.push(res); },
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('version worker', () => {
  it('answers the latest tag and keeps it at the edge', async () => {
    github(() => Response.json({ tag_name: 'v1.17.0' }));
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: 'v1.17.0' });
    await Promise.all(waited);
    expect(stored).toHaveLength(1);
  });

  it('answers 502 and keeps nothing when GitHub cannot be reached', async () => {
    github(() => { throw new TypeError('network down'); });
    const res = await ask();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'Failed to fetch release' });
    expect(stored).toHaveLength(0);
  });

  it('answers 502 and keeps nothing when GitHub answers an error', async () => {
    github(() => new Response('rate limited', { status: 403 }));
    expect((await ask()).status).toBe(502);
    expect(stored).toHaveLength(0);
  });

  it.each([
    ['no tag', {}],
    ['a tag that is not a version', { tag_name: 'latest' }],
    ['a tag that is not text', { tag_name: 42 }],
  ])('answers 502 and keeps nothing for a 200 with %s', async (_name, body) => {
    github(() => Response.json(body));
    expect((await ask()).status).toBe(502);
    expect(stored).toHaveLength(0);
  });

  it('answers 502 for a 200 whose body is not JSON', async () => {
    github(() => new Response('<html>', { status: 200 }));
    expect((await ask()).status).toBe(502);
    expect(stored).toHaveLength(0);
  });

  it('answers 404 for any other path or method', async () => {
    github(() => Response.json({ tag_name: 'v1.17.0' }));
    expect((await ask('/other')).status).toBe(404);
    expect((await ask('/version', 'POST')).status).toBe(404);
  });
});

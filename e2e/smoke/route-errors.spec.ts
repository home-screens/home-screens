import { test, expect } from '../fixtures';
import { getConfig, putConfig } from '../helpers/api';
import { baseConfig } from '../helpers/config-fixtures';

/**
 * Request-level (no browser) error-path coverage for API route handlers. Each
 * worker boots a sandboxed production server with a private data/ dir, so these
 * requests hit the REAL handlers. Every test asserts the status + error shape
 * the handler actually returns (verified against the route source), never a
 * guess, and none of them make a real upstream call.
 */

test.beforeEach(async ({ request }) => {
  await putConfig(request, baseConfig());
});

test.describe('PUT /api/config', () => {
  test('rejects a malformed JSON body with 400', async ({ request }) => {
    // Sent as a Buffer of truncated JSON so it reaches the server as raw
    // unparseable bytes. (A plain-string `data` would be JSON-encoded by the
    // request client and arrive as valid JSON, hitting the shape guard below
    // instead of parseJsonBody's syntax guard.)
    const res = await request.put('/api/config', {
      data: Buffer.from('{"screens": ['),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Invalid JSON body');
  });

  test('rejects a config missing screens/settings with 400', async ({ request }) => {
    const res = await request.put('/api/config', { data: { hello: 'world' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('screens array and settings');
  });

  test('rejects an invalid displays registry and preserves the previous config', async ({ request }) => {
    // Two displays sharing an id: passes the top-level shape check, fails
    // validateDisplays (duplicate id) so the write never lands.
    const bad = baseConfig({
      displays: [
        { id: 'kitchen', screens: [] },
        { id: 'kitchen', screens: [] },
      ],
    });
    const res = await request.put('/api/config', { data: bad });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Duplicate display id');

    // The good config from beforeEach must still be on disk, untouched.
    const after = await getConfig(request);
    expect(after.screens).toHaveLength(1);
    expect(after.screens[0].modules[0].config.content).toBe('E2E HOME SCREEN');
    expect(after.displays).toBeUndefined();
  });
});

test.describe('PUT /api/secrets', () => {
  test('rejects a body missing key/value with 400', async ({ request }) => {
    const res = await request.put('/api/secrets', { data: { notAKey: 'x' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Missing required fields');
  });

  test('rejects an unknown secret key with 400', async ({ request }) => {
    const res = await request.put('/api/secrets', {
      data: { key: 'totally_made_up_key', value: 'abc' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Invalid secret key');
  });
});

test.describe('data routes reject malformed bodies', () => {
  test('PUT /api/chores/data rejects non-array chores and stays readable', async ({ request }) => {
    const res = await request.put('/api/chores/data', {
      data: { chores: {} },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Chore data needs a list of chores.');

    // Store is not corrupted: a follow-up read still works.
    const after = await request.get('/api/chores/data');
    expect(after.ok()).toBe(true);
  });

  test('PUT /api/chores/data rejects a top-level array body with 400', async ({ request }) => {
    const res = await request.put('/api/chores/data', { data: [] });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Chore data needs a list of chores.');
  });

  test('PUT /api/rewards/data rejects a non-array rewards field with 400', async ({ request }) => {
    const res = await request.put('/api/rewards/data', { data: { rewards: 'nope' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Rewards need a list of choices.');

    // A well-formed follow-up write still succeeds (route stays functional).
    const { revision } = await (await request.get('/api/rewards')).json() as { revision: string };
    const ok = await request.put('/api/rewards/data', { data: { rewards: [], revision } });
    expect(ok.ok()).toBe(true);
  });

  test('PUT /api/meals/data rejects a non-array savedMeals with 400', async ({ request }) => {
    const res = await request.put('/api/meals/data', { data: { savedMeals: 'nope' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Meals need a list of saved meals.');

    const after = await request.get('/api/meals/data');
    expect(after.ok()).toBe(true);
  });

  test('PUT /api/meals/data rejects an empty body (no writable fields) with 400', async ({ request }) => {
    const res = await request.put('/api/meals/data', { data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('at least one of');
  });
});

test.describe('/api/todo/lists', () => {
  test('creating a list without a name is a 400 with a plain message', async ({ request }) => {
    const res = await request.post('/api/todo/lists', { data: { name: '   ' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Give the list a name');
  });

  test('changing a list that does not exist is a 404', async ({ request }) => {
    const res = await request.patch('/api/todo/lists/no-such-list', { data: { name: 'X' } });
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toBe('That list is gone');
  });

  test('adding to a list that does not exist is a 404', async ({ request }) => {
    const res = await request.post('/api/todo/lists/no-such-list/items', { data: { text: 'Milk' } });
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toBe('That list is gone');
  });

  test('a malformed item change is a 400', async ({ request }) => {
    const create = await request.post('/api/todo/lists', { data: { name: 'Smoke' } });
    const { lists } = (await create.json()) as { lists: Array<{ id: string; name: string }> };
    const list = lists.find((l) => l.name === 'Smoke')!;
    const add = await request.post(`/api/todo/lists/${list.id}/items`, { data: { text: 'Milk' } });
    const added = (await add.json()) as { lists: Array<{ id: string; items: Array<{ id: string }> }> };
    const item = added.lists.find((l) => l.id === list.id)!.items[0];
    const res = await request.patch(`/api/todo/lists/${list.id}/items/${item.id}`, { data: { completed: 'yes' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('completed must be true or false');
    // Tidy up so later specs in this worker start from an empty store.
    await request.delete(`/api/todo/lists/${list.id}`);
  });
});

test.describe('/api/display/[action]', () => {
  test('GET with an unknown action returns 404', async ({ request }) => {
    const res = await request.get('/api/display/bogus-action');
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toContain('Unknown action');
  });

  test('GET with a malformed display slug returns 400', async ({ request }) => {
    const res = await request.get('/api/display/status?display=Bad_Slug');
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Invalid display id');
  });

  test('GET status for an unreported display answers null, not an error', async ({ request }) => {
    const res = await request.get('/api/display/status?display=nonexistent');
    expect(res.status()).toBe(200);
    expect(await res.json()).toBeNull();
  });
});

test.describe('POST /api/backgrounds', () => {
  test('rejects a disallowed file type with 400', async ({ request }) => {
    const res = await request.post('/api/backgrounds', {
      multipart: {
        file: { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('junk') },
      },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Invalid file type');
  });

  test('rejects a multipart request with no file with 400', async ({ request }) => {
    const res = await request.post('/api/backgrounds', {
      multipart: { directory: '' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('No file provided');
  });

  test('rejects an oversized upload with a friendly 413', async ({ request }) => {
    // The handler prechecks Content-Length before request.formData(): a
    // genuinely oversized multipart body would otherwise make formData()
    // throw (a bare 500) before the per-file 413 branch could run.
    const oversized = Buffer.alloc(11 * 1024 * 1024, 0);
    const res = await request.post('/api/backgrounds', {
      multipart: {
        file: { name: 'big.png', mimeType: 'image/png', buffer: oversized },
      },
    });
    expect(res.status()).toBe(413);
    expect((await res.json()).error).toContain('File too large');
  });
});

test.describe('POST /api/backup restore', () => {
  test('rejects a tampered bundle (bad config shape) with 400', async ({ request }) => {
    const res = await request.post('/api/backup', {
      data: { _type: 'home-screens-backup', config: { screens: 'not-an-array' } },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('screens array and settings');
  });

  test('rejects a bundle whose config has an invalid displays registry with 400', async ({ request }) => {
    const res = await request.post('/api/backup', {
      data: {
        _type: 'home-screens-backup',
        config: baseConfig({ displays: [{ id: 'kitchen', screens: [] }, { id: 'kitchen', screens: [] }] }),
      },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Duplicate display id');
  });

  test('rejects an unrecognized bundle format with 400', async ({ request }) => {
    const res = await request.post('/api/backup', { data: { random: 'payload' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Unrecognized backup format');
  });

  test('rejects an oversized bundle with 413', async ({ request }) => {
    // 160 MB cap (room for a full Saved notes store). A buffer just over it
    // trips the Content-Length fast path before any JSON parsing, so the body
    // content need not be valid JSON.
    const oversized = Buffer.alloc(160 * 1024 * 1024 + 16, 0x78 /* 'x' */);
    const res = await request.post('/api/backup', {
      data: oversized,
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status()).toBe(413);
    expect((await res.json()).error).toContain('too large');
  });
});

test.describe('plugin install routes', () => {
  // /api/plugins/install is registry-driven (pluginId/version, not a tarball
  // upload). Only its pre-fetch validation is reachable without an external
  // registry call: the unknown-plugin path calls fetchRegistry() upstream.
  test('POST /api/plugins/install rejects a body missing pluginId/version with 400', async ({ request }) => {
    const res = await request.post('/api/plugins/install', { data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('pluginId and version are required');
  });

  // /api/plugins/install-external takes a tarball URL and enforces scheme +
  // SSRF guards that reject BEFORE any fetch/DNS (literal blocked IPs hit the
  // pre-DNS fast path), so these drive real hardening with zero network I/O.
  test('POST install-external rejects a missing tarballUrl with 400', async ({ request }) => {
    const res = await request.post('/api/plugins/install-external', { data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('tarballUrl is required');
  });

  test('POST install-external rejects a non-HTTPS scheme with 400', async ({ request }) => {
    const res = await request.post('/api/plugins/install-external', {
      data: { tarballUrl: 'ftp://example.com/plugin.tgz' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('HTTPS');
  });

  test('POST install-external rejects an SSRF target (cloud metadata IP) with 400', async ({ request }) => {
    const res = await request.post('/api/plugins/install-external', {
      data: { tarballUrl: 'https://169.254.169.254/plugin.tgz' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('blocked');
  });

  test('POST install-external rejects a {version} template with no version with 400', async ({ request }) => {
    const res = await request.post('/api/plugins/install-external', {
      data: { tarballUrl: 'https://example.com/plugin-{version}.tgz' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('{version}');
  });
});

test.describe('provider routes: missing-key branches (no upstream fetch)', () => {
  test('GET /api/weather returns a 400 when a keyed provider has no key', async ({ request }) => {
    // lat/lon supplied so we pass the location guard and reach the secret
    // check; openweathermap is a keyed provider and no secret is configured.
    const res = await request.get('/api/weather?provider=openweathermap&lat=44.7&lon=-93.4');
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('API key');
  });

  test('GET /api/todoist returns a 400 when no token is configured', async ({ request }) => {
    const res = await request.get('/api/todoist');
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('Todoist API key');
  });

  test('browsing Unsplash without an access key answers a 400 setup card', async ({ request }) => {
    const res = await request.get('/api/photo-source/browse?kind=unsplash&collection=search&query=nature');
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('setup');
    expect(body.error).toContain('Unsplash key');
  });

  test('a slideshow list from an unknown source answers a 400', async ({ request }) => {
    const res = await request.get('/api/photo-source/media?kind=dropbox');
    expect(res.status()).toBe(400);
  });

  test('GET /api/traffic rejects missing/invalid routes before any fetch with 400', async ({ request }) => {
    const missing = await request.get('/api/traffic');
    expect(missing.status()).toBe(400);
    expect((await missing.json()).error).toBe('Missing routes parameter');

    const badJson = await request.get('/api/traffic?routes=%7Bnot-json');
    expect(badJson.status()).toBe(400);
    expect((await badJson.json()).error).toBe('Invalid routes JSON');

    const empty = await request.get('/api/traffic?routes=%5B%5D');
    expect(empty.status()).toBe(400);
    expect((await empty.json()).error).toBe('Routes must be a non-empty array');
  });
});

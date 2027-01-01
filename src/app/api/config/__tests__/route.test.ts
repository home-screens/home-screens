import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({
  hasEditorSession: vi.fn().mockResolvedValue(true),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return {
    ...actual,
    readConfig: vi.fn(),
    writeConfig: vi.fn(),
    updateConfigAtomic: vi.fn(),
    configRevision: vi.fn(actual.configRevision),
  };
});

// The cached read is the same document here, and a module-level cache would
// leak between cases. Which read a request takes is still visible.
vi.mock('@/lib/config-cache', () => ({
  readConfigCached: vi.fn(async () => {
    const { readConfig } = await import('@/lib/config');
    return readConfig();
  }),
  invalidateConfigReadCache: vi.fn(),
  __resetConfigReadCacheForTests: vi.fn(),
}));

vi.mock('@/lib/kiosk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/kiosk')>()),
  syncKioskConf: vi.fn().mockResolvedValue(undefined),
  applyDisplaySettings: vi.fn().mockResolvedValue(true),
  applyLabwcRc: vi.fn().mockResolvedValue(undefined),
  applySplashOrientation: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/telemetry', () => ({
  maybeSendBeacon: vi.fn().mockResolvedValue(undefined),
}));

import { GET, PUT } from '@/app/api/config/route';
import os from 'os';
import { readConfig, writeConfig, updateConfigAtomic, configRevision } from '@/lib/config';
import { hasEditorSession } from '@/lib/auth';
import { readConfigCached } from '@/lib/config-cache';
import { CONFIG_REVISION_HEADER } from '@/lib/config-revision';
import { HUB_TIMEZONE_HEADER } from '@/lib/timezone';
import { withDataTransaction } from '@/lib/data-transaction';
import { applyDisplaySettings, applyLabwcRc, syncKioskConf } from '@/lib/kiosk';
import { INVALID_CONFIGS } from '@/lib/__tests__/invalid-config-matrix';
import { repairConfigShape } from '@/lib/config-repair';
import { getLatestSchemaVersion } from '@/lib/migrations';

const dummyConfig = {
  version: getLatestSchemaVersion(),
  screens: [{ id: 's1', name: 'Main', modules: [] }],
  settings: { displayWidth: 1080, displayHeight: 1920 },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readConfig).mockResolvedValue(dummyConfig as never);
  vi.mocked(writeConfig).mockResolvedValue(undefined);
  vi.mocked(hasEditorSession).mockResolvedValue(true);
  // Stand-in for the real queue: read, mutate, write when the mutator
  // returned something other than what it was given.
  vi.mocked(updateConfigAtomic).mockImplementation(async (mutator) => {
    const current = await readConfig();
    const result = await mutator(current);
    if (result !== current) await writeConfig(result);
    return result;
  });
});

// ------- GET tests -------

describe('GET /api/config', () => {
  it('returns the config as JSON', async () => {
    const req = new NextRequest('http://localhost/api/config');
    const res = await GET(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.screens).toHaveLength(1);
    expect(json.settings.displayWidth).toBe(1080);
  });

  it('sends the config revision header', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config'));
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(dummyConfig as never));
  });

  // With no zone saved every surface runs on the hub's, and only the hub knows
  // it: a kiosk or a laptop asking Intl would get its own. The body stays the
  // saved document, so the editor never writes the hub's zone back as saved.
  it("names the hub's own zone beside the config, not inside it", async () => {
    const res = await GET(new NextRequest('http://localhost/api/config'));
    expect(res.headers.get(HUB_TIMEZONE_HEADER)).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect((await res.json()).settings).not.toHaveProperty('timezone');
  });

  it('returns 500 when readConfig throws', async () => {
    vi.mocked(readConfig).mockRejectedValue(new Error('disk error'));

    const req = new NextRequest('http://localhost/api/config');
    const res = await GET(req);

    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBeDefined();
  });
});

describe('private calendar addresses', () => {
  const withCalendars = {
    ...dummyConfig,
    settings: {
      ...dummyConfig.settings,
      calendar: {
        icalSources: [{ id: 'c1', type: 'ical', name: 'School', url: 'https://calendar.example/private-abc/basic.ics', color: '#fff', enabled: true, myEmail: 'someone@example.com' }],
        icloudSources: [{ id: 'c2', name: 'Home', url: 'https://caldav.example/1234/', color: '#000', enabled: true }],
      },
    },
  };
  beforeEach(() => {
    vi.mocked(readConfig).mockResolvedValue(withCalendars as never);
    vi.mocked(hasEditorSession).mockResolvedValue(false);
  });

  it('stay on the hub when a wall asks, for its own screens or for everything', async () => {
    for (const query of ['', '?display=main']) {
      const res = await GET(new NextRequest(`http://localhost/api/config${query}`));
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toMatch(/private-abc|caldav\.example|someone@/);
      const { screens, settings } = JSON.parse(text);
      // What an automation looks up, and what a wall counts, is all there.
      expect(screens).toEqual(dummyConfig.screens);
      expect(settings.calendar.icalSources).toEqual([{ id: 'c1', type: 'ical', name: 'School', url: '', color: '#fff', enabled: true }]);
      expect(settings.calendar.icloudSources).toHaveLength(1);
    }
  });

  it('cannot be blanked by saving the copy a wall was sent', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config'));
    const revision = res.headers.get(CONFIG_REVISION_HEADER)!;
    expect(revision).not.toBe(configRevision(withCalendars as never));
    const put = await PUT(new NextRequest('http://localhost/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', [CONFIG_REVISION_HEADER]: revision },
      body: JSON.stringify(await res.json()),
    }));
    expect(put.status).toBe(409);
    expect(writeConfig).not.toHaveBeenCalled();
  });

  it('are there for someone signed in', async () => {
    vi.mocked(hasEditorSession).mockResolvedValue(true);
    const res = await GET(new NextRequest('http://localhost/api/config'));
    expect(await res.json()).toEqual(withCalendars);
  });
});

/* ─── Per-display scoping ─────────────────────────
 * A wall polls this every 3 seconds. It used to receive every display's
 * screens and filter client-side, so a 4-screen display downloaded and diffed
 * a 41-screen sibling's layout forever.
 */

const multiDisplayConfig = {
  screens: [],
  settings: { displayWidth: 1080, displayHeight: 1920 },
  displays: [
    {
      id: 'kitchen',
      name: 'Kitchen',
      screens: [{ id: 'k1', name: 'Kitchen screen', modules: [{ id: 'm1', type: 'clock' }] }],
      displayWidth: 1080,
    },
    {
      id: 'office',
      name: 'Office',
      screens: [
        { id: 'o1', name: 'Office one', modules: [] },
        { id: 'o2', name: 'Office two', modules: [] },
      ],
    },
  ],
};

describe('GET /api/config?display=', () => {
  beforeEach(() => {
    vi.mocked(readConfig).mockResolvedValue(multiDisplayConfig as never);
  });

  it('sends the requested display in full', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config?display=kitchen'));
    const json = await res.json();

    const kitchen = json.displays.find((d: { id: string }) => d.id === 'kitchen');
    expect(kitchen.screens).toHaveLength(1);
    expect(kitchen.screens[0].modules).toHaveLength(1);
    expect(kitchen.displayWidth).toBe(1080);
  });

  it('trims every other display to the id and name display-control needs', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config?display=kitchen'));
    const json = await res.json();

    // Still enumerable as a target...
    expect(json.displays.map((d: { id: string }) => d.id)).toEqual(['kitchen', 'office']);
    const office = json.displays.find((d: { id: string }) => d.id === 'office');
    expect(office.name).toBe('Office');
    // ...but its layout is not on the wire.
    expect(office.screens).toEqual([]);
  });

  it('still sends the whole document\'s revision, not the scoped body\'s', async () => {
    // The editor compares its PUT against this header. A hash over a scoped
    // body would never match the document a save is applied to.
    const res = await GET(new NextRequest('http://localhost/api/config?display=kitchen'));
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(
      configRevision(multiDisplayConfig as never),
    );
  });

  it('leaves no matching display for an unknown id, so the client self-heals', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config?display=nope'));
    const json = await res.json();

    expect(json.displays.find((d: { id: string }) => d.id === 'nope')).toBeUndefined();
    expect(json.displays.every((d: { screens: unknown[] }) => d.screens.length === 0)).toBe(true);
  });

  it('returns the untouched document when no display is asked for', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config'));
    const json = await res.json();

    expect(json.displays).toEqual(multiDisplayConfig.displays);
  });
});

/* ─── Wall polls ──────────────────────────────────
 * Every wall asks every 3 seconds forever. A single-display wall used to name
 * no display, which is how the editor asks, so it took the uncached read.
 */

describe('GET /api/config from a wall', () => {
  const legacyConfig = { ...dummyConfig, version: 7 };

  beforeEach(() => {
    vi.mocked(readConfig).mockResolvedValue(legacyConfig as never);
  });

  it('serves a single-display wall the whole document from the cache', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config?display=__default__'));

    expect(await res.json()).toEqual(legacyConfig);
    expect(readConfigCached).toHaveBeenCalledOnce();
  });

  it('keeps the editor on the uncached read', async () => {
    await GET(new NextRequest('http://localhost/api/config'));
    expect(readConfigCached).not.toHaveBeenCalled();
  });

  it('answers an unchanged config with a bodiless 304', async () => {
    const first = await GET(new NextRequest('http://localhost/api/config?display=__default__'));
    const etag = first.headers.get('ETag');
    expect(etag).toBeTruthy();

    const again = await GET(new NextRequest('http://localhost/api/config?display=__default__', {
      headers: { 'If-None-Match': etag! },
    }));
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    // A 304 still names the revision and the zone, as a 200 would.
    expect(again.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(legacyConfig as never));
    expect(again.headers.get(HUB_TIMEZONE_HEADER)).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('sends the new config in full once it changes', async () => {
    const first = await GET(new NextRequest('http://localhost/api/config?display=__default__'));
    const etag = first.headers.get('ETag')!;

    const edited = { ...legacyConfig, screens: [{ id: 's2', name: 'Edited', modules: [] }] };
    vi.mocked(readConfig).mockResolvedValue(edited as never);
    const res = await GET(new NextRequest('http://localhost/api/config?display=__default__', {
      headers: { 'If-None-Match': etag },
    }));
    expect(res.status).toBe(200);
    expect(res.headers.get('ETag')).not.toBe(etag);
    expect((await res.json()).screens[0].name).toBe('Edited');
  });

  it('hashes each version of the config once, however many polls ask', async () => {
    const version = { ...dummyConfig, version: 8 };
    vi.mocked(readConfig).mockResolvedValue(version as never);
    vi.mocked(configRevision).mockClear();

    for (let i = 0; i < 3; i++) await GET(new NextRequest('http://localhost/api/config?display=__default__'));
    expect(configRevision).toHaveBeenCalledOnce();
  });

  it('gives the editor no ETag, so its revision always comes from a fresh read', async () => {
    const res = await GET(new NextRequest('http://localhost/api/config'));
    expect(res.headers.get('ETag')).toBeNull();
  });
});

// ------- PUT tests -------

describe('PUT /api/config', () => {
  function makePutRequest(body: unknown, revision?: string): NextRequest {
    return new NextRequest('http://localhost/api/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(revision ? { [CONFIG_REVISION_HEADER]: revision } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it('saves valid config and returns it', async () => {
    const res = await PUT(makePutRequest(dummyConfig));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(writeConfig).toHaveBeenCalledWith(dummyConfig);
    expect(json.screens).toHaveLength(1);
  });

  it('keeps the name the home had when its first display is added, and answers what it stored', async () => {
    const main = { id: 'main', name: 'Main display', screens: dummyConfig.screens, displayWidth: 1080, displayHeight: 1920 };
    const hall = { id: 'hall', name: 'Hall', screens: [], displayWidth: 1080, displayHeight: 1920 };
    const added = { ...dummyConfig, displays: [main, hall] };

    const res = await PUT(makePutRequest(added, configRevision(dummyConfig as never)));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.settings.homeName).toBe(os.hostname().slice(0, 40));
    expect(writeConfig).toHaveBeenCalledWith(json);
    // The editor's next save is checked against this revision.
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(json));

    // A later save from a home with displays that has no name of its own writes none.
    vi.mocked(readConfig).mockResolvedValue(added as never);
    const again = await (await PUT(makePutRequest({ ...added, displays: [main] }))).json();
    expect(again.settings.homeName).toBeUndefined();
  });

  it('re-applies the screen rotation when it changes on the main display', async () => {
    const main = { id: 'main', name: 'Main', screens: dummyConfig.screens, displayWidth: 1080, displayHeight: 1920 };
    const before = { ...dummyConfig, displays: [{ ...main, displayTransform: '90' }] };
    const after = { ...dummyConfig, displays: [{ ...main, displayTransform: '270' }] };
    vi.mocked(readConfig).mockResolvedValue(before as never);

    expect((await PUT(makePutRequest(before))).status).toBe(200);
    expect(applyDisplaySettings).not.toHaveBeenCalled();

    expect((await PUT(makePutRequest(after))).status).toBe(200);
    expect(applyDisplaySettings).toHaveBeenCalledOnce();
  });

  it('puts a changed rotation on the screen only after kiosk.conf is written, and turns touch last', async () => {
    const main = { id: 'main', name: 'Main', screens: dummyConfig.screens, displayWidth: 1080, displayHeight: 1920 };
    const before = { ...dummyConfig, displays: [{ ...main, displayTransform: '90' }] };
    const after = { ...dummyConfig, displays: [{ ...main, displayTransform: '270' }] };
    vi.mocked(readConfig).mockResolvedValue(before as never);
    const order: string[] = [];
    let finishSync: (wrote: boolean) => void = () => {};
    vi.mocked(syncKioskConf).mockImplementationOnce(() => new Promise((resolve) => {
      finishSync = (wrote) => { order.push('kiosk.conf'); resolve(wrote); };
    }));
    vi.mocked(applyDisplaySettings).mockImplementationOnce(async () => { order.push('screen'); return true; });
    vi.mocked(applyLabwcRc).mockImplementationOnce(async () => { order.push('touch'); });

    expect((await PUT(makePutRequest(after))).status).toBe(200);
    // The script reads kiosk.conf, so nothing may run before the write lands.
    expect(applyDisplaySettings).not.toHaveBeenCalled();

    finishSync(true);
    await vi.waitFor(() => expect(order).toEqual(['kiosk.conf', 'screen', 'touch']));
  });

  it('puts the screen back in step when kiosk.conf had to be rewritten, with no rotation change in the save', async () => {
    // rotate-display.sh on the device changes kiosk.conf and the screen, not
    // the config. The next save writes the file back; the screen must follow
    // it, or touch turns back while the picture stays rotated.
    const main = { id: 'main', name: 'Main', screens: dummyConfig.screens, displayWidth: 1080, displayHeight: 1920, displayTransform: 'normal' };
    const config = { ...dummyConfig, displays: [main] };
    vi.mocked(readConfig).mockResolvedValue(config as never);
    vi.mocked(syncKioskConf).mockResolvedValueOnce(true);
    const order: string[] = [];
    vi.mocked(applyDisplaySettings).mockImplementationOnce(async () => { order.push('screen'); return true; });
    vi.mocked(applyLabwcRc).mockImplementationOnce(async () => { order.push('touch'); });

    expect((await PUT(makePutRequest(config))).status).toBe(200);

    await vi.waitFor(() => expect(order).toEqual(['screen', 'touch']));
  });

  it('saves when the sent revision matches the config on disk', async () => {
    const edited = { ...dummyConfig, screens: [...dummyConfig.screens, { id: 's2', name: 'Two', modules: [] }] };
    const res = await PUT(makePutRequest(edited, configRevision(dummyConfig as never)));

    expect(res.status).toBe(200);
    expect(writeConfig).toHaveBeenCalledWith(edited);
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(edited as never));
  });

  it('saves over a hand-edited file the editor was handed repaired, instead of calling it changed elsewhere', async () => {
    // On disk: a module a hand edit left without its zIndex. Reads hand it out
    // repaired, so the revision the editor holds is the repaired one.
    const onDisk = { ...dummyConfig, screens: [{ id: 's1', name: 'Main', modules: [{ id: 'm1', type: 'clock', position: { x: 0, y: 0 }, size: { w: 100, h: 100 }, config: {}, style: {} }] }] };
    const drawn = repairConfigShape(onDisk as never);
    expect(drawn).not.toBe(onDisk);
    vi.mocked(readConfig).mockResolvedValue(drawn as never);
    vi.mocked(updateConfigAtomic).mockImplementation(async (mutator) => {
      const result = await mutator(onDisk as never);
      if (result !== (onDisk as never)) await writeConfig(result);
      return result;
    });
    const edited = { ...drawn, screens: [...drawn.screens, { id: 's2', name: 'Two', modules: [] }] };
    const res = await PUT(makePutRequest(edited, configRevision(drawn)));
    expect(res.status).toBe(200);
    expect(writeConfig).toHaveBeenCalledWith(edited);
  });

  it('brings a save from an editor on an older schema up to date, so its next save is not refused', async () => {
    // An editor left open across an update: it holds the schema before the
    // screensaver's Off choice became Blank.
    const held = { ...dummyConfig, version: 21, settings: { ...dummyConfig.settings, screensaver: { mode: 'off' } } };
    const res = await PUT(makePutRequest(held, configRevision(dummyConfig as never)));

    expect(res.status).toBe(200);
    const stored = vi.mocked(writeConfig).mock.calls[0]![0] as unknown as { version: number; settings: { screensaver: { mode: string } } };
    expect(stored.version).toBe(getLatestSchemaVersion());
    expect(stored.settings.screensaver.mode).toBe('blank');
    // The answer and its revision are the stored config, which is what the
    // next read hands back and the next save is compared against.
    expect(await res.json()).toEqual(stored);
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(stored as never));
  });

  it('returns 409 with the newer config when the sent revision is stale', async () => {
    const onDisk = { ...dummyConfig, screens: [{ id: 'theirs', name: 'Theirs', modules: [] }] };
    vi.mocked(readConfig).mockResolvedValue(onDisk as never);
    const res = await PUT(makePutRequest(dummyConfig, configRevision(dummyConfig as never)));

    expect(res.status).toBe(409);
    expect(writeConfig).not.toHaveBeenCalled();
    const json = await res.json();
    expect(json.config.screens[0].id).toBe('theirs');
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(onDisk as never));
  });

  it('refuses an unreadable config instead of overwriting through a failed transaction', async () => {
    vi.mocked(readConfig).mockRejectedValue(new SyntaxError('Unexpected token'));
    const res = await PUT(makePutRequest(dummyConfig));

    expect(res.status).toBe(500);
    expect(writeConfig).not.toHaveBeenCalled();
  });

  it('rejects invalid calendar ownership values before writing', async () => {
    const res = await PUT(makePutRequest({ ...dummyConfig, settings: { ...dummyConfig.settings, calendar: { personSources: { alex: 'not-an-array' } } } }));
    expect(res.status).toBe(400);
    expect(writeConfig).not.toHaveBeenCalled();
  });

  for (const { name, config, error } of INVALID_CONFIGS) {
    it(`refuses ${name} before writing`, async () => {
      const res = await PUT(makePutRequest(config));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(error);
      expect(writeConfig).not.toHaveBeenCalled();
    });
  }

  it('does not hold the data lock while the request body is still uploading', async () => {
    let release!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        release = () => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(dummyConfig)));
          controller.close();
        };
      },
    });
    const request = new NextRequest('http://localhost/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      ...({ duplex: 'half' } as object),
    });
    const put = PUT(request);

    // An unrelated read must get through while the body is pending.
    // Let the route run up to its body read before contending for the lock.
    await new Promise((resolve) => setTimeout(resolve, 20));
    let unrelated = 'blocked';
    const read = withDataTransaction(async () => { unrelated = 'done'; });
    await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 500))]);
    expect(unrelated).toBe('done');

    release();
    const res = await put;
    expect(res.status).toBe(200);
    expect(writeConfig).toHaveBeenCalledWith(dummyConfig);
  });

  it('returns 400 when screens is missing', async () => {
    const res = await PUT(makePutRequest({ settings: {} }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('screens');
  });

  it('returns 400 when settings is missing', async () => {
    const res = await PUT(makePutRequest({ screens: [] }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('settings');
  });

  it('returns 400 when screens is not an array', async () => {
    const res = await PUT(makePutRequest({ screens: 'not-array', settings: {} }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('screens');
  });

  it('returns 400 when body is null', async () => {
    const req = new NextRequest('http://localhost/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    });
    const res = await PUT(req);

    expect(res.status).toBe(400);
  });
});

describe('PUT /api/config and the first-setup mark', () => {
  const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  const pending = { ...dummyConfig, setupPending: true };
  const stored = () => vi.mocked(writeConfig).mock.calls[0]![0] as unknown as Record<string, unknown>;

  it('never puts the mark back on a hub that is set up, and answers what it stored', async () => {
    // Saved: set up. Sent: a copy from before setup finished, with one more screen.
    const sent = { ...pending, screens: [...dummyConfig.screens, { id: 's2', name: 'Two', modules: [] }] };
    const res = await put(sent);

    expect(res.status).toBe(200);
    expect('setupPending' in stored()).toBe(false);
    // The rest of the save still lands.
    expect(stored().screens).toHaveLength(2);
    const answer = await res.json();
    expect('setupPending' in answer).toBe(false);
    expect(res.headers.get(CONFIG_REVISION_HEADER)).toBe(configRevision(stored() as never));
  });

  it('keeps the mark on a save made while setup is still pending', async () => {
    vi.mocked(readConfig).mockResolvedValue(pending as never);
    const sent = { ...pending, settings: { ...dummyConfig.settings, locale: 'de-DE' } };
    const res = await put(sent);

    expect(res.status).toBe(200);
    expect(stored().setupPending).toBe(true);
    expect((await res.json()).setupPending).toBe(true);
  });

  it('takes the mark off when setup is finished or skipped', async () => {
    vi.mocked(readConfig).mockResolvedValue(pending as never);
    const res = await put(dummyConfig);

    expect(res.status).toBe(200);
    expect('setupPending' in stored()).toBe(false);
    expect('setupPending' in (await res.json())).toBe(false);
  });

  it('goes by the config saved when the write happens, not the one read before it', async () => {
    // Setup finished in another tab between this request's read and its write.
    vi.mocked(readConfig).mockResolvedValue(pending as never);
    vi.mocked(updateConfigAtomic).mockImplementation(async (mutator) => {
      const result = await mutator(dummyConfig as never);
      if (result !== (dummyConfig as never)) await writeConfig(result);
      return result;
    });
    const res = await put({ ...pending, screens: [...dummyConfig.screens, { id: 's2', name: 'Two', modules: [] }] });

    expect(res.status).toBe(200);
    expect('setupPending' in stored()).toBe(false);
  });

  it('never stores a mark that is anything but true, even while setup is pending', async () => {
    vi.mocked(readConfig).mockResolvedValue(pending as never);
    const res = await put({ ...dummyConfig, setupPending: 'yes' });

    expect(res.status).toBe(200);
    expect('setupPending' in stored()).toBe(false);
  });
});

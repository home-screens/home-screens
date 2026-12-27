import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';

// Mock dependencies before importing the route
vi.mock('@/lib/display-commands', () => {
  const queue: Array<{ type: string; payload?: Record<string, unknown>; timestamp: number; displayId?: string }> = [];
  let status: Record<string, unknown> | null = null;
  return {
    enqueueCommand: vi.fn((displayId: string | undefined, type: string, payload?: Record<string, unknown>) => {
      queue.push({ displayId, type, payload, timestamp: Date.now() });
    }),
    drainCommands: vi.fn(() => queue.splice(0)),
    reserveDisplayPlaces: vi.fn(),
    getDisplayStatus: vi.fn(() => status),
    setDisplayStatus: vi.fn((s: Record<string, unknown>) => {
      status = s;
    }),
    getSharedStateReport: vi.fn(() => null),
    recordSharedStateReport: vi.fn(),
    getProviderHealthReport: vi.fn(() => null),
    recordProviderHealthReport: vi.fn(),
    recordViewportReport: vi.fn(),
    markSharedStateInterest: vi.fn(),
    markPhoneInterest: vi.fn(),
    hasPhoneInterest: vi.fn(() => false),
    hasSharedStateInterest: vi.fn(() => false),
    // Re-export for type usage
    DisplayCommandType: undefined,
  };
});

vi.mock('@/lib/config', () => ({
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
  // Mirror the real updateConfigAtomic by reading via the mocked readConfig,
  // running the mutator, then "writing" via the mocked writeConfig. Tests
  // assert against readConfig/writeConfig spies as before.
  updateConfigAtomic: vi.fn(async (mutator: (c: unknown) => unknown | Promise<unknown>) => {
    const { readConfig, writeConfig } = await import('@/lib/config');
    const current = await readConfig();
    const mutated = await mutator(current);
    await writeConfig(mutated as never);
    return mutated;
  }),
}));

// The cached read is the same document here, and a module-level cache would
// leak between cases.
vi.mock('@/lib/config-cache', () => ({
  readConfigCached: vi.fn(async () => {
    const { readConfig } = await import('@/lib/config');
    return readConfig();
  }),
}));

const REVISIONS = { buildId: 'build-1', plugins: 'p1', config: '"c1.UTC"', timer: 't1' };
// How many drains had happened when the revisions were read: the heartbeat
// must read them first, since drained commands exist only in its answer.
let drainsBeforeRevisions: number | null = null;
vi.mock('@/lib/display-revisions', () => ({
  readDisplayRevisions: vi.fn(async () => {
    const { drainCommands } = await import('@/lib/display-commands');
    drainsBeforeRevisions = vi.mocked(drainCommands).mock.calls.length;
    return REVISIONS;
  }),
}));

vi.mock('@/lib/auth', () => ({
  hasEditorSession: vi.fn().mockResolvedValue(true),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

vi.mock('@/lib/media-token', () => ({
  mintMediaToken: vi.fn(async () => null),
}));

import { GET, POST } from '@/app/api/display/[action]/route';
import {
  enqueueCommand,
  drainCommands,
  getDisplayStatus,
  setDisplayStatus,
  recordViewportReport,
  getSharedStateReport,
  getProviderHealthReport,
  markSharedStateInterest,
  markPhoneInterest,
  hasPhoneInterest,
  hasSharedStateInterest,
} from '@/lib/display-commands';
import { readConfig, writeConfig } from '@/lib/config';
import { requireDisplayAuth } from '@/lib/auth';
import { mintMediaToken } from '@/lib/media-token';

function makeParams(action: string) {
  return { params: Promise.resolve({ action }) };
}

function makeRequest(body?: Record<string, unknown>): NextRequest {
  if (body) {
    return new NextRequest('http://localhost/api/display/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  return new NextRequest('http://localhost/api/display/test', { method: 'GET' });
}

beforeEach(() => {
  vi.clearAllMocks();
  // A single-display install unless a test seeds a display registry.
  vi.mocked(readConfig).mockResolvedValue({ screens: [], settings: {} } as never);
});

// ------- GET tests -------

describe('GET /api/display/commands', () => {
  it('returns drained commands', async () => {
    vi.mocked(drainCommands).mockReturnValue([
      { type: 'wake', timestamp: 1 },
      { type: 'sleep', timestamp: 2 },
    ]);

    const res = await GET(makeRequest(), makeParams('commands'));
    const json = await res.json();

    expect(drainCommands).toHaveBeenCalled();
    expect(json.commands).toHaveLength(2);
    expect(json.commands[0].type).toBe('wake');
  });

  it('surfaces editor shared-state interest as sharedStateWatched', async () => {
    vi.mocked(drainCommands).mockReturnValue([]);
    vi.mocked(hasSharedStateInterest).mockReturnValue(true);

    const res = await GET(makeRequest(), makeParams('commands'));
    const json = await res.json();

    expect(json.sharedStateWatched).toBe(true);
  });

  it('says when a phone has its controls open on this display', async () => {
    vi.mocked(hasPhoneInterest).mockReturnValueOnce(true);
    const watched = await (await GET(makeRequest(), makeParams('commands'))).json();
    expect(watched.phoneWatching).toBe(true);

    const alone = await (await GET(makeRequest(), makeParams('commands'))).json();
    expect(alone.phoneWatching).toBe(false);
  });

  it('takes only a status ask that says so as a phone watching', async () => {
    vi.mocked(markPhoneInterest).mockClear();
    await GET(new NextRequest('http://localhost/api/display/status?display=kitchen'), makeParams('status'));
    expect(markPhoneInterest).not.toHaveBeenCalled();
    await GET(new NextRequest('http://localhost/api/display/status?watching=1&display=kitchen'), makeParams('status'));
    expect(markPhoneInterest).toHaveBeenCalledWith('kitchen');
  });

  it('carries the revisions, read before the queue is drained', async () => {
    vi.mocked(drainCommands).mockReturnValue([]);

    const res = await GET(makeRequest(), makeParams('commands'));
    const json = await res.json();

    expect(json.revisions).toEqual(REVISIONS);
    expect(drainsBeforeRevisions).toBe(0);
    expect(drainCommands).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/display/revisions', () => {
  it('answers the revisions without draining or counting as a heartbeat', async () => {
    const res = await GET(makeRequest(), makeParams('revisions'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ revisions: REVISIONS });
    expect(drainCommands).not.toHaveBeenCalled();
  });
});

describe('GET /api/display/shared-state', () => {
  it('returns an empty snapshot (not 404) when nothing has reported', async () => {
    vi.mocked(getSharedStateReport).mockReturnValue(null);

    const res = await GET(makeRequest(), makeParams('shared-state'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ entries: {}, reportedAt: null });
  });

  it('returns the stored report and marks editor interest', async () => {
    vi.mocked(getSharedStateReport).mockReturnValue({
      entries: { 'plugin:ha:door': { value: 'open', updatedAt: 1 } },
      reportedAt: 99,
    });

    const res = await GET(makeRequest(), makeParams('shared-state'));
    const json = await res.json();

    expect(json.entries['plugin:ha:door'].value).toBe('open');
    expect(json.reportedAt).toBe(99);
    expect(markSharedStateInterest).toHaveBeenCalled();
  });

  it('rejects ?display=all (read-only action has no broadcast meaning)', async () => {
    const req = new NextRequest('http://localhost/api/display/shared-state?display=all', { method: 'GET' });
    const res = await GET(req, makeParams('shared-state'));
    expect(res.status).toBe(400);
    expect(markSharedStateInterest).not.toHaveBeenCalled();
  });

  it('includes providerHealth when unhealthy plugins are reported', async () => {
    vi.mocked(getSharedStateReport).mockReturnValue({
      entries: {},
      reportedAt: 99,
    });
    vi.mocked(getProviderHealthReport).mockReturnValue({
      health: { 'home-assistant': { message: "Can't reach Home Assistant", since: 42 } },
      reportedAt: 99,
    });

    const res = await GET(makeRequest(), makeParams('shared-state'));
    const json = await res.json();

    expect(json.providerHealth['home-assistant']).toEqual({ message: "Can't reach Home Assistant", since: 42 });
    expect(json.reportedAt).toBe(99);
  });

  it('omits providerHealth entirely when no plugin is unhealthy', async () => {
    vi.mocked(getSharedStateReport).mockReturnValue({ entries: {}, reportedAt: 99 });
    vi.mocked(getProviderHealthReport).mockReturnValue({ health: {}, reportedAt: 99 });

    const res = await GET(makeRequest(), makeParams('shared-state'));
    const json = await res.json();

    expect('providerHealth' in json).toBe(false);
  });
});

describe('GET /api/display/status', () => {
  it('answers 200 with null when no status has been reported yet', async () => {
    vi.mocked(getDisplayStatus).mockReturnValue(null);

    const res = await GET(makeRequest(), makeParams('status'));
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
  });

  it('returns status when available', async () => {
    const status = {
      currentScreen: { index: 0, id: 's1', name: 'Main' },
      screenCount: 2,
      activeProfile: null,
      displayState: 'active' as const,
      timestamp: 123,
    };
    vi.mocked(getDisplayStatus).mockReturnValue(status);

    const res = await GET(makeRequest(), makeParams('status'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.currentScreen.id).toBe('s1');
  });
});

describe('GET simple commands (bookmarkable)', () => {
  for (const action of ['wake', 'sleep', 'next-screen', 'prev-screen', 'reload', 'clear-alerts']) {
    it(`GET /${action} enqueues command on the default queue`, async () => {
      const res = await GET(makeRequest(), makeParams(action));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json).toEqual({ ok: true, command: action });
      expect(enqueueCommand).toHaveBeenCalledWith(undefined, action);
    });
  }

  it('GET /wake?display=kitchen targets a specific display', async () => {
    const req = new NextRequest('http://localhost/api/display/wake?display=kitchen', { method: 'GET' });
    const res = await GET(req, makeParams('wake'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'wake');
  });

  it('GET /wake?display=all broadcasts', async () => {
    const req = new NextRequest('http://localhost/api/display/wake?display=all', { method: 'GET' });
    const res = await GET(req, makeParams('wake'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('all', 'wake');
  });

  it('GET /unknown returns 404', async () => {
    const res = await GET(makeRequest(), makeParams('unknown'));
    expect(res.status).toBe(404);
  });
});

describe('display ID slug validation at the route boundary', () => {
  const badSlugs = ['Kitchen', 'kitchen!', 'my kitchen', 'my_kitchen', '-kitchen'];
  for (const bad of badSlugs) {
    it(`GET /wake?display=${bad} returns 400`, async () => {
      const req = new NextRequest(
        `http://localhost/api/display/wake?display=${encodeURIComponent(bad)}`,
        { method: 'GET' },
      );
      const res = await GET(req, makeParams('wake'));
      expect(res.status).toBe(400);
      // The command must NOT have been enqueued despite the invalid slug
      expect(enqueueCommand).not.toHaveBeenCalled();
    });
  }

  it('GET /wake?display=<65 chars> returns 400 (length cap)', async () => {
    const tooLong = 'a'.repeat(65);
    const req = new NextRequest(
      `http://localhost/api/display/wake?display=${tooLong}`,
      { method: 'GET' },
    );
    const res = await GET(req, makeParams('wake'));
    expect(res.status).toBe(400);
  });

  it('POST /status rejects an invalid displayId in the body', async () => {
    const res = await POST(
      makeRequest({
        currentScreen: { index: 0, id: 's1', name: 'Main' },
        screenCount: 1,
        activeProfile: null,
        displayState: 'active',
        timestamp: Date.now(),
        displayId: 'INVALID',
      }),
      makeParams('status'),
    );
    expect(res.status).toBe(400);
  });

  it('GET /commands?display=all is rejected (broadcast is enqueue-only)', async () => {
    const req = new NextRequest(
      'http://localhost/api/display/commands?display=all',
      { method: 'GET' },
    );
    const res = await GET(req, makeParams('commands'));
    // `commands` is a read-only action, so 'all' is disallowed
    expect(res.status).toBe(400);
  });
});

// ------- POST tests -------

describe('POST simple commands', () => {
  it('POST /wake enqueues command on the default queue', async () => {
    const res = await POST(makeRequest(), makeParams('wake'));
    const json = await res.json();

    expect(json).toEqual({ ok: true, command: 'wake' });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'wake');
  });

  it('POST /wake?display=kitchen targets a specific display', async () => {
    const req = new NextRequest('http://localhost/api/display/wake?display=kitchen', { method: 'POST' });
    const res = await POST(req, makeParams('wake'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'wake');
  });
});

describe('POST /api/display/brightness', () => {
  it('accepts valid brightness 0-100', async () => {
    const res = await POST(makeRequest({ value: 50 }), makeParams('brightness'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, command: 'brightness', value: 50 });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'brightness', { value: 50 });
  });

  it('accepts brightness 0 (full black)', async () => {
    const res = await POST(makeRequest({ value: 0 }), makeParams('brightness'));
    expect(res.status).toBe(200);
  });

  it('accepts brightness 100 (full bright)', async () => {
    const res = await POST(makeRequest({ value: 100 }), makeParams('brightness'));
    expect(res.status).toBe(200);
  });

  it('rejects brightness out of range', async () => {
    const res = await POST(makeRequest({ value: 150 }), makeParams('brightness'));
    expect(res.status).toBe(400);
  });

  it('rejects negative brightness', async () => {
    const res = await POST(makeRequest({ value: -1 }), makeParams('brightness'));
    expect(res.status).toBe(400);
  });

  it('rejects non-number brightness', async () => {
    const res = await POST(makeRequest({ value: 'high' }), makeParams('brightness'));
    expect(res.status).toBe(400);
  });

  it('rejects missing value', async () => {
    const res = await POST(makeRequest({}), makeParams('brightness'));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/display/goto-screen', () => {
  const screenOf = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, backgroundImage: '', modules: [], ...extra });
  beforeEach(() => {
    vi.mocked(readConfig).mockResolvedValue({
      screens: [screenOf('cal', 'Calendar'), screenOf('night', 'Night', { enabled: false })],
      settings: {},
      displays: undefined,
    } as never);
  });

  it('refuses a screen the display does not have, in words a shortcut can show', async () => {
    const res = await POST(makeRequest({ screen: 'Nope' }), makeParams('goto-screen'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('No screen called "Nope" on this display');
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('refuses a screen that shows only when opened while it is outside its hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-06T10:00:00Z'));
    vi.mocked(readConfig).mockResolvedValue({
      screens: [screenOf('book', 'Recipe Book', { rotation: 'opened', schedule: { startTime: '03:00', endTime: '04:00' } })],
      settings: { timezone: 'UTC' },
    } as never);
    const res = await POST(makeRequest({ screen: 'Recipe Book' }), makeParams('goto-screen'));
    vi.useRealTimers();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('Recipe Book is outside its hours right now');
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('refuses a switched-off screen and says so', async () => {
    const res = await POST(makeRequest({ screen: 'night' }), makeParams('goto-screen'));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('Night is switched off');
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('enqueues the target string on the default queue', async () => {
    const res = await POST(makeRequest({ screen: 'Calendar' }), makeParams('goto-screen'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, command: 'goto-screen', screen: 'Calendar' });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'goto-screen', { screen: 'Calendar' });
  });

  it('targets a specific display via the body displayId, checked against that display\'s screens', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      screens: [],
      settings: {},
      displays: [{ id: 'kitchen', name: 'Kitchen', screens: [screenOf('photos', 'Photos')] }],
    } as never);
    const res = await POST(
      makeRequest({ screen: 'photos', displayId: 'kitchen' }),
      makeParams('goto-screen'),
    );
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'goto-screen', { screen: 'photos' });
  });

  it('trims surrounding whitespace from the target', async () => {
    const res = await POST(makeRequest({ screen: '  Calendar  ' }), makeParams('goto-screen'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'goto-screen', { screen: 'Calendar' });
  });

  it('rejects a missing screen field', async () => {
    const res = await POST(makeRequest({}), makeParams('goto-screen'));
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('rejects a non-string screen field', async () => {
    const res = await POST(makeRequest({ screen: 3 }), makeParams('goto-screen'));
    expect(res.status).toBe(400);
  });

  it('rejects a whitespace-only screen field', async () => {
    const res = await POST(makeRequest({ screen: '   ' }), makeParams('goto-screen'));
    expect(res.status).toBe(400);
  });

  it('rejects an over-long target (queue memory bound)', async () => {
    const res = await POST(makeRequest({ screen: 'x'.repeat(257) }), makeParams('goto-screen'));
    expect(res.status).toBe(400);
  });

  it('rejects ?display=all: screen sets differ per display, broadcast is meaningless', async () => {
    const req = new NextRequest('http://localhost/api/display/goto-screen?display=all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ screen: 'Calendar' }),
    });
    const res = await POST(req, makeParams('goto-screen'));
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('rejects displayId "all" in the body too', async () => {
    const res = await POST(
      makeRequest({ screen: 'Calendar', displayId: 'all' }),
      makeParams('goto-screen'),
    );
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});

describe('POST /api/display/module-command', () => {
  it('enqueues the module and action on the default queue', async () => {
    const res = await POST(makeRequest({ module: 'news', action: 'next' }), makeParams('module-command'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, command: 'module-command', module: 'news', action: 'next' });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'module-command', { module: 'news', action: 'next' });
  });

  /* The calendar's commands ride the same route; the id of one calendar must arrive as it was sent. */
  it('passes a calendar step on, with the one module it names', async () => {
    const res = await POST(
      makeRequest({ module: 'calendar', action: 'next', value: 'Cal-Module_1', displayId: 'kitchen' }),
      makeParams('module-command'),
    );
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'module-command', { module: 'calendar', action: 'next', value: 'Cal-Module_1' });
  });

  it('targets a specific display via the body displayId', async () => {
    const res = await POST(
      makeRequest({ module: 'news', action: 'prev', displayId: 'kitchen' }),
      makeParams('module-command'),
    );
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'module-command', { module: 'news', action: 'prev' });
  });

  it('broadcasts with ?display=all', async () => {
    const req = new NextRequest('http://localhost/api/display/module-command?display=all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: 'news', action: 'next' }),
    });
    const res = await POST(req, makeParams('module-command'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('all', 'module-command', { module: 'news', action: 'next' });
  });

  it('normalizes surrounding whitespace and case', async () => {
    const res = await POST(makeRequest({ module: '  News ', action: 'NEXT ' }), makeParams('module-command'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'module-command', { module: 'news', action: 'next' });
  });

  it('passes a numeric or short string value through, dropping anything else', async () => {
    await POST(makeRequest({ module: 'news', action: 'goto', value: 3 }), makeParams('module-command'));
    expect(enqueueCommand).toHaveBeenLastCalledWith(undefined, 'module-command', { module: 'news', action: 'goto', value: 3 });

    await POST(makeRequest({ module: 'news', action: 'goto', value: 'story-7' }), makeParams('module-command'));
    expect(enqueueCommand).toHaveBeenLastCalledWith(undefined, 'module-command', { module: 'news', action: 'goto', value: 'story-7' });

    await POST(makeRequest({ module: 'news', action: 'goto', value: 'x'.repeat(201) }), makeParams('module-command'));
    expect(enqueueCommand).toHaveBeenLastCalledWith(undefined, 'module-command', { module: 'news', action: 'goto' });

    await POST(makeRequest({ module: 'news', action: 'goto', value: { nested: true } }), makeParams('module-command'));
    expect(enqueueCommand).toHaveBeenLastCalledWith(undefined, 'module-command', { module: 'news', action: 'goto' });

    await POST(makeRequest({ module: 'news', action: 'goto', value: Number.NaN }), makeParams('module-command'));
    expect(enqueueCommand).toHaveBeenLastCalledWith(undefined, 'module-command', { module: 'news', action: 'goto' });
  });

  it('accepts namespaced plugin module types', async () => {
    const res = await POST(makeRequest({ module: 'plugin:home-assistant', action: 'refresh' }), makeParams('module-command'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'module-command', { module: 'plugin:home-assistant', action: 'refresh' });
  });

  it('rejects names carrying markup or other characters', async () => {
    for (const bad of ['<script>', 'news alert', 'news/next', 'näws', '-news', '']) {
      const res = await POST(makeRequest({ module: bad, action: 'next' }), makeParams('module-command'));
      expect(res.status, `module ${JSON.stringify(bad)}`).toBe(400);
    }
    const res = await POST(makeRequest({ module: 'news', action: 'next<b>' }), makeParams('module-command'));
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('rejects an over-long name', async () => {
    const res = await POST(makeRequest({ module: 'a'.repeat(65), action: 'next' }), makeParams('module-command'));
    expect(res.status).toBe(400);
  });

  it('rejects missing or non-string fields', async () => {
    expect((await POST(makeRequest({ action: 'next' }), makeParams('module-command'))).status).toBe(400);
    expect((await POST(makeRequest({ module: 'news' }), makeParams('module-command'))).status).toBe(400);
    expect((await POST(makeRequest({ module: 7, action: 'next' }), makeParams('module-command'))).status).toBe(400);
    expect((await POST(makeRequest(), makeParams('module-command'))).status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('rejects an invalid displayId', async () => {
    const res = await POST(
      makeRequest({ module: 'news', action: 'next', displayId: 'Not A Slug!' }),
      makeParams('module-command'),
    );
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});

describe('POST /api/display/show-photo', () => {
  // A fixed clock so the queued expiry can be pinned exactly.
  const NOW = Date.UTC(2026, 8, 26, 18, 0, 0);
  let tmpDir: string;
  let origCwd: () => string;
  let library: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.mocked(mintMediaToken).mockResolvedValue(null);
    // The route resolves files under <cwd>/public/backgrounds, so a temp cwd
    // gives every test its own small library.
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'show-photo-test-'));
    origCwd = process.cwd;
    process.cwd = () => tmpDir;
    library = path.join(tmpDir, 'public', 'backgrounds');
    await fs.mkdir(path.join(library, 'nature'), { recursive: true });
    await fs.mkdir(path.join(library, 'clips'), { recursive: true });
    await fs.writeFile(path.join(library, 'nature', 'lake sunset.jpg'), 'jpg');
    await fs.writeFile(path.join(library, 'clips', 'walk.mp4'), 'mp4');
    await fs.writeFile(path.join(library, 'notes.txt'), 'text');
  });

  afterEach(async () => {
    process.cwd = origCwd;
    vi.useRealTimers();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function show(body?: Record<string, unknown>) {
    return POST(makeRequest(body), makeParams('show-photo'));
  }

  it('queues a library picture for 60 seconds by default', async () => {
    const res = await show({ file: 'nature/lake sunset.jpg' });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, command: 'show-photo', durationMs: 60_000 });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'show-photo', {
      url: '/api/backgrounds/serve?file=nature%2Flake%20sunset.jpg',
      kind: 'image',
      durationMs: 60_000,
      expiresAt: NOW + 60_000,
    });
    // Only a video's bare <video> needs a media token.
    expect(mintMediaToken).not.toHaveBeenCalled();
  });

  it('sends a picture\'s size as people see it, so the wall asks for a copy that fits', async () => {
    // Stored sideways (orientation 6): shown as 30 wide and 60 high.
    await sharp({ create: { width: 60, height: 30, channels: 3, background: '#39c' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toFile(path.join(library, 'nature', 'sideways.jpg'));

    await show({ file: 'nature/sideways.jpg' });

    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'show-photo', expect.objectContaining({ width: 30, height: 60 }));
  });

  it('clamps the duration to between 5 seconds and 10 minutes, in whole seconds', async () => {
    const cases: Array<[number, number]> = [
      [1, 5_000],
      [-30, 5_000],
      [3_600, 600_000],
      [12.6, 13_000],
      [12.4, 12_000],
    ];
    for (const [duration, durationMs] of cases) {
      const res = await show({ file: 'nature/lake sunset.jpg', duration });
      expect((await res.json()).durationMs, `duration ${duration}`).toBe(durationMs);
      expect(enqueueCommand).toHaveBeenLastCalledWith(
        undefined,
        'show-photo',
        expect.objectContaining({ durationMs, expiresAt: NOW + durationMs }),
      );
    }
  });

  it('uses the 60 second default for a duration that is not a number', async () => {
    for (const duration of ['90', null, true]) {
      const res = await show({ file: 'nature/lake sunset.jpg', duration });
      expect((await res.json()).durationMs, `duration ${JSON.stringify(duration)}`).toBe(60_000);
    }
  });

  it('adds a media token to a video, bound to the path the serve route reads back', async () => {
    vi.mocked(mintMediaToken).mockResolvedValue('tok/1+2=');

    const res = await show({ file: 'clips/walk.mp4', duration: 30 });

    expect(res.status).toBe(200);
    expect(mintMediaToken).toHaveBeenCalledWith('clips/walk.mp4');
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'show-photo', {
      url: '/api/backgrounds/serve?file=clips%2Fwalk.mp4&mt=tok%2F1%2B2%3D',
      kind: 'video',
      durationMs: 30_000,
      expiresAt: NOW + 30_000,
    });
  });

  it('leaves the token off a video when none is minted', async () => {
    const res = await show({ file: 'clips/walk.mp4' });

    expect(res.status).toBe(200);
    expect(mintMediaToken).toHaveBeenCalledWith('clips/walk.mp4');
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'show-photo', expect.objectContaining({
      url: '/api/backgrounds/serve?file=clips%2Fwalk.mp4',
      kind: 'video',
    }));
  });

  it('tidies the path before it builds the url and mints the token', async () => {
    vi.mocked(mintMediaToken).mockResolvedValue('tok');

    const res = await show({ file: '/clips/./walk.mp4' });

    expect(res.status).toBe(200);
    expect(mintMediaToken).toHaveBeenCalledWith('clips/walk.mp4');
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'show-photo', expect.objectContaining({
      url: '/api/backgrounds/serve?file=clips%2Fwalk.mp4&mt=tok',
    }));
  });

  it('broadcasts with displayId "all" in the body', async () => {
    const res = await show({ file: 'nature/lake sunset.jpg', displayId: 'all' });

    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('all', 'show-photo', expect.objectContaining({ kind: 'image' }));
  });

  it('answers 400 without a file', async () => {
    for (const body of [undefined, {}, { file: '' }, { file: 42 }]) {
      const res = await show(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('answers 400 for a path that climbs out of the library', async () => {
    for (const file of ['../outside.jpg', 'nature/../../outside.jpg', 'nature/..']) {
      const res = await show({ file });
      expect(res.status, file).toBe(400);
    }
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('answers 400 for a file that is not a picture or a video, even one on disk', async () => {
    const res = await show({ file: 'notes.txt' });

    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('answers 404 for a picture that is not in the library', async () => {
    expect((await show({ file: 'nature/gone.jpg' })).status).toBe(404);

    // A folder named like a picture is not a file either.
    await fs.mkdir(path.join(library, 'album.jpg'));
    expect((await show({ file: 'album.jpg' })).status).toBe(404);

    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});

describe('POST /api/display/sleep-override', () => {
  it('enqueues the hold duration on the default queue', async () => {
    const res = await POST(makeRequest({ minutes: 120 }), makeParams('sleep-override'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, command: 'sleep-override', minutes: 120 });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'sleep-override', { minutes: 120 });
  });

  it('targets a specific display via the body displayId', async () => {
    const res = await POST(
      makeRequest({ minutes: 30, displayId: 'kitchen' }),
      makeParams('sleep-override'),
    );
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'sleep-override', { minutes: 30 });
  });

  it('allows broadcast: "keep the displays on" is a whole-house ask', async () => {
    const req = new NextRequest('http://localhost/api/display/sleep-override?display=all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minutes: 60 }),
    });
    const res = await POST(req, makeParams('sleep-override'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('all', 'sleep-override', { minutes: 60 });
  });

  it('rejects a missing minutes field', async () => {
    const res = await POST(makeRequest({}), makeParams('sleep-override'));
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('rejects a non-number minutes field', async () => {
    const res = await POST(makeRequest({ minutes: 'sixty' }), makeParams('sleep-override'));
    expect(res.status).toBe(400);
  });

  it('rejects zero and negative minutes', async () => {
    expect((await POST(makeRequest({ minutes: 0 }), makeParams('sleep-override'))).status).toBe(400);
    expect((await POST(makeRequest({ minutes: -5 }), makeParams('sleep-override'))).status).toBe(400);
  });

  it('rejects a hold longer than 24 hours', async () => {
    const res = await POST(makeRequest({ minutes: 1441 }), makeParams('sleep-override'));
    expect(res.status).toBe(400);
  });

  it('accepts the 24-hour boundary exactly', async () => {
    const res = await POST(makeRequest({ minutes: 1440 }), makeParams('sleep-override'));
    expect(res.status).toBe(200);
  });
});

describe('POST /api/display/profile', () => {
  it('requires display auth (session OR display token, via the route wrapper)', async () => {
    vi.mocked(requireDisplayAuth).mockRejectedValueOnce(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 403 }),
    );

    const res = await POST(makeRequest({ profile: 'day' }), makeParams('profile'));
    expect(res.status).toBe(403);
  });

  it('switches to a valid profile', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      version: 1,
      screens: [],
      settings: { activeProfile: undefined } as never,
      profiles: [{ id: 'day', name: 'Day', screenIds: [] }],
    });
    vi.mocked(writeConfig).mockResolvedValue(undefined);

    const res = await POST(makeRequest({ profile: 'day' }), makeParams('profile'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, profile: 'day' });
    expect(writeConfig).toHaveBeenCalled();
  });

  it('rejects unknown profile ID', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      version: 1,
      screens: [],
      settings: { activeProfile: undefined } as never,
      profiles: [{ id: 'day', name: 'Day', screenIds: [] }],
    });

    const res = await POST(makeRequest({ profile: 'nonexistent' }), makeParams('profile'));
    expect(res.status).toBe(404);
  });

  it('clears profile with empty string', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      version: 1,
      screens: [],
      settings: { activeProfile: 'day' } as never,
      profiles: [],
    });
    vi.mocked(writeConfig).mockResolvedValue(undefined);

    const res = await POST(makeRequest({ profile: '' }), makeParams('profile'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, profile: '' });
  });

  it('rejects non-string profile', async () => {

    const res = await POST(makeRequest({ profile: 42 }), makeParams('profile'));
    expect(res.status).toBe(400);
  });

  it('writes per-display activeProfile when displayId is provided', async () => {
    const display: { id: string; name: string; screens: never[]; activeProfile?: string } = {
      id: 'kitchen',
      name: 'Kitchen',
      screens: [],
    };
    vi.mocked(readConfig).mockResolvedValue({
      version: 3,
      screens: [],
      settings: { activeProfile: undefined } as never,
      profiles: [{ id: 'day', name: 'Day', screenIds: [] }],
      displays: [display],
    });
    vi.mocked(writeConfig).mockResolvedValue(undefined);

    const res = await POST(
      makeRequest({ profile: 'day', displayId: 'kitchen' }),
      makeParams('profile'),
    );
    expect(res.status).toBe(200);
    // The mutator now produces an immutable update: the original `display`
    // reference is left untouched and a new object is written via
    // writeConfig. Inspecting the writeConfig payload is the right place
    // to verify the persisted state.
    expect(writeConfig).toHaveBeenCalled();
    const written = vi.mocked(writeConfig).mock.calls[0][0] as { displays: Array<{ id: string; activeProfile?: string }> };
    const writtenDisplay = written.displays.find((d) => d.id === 'kitchen');
    expect(writtenDisplay?.activeProfile).toBe('day');
  });

  it('returns 404 when targeting an unknown display', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      version: 3,
      screens: [],
      settings: { activeProfile: undefined } as never,
      profiles: [{ id: 'day', name: 'Day', screenIds: [] }],
      displays: [],
    });

    const res = await POST(
      makeRequest({ profile: 'day', displayId: 'kitchen' }),
      makeParams('profile'),
    );
    expect(res.status).toBe(404);
  });

  it('accepts an owned-profile ID when the target display owns its profile list', async () => {
    // The display owns its own profile list. `owned-day` exists only
    // inside `display.profiles`: the global pool is empty. The endpoint
    // should still accept it because owned-profiles mode resolves
    // activeProfile against the display's own list.
    const display: {
      id: string;
      name: string;
      screens: never[];
      profiles: Array<{ id: string; name: string; screenIds: string[] }>;
      activeProfile?: string;
    } = {
      id: 'kitchen',
      name: 'Kitchen',
      screens: [],
      profiles: [{ id: 'owned-day', name: 'Owned Day', screenIds: [] }],
    };
    vi.mocked(readConfig).mockResolvedValue({
      version: 3,
      screens: [],
      settings: { activeProfile: undefined } as never,
      profiles: [],
      displays: [display],
    });
    vi.mocked(writeConfig).mockResolvedValue(undefined);

    const res = await POST(
      makeRequest({ profile: 'owned-day', displayId: 'kitchen' }),
      makeParams('profile'),
    );
    expect(res.status).toBe(200);
    // Immutable update: assert against the writeConfig payload, not the
    // local `display` reference (which is left unchanged by design).
    const written = vi.mocked(writeConfig).mock.calls[0][0] as { displays: Array<{ id: string; activeProfile?: string }> };
    const writtenDisplay = written.displays.find((d) => d.id === 'kitchen');
    expect(writtenDisplay?.activeProfile).toBe('owned-day');
  });

  it('rejects a global-pool profile ID against an owned-profiles display', async () => {
    // The display owns its own profile list (`owned-day`). The global
    // pool contains `global-day`. A request to activate `global-day` on
    // the owned-profiles display must 404: this is the whole point of
    // the owned-vs-pool distinction and the only test that locks in
    // "owned-profiles mode ignores the global pool."
    vi.mocked(readConfig).mockResolvedValue({
      version: 3,
      screens: [],
      settings: { activeProfile: undefined } as never,
      profiles: [{ id: 'global-day', name: 'Global Day', screenIds: [] }],
      displays: [{
        id: 'kitchen',
        name: 'Kitchen',
        screens: [],
        profiles: [{ id: 'owned-day', name: 'Owned Day', screenIds: [] }],
      }],
    });

    const res = await POST(
      makeRequest({ profile: 'global-day', displayId: 'kitchen' }),
      makeParams('profile'),
    );
    expect(res.status).toBe(404);
  });
});

describe('POST /api/display/module-enabled', () => {
  type TestModule = { id: string; type: string; enabled?: boolean };
  type TestScreen = { id: string; modules: TestModule[] };
  type TestConfig = {
    version: number;
    screens: TestScreen[];
    settings: never;
    displays?: Array<{ id: string; name: string; screens: TestScreen[] }>;
  };

  const mod = (id: string, enabled?: boolean): TestModule =>
    enabled === undefined ? { id, type: 'clock' } : { id, type: 'clock', enabled };
  const screen = (id: string, modules: TestModule[]): TestScreen => ({ id, modules });
  const singleDisplay = (screens: TestScreen[]): TestConfig => ({ version: 3, screens, settings: {} as never });
  const multi = (
    displays: Array<{ id: string; screens: TestScreen[] }>,
    frozen: TestScreen[] = [],
  ): TestConfig => ({
    version: 3,
    screens: frozen,
    settings: {} as never,
    displays: displays.map((d) => ({ ...d, name: d.id })),
  });

  function seed(config: TestConfig) {
    vi.mocked(readConfig).mockResolvedValue(config as never);
    vi.mocked(writeConfig).mockResolvedValue(undefined);
  }

  /** What lands on disk: undefined keys drop out exactly as they do in the real write. */
  function written(): TestConfig {
    return JSON.parse(JSON.stringify(vi.mocked(writeConfig).mock.calls[0][0]));
  }

  function send(body: Record<string, unknown>, query = '') {
    const req = new NextRequest(`http://localhost/api/display/module-enabled${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return POST(req, makeParams('module-enabled'));
  }

  it('hides a module on a single-display install', async () => {
    seed(singleDisplay([screen('s1', [mod('clock-1'), mod('other')])]));

    const res = await send({ moduleId: 'clock-1', enabled: false });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, command: 'module-enabled', moduleId: 'clock-1', enabled: false });
    expect(written().screens[0].modules).toEqual([mod('clock-1', false), mod('other')]);
  });

  it('showing clears the flag rather than writing true, as the editor does', async () => {
    seed(singleDisplay([screen('s1', [mod('clock-1', false)])]));

    const res = await send({ moduleId: 'clock-1', enabled: true });

    expect(res.status).toBe(200);
    expect((await res.json()).enabled).toBe(true);
    expect(written().screens[0].modules[0]).toEqual({ id: 'clock-1', type: 'clock' });
  });

  it('toggles when enabled is left out, both ways', async () => {
    seed(singleDisplay([screen('s1', [mod('clock-1')])]));
    const hide = await send({ moduleId: 'clock-1' });
    expect((await hide.json()).enabled).toBe(false);
    expect(written().screens[0].modules[0].enabled).toBe(false);

    vi.mocked(writeConfig).mockClear();
    seed(singleDisplay([screen('s1', [mod('clock-1', false)])]));
    const show = await send({ moduleId: 'clock-1' });
    expect((await show.json()).enabled).toBe(true);
    expect(written().screens[0].modules[0].enabled).toBeUndefined();
  });

  it('edits the display screens once displays exist, never the frozen legacy snapshot', async () => {
    seed(multi(
      [{ id: 'main', screens: [screen('s1', [mod('clock-1')])] }],
      [screen('s1', [mod('clock-1')])],
    ));

    const res = await send({ moduleId: 'clock-1', enabled: false });

    expect(res.status).toBe(200);
    const saved = written();
    expect(saved.displays![0].screens[0].modules[0].enabled).toBe(false);
    expect(saved.screens[0].modules[0].enabled).toBeUndefined();
  });

  it('finds a module on any display when no display is named', async () => {
    seed(multi([
      { id: 'main', screens: [screen('s1', [mod('a')])] },
      { id: 'kitchen', screens: [screen('s2', [mod('b')])] },
    ]));

    const res = await send({ moduleId: 'b', enabled: false });

    expect(res.status).toBe(200);
    const saved = written();
    expect(saved.displays![0].screens[0].modules[0].enabled).toBeUndefined();
    expect(saved.displays![1].screens[0].modules[0].enabled).toBe(false);
  });

  it('a named display narrows the search, from the body or the query', async () => {
    const twoCopies = () => multi([
      { id: 'main', screens: [screen('s1', [mod('dup')])] },
      { id: 'kitchen', screens: [screen('s2', [mod('dup')])] },
    ]);

    seed(twoCopies());
    await send({ moduleId: 'dup', enabled: false, displayId: 'kitchen' });
    let saved = written();
    expect(saved.displays![0].screens[0].modules[0].enabled).toBeUndefined();
    expect(saved.displays![1].screens[0].modules[0].enabled).toBe(false);

    vi.mocked(writeConfig).mockClear();
    seed(twoCopies());
    await send({ moduleId: 'dup', enabled: false }, '?display=main');
    saved = written();
    expect(saved.displays![0].screens[0].modules[0].enabled).toBe(false);
    expect(saved.displays![1].screens[0].modules[0].enabled).toBeUndefined();
  });

  it('a toggle settles every copy of a repeated id on the first copy’s flipped state', async () => {
    seed(multi([
      { id: 'main', screens: [screen('s1', [mod('dup')])] },
      { id: 'kitchen', screens: [screen('s2', [mod('dup', false)])] },
    ]));

    const res = await send({ moduleId: 'dup' });

    expect((await res.json()).enabled).toBe(false);
    const saved = written();
    expect(saved.displays![0].screens[0].modules[0].enabled).toBe(false);
    expect(saved.displays![1].screens[0].modules[0].enabled).toBe(false);
  });

  it('asking for the state it is already in hands back the same config, so nothing is written', async () => {
    const config = singleDisplay([screen('s1', [mod('clock-1', false)])]);
    seed(config);

    const res = await send({ moduleId: 'clock-1', enabled: false });

    expect(res.status).toBe(200);
    expect((await res.json()).enabled).toBe(false);
    // The real updateConfigAtomic skips the disk write when the mutator
    // returns the config it was given; the mock forwards it to writeConfig.
    expect(vi.mocked(writeConfig).mock.calls[0][0]).toBe(config);
  });

  it('returns 404 for an unknown module or display, and changes nothing', async () => {
    const config = multi([{ id: 'main', screens: [screen('s1', [mod('clock-1')])] }]);

    seed(config);
    const noModule = await send({ moduleId: 'nope', enabled: false });
    expect(noModule.status).toBe(404);
    expect((await noModule.json()).error).toBe('Unknown module: nope');

    seed(config);
    const noDisplay = await send({ moduleId: 'clock-1', enabled: false, displayId: 'kitchen' });
    expect(noDisplay.status).toBe(404);
    expect((await noDisplay.json()).error).toBe('Unknown display: kitchen');

    // Both misses hand the config back untouched, which the real store skips writing.
    expect(writeConfig).toHaveBeenCalledTimes(2);
    for (const [arg] of vi.mocked(writeConfig).mock.calls) expect(arg).toBe(config);

    // A module that lives on another display is not found on the one named.
    seed(multi([
      { id: 'main', screens: [screen('s1', [mod('clock-1')])] },
      { id: 'kitchen', screens: [] },
    ]));
    expect((await send({ moduleId: 'clock-1', displayId: 'kitchen' })).status).toBe(404);
  });

  it('returns 404 when a display is named on a single-display install', async () => {
    seed(singleDisplay([screen('s1', [mod('clock-1')])]));
    const res = await send({ moduleId: 'clock-1', enabled: false, displayId: 'kitchen' });
    expect(res.status).toBe(404);
  });

  it('rejects a missing, blank, non-string or oversized moduleId', async () => {
    for (const moduleId of [undefined, '', '   ', 42, 'x'.repeat(129)]) {
      const res = await send({ moduleId, enabled: false });
      expect(res.status).toBe(400);
    }
    expect(readConfig).not.toHaveBeenCalled();
  });

  it('rejects an enabled value that is not a boolean instead of toggling', async () => {
    for (const enabled of ['false', 'true', 0, 1, null]) {
      const res = await send({ moduleId: 'clock-1', enabled });
      expect(res.status).toBe(400);
    }
    expect(readConfig).not.toHaveBeenCalled();
  });

  it('rejects the all broadcast target', async () => {
    const res = await send({ moduleId: 'clock-1', enabled: false }, '?display=all');
    expect(res.status).toBe(400);
    expect(readConfig).not.toHaveBeenCalled();
  });
});

describe('POST /api/display/alert', () => {
  it('enqueues alert with title and message', async () => {
    const res = await POST(
      makeRequest({ title: 'Warning', message: 'Storm coming', type: 'warning', duration: 5000 }),
      makeParams('alert'),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, command: 'alert' });
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'alert', {
      type: 'warning',
      title: 'Warning',
      message: 'Storm coming',
      duration: 5000,
    });
  });

  it('accepts alert with only title', async () => {
    const res = await POST(makeRequest({ title: 'Heads up' }), makeParams('alert'));
    expect(res.status).toBe(200);
  });

  it('accepts alert with only message', async () => {
    const res = await POST(makeRequest({ message: 'Something happened' }), makeParams('alert'));
    expect(res.status).toBe(200);
  });

  it('rejects a title or message that is not text, and queues nothing', async () => {
    for (const body of [
      { title: 'Dinner', message: { text: 'is ready' } },
      { title: { text: 'Dinner' } },
      { title: ['Dinner'], message: 'is ready' },
      { message: 42 },
    ]) {
      vi.mocked(enqueueCommand).mockClear();
      const res = await POST(makeRequest(body), makeParams('alert'));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(enqueueCommand).not.toHaveBeenCalled();
    }
  });

  it('rejects alert with neither title nor message', async () => {
    const res = await POST(makeRequest({ type: 'info' }), makeParams('alert'));
    expect(res.status).toBe(400);
  });

  it('defaults to type info when not specified', async () => {
    await POST(makeRequest({ title: 'Test' }), makeParams('alert'));
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'alert', expect.objectContaining({ type: 'info' }));
  });

  it('falls back to info for invalid alert type', async () => {
    await POST(makeRequest({ title: 'Bad', type: 'bogus' }), makeParams('alert'));
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'alert', expect.objectContaining({ type: 'info' }));
  });

  it('forwards icon and dismissible fields', async () => {
    await POST(
      makeRequest({ title: 'Alert', icon: '🔔', dismissible: false }),
      makeParams('alert'),
    );
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'alert', expect.objectContaining({
      icon: '🔔',
      dismissible: false,
    }));
  });

  it('targets a specific display via displayId in body', async () => {
    await POST(
      makeRequest({ title: 'Hi', displayId: 'kitchen' }),
      makeParams('alert'),
    );
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'alert', expect.any(Object));
  });
});

describe('an alert described in the address', () => {
  const alertUrl = (search: string) => `http://localhost/api/display/alert${search}`;

  it('queues an alert from a GET with its words in the address', async () => {
    const res = await GET(
      new NextRequest(alertUrl('?title=Front+door&type=warning&display=kitchen'), { method: 'GET' }),
      makeParams('alert'),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, command: 'alert' });
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'alert', expect.objectContaining({
      type: 'warning',
      title: 'Front door',
      message: '',
    }));
  });

  it('broadcasts a GET alert to every display', async () => {
    const res = await GET(
      new NextRequest(alertUrl('?title=Dinner&display=all'), { method: 'GET' }),
      makeParams('alert'),
    );
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('all', 'alert', expect.any(Object));
  });

  it('refuses a GET alert with no words, and queues nothing', async () => {
    const res = await GET(new NextRequest(alertUrl('?type=warning'), { method: 'GET' }), makeParams('alert'));
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it("refuses a GET alert made by another site's page", async () => {
    const res = await GET(
      new NextRequest(alertUrl('?title=Hello'), { method: 'GET', headers: { 'Sec-Fetch-Site': 'cross-site' } }),
      makeParams('alert'),
    );
    expect(res.status).toBe(403);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('titles a UniFi Protect POST with the name of its alarm', async () => {
    const res = await POST(
      makeRequest({ alarm: { name: 'Person in the driveway', triggers: [] }, timestamp: 1722526793954 }),
      makeParams('alert'),
    );
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'alert', expect.objectContaining({
      title: 'Person in the driveway',
    }));
  });

  it('shows the address alert when the POST body cannot be read', async () => {
    for (const body of ['not json', JSON.stringify({ thumbnail: 'x'.repeat(1024 * 1024 + 1) })]) {
      vi.mocked(enqueueCommand).mockClear();
      const res = await POST(
        new NextRequest(alertUrl('?title=Back+gate'), { method: 'POST', body }),
        makeParams('alert'),
      );
      expect(res.status).toBe(200);
      expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'alert', expect.objectContaining({ title: 'Back gate' }));
    }
  });

  it('still refuses an unreadable POST body when the address says nothing', async () => {
    const res = await POST(
      new NextRequest(alertUrl('?type=warning'), { method: 'POST', body: 'not json' }),
      makeParams('alert'),
    );
    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});

describe('POST /api/display/status', () => {
  it('accepts valid status body', async () => {
    const res = await POST(
      makeRequest({
        currentScreen: { index: 0, id: 's1', name: 'Main' },
        screenCount: 2,
        activeProfile: null,
        displayState: 'active',
        timestamp: Date.now(),
      }),
      makeParams('status'),
    );

    expect(res.status).toBe(200);
    expect(setDisplayStatus).toHaveBeenCalled();
  });

  it('rejects missing currentScreen', async () => {
    const res = await POST(
      makeRequest({ displayState: 'active', timestamp: 1 }),
      makeParams('status'),
    );
    expect(res.status).toBe(400);
  });

  // The remote seeds its slider, the timer card and the clear-alerts row from
  // these; a malformed value must be dropped (unknown), never stored as-is.
  it('stores brightness, timerSessionId, activeAlerts and profileScheduled when well-formed', async () => {
    const res = await POST(
      makeRequest({
        currentScreen: { index: 0, id: 's1', name: 'Main' },
        screenCount: 2,
        activeProfile: null,
        displayState: 'dimmed',
        timestamp: Date.now(),
        brightness: 40,
        timerSessionId: 'sess-1',
        activeAlerts: 2,
        profileScheduled: true,
      }),
      makeParams('status'),
    );
    expect(res.status).toBe(200);
    const stored = vi.mocked(setDisplayStatus).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(stored.brightness).toBe(40);
    expect(stored.timerSessionId).toBe('sess-1');
    expect(stored.activeAlerts).toBe(2);
    expect(stored.profileScheduled).toBe(true);
  });

  it('keeps a null timerSessionId (nothing showing) and clamps brightness', async () => {
    const res = await POST(
      makeRequest({
        currentScreen: { index: 0, id: 's1', name: 'Main' },
        screenCount: 2,
        activeProfile: null,
        displayState: 'active',
        timestamp: Date.now(),
        brightness: 140,
        timerSessionId: null,
        activeAlerts: 0,
      }),
      makeParams('status'),
    );
    expect(res.status).toBe(200);
    const stored = vi.mocked(setDisplayStatus).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(stored.brightness).toBe(100);
    expect(stored.timerSessionId).toBeNull();
    expect(stored.activeAlerts).toBe(0);
  });

  it('drops malformed brightness, timerSessionId, activeAlerts and profileScheduled instead of storing them', async () => {
    const res = await POST(
      makeRequest({
        currentScreen: { index: 0, id: 's1', name: 'Main' },
        screenCount: 2,
        activeProfile: null,
        displayState: 'active',
        timestamp: Date.now(),
        brightness: 'bright',
        timerSessionId: { id: 'x' },
        activeAlerts: -3,
        profileScheduled: 'yes',
      }),
      makeParams('status'),
    );
    expect(res.status).toBe(200);
    const stored = vi.mocked(setDisplayStatus).mock.calls[0][0] as unknown as Record<string, unknown>;
    expect('brightness' in stored).toBe(false);
    expect('timerSessionId' in stored).toBe(false);
    expect('activeAlerts' in stored).toBe(false);
    expect('profileScheduled' in stored).toBe(false);
  });

  it('rejects non-object currentScreen', async () => {
    const res = await POST(
      makeRequest({ currentScreen: true, displayState: 'active', timestamp: 1 }),
      makeParams('status'),
    );
    expect(res.status).toBe(400);
  });

  it('rejects currentScreen without id', async () => {
    const res = await POST(
      makeRequest({ currentScreen: { index: 0 }, displayState: 'active', timestamp: 1 }),
      makeParams('status'),
    );
    expect(res.status).toBe(400);
  });

  it('rejects missing displayState', async () => {
    const res = await POST(
      makeRequest({ currentScreen: { index: 0, id: 's1', name: 'X' }, timestamp: 1 }),
      makeParams('status'),
    );
    expect(res.status).toBe(400);
  });

  it('rejects missing timestamp', async () => {
    const res = await POST(
      makeRequest({
        currentScreen: { index: 0, id: 's1', name: 'X' },
        displayState: 'active',
      }),
      makeParams('status'),
    );
    expect(res.status).toBe(400);
  });

  it('keeps the fields it knows, at a sane length, and nothing else a caller adds', async () => {
    vi.mocked(readConfig).mockResolvedValue({ displays: [{ id: 'kitchen', name: 'Kitchen', screens: [] }] } as never);
    const res = await POST(new NextRequest('http://localhost/api/display/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayId: 'kitchen',
        currentScreen: { index: 2, id: 's1', name: 'x'.repeat(5000), extra: 'y'.repeat(5000) },
        screenCount: 3,
        activeProfile: 'p1',
        displayState: 'active',
        timestamp: 123,
        cacheStats: { entries: 1, maxEntries: 100, fresh: 1, stale: 0, inflight: 0, hits: 4, misses: 1, evictions: 0, junk: 'z',
          details: [{ url: '/api/chores', ageMs: 5, ttlMs: 10, stale: false, junk: 'z' }, 'not a row'] },
        junk: 'z'.repeat(5000),
      }),
    }), makeParams('status'));
    expect(res.status).toBe(200);
    const [status] = vi.mocked(setDisplayStatus).mock.calls[0];
    expect(status).toMatchObject({
      currentScreen: { index: 2, id: 's1', name: 'x'.repeat(200) },
      screenCount: 3,
      activeProfile: 'p1',
      displayState: 'active',
      timestamp: 123,
    });
    expect(status.cacheStats).toEqual({ entries: 1, maxEntries: 100, fresh: 1, stale: 0, inflight: 0, hits: 4, misses: 1, evictions: 0,
      details: [{ url: '/api/chores', ageMs: 5, ttlMs: 10, stale: false }] });
    expect(JSON.stringify(status)).not.toContain('junk');
    expect(status.currentScreen).not.toHaveProperty('extra');
  });

  it('drops hwStats from a heartbeat so a display token cannot overwrite the reporter\'s stats', async () => {
    // Hardware stats come only from the adoption-gated reporter through
    // /api/display/hw-stats, and setDisplayStatus keeps the stored hwStats
    // when the incoming status has none. A heartbeat that carried the field
    // would clobber them, so the handler strips it and answers 200.
    vi.mocked(readConfig).mockResolvedValue({
      displays: [{ id: 'kitchen', name: 'Kitchen', screens: [] }],
    } as never);
    const body = {
      displayId: 'kitchen',
      currentScreen: { index: 0, id: '', name: '' },
      screenCount: 0,
      activeProfile: null,
      displayState: 'active',
      timestamp: Date.now(),
      hwStats: {
        piModel: 'Pi 4', cpuModel: 'ARMv8', cpuCores: 4,
        cpuTempC: 42.0, load1: 0.1, load5: 0.1, load15: 0.1,
        throttled: null, memoryTotal: 1, memoryFree: 1, diskTotal: 1, diskFree: 1,
        reportedAt: new Date().toISOString(),
      },
    };
    const req = new NextRequest('http://localhost/api/display/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const res = await POST(req, makeParams('status'));
    expect(res.status).toBe(200);

    expect(setDisplayStatus).toHaveBeenCalled();
    const [statusArg] = vi.mocked(setDisplayStatus).mock.calls[0];
    expect((statusArg as { hwStats?: unknown }).hwStats).toBeUndefined();
  });

  it('takes the viewport from a top-level reportedViewport, the shape the not-yet-adopted page sends', async () => {
    // DisplayNotFound posts no browserStats; its reportedViewport is how a
    // new Pi's screen size reaches /api/displays and the adoption form.
    vi.mocked(readConfig).mockResolvedValue({
      displays: [{ id: 'kitchen', name: 'Kitchen', screens: [] }],
    } as never);
    const req = new NextRequest('http://localhost/api/display/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayId: 'hallway',
        clientId: 'client-1',
        currentScreen: { index: 0, id: '', name: '' },
        screenCount: 0,
        activeProfile: null,
        displayState: 'active',
        timestamp: Date.now(),
        reportedViewport: { width: 1080, height: 1920 },
      }),
    });
    const res = await POST(req, makeParams('status'));
    expect(res.status).toBe(200);

    const [statusArg, displayId] = vi.mocked(setDisplayStatus).mock.calls[0];
    expect(displayId).toBe('hallway');
    expect((statusArg as { reportedViewport?: unknown }).reportedViewport).toEqual({ width: 1080, height: 1920 });
    expect(recordViewportReport).toHaveBeenCalledWith('hallway', 'client-1', 1080, 1920, expect.anything());
  });
});

/* With a display registry every wall, /display included, drains only its own
 * queue. A command that named no display used to land in the default queue
 * nobody drains: the call answered ok and no wall reacted. */
describe('commands with no display named', () => {
  function seedDisplays(ids: string[]) {
    vi.mocked(readConfig).mockResolvedValue({
      screens: [],
      settings: {},
      // goto-screen checks the name against the display's own screens.
      displays: ids.map((id) => ({ id, name: id, screens: [{ id: `${id}-cal`, name: 'Calendar', backgroundImage: '', modules: [] }] })),
    } as never);
  }

  it('GET /wake goes to the main display once the hub has a registry', async () => {
    seedDisplays(['kitchen', 'main']);
    const res = await GET(makeRequest(), makeParams('wake'));
    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('main', 'wake');
  });

  it('goes to the first display when none is called main', async () => {
    seedDisplays(['kitchen', 'hallway']);
    await POST(makeRequest(), makeParams('next-screen'));
    expect(enqueueCommand).toHaveBeenCalledWith('kitchen', 'next-screen');
  });

  it('every command action resolves the same way', async () => {
    seedDisplays(['main', 'kitchen']);
    const calls: Array<[string, Record<string, unknown>]> = [
      ['brightness', { value: 40 }],
      ['goto-screen', { screen: 'Calendar' }],
      ['module-command', { module: 'news', action: 'next' }],
      ['sleep-override', { minutes: 60 }],
      ['alert', { title: 'Dinner', message: 'Come down' }],
    ];
    for (const [action, body] of calls) {
      const res = await POST(makeRequest(body), makeParams(action));
      expect(res.status).toBe(200);
    }
    const targets = vi.mocked(enqueueCommand).mock.calls.map(([target, type]) => [target, type]);
    expect(targets).toEqual([
      ['main', 'brightness'],
      ['main', 'goto-screen'],
      ['main', 'module-command'],
      ['main', 'sleep-override'],
      ['main', 'alert'],
    ]);
  });

  it('keeps a named display and the all broadcast as they are', async () => {
    seedDisplays(['main', 'kitchen']);
    await GET(new NextRequest('http://localhost/api/display/wake?display=kitchen'), makeParams('wake'));
    await GET(new NextRequest('http://localhost/api/display/wake?display=all'), makeParams('wake'));
    await POST(makeRequest({ title: 'x', displayId: 'kitchen' }), makeParams('alert'));
    expect(vi.mocked(enqueueCommand).mock.calls.map(([target]) => target)).toEqual(['kitchen', 'all', 'kitchen']);
  });

  it('keeps the default queue on a single-display install', async () => {
    await GET(makeRequest(), makeParams('wake'));
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'wake');
  });

  /* The same reasoning for reads: the default slot answered null while the
   * main display was heartbeating. */
  it('reads the main display status and shared values', async () => {
    seedDisplays(['main', 'kitchen']);
    await GET(makeRequest(), makeParams('status'));
    expect(getDisplayStatus).toHaveBeenCalledWith('main');
    await GET(makeRequest(), makeParams('shared-state'));
    expect(markSharedStateInterest).toHaveBeenCalledWith('main');
    expect(getSharedStateReport).toHaveBeenCalledWith('main');
    expect(getProviderHealthReport).toHaveBeenCalledWith('main');
  });

  it('reads the default slot on a single-display install', async () => {
    await GET(makeRequest(), makeParams('status'));
    expect(getDisplayStatus).toHaveBeenCalledWith(undefined);
  });

  /* A wall's own drain and heartbeat name the wall they come from. Pointing an
   * untargeted one at the main display would let a stray tab empty its queue
   * or overwrite its status. */
  it('leaves a drain and a heartbeat with no display as they are', async () => {
    seedDisplays(['main', 'kitchen']);
    await GET(makeRequest(), makeParams('commands'));
    expect(drainCommands).toHaveBeenCalledWith(undefined);
    await POST(makeRequest({
      currentScreen: { index: 0, id: 's1', name: 'Main' },
      screenCount: 1,
      activeProfile: null,
      displayState: 'active',
      timestamp: Date.now(),
    }), makeParams('status'));
    expect(vi.mocked(setDisplayStatus).mock.calls[0][1]).toBeUndefined();
  });
});

describe('POST /unknown', () => {
  it('returns 404', async () => {
    const res = await POST(makeRequest(), makeParams('unknown'));
    expect(res.status).toBe(404);
  });
});

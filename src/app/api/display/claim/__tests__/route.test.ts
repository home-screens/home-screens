import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';

const hub = vi.hoisted(() => ({
  passwordSet: true,
  /** The hub's displays, or null for a hub with only the one. */
  displays: null as string[] | null,
  allow: { allowlist: [] as string[], bypassAuth: false, restrictAccess: false },
}));

vi.mock('@/lib/auth', async () => {
  const walls = await vi.importActual<typeof import('@/lib/display-walls')>('@/lib/display-walls');
  return {
    isAuthEnabled: vi.fn(async () => hub.passwordSet),
    hasSignedInSession: vi.fn(async (request: Request) => (request.headers.get('cookie') ?? '').includes('hs-session=grown-up')),
    wallFromCookies: vi.fn(async (cookieHeader: string) =>
      cookieHeader.includes('hs-display=') ? walls.findWall(cookieHeader, hub.passwordSet) : null,
    ),
    getIpAllowlistConfig: vi.fn(async () => hub.allow),
    carriesDisplayKey: vi.fn(async () => false),
  };
});

vi.mock('@/lib/adopted-display-cache', () => ({
  getAdoptedDisplayIds: vi.fn(async () => hub.displays),
}));

// The real facts, behind a spy: one test hands the route facts that were
// read a moment before another wall took the last window place.
vi.mock('@/lib/wall-admission-facts', async () => {
  const actual = await vi.importActual<typeof import('@/lib/wall-admission-facts')>('@/lib/wall-admission-facts');
  return { ...actual, admissionFacts: vi.fn(actual.admissionFacts) };
});

import { POST } from '../route';
import { WINDOW_WALLS_PER_DISPLAY } from '@/lib/display-admission';
import { __resetForTests as resetDisplayCommands, getUnadoptedDisplays, getViewportReports } from '@/lib/display-commands';
import { __resetWallsForTests, createWall, readWalls, removeWall, type WallEntry } from '@/lib/display-walls';
import { admissionFacts } from '@/lib/wall-admission-facts';

/**
 * The one public door a wall page knocks on. Each exit of the handler has a
 * case here, in the order the handler takes them, because the order is what
 * keeps a stranger out: a browser that is let in at an early step never
 * reaches the checks below it.
 */

const origCwd = process.cwd();
let tmpCwd: string;
/** The limiter counts per address for as long as the module lives, so every test asks from its own. */
let addressCount = 0;
let address: string;

async function seedWallsFile(windowStartedAt: number | null, windowAdmissions: Record<string, number> = {}) {
  await fs.writeFile(
    path.join(tmpCwd, 'data', 'display-walls.json'),
    JSON.stringify({ version: 1, windowStartedAt, windowAdmissions, walls: [] }),
  );
  __resetWallsForTests();
}

/** The days after the update, when an existing display's wall is let in by itself. */
function openWindow(windowAdmissions: Record<string, number> = {}) {
  return seedWallsFile(Date.now() - 60_000, windowAdmissions);
}

beforeEach(async () => {
  tmpCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-claim-route-'));
  await fs.mkdir(path.join(tmpCwd, 'data'), { recursive: true });
  process.chdir(tmpCwd);
  hub.passwordSet = true;
  hub.displays = null;
  hub.allow = { allowlist: [], bypassAuth: false, restrictAccess: false };
  address = `192.168.7.${++addressCount}`;
  resetDisplayCommands();
  vi.mocked(admissionFacts).mockClear();
  // No changeover window unless a test opens one.
  await seedWallsFile(null);
});

afterEach(async () => {
  vi.useRealTimers();
  process.chdir(origCwd);
  await fs.rm(tmpCwd, { recursive: true, force: true });
});

interface Ask {
  body?: Record<string, unknown>;
  cookie?: string;
  /** False for a caller that is not a wall page: curl, or a bookmark. */
  wallPage?: boolean;
  from?: string;
  /** The screen plugged into the hub itself. */
  hubScreen?: boolean;
}

function ask({ body = {}, cookie, wallPage = true, from = address, hubScreen = false }: Ask = {}) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'Chromium on a Pi',
    'x-hs-client-ip': hubScreen ? '127.0.0.1' : from,
    'x-hs-forwarded': '0',
  };
  if (wallPage) headers['x-hs-wall'] = '1';
  if (cookie) headers.cookie = cookie;
  return POST(new NextRequest('http://localhost/api/display/claim', { method: 'POST', headers, body: JSON.stringify(body) }));
}

/** The `hs-display=...` pair a response set, ready to send back as a `Cookie` header. */
function cookieFrom(res: Response): string | undefined {
  return res.headers.get('set-cookie')?.split(';')[0];
}

async function statusOf(res: Response): Promise<string> {
  expect(res.status).toBe(200);
  return (await res.json()).status;
}

async function walls(): Promise<WallEntry[]> {
  return (await readWalls(true)).walls;
}

async function onlyWall(): Promise<WallEntry> {
  const all = await walls();
  expect(all).toHaveLength(1);
  return all[0];
}

/** A browser asks for the first time and is left waiting; its cookie is returned. */
async function startWaiting(body: Record<string, unknown> = {}): Promise<string> {
  const res = await ask({ body });
  expect(await statusOf(res)).toBe('waiting');
  const cookie = cookieFrom(res);
  expect(cookie).toMatch(/^hs-display=/);
  return cookie!;
}

describe('POST /api/display/claim', () => {
  it('refuses a display name that could not be one', async () => {
    const res = await ask({ body: { displayId: '../etc' } });
    expect(res.status).toBe(400);
    expect(await walls()).toHaveLength(0);
  });

  it('says in to everyone on a hub with no password, and makes no wall', async () => {
    hub.passwordSet = false;
    // Not even a wall page: with no password there is nothing to keep out.
    const res = await ask({ wallPage: false });
    expect(await statusOf(res)).toBe('in');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect((await readWalls(false)).walls).toHaveLength(0);
  });

  it('says in to a wall that is already let in, before any other check', async () => {
    const made = (await createWall({ status: 'in', admittedBy: 'let-in', displayId: null, address, userAgent: 'Chromium on a Pi', passwordSet: true }))!;
    const res = await ask({ cookie: `hs-display=${made.cookieValue}`, wallPage: false });
    expect(await statusOf(res)).toBe('in');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(vi.mocked(admissionFacts)).not.toHaveBeenCalled();
  });

  it('says in to a signed-in grown-up without making their browser a wall', async () => {
    const res = await ask({ cookie: 'hs-session=grown-up', wallPage: false });
    expect(await statusOf(res)).toBe('in');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await walls()).toHaveLength(0);
  });

  it('turns away a caller that is not a wall page, even from the hub itself', async () => {
    const res = await ask({ wallPage: false, hubScreen: true });
    expect(res.status).toBe(400);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await walls()).toHaveLength(0);
  });

  it('stops answering an address that asks too often, and only that address', async () => {
    const loop = '10.9.9.9';
    // The cheapest exit past the limiter: it writes nothing.
    for (let i = 0; i < 90; i++) {
      expect(await statusOf(await ask({ from: loop, body: { again: true } }))).toBe('no-cookie');
    }
    expect((await ask({ from: loop, body: { again: true } })).status).toBe(429);
    // Not even a waiting place is made for it now.
    expect((await ask({ from: loop })).status).toBe(429);
    expect(await walls()).toHaveLength(0);

    expect(await statusOf(await ask({ from: '10.9.9.10' }))).toBe('waiting');
  });

  it('does not count a wall that is already in against the limit', async () => {
    const made = (await createWall({ status: 'in', admittedBy: 'let-in', displayId: null, address, userAgent: 'Chromium on a Pi', passwordSet: true }))!;
    for (let i = 0; i < 95; i++) {
      expect(await statusOf(await ask({ cookie: `hs-display=${made.cookieValue}` }))).toBe('in');
    }
  });

  describe('a page that reloaded and is asking again', () => {
    it('is told it kept no cookie, and is given no other, even where it would be let in', async () => {
      const res = await ask({ body: { again: true }, hubScreen: true });
      expect(await statusOf(res)).toBe('no-cookie');
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await walls()).toHaveLength(0);
    });

    it('waits like any other when it holds a cookie the hub no longer knows', async () => {
      const res = await ask({ body: { again: true }, cookie: 'hs-display=gone.secret' });
      expect(await statusOf(res)).toBe('waiting');
      expect(cookieFrom(res)).toMatch(/^hs-display=/);
      expect(await onlyWall()).toMatchObject({ status: 'waiting' });
    });

    it('carries on as usual when it kept its cookie', async () => {
      const cookie = await startWaiting();
      const res = await ask({ body: { again: true }, cookie });
      expect(await statusOf(res)).toBe('waiting');
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await walls()).toHaveLength(1);
    });
  });

  describe('the size of the screen', () => {
    it('is kept, rounded, when it is a real size', async () => {
      await startWaiting({ width: 1079.6, height: 1920.2 });
      expect((await onlyWall()).viewport).toEqual({ width: 1080, height: 1920 });
    });

    it.each([
      ['a width of nothing', { width: 0, height: 1920 }],
      ['a height below nothing', { width: 1080, height: -1 }],
      ['a width too big to be a screen', { width: 20_000, height: 1920 }],
      ['a height too big to be a screen', { width: 1080, height: 20_000 }],
      ['words in place of numbers', { width: '1080', height: '1920' }],
      ['only one side', { width: 1080 }],
      ['nothing at all', {}],
    ])('is left out for %s', async (_name, body) => {
      await startWaiting(body);
      expect((await onlyWall()).viewport).toBeUndefined();
    });

    it('replaces the one a waiting wall gave before', async () => {
      const cookie = await startWaiting({ width: 800, height: 600 });
      await ask({ cookie, body: { width: 1080, height: 1920 } });
      expect((await onlyWall()).viewport).toEqual({ width: 1080, height: 1920 });
    });
  });

  describe('let in without asking', () => {
    it('lets the hub\'s own screen in and gives it a cookie', async () => {
      const res = await ask({ hubScreen: true, body: { width: 1080, height: 1920 } });
      expect(await statusOf(res)).toBe('in');
      expect(cookieFrom(res)).toMatch(/^hs-display=/);
      expect(await onlyWall()).toMatchObject({ status: 'in', admittedBy: 'hub-screen', hubScreen: true, displayId: null, viewport: { width: 1080, height: 1920 } });
    });

    it('lets a device on an allowed network in while that switch is on', async () => {
      hub.allow = { allowlist: ['192.168.7.0/24'], bypassAuth: true, restrictAccess: false };
      const res = await ask();
      expect(await statusOf(res)).toBe('in');
      expect(await onlyWall()).toMatchObject({ status: 'in', admittedBy: 'allowed-network' });
    });

    it('keeps the same device waiting once that switch is off', async () => {
      hub.allow = { allowlist: ['192.168.7.0/24'], bypassAuth: false, restrictAccess: true };
      expect(await statusOf(await ask())).toBe('waiting');
    });

    it('lets an existing display\'s wall in during the window and counts the place', async () => {
      hub.displays = ['main', 'kitchen'];
      await openWindow();
      const res = await ask({ body: { displayId: 'kitchen' } });
      expect(await statusOf(res)).toBe('in');
      expect(cookieFrom(res)).toMatch(/^hs-display=/);
      expect(await onlyWall()).toMatchObject({ status: 'in', admittedBy: 'window', displayId: 'kitchen' });
      expect((await readWalls(true)).windowAdmissions).toEqual({ kitchen: 1 });
    });

    it('does not let a display the hub does not know in through the window', async () => {
      hub.displays = ['main', 'kitchen'];
      await openWindow();
      expect(await statusOf(await ask({ body: { displayId: 'attic' } }))).toBe('waiting');
      expect((await readWalls(true)).windowAdmissions).toEqual({});
    });

    it('lets a wall that was waiting in on the cookie it already holds', async () => {
      const cookie = await startWaiting();
      hub.allow = { allowlist: ['192.168.7.0/24'], bypassAuth: true, restrictAccess: false };
      const res = await ask({ cookie });
      expect(await statusOf(res)).toBe('in');
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await onlyWall()).toMatchObject({ status: 'in', admittedBy: 'allowed-network' });
    });
  });

  describe('a wall a grown-up removed', () => {
    it('is not taken back by the window, and takes no place in it', async () => {
      hub.displays = ['main', 'kitchen'];
      await openWindow();
      const first = await ask({ body: { displayId: 'kitchen' } });
      expect(await statusOf(first)).toBe('in');
      const cookie = cookieFrom(first)!;
      expect(await removeWall((await onlyWall()).id)).toBe(true);

      const back = await ask({ cookie, body: { displayId: 'kitchen' } });
      expect(await statusOf(back)).toBe('waiting');
      const waitingCookie = cookieFrom(back);
      expect(waitingCookie).toMatch(/^hs-display=/);
      expect(waitingCookie).not.toBe(cookie);
      expect(await onlyWall()).toMatchObject({ status: 'waiting', displayId: 'kitchen' });
      expect((await readWalls(true)).windowAdmissions).toEqual({ kitchen: 1 });

      // Another browser for the same display still comes in by itself.
      expect(await statusOf(await ask({ from: '192.168.8.1', body: { displayId: 'kitchen' } }))).toBe('in');
    });

    it('still comes straight back as the hub\'s own screen', async () => {
      const first = await ask({ hubScreen: true });
      const cookie = cookieFrom(first)!;
      await removeWall((await onlyWall()).id);

      const back = await ask({ cookie, hubScreen: true });
      expect(await statusOf(back)).toBe('in');
      expect(await onlyWall()).toMatchObject({ status: 'in', admittedBy: 'hub-screen' });
    });
  });

  describe('when the window\'s places for a display are gone', () => {
    it('leaves a new wall waiting', async () => {
      hub.displays = ['main', 'kitchen'];
      await openWindow({ kitchen: WINDOW_WALLS_PER_DISPLAY });
      const res = await ask({ body: { displayId: 'kitchen' } });
      expect(await statusOf(res)).toBe('waiting');
      expect(await onlyWall()).toMatchObject({ status: 'waiting', displayId: 'kitchen' });
    });

    /** What a caller saw if it read the count just before another wall took the last place. */
    function readBeforeTheLastPlaceWent() {
      const real = vi.mocked(admissionFacts).getMockImplementation()!;
      vi.mocked(admissionFacts).mockImplementationOnce(async (request, displayId) => ({
        ...(await real(request, displayId)),
        windowAdmissions: WINDOW_WALLS_PER_DISPLAY - 1,
      }));
    }

    it('leaves a new wall waiting when the last place went while it was asking', async () => {
      hub.displays = ['main', 'kitchen'];
      await openWindow({ kitchen: WINDOW_WALLS_PER_DISPLAY });
      readBeforeTheLastPlaceWent();

      const res = await ask({ body: { displayId: 'kitchen' } });
      expect(await statusOf(res)).toBe('waiting');
      // One cookie, for the waiting place; none was handed out for a place that was not there.
      expect(cookieFrom(res)).toMatch(/^hs-display=/);
      expect(await onlyWall()).toMatchObject({ status: 'waiting', displayId: 'kitchen' });
      expect((await readWalls(true)).windowAdmissions).toEqual({ kitchen: WINDOW_WALLS_PER_DISPLAY });
    });

    it('leaves a wall that was already waiting where it is', async () => {
      hub.displays = ['main', 'kitchen'];
      await openWindow({ kitchen: WINDOW_WALLS_PER_DISPLAY });
      const cookie = await startWaiting({ displayId: 'kitchen' });
      readBeforeTheLastPlaceWent();

      const res = await ask({ cookie, body: { displayId: 'kitchen' } });
      expect(await statusOf(res)).toBe('waiting');
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await onlyWall()).toMatchObject({ status: 'waiting', displayId: 'kitchen' });
      expect((await readWalls(true)).windowAdmissions).toEqual({ kitchen: WINDOW_WALLS_PER_DISPLAY });
    });
  });

  describe('a waiting wall that asks under a different display', () => {
    it('waits for the new one, marked as new to the hub when it is', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'kitchen' });
      expect((await onlyWall()).askedAsNew).toBeUndefined();

      expect(await statusOf(await ask({ cookie, body: { displayId: 'attic' } }))).toBe('waiting');
      expect(await onlyWall()).toMatchObject({ status: 'waiting', displayId: 'attic', askedAsNew: true });
    });

    it('is not let in as a display a grown-up just added when it first asked under a made-up name', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'made-up' });
      expect(await onlyWall()).toMatchObject({ displayId: 'made-up', askedAsNew: true });

      // The second ask names a real display. "Added" lets in a wall that
      // asked as new for a display the hub now knows, so two things keep
      // this browser out: the question starts over first, and "added" only
      // counts for the name the wall is waiting under. Reading "added"
      // first without that second check lets it walk in.
      const res = await ask({ cookie, body: { displayId: 'kitchen' } });
      expect(await statusOf(res)).toBe('waiting');
      const entry = await onlyWall();
      expect(entry).toMatchObject({ status: 'waiting', displayId: 'kitchen' });
      expect(entry.askedAsNew).toBeUndefined();

      // And it stays out however often it asks from here.
      expect(await statusOf(await ask({ cookie, body: { displayId: 'kitchen' } }))).toBe('waiting');
      expect((await onlyWall()).status).toBe('waiting');
    });

    it('is not let in for the name it gave up when a grown-up adds that display', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'made-up' });
      await ask({ cookie, body: { displayId: 'kitchen' } });

      hub.displays = ['main', 'kitchen', 'made-up'];
      expect(await statusOf(await ask({ cookie, body: { displayId: 'kitchen' } }))).toBe('waiting');
      // Asking under the old name again is a new question about a display the hub now knows.
      expect(await statusOf(await ask({ cookie, body: { displayId: 'made-up' } }))).toBe('waiting');
      const entry = await onlyWall();
      expect(entry).toMatchObject({ status: 'waiting', displayId: 'made-up' });
      expect(entry.askedAsNew).toBeUndefined();
    });

    it('starts over when it stops naming a display at all', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'made-up' });
      // No name means the main display, which the hub has.
      expect(await statusOf(await ask({ cookie }))).toBe('waiting');
      const entry = await onlyWall();
      expect(entry.displayId).toBeNull();
      expect(entry.askedAsNew).toBeUndefined();
    });
  });

  describe('a wall that asked under a display the hub did not know', () => {
    it('is let in on its own cookie once a grown-up adds that display', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'attic' });
      expect(await statusOf(await ask({ cookie, body: { displayId: 'attic' } }))).toBe('waiting');

      hub.displays = ['main', 'kitchen', 'attic'];
      const res = await ask({ cookie, body: { displayId: 'attic' } });
      expect(await statusOf(res)).toBe('in');
      expect(res.headers.get('set-cookie')).toBeNull();
      const entry = await onlyWall();
      expect(entry).toMatchObject({ status: 'in', admittedBy: 'added', displayId: 'attic' });
      expect(entry.askedAsNew).toBeUndefined();
    });

    it('does not bring in another browser that asked for the same display afterwards', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'attic' });
      hub.displays = ['main', 'kitchen', 'attic'];
      expect(await statusOf(await ask({ cookie, body: { displayId: 'attic' } }))).toBe('in');

      // It first asks once the display exists, so nobody added it for this one.
      const late = await ask({ from: '192.168.8.2', body: { displayId: 'attic' } });
      expect(await statusOf(late)).toBe('waiting');
      expect(await statusOf(await ask({ from: '192.168.8.2', cookie: cookieFrom(late), body: { displayId: 'attic' } }))).toBe('waiting');
    });

    it('lets neither in when two browsers wait under the name that was added, now or later', async () => {
      hub.displays = ['main', 'kitchen'];
      const first = await startWaiting({ displayId: 'attic' });
      const second = cookieFrom(await ask({ from: '192.168.8.2', body: { displayId: 'attic' } }));

      hub.displays = ['main', 'kitchen', 'attic'];
      for (let i = 0; i < 2; i++) {
        expect(await statusOf(await ask({ cookie: first, body: { displayId: 'attic' } }))).toBe('waiting');
        expect(await statusOf(await ask({ from: '192.168.8.2', cookie: second, body: { displayId: 'attic' } }))).toBe('waiting');
      }
      const { walls } = await readWalls(true);
      expect(walls.map((w) => [w.status, w.askedAsNew])).toEqual([['waiting', undefined], ['waiting', undefined]]);
    });

    it('is let in past a browser that left the name behind, which cannot use the same click later', async () => {
      hub.displays = ['main', 'kitchen'];
      const gone = await startWaiting({ displayId: 'attic' });
      const real = cookieFrom(await ask({ from: '192.168.8.2', body: { displayId: 'attic' } }));
      // Half a minute and more goes by in which only the second one asks.
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
      expect(await statusOf(await ask({ from: '192.168.8.2', cookie: real, body: { displayId: 'attic' } }))).toBe('waiting');

      hub.displays = ['main', 'kitchen', 'attic'];
      expect(await statusOf(await ask({ from: '192.168.8.2', cookie: real, body: { displayId: 'attic' } }))).toBe('in');
      expect(await statusOf(await ask({ cookie: gone, body: { displayId: 'attic' } }))).toBe('waiting');
    });

    it('is not let in when a wall for a display the hub always had keeps asking', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'kitchen' });
      expect(await statusOf(await ask({ cookie, body: { displayId: 'kitchen' } }))).toBe('waiting');
      expect((await onlyWall()).status).toBe('waiting');
    });
  });

  describe('waiting', () => {
    it('gives a new browser a cookie that opens nothing yet', async () => {
      const res = await ask();
      expect(await statusOf(res)).toBe('waiting');
      const cookie = cookieFrom(res)!;
      expect(res.headers.get('set-cookie')).toContain('HttpOnly');
      const entry = await onlyWall();
      expect(entry).toMatchObject({ status: 'waiting', displayId: null, address, userAgent: 'Chromium on a Pi' });
      expect(entry.admittedBy).toBeUndefined();
      expect(cookie.startsWith(`hs-display=${entry.id}.`)).toBe(true);
    });

    it('finds the same wall by its cookie on the next ask and makes no second one', async () => {
      const cookie = await startWaiting();
      const res = await ask({ cookie, from: '192.168.8.3' });
      expect(await statusOf(res)).toBe('waiting');
      expect(res.headers.get('set-cookie')).toBeNull();
      // Where it was last seen follows it.
      expect(await onlyWall()).toMatchObject({ status: 'waiting', address: '192.168.8.3' });
    });

    it('puts a display the hub does not know on the list of displays waiting to be added, with its screen size', async () => {
      hub.displays = ['main', 'kitchen'];
      await startWaiting({ displayId: 'attic', width: 1080, height: 1920 });
      const entry = await onlyWall();
      expect(entry).toMatchObject({ status: 'waiting', displayId: 'attic', askedAsNew: true });

      expect(getUnadoptedDisplays(['main', 'kitchen'])).toEqual(['attic']);
      expect(getViewportReports('attic')).toEqual([expect.objectContaining({ width: 1080, height: 1920, clientAddress: address })]);
    });

    it('lists the display without a size when the page sent none', async () => {
      hub.displays = ['main', 'kitchen'];
      await startWaiting({ displayId: 'attic' });
      expect(getUnadoptedDisplays(['main', 'kitchen'])).toEqual(['attic']);
      expect(getViewportReports('attic')).toEqual([]);
    });

    it('keeps one size per waiting wall when it asks again', async () => {
      hub.displays = ['main', 'kitchen'];
      const cookie = await startWaiting({ displayId: 'attic', width: 800, height: 600 });
      await ask({ cookie, body: { displayId: 'attic', width: 1080, height: 1920 } });
      expect(getViewportReports('attic')).toEqual([expect.objectContaining({ width: 1080, height: 1920 })]);
    });

    it('reports nothing for a display the hub already has', async () => {
      hub.displays = ['main', 'kitchen'];
      await startWaiting({ displayId: 'kitchen', width: 1080, height: 1920 });
      expect(getUnadoptedDisplays(['main'])).toEqual([]);
      expect(getViewportReports('kitchen')).toEqual([]);
    });

    it('reports nothing for a caller that is turned away before waiting', async () => {
      hub.displays = ['main', 'kitchen'];
      await ask({ wallPage: false, body: { displayId: 'attic', width: 1080, height: 1920 } });
      await ask({ body: { again: true, displayId: 'attic', width: 1080, height: 1920 } });
      expect(getUnadoptedDisplays(['main', 'kitchen'])).toEqual([]);
      expect(getViewportReports('attic')).toEqual([]);
    });
  });
});

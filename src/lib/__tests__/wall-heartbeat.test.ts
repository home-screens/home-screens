import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';

const KEY = 'the-display-key';

const hub = vi.hoisted(() => ({
  passwordSet: true,
  displays: null as string[] | null,
  allow: { allowlist: [] as string[], bypassAuth: false, restrictAccess: false },
}));

vi.mock('../auth', async () => {
  const walls = await vi.importActual<typeof import('../display-walls')>('../display-walls');
  return {
    isAuthEnabled: vi.fn(async () => hub.passwordSet),
    wallFromCookies: vi.fn(async (cookieHeader: string) =>
      cookieHeader.includes('hs-display=') ? walls.findWall(cookieHeader, hub.passwordSet) : null,
    ),
    getIpAllowlistConfig: vi.fn(async () => hub.allow),
    carriesDisplayKey: vi.fn(async (request: Request) => hub.passwordSet && request.headers.get('authorization') === 'Bearer the-display-key'),
  };
});

vi.mock('../adopted-display-cache', () => ({
  getAdoptedDisplayIds: vi.fn(async () => hub.displays),
}));

import { wallCookieForHeartbeat } from '../wall-heartbeat';
import {
  MAX_OPEN_DOOR_PER_BROWSER,
  WALL_COOKIE_REFRESH_MS,
  __resetWallsForTests,
  createWall,
  readWalls,
  removeWall,
  type WallEntry,
} from '../display-walls';

/**
 * What the heartbeat does about the wall cookie. It hands one out in two
 * cases only (no password; a page still holding the key while the window is
 * open) and renews one that is getting old. Everything else must come back
 * null, because the heartbeat answers anyone who polls.
 */

const origCwd = process.cwd();
let tmpCwd: string;

async function seedWallsFile(windowStartedAt: number | null) {
  await fs.writeFile(
    path.join(tmpCwd, 'data', 'display-walls.json'),
    JSON.stringify({ version: 1, windowStartedAt, windowAdmissions: {}, walls: [] }),
  );
  __resetWallsForTests();
}

beforeEach(async () => {
  tmpCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-wall-heartbeat-'));
  await fs.mkdir(path.join(tmpCwd, 'data'), { recursive: true });
  process.chdir(tmpCwd);
  hub.passwordSet = true;
  hub.displays = null;
  hub.allow = { allowlist: [], bypassAuth: false, restrictAccess: false };
  // The changeover window is open unless a test closes it.
  await seedWallsFile(Date.now() - 60_000);
});

afterEach(async () => {
  vi.useRealTimers();
  process.chdir(origCwd);
  await fs.rm(tmpCwd, { recursive: true, force: true });
});

interface Beat {
  cookie?: string;
  holdsKey?: boolean;
  /** False for curl or Home Assistant polling with the key. */
  wallPage?: boolean;
  from?: string;
  hubScreen?: boolean;
  userAgent?: string;
}

function beat({ cookie, holdsKey = false, wallPage = true, from = '192.168.7.20', hubScreen = false, userAgent = 'Chromium on a Pi' }: Beat = {}) {
  const headers: Record<string, string> = {
    'user-agent': userAgent,
    'x-hs-client-ip': hubScreen ? '127.0.0.1' : from,
    'x-hs-forwarded': '0',
  };
  if (wallPage) headers['x-hs-wall'] = '1';
  if (cookie) headers.cookie = cookie;
  if (holdsKey) headers.authorization = `Bearer ${KEY}`;
  return new NextRequest('http://localhost/api/display/commands', { headers });
}

async function walls(): Promise<WallEntry[]> {
  return (await readWalls(hub.passwordSet)).walls;
}

async function onlyWall(): Promise<WallEntry> {
  const all = await walls();
  expect(all).toHaveLength(1);
  return all[0];
}

async function makeWall(status: 'in' | 'waiting', displayId: string | null = null) {
  const made = (await createWall({
    status,
    ...(status === 'in' ? { admittedBy: 'let-in' as const } : {}),
    displayId,
    address: '192.168.7.20',
    userAgent: 'Chromium on a Pi',
    passwordSet: true,
  }))!;
  return { id: made.entry.id, cookie: `hs-display=${made.cookieValue}` };
}

describe('wallCookieForHeartbeat', () => {
  describe('a wall that is let in', () => {
    it('is noted as seen and sent no cookie while its own is still young', async () => {
      const { cookie } = await makeWall('in', 'kitchen');
      expect(await wallCookieForHeartbeat(beat({ cookie, from: '192.168.7.99' }), 'hall')).toBeNull();
      // The display it shows and where it was seen follow it.
      expect(await onlyWall()).toMatchObject({ status: 'in', displayId: 'hall', address: '192.168.7.99' });
    });

    it('needs no wall page header: its cookie is what proves it', async () => {
      const { cookie } = await makeWall('in');
      expect(await wallCookieForHeartbeat(beat({ cookie, wallPage: false }), undefined)).toBeNull();
      expect(await walls()).toHaveLength(1);
    });

    it('is sent the same cookie again once it is a month old', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const { cookie } = await makeWall('in');
      const issued = (await onlyWall()).cookieIssuedAt;

      vi.setSystemTime(Date.now() + WALL_COOKIE_REFRESH_MS - 60_000);
      expect(await wallCookieForHeartbeat(beat({ cookie }), undefined)).toBeNull();

      vi.setSystemTime(Date.now() + 120_000);
      const set = await wallCookieForHeartbeat(beat({ cookie }), undefined);
      expect(set?.split(';')[0]).toBe(cookie);
      expect(set).toContain('Max-Age=');
      expect((await onlyWall()).cookieIssuedAt).toBeGreaterThan(issued);

      // Renewed, so the next beat sends nothing.
      expect(await wallCookieForHeartbeat(beat({ cookie }), undefined)).toBeNull();
    });
  });

  it('never makes a wall of something that is not a wall page, even with the key', async () => {
    expect(await wallCookieForHeartbeat(beat({ holdsKey: true, wallPage: false }), undefined)).toBeNull();
    expect(await walls()).toHaveLength(0);

    hub.passwordSet = false;
    await seedWallsFile(null);
    expect(await wallCookieForHeartbeat(beat({ wallPage: false }), undefined)).toBeNull();
    expect(await walls()).toHaveLength(0);
  });

  describe('on a hub with no password', () => {
    beforeEach(async () => {
      hub.passwordSet = false;
      await seedWallsFile(null);
    });

    it('quietly gives a running page a cookie', async () => {
      const set = await wallCookieForHeartbeat(beat(), 'kitchen');
      expect(set).toMatch(/^hs-display=/);
      const entry = await onlyWall();
      expect(entry).toMatchObject({ status: 'in', admittedBy: 'no-password', displayId: 'kitchen', address: '192.168.7.20' });
      expect(set!.startsWith(`hs-display=${entry.id}.`)).toBe(true);
      // No password, so no changeover window starts.
      expect((await readWalls(false)).windowStartedAt).toBeNull();
    });

    it('stops making entries for a browser that never keeps its cookie', async () => {
      for (let i = 0; i < MAX_OPEN_DOOR_PER_BROWSER; i++) {
        expect(await wallCookieForHeartbeat(beat(), undefined)).toMatch(/^hs-display=/);
      }
      expect(await wallCookieForHeartbeat(beat(), undefined)).toBeNull();
      expect(await walls()).toHaveLength(MAX_OPEN_DOOR_PER_BROWSER);
    });
  });

  describe('on a hub with a password', () => {
    it('does not take back a wall a grown-up removed, even when its page still holds the key', async () => {
      const { id, cookie } = await makeWall('in', 'kitchen');
      expect(await removeWall(id)).toBe(true);
      expect(await wallCookieForHeartbeat(beat({ cookie, holdsKey: true }), 'kitchen')).toBeNull();
      expect(await walls()).toHaveLength(0);
    });

    it('moves a page that still holds the key over while the window is open', async () => {
      const set = await wallCookieForHeartbeat(beat({ holdsKey: true }), 'kitchen');
      expect(set).toMatch(/^hs-display=/);
      expect(await onlyWall()).toMatchObject({ status: 'in', admittedBy: 'old-key', displayId: 'kitchen' });
      // The key, not the window's count of places, is what let it in.
      expect((await readWalls(true)).windowAdmissions).toEqual({});
    });

    it('gives a page holding the key nothing once the window has closed', async () => {
      await seedWallsFile(null);
      expect(await wallCookieForHeartbeat(beat({ holdsKey: true }), 'kitchen')).toBeNull();
      expect(await walls()).toHaveLength(0);
    });

    it('gives nothing to a page without the key, whatever else would let it in through the front door', async () => {
      hub.displays = ['main', 'kitchen'];
      hub.allow = { allowlist: ['192.168.7.0/24'], bypassAuth: true, restrictAccess: false };
      // The hub's own screen, an allowed network and an existing display in
      // the window all ask to be let in; the heartbeat is not where that happens.
      expect(await wallCookieForHeartbeat(beat({ hubScreen: true }), 'kitchen')).toBeNull();
      expect(await wallCookieForHeartbeat(beat(), 'kitchen')).toBeNull();
      expect(await walls()).toHaveLength(0);
      expect((await readWalls(true)).windowAdmissions).toEqual({});
    });

    it('gives a stranger nothing', async () => {
      expect(await wallCookieForHeartbeat(beat(), undefined)).toBeNull();
      expect(await walls()).toHaveLength(0);
    });
  });

  describe('a waiting wall', () => {
    it('is let in on the cookie it holds when it turns out to hold the key', async () => {
      const { cookie, id } = await makeWall('waiting', 'made-up');
      // Nothing new to set: the cookie it already has now opens the wall.
      expect(await wallCookieForHeartbeat(beat({ cookie, holdsKey: true }), 'kitchen')).toBeNull();
      const entry = await onlyWall();
      expect(entry).toMatchObject({ id, status: 'in', admittedBy: 'old-key', displayId: 'kitchen' });
      expect(entry.askedAsNew).toBeUndefined();
    });

    it('stays waiting without the key', async () => {
      hub.displays = ['main', 'kitchen'];
      hub.allow = { allowlist: ['192.168.7.0/24'], bypassAuth: true, restrictAccess: false };
      const { cookie } = await makeWall('waiting', 'kitchen');
      expect(await wallCookieForHeartbeat(beat({ cookie }), 'kitchen')).toBeNull();
      expect(await wallCookieForHeartbeat(beat({ cookie, hubScreen: true }), 'kitchen')).toBeNull();
      expect(await onlyWall()).toMatchObject({ status: 'waiting', displayId: 'kitchen' });
    });

    it('stays waiting with the key once the window has closed', async () => {
      await seedWallsFile(null);
      const { cookie } = await makeWall('waiting');
      expect(await wallCookieForHeartbeat(beat({ cookie, holdsKey: true }), undefined)).toBeNull();
      expect(await onlyWall()).toMatchObject({ status: 'waiting' });
    });

    it('stays waiting when it is not a wall page, key or no key', async () => {
      const { cookie } = await makeWall('waiting');
      expect(await wallCookieForHeartbeat(beat({ cookie, holdsKey: true, wallPage: false }), undefined)).toBeNull();
      expect(await onlyWall()).toMatchObject({ status: 'waiting' });
    });
  });
});

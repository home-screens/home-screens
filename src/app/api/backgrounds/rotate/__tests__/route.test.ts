import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { PhotoSource, Screen, ScreenConfiguration } from '@/types/config';

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

// `public/backgrounds` is a symlink to the real repo in the test sandbox, so the
// save path must never reach the real filesystem. Mock fs entirely.
// createWriteStream backs writeLibraryFile's streaming save; it must hand back
// a real Writable or stream.pipeline rejects.
const fsMock = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  readdir: vi.fn(),
  stat: vi.fn(),
  unlink: vi.fn(),
  rm: vi.fn(),
  rename: vi.fn(),
  access: vi.fn(),
}));
const createWriteStreamMock = vi.hoisted(() => vi.fn());
vi.mock('fs', () => ({ promises: fsMock, createWriteStream: createWriteStreamMock }));

// The rotation cache is a json-store: back it with an in-memory object, since
// `updateAtomic`'s merge is what the route depends on.
const cacheState = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/lib/json-store', () => ({
  createJsonStore: () => ({
    read: async () => cacheState.value,
    write: async (next: Record<string, unknown>) => { cacheState.value = next; },
    updateAtomic: async (mutator: (c: Record<string, unknown>) => Record<string, unknown>) => {
      cacheState.value = await mutator(cacheState.value);
      return cacheState.value;
    },
  }),
}));

vi.mock('@/lib/config', () => ({ readConfig: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/thumbnails', () => ({ removeThumbnails: vi.fn() }));
// `after` needs a request scope; here the housekeeping just runs at once.
const afterWork: Promise<unknown>[] = [];
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (work: () => unknown) => { afterWork.push(Promise.resolve(work())); },
}));
/** The housekeeping the route hands to `after`, finished. */
const settled = () => Promise.all(afterWork.splice(0));
vi.mock('@/lib/rotation-revision', () => ({ bumpRotationRevision: vi.fn() }));
// The screens the config still has: a cache entry for any other id is dropped.
const liveScreens = vi.hoisted(() => ({ ids: ['s1', 's2'], pictures: {} as Record<string, string> }));
vi.mock('@/lib/display-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/display-filter')>()),
  findScreenById: vi.fn(),
  getAllScreens: vi.fn(() => liveScreens.ids.map((id) => ({ id, backgroundImage: liveScreens.pictures[id] ?? '' }))),
}));
// Which picture a source hands out is each adapter's business (tested with
// the adapters); this route only saves it, caches it and prunes.
vi.mock('@/lib/photo-sources', () => ({ pickOneFromSource: vi.fn() }));
// Which keys are saved decides which sources take a turn.
const secrets = vi.hoisted(() => ({ status: {} as Record<string, boolean> }));
vi.mock('@/lib/secrets', () => ({ getSecretStatus: vi.fn(async () => secrets.status) }));
const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({ logger: () => ({ debug: vi.fn(), info: vi.fn(), log: vi.fn(), warn, error: vi.fn() }) }));

import { Writable } from 'stream';
import { findScreenById } from '@/lib/display-filter';
import { pickOneFromSource } from '@/lib/photo-sources';
import { removeThumbnails } from '@/lib/thumbnails';
import { bumpRotationRevision } from '@/lib/rotation-revision';
import { readConfig } from '@/lib/config';
import { rotationCacheKey } from '@/lib/photo-source';
import { GET, FAILURE_BACKOFF_MS, FORCE_SPACING_MS } from '@/app/api/backgrounds/rotate/route';

const mockFindScreen = vi.mocked(findScreenById);
const mockPick = vi.mocked(pickOneFromSource);

const IMMICH: PhotoSource = { kind: 'immich', albumIds: ['abc-123'] };
const UNSPLASH: PhotoSource = { kind: 'unsplash', query: 'lakes' };
const NASA: PhotoSource = { kind: 'nasa' };
const WALLS: PhotoSource = { kind: 'wall', group: 'color', ids: ['ocean', 'dusk'] };
const KEYS = { immich_url: true, immich_api_key: true, unsplash_access_key: true };

function rotateReq(query = '?screenId=s1') {
  return new NextRequest(`http://localhost/api/backgrounds/rotate${query}`);
}

function screen(overrides: Partial<Screen> = {}): Screen {
  return { id: 's1', name: 'Home', modules: [], backgroundImage: '', ...overrides } as Screen;
}

function rotating(sources: PhotoSource[] = [IMMICH], intervalMinutes = 60): Partial<Screen> {
  return { backgroundRotation: { intervalMinutes, sources } };
}

/** Put entries in the rotation cache the route will read. */
function seedCache(entries: Record<string, unknown>): void {
  cacheState.value = entries;
}

function entry(file: string, sources: PhotoSource[] = [IMMICH], fetchedAt = Date.now(), intervalMinutes = 60, extra: Record<string, unknown> = {}) {
  return { path: `/api/backgrounds/serve?file=${encodeURIComponent(file)}`, sourceKey: rotationCacheKey({ sources, intervalMinutes }), fetchedAt, intervalMinutes, ...extra };
}

function imageResponse(type = 'image/jpeg') {
  return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': type } });
}

function dirent(name: string, isFile = true) {
  return { name, isFile: () => isFile };
}

/** What the library root holds: names for a plain readdir, dirents for withFileTypes. */
function libraryHolds(entries: Array<{ name: string; isFile?: boolean }>) {
  fsMock.readdir.mockImplementation(async (_dir: unknown, opts?: { withFileTypes?: boolean }) => (
    opts?.withFileTypes
      ? entries.map((e) => dirent(e.name, e.isFile ?? true))
      : entries.map((e) => e.name)
  ));
}

const picked = (id: string) => ({ kind: 'download' as const, id, open: async () => imageResponse() });

beforeEach(() => {
  vi.clearAllMocks();
  cacheState.value = {};
  liveScreens.ids = ['s1', 's2'];
  liveScreens.pictures = {};
  secrets.status = { ...KEYS };
  fsMock.readFile.mockRejectedValue(new Error('ENOENT'));
  fsMock.writeFile.mockResolvedValue(undefined);
  fsMock.mkdir.mockResolvedValue(undefined);
  libraryHolds([]);
  fsMock.stat.mockResolvedValue({ mtimeMs: 0 });
  fsMock.unlink.mockResolvedValue(undefined);
  fsMock.rm.mockResolvedValue(undefined);
  fsMock.rename.mockResolvedValue(undefined);
  // Every cached library file is still there unless a test says otherwise.
  fsMock.access.mockResolvedValue(undefined);
  createWriteStreamMock.mockImplementation(
    () => new Writable({ write(_chunk, _encoding, callback) { callback(); } }),
  );
  vi.mocked(readConfig).mockResolvedValue({} as ScreenConfiguration);
});

describe('GET /api/backgrounds/rotate: validation and fallbacks', () => {
  it('returns 400 when screenId is missing', async () => {
    const res = await GET(rotateReq(''));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'screenId required' });
  });

  it('returns { path: null } when the screen is not found', async () => {
    mockFindScreen.mockReturnValue(null);
    expect(await (await GET(rotateReq())).json()).toEqual({ path: null });
  });

  it('returns the own picture when the rotation has no sources', async () => {
    mockFindScreen.mockReturnValue(screen({ backgroundImage: '/bg.jpg', ...rotating([]) }));
    expect(await (await GET(rotateReq())).json()).toEqual({ path: '/bg.jpg' });
    expect(mockPick).not.toHaveBeenCalled();
  });

  it('returns the own picture when no source names any pictures or reads as one', async () => {
    mockFindScreen.mockReturnValue(screen({
      backgroundImage: '/bg.jpg',
      backgroundRotation: { intervalMinutes: 60, sources: [{ kind: 'wall', group: 'color', ids: [] }, { kind: 'dropbox' } as unknown as PhotoSource] },
    }));
    expect(await (await GET(rotateReq())).json()).toEqual({ path: '/bg.jpg' });
    expect(mockPick).not.toHaveBeenCalled();
  });

  it('gives no turn to a source whose key is not saved', async () => {
    secrets.status = { unsplash_access_key: true };
    mockFindScreen.mockReturnValue(screen({ backgroundImage: '/bg.jpg', ...rotating([IMMICH, UNSPLASH]) }));
    mockPick.mockResolvedValue(null);

    await GET(rotateReq());

    expect(mockPick).toHaveBeenCalledTimes(1);
    expect(mockPick.mock.calls[0][0]).toEqual(UNSPLASH);
  });
});

describe('GET /api/backgrounds/rotate: picking from the sources', () => {
  it('answers a wall with its own path, with nothing downloaded or saved', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([WALLS])));
    mockPick.mockResolvedValue({ kind: 'static', path: '/starter-backgrounds/ocean.svg' });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/starter-backgrounds/ocean.svg', fresh: true });
    expect(createWriteStreamMock).not.toHaveBeenCalled();
    expect(cacheState.value.s1).toMatchObject({ path: '/starter-backgrounds/ocean.svg', sourceKey: rotationCacheKey({ sources: [WALLS], intervalMinutes: 60 }) });
  });

  it('serves a library pick where it is, with no copy', async () => {
    const folder: PhotoSource = { kind: 'library', folder: 'trips' };
    mockFindScreen.mockReturnValue(screen(rotating([folder])));
    mockPick.mockResolvedValue({ kind: 'library', path: 'trips/a b.jpg' });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: `/api/backgrounds/serve?file=${encodeURIComponent('trips/a b.jpg')}`, fresh: true });
    expect(createWriteStreamMock).not.toHaveBeenCalled();
  });

  it('saves a download as rotation-<kind>-<id>, with the extension from its Content-Type', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    const open = vi.fn(async () => imageResponse('image/png'));
    mockPick.mockResolvedValue({ kind: 'download', id: 'asset-1', open });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-asset-1.png', fresh: true });
    expect(open).toHaveBeenCalledTimes(1);
    // Streamed to a temporary name, then renamed into place once complete.
    expect(String(fsMock.rename.mock.calls[0][1])).toMatch(/[\\/]rotation-immich-asset-1\.png$/);
  });

  it('passes a source\'s credit on to the wall and keeps it for the next ask', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([NASA])));
    const credit = { name: 'Irises, Vincent van Gogh, 1889', source: 'J. Paul Getty Museum' };
    mockPick.mockResolvedValue({ kind: 'download', id: 'art-1', open: async () => imageResponse(), credit });

    expect(await (await GET(rotateReq())).json()).toEqual({ path: '/api/backgrounds/serve?file=rotation-nasa-art-1.jpg', fresh: true, credit });

    const again = await (await GET(rotateReq())).json();
    expect(again).toMatchObject({ fresh: false, credit });
  });

  it('saves a download the server did not name as the picture its bytes say it is', async () => {
    // A newer iCloud album and some archives answer every file this way.
    mockFindScreen.mockReturnValue(screen(rotating([{ kind: 'icloud', albumUrl: 'https://photos.icloud.com/shared/album/0f0a3hdUxHZ0-C8uQ7Dq1JxLw' }])));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48]);
    mockPick.mockResolvedValue({
      kind: 'download', id: 'asset-1',
      open: async () => new Response(png, { headers: { 'content-type': 'application/octet-stream' } }),
    });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-icloud-asset-1.png', fresh: true });
    expect(String(fsMock.rename.mock.calls[0][1])).toMatch(/[\\/]rotation-icloud-asset-1\.png$/);
  });

  it('declines a download that is neither named as a picture nor one by its bytes', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockResolvedValue({ kind: 'download', id: 'asset-1', open: async () => imageResponse('application/octet-stream') });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: null, fresh: false, declined: [{ kind: 'immich', reason: 'empty' }] });
    expect(createWriteStreamMock).not.toHaveBeenCalled();
  });

  it('turns odd characters in an id into underscores in the file name', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([{ kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B0aGcD12' }])));
    mockPick.mockResolvedValue({ kind: 'download', id: 'a/b c', open: async () => imageResponse() });

    expect((await (await GET(rotateReq())).json()).path).toBe('/api/backgrounds/serve?file=rotation-icloud-a_b_c.jpg');
  });

  it('reuses a rotation file already saved for the same picture, without downloading', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    libraryHolds([{ name: 'rotation-immich-asset-1.webp' }]);
    const open = vi.fn(async () => imageResponse());
    mockPick.mockResolvedValue({ kind: 'download', id: 'asset-1', open });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-asset-1.webp', fresh: true });
    expect(open).not.toHaveBeenCalled();
    expect(createWriteStreamMock).not.toHaveBeenCalled();
  });

  it('tries every ready source, in some order, until one answers', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([IMMICH, UNSPLASH, NASA])));
    mockPick.mockImplementation(async (source) => (source.kind === 'nasa' ? picked('apod') : null));

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-nasa-apod.jpg', fresh: true });
    // Asked until one answered, never after.
    const tried = mockPick.mock.calls.map(([source]) => source.kind);
    expect(tried.at(-1)).toBe('nasa');
    expect(new Set(tried).size).toBe(tried.length);
  });

  it('moves on when a source throws, and keeps going when a download is not a picture', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([IMMICH, UNSPLASH])));
    mockPick.mockImplementation(async (source) => {
      if (source.kind === 'immich') throw new Error('Immich is away');
      return { kind: 'download', id: 'u1', open: async () => imageResponse('text/html') };
    });

    const json = await (await GET(rotateReq())).json();

    // Each pass is named with its reason, so a forced refresh can say which source let it down.
    expect(json).toEqual({ path: null, fresh: false, declined: expect.arrayContaining([
      { kind: 'immich', reason: 'failed' },
      { kind: 'unsplash', reason: 'empty' },
    ]) });
    expect(json.declined).toHaveLength(2);
    expect(mockPick).toHaveBeenCalledTimes(2);
  });

  it('asks the source for a picture shaped like the display that owns the screen, avoiding the one showing', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      settings: { displayWidth: 1080, displayHeight: 1920 },
      displays: [{ id: 'den', screens: [{ id: 's1' }], displayWidth: 3840, displayHeight: 2160 }],
    } as unknown as ScreenConfiguration);
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH], 0) });
    mockPick.mockResolvedValue(null);

    await GET(rotateReq());

    expect(mockPick).toHaveBeenCalledWith(IMMICH, { w: 3840, h: 2160 }, 'rotation-immich-old.jpg');
  });

  it('turns the size the way the wall does when a display says how it is turned', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      settings: { displayWidth: 1080, displayHeight: 1920 },
      displays: [{ id: 'den', screens: [{ id: 's1' }], displayWidth: 1920, displayHeight: 1080, displayTransform: '90' }],
    } as unknown as ScreenConfiguration);
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockResolvedValue(null);

    await GET(rotateReq());

    expect(mockPick).toHaveBeenCalledWith(IMMICH, { w: 1080, h: 1920 }, undefined);
  });

  it('keeps a size typed for a display when only the shared settings say how a screen is turned', async () => {
    vi.mocked(readConfig).mockResolvedValue({
      settings: { displayWidth: 1080, displayHeight: 1920, displayTransform: '90' },
      displays: [{ id: 'den', screens: [{ id: 's1' }], displayWidth: 1920, displayHeight: 1080 }],
    } as unknown as ScreenConfiguration);
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockResolvedValue(null);

    await GET(rotateReq());

    expect(mockPick).toHaveBeenCalledWith(IMMICH, { w: 1920, h: 1080 }, undefined);
  });

  it('falls back to the shared canvas, portrait by default', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockResolvedValue(null);

    await GET(rotateReq());

    expect(mockPick).toHaveBeenCalledWith(IMMICH, { w: 1080, h: 1920 }, undefined);
  });
});

describe('GET /api/backgrounds/rotate: when every source fails', () => {
  it('keeps the cached picture, says so once, and rests the sources', async () => {
    mockFindScreen.mockReturnValue(screen({ backgroundImage: '/bg.jpg', ...rotating([IMMICH, UNSPLASH]) }));
    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH, UNSPLASH], 0) });
    mockPick.mockRejectedValue(new Error('away'));

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-old.jpg', fresh: false, declined: expect.any(Array) });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('immich: away');
    expect(cacheState.value.s1).toMatchObject({ path: '/api/backgrounds/serve?file=rotation-immich-old.jpg', failedAt: expect.any(Number) });
  });

  it('answers the own picture when nothing was cached, and records the rest', async () => {
    mockFindScreen.mockReturnValue(screen({ backgroundImage: '/bg.jpg', ...rotating() }));
    mockPick.mockResolvedValue(null);

    expect(await (await GET(rotateReq())).json()).toEqual({ path: '/bg.jpg', fresh: false, declined: expect.any(Array) });
    expect(cacheState.value.s1).toMatchObject({ path: '', failedAt: expect.any(Number) });
  });

  it('asks no source again inside the back-off, and asks again after it', async () => {
    mockFindScreen.mockReturnValue(screen({ backgroundImage: '/bg.jpg', ...rotating() }));
    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH], 0, 60, { failedAt: Date.now() - FAILURE_BACKOFF_MS + 10_000 }) });

    expect(await (await GET(rotateReq())).json()).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-old.jpg', fresh: false });
    expect(mockPick).not.toHaveBeenCalled();

    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH], 0, 60, { failedAt: Date.now() - FAILURE_BACKOFF_MS - 1 }) });
    mockPick.mockResolvedValue(picked('fresh'));
    expect((await (await GET(rotateReq())).json()).path).toBe('/api/backgrounds/serve?file=rotation-immich-fresh.jpg');
  });
});

describe('GET /api/backgrounds/rotate: the cache', () => {
  it('serves a fresh entry for the same sources and interval without asking any source', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ s1: entry('rotation-immich-now.jpg') });

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-now.jpg', fresh: false });
    expect(mockPick).not.toHaveBeenCalled();
  });

  it('picks again once the interval has passed', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([IMMICH], 30)));
    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH], Date.now() - 31 * 60_000, 30) });
    mockPick.mockResolvedValue(picked('new'));

    expect((await (await GET(rotateReq())).json()).path).toBe('/api/backgrounds/serve?file=rotation-immich-new.jpg');
  });

  it('picks again at once when a source changes, even mid-interval', async () => {
    const otherAlbum: PhotoSource = { kind: 'immich', albumIds: ['def-456'] };
    mockFindScreen.mockReturnValue(screen(rotating([otherAlbum])));
    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH]) });
    mockPick.mockResolvedValue(picked('new'));

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-new.jpg', fresh: true });
    expect(cacheState.value.s1).toMatchObject({ sourceKey: rotationCacheKey({ sources: [otherAlbum], intervalMinutes: 60 }) });
  });

  it('keys the cache on the sources as a set, so their order does not refetch', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([UNSPLASH, IMMICH])));
    seedCache({ s1: entry('rotation-immich-now.jpg', [IMMICH, UNSPLASH]) });

    expect(await (await GET(rotateReq())).json()).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-now.jpg', fresh: false });
  });

  it('picks again at once when the interval changes', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([IMMICH], 15)));
    seedCache({ s1: entry('rotation-immich-old.jpg', [IMMICH], Date.now(), 60) });
    mockPick.mockResolvedValue(null);

    await GET(rotateReq());

    expect(mockPick).toHaveBeenCalledTimes(1);
  });

  it('does not answer a cached library picture whose file is gone', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ s1: entry('rotation-immich-gone.jpg') });
    fsMock.access.mockRejectedValue(new Error('ENOENT'));
    mockPick.mockResolvedValue(picked('new'));

    const json = await (await GET(rotateReq())).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-new.jpg', fresh: true });
    expect(mockPick).toHaveBeenCalledWith(IMMICH, expect.anything(), undefined);
  });

  it('keeps an entry another screen committed while this pick was in flight', async () => {
    // The route reads the whole cache, then waits on the network; a rotation
    // that finished for another screen in between must survive the write.
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockImplementation(async () => {
      cacheState.value = { ...cacheState.value, s2: entry('rotation-unsplash-other.jpg', [UNSPLASH]) };
      return picked('mine');
    });

    await GET(rotateReq());

    expect(Object.keys(cacheState.value).sort()).toEqual(['s1', 's2']);
  });
});

/**
 * A download can outlast the wall's next poll, and two walls showing one
 * screen (or a wall and the editor's canvas) ask within seconds of each
 * other. The later ask waits for the running pick instead of starting
 * another call on the source and another write of the same file.
 */
describe('GET /api/backgrounds/rotate: asks that overlap', () => {
  /** A download that stays open until the test lets it finish. */
  function slowPick(id: string) {
    let finish!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        finish = () => { controller.enqueue(new Uint8Array([0xff, 0xd8, 0xff])); controller.close(); };
      },
    });
    const opened = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    return { pick: { kind: 'download' as const, id, open: opened }, opened, finish: () => finish() };
  }

  it('lets a second ask for the same screen join the running download', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    const slow = slowPick('slow');
    mockPick.mockResolvedValue(slow.pick);

    const first = GET(rotateReq());
    // The first ask is inside its download before the second arrives.
    await vi.waitFor(() => expect(slow.opened).toHaveBeenCalled());
    const second = GET(rotateReq());
    await new Promise((resolve) => setTimeout(resolve, 5));
    slow.finish();

    const [a, b] = await Promise.all([first.then((r) => r.json()), second.then((r) => r.json())]);
    expect(a).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-slow.jpg', fresh: true });
    expect(b).toEqual(a);
    // One ask of the source and one download served both.
    expect(mockPick).toHaveBeenCalledTimes(1);
    expect(slow.opened).toHaveBeenCalledTimes(1);
    expect(createWriteStreamMock).toHaveBeenCalledTimes(1);
    expect(bumpRotationRevision).toHaveBeenCalledTimes(1);
  });

  it('keeps each screen its own pick', async () => {
    mockFindScreen.mockImplementation((_config, id) => screen({ id, ...rotating() }));
    const one = slowPick('one');
    const two = slowPick('two');
    mockPick.mockResolvedValueOnce(one.pick).mockResolvedValueOnce(two.pick);

    const first = GET(rotateReq('?screenId=s1'));
    const second = GET(rotateReq('?screenId=s2'));
    await vi.waitFor(() => expect(two.opened).toHaveBeenCalled());
    one.finish();
    two.finish();

    const [a, b] = await Promise.all([first.then((r) => r.json()), second.then((r) => r.json())]);
    expect([a.path, b.path].sort()).toEqual([
      '/api/backgrounds/serve?file=rotation-immich-one.jpg',
      '/api/backgrounds/serve?file=rotation-immich-two.jpg',
    ]);
    expect(mockPick).toHaveBeenCalledTimes(2);
  });

  it('starts a new pick once the running one has answered', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockResolvedValueOnce(picked('a')).mockResolvedValueOnce(picked('b'));

    await GET(rotateReq());
    const json = await (await GET(rotateReq('?screenId=s1&force=true'))).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-b.jpg', fresh: true });
    expect(mockPick).toHaveBeenCalledTimes(2);
  });

  it('starts a new pick after one that threw', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    mockPick.mockResolvedValue(picked('a'));
    fsMock.mkdir.mockRejectedValueOnce(new Error('disk full'));

    await GET(rotateReq());
    fsMock.mkdir.mockResolvedValue(undefined);
    const json = await (await GET(rotateReq('?screenId=s1&force=true'))).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-a.jpg', fresh: true });
  });
});

describe('GET /api/backgrounds/rotate?force=true', () => {
  it('picks again mid-interval and records when', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ s1: entry('rotation-immich-now.jpg') });
    mockPick.mockResolvedValue(picked('forced'));

    const json = await (await GET(rotateReq('?screenId=s1&force=true'))).json();

    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-forced.jpg', fresh: true });
    expect(cacheState.value.s1).toMatchObject({ forcedAt: expect.any(Number) });
  });

  it('answers the cache when the last forced refresh was moments ago', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ s1: entry('rotation-immich-now.jpg', [IMMICH], 0, 60, { forcedAt: Date.now() - FORCE_SPACING_MS + 1_000 }) });

    const json = await (await GET(rotateReq('?screenId=s1&force=true'))).json();

    // `spaced` tells the editor to say "wait a moment", not "nothing new",
    // and `retryAfterMs` tells the phone how long that moment is.
    expect(json).toEqual({ path: '/api/backgrounds/serve?file=rotation-immich-now.jpg', fresh: false, spaced: true, retryAfterMs: expect.any(Number) });
    expect(json.retryAfterMs).toBeGreaterThan(0);
    expect(json.retryAfterMs).toBeLessThanOrEqual(1_000);
    expect(mockPick).not.toHaveBeenCalled();
  });
});

describe('GET /api/backgrounds/rotate: a painting the household hid', () => {
  const ART: PhotoSource = { kind: 'art' };
  const painting = (id: string) => ({
    name: 'Solitary Tree, Caspar David Friedrich, 1822', source: 'Alte Nationalgalerie',
    art: { id, file: 'Tree.jpg', title: 'Solitary Tree', label: 'brief', place: { style: 'printed', x: 0, y: 0, w: 1, tone: 'dark', unit: 1 } },
  });
  const hiding = (ids: string[]) => vi.mocked(readConfig).mockResolvedValue({ settings: { artHidden: ids } } as ScreenConfiguration);

  it('replaces it on a forced ask moments after the last one', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([ART])));
    seedCache({ s1: entry('rotation-art-Q1.jpg', [ART], Date.now(), 60, { forcedAt: Date.now() - 1_000, credit: painting('Q1') }) });
    hiding(['Q1']);
    mockPick.mockResolvedValue(picked('Q2'));

    const json = await (await GET(rotateReq('?screenId=s1&force=true'))).json();

    expect(json).toMatchObject({ path: '/api/backgrounds/serve?file=rotation-art-Q2.jpg', fresh: true });
    expect(mockPick).toHaveBeenCalledTimes(1);
  });

  it('replaces it on a wall\'s ordinary ask inside the interval', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([ART])));
    seedCache({ s1: entry('rotation-art-Q1.jpg', [ART], Date.now(), 60, { credit: painting('Q1') }) });
    hiding(['Q1']);
    mockPick.mockResolvedValue(picked('Q2'));

    expect(await (await GET(rotateReq())).json()).toMatchObject({ path: '/api/backgrounds/serve?file=rotation-art-Q2.jpg', fresh: true });
  });

  it('keeps a painting nobody hid inside the spacing', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([ART])));
    seedCache({ s1: entry('rotation-art-Q1.jpg', [ART], Date.now(), 60, { forcedAt: Date.now() - 1_000, credit: painting('Q1') }) });
    hiding(['Q9']);

    expect(await (await GET(rotateReq('?screenId=s1&force=true'))).json()).toMatchObject({ path: '/api/backgrounds/serve?file=rotation-art-Q1.jpg', fresh: false, spaced: true });
    expect(mockPick).not.toHaveBeenCalled();
  });
});

describe('GET /api/backgrounds/rotate: the same picture again', () => {
  it('says so instead of calling it new, and starts the interval over', async () => {
    mockFindScreen.mockReturnValue(screen(rotating([{ kind: 'wall', group: 'color', ids: ['ocean'] }])));
    seedCache({ s1: { ...entry('x', [{ kind: 'wall', group: 'color', ids: ['ocean'] }], 0), path: '/starter-backgrounds/ocean.svg' } });
    mockPick.mockResolvedValue({ kind: 'static', path: '/starter-backgrounds/ocean.svg' });

    const json = await (await GET(rotateReq('?screenId=s1&force=true'))).json();

    expect(json).toEqual({ path: '/starter-backgrounds/ocean.svg', fresh: false, same: true });
    expect(cacheState.value.s1).toMatchObject({ path: '/starter-backgrounds/ocean.svg', forcedAt: expect.any(Number) });
    expect((cacheState.value.s1 as { fetchedAt: number }).fetchedAt).toBeGreaterThan(0);
    // Nothing changed on any wall, so none is told to ask again.
    expect(vi.mocked(bumpRotationRevision)).not.toHaveBeenCalled();
  });

  it('gives the other sources their turn before settling for the picture already up', async () => {
    const sources: PhotoSource[] = [{ kind: 'wall', group: 'color', ids: ['ocean'] }, { kind: 'wall', group: 'pattern', ids: ['pattern-dots'] }];
    mockFindScreen.mockReturnValue(screen(rotating(sources)));
    seedCache({ s1: { ...entry('x', sources, 0), path: '/starter-backgrounds/ocean.svg' } });
    mockPick.mockImplementation(async (source) => ({
      kind: 'static',
      path: source.kind === 'wall' && source.group === 'color' ? '/starter-backgrounds/ocean.svg' : '/starter-backgrounds/pattern-dots.svg',
    }));

    // Whichever source the shuffle asks first, the answer is the other picture.
    for (let i = 0; i < 6; i += 1) {
      seedCache({ s1: { ...entry('x', sources, 0), path: '/starter-backgrounds/ocean.svg' } });
      const json = await (await GET(rotateReq())).json();
      expect(json).toEqual({ path: '/starter-backgrounds/pattern-dots.svg', fresh: true });
    }
  });
});

describe('GET /api/backgrounds/rotate: screens that are gone', () => {
  it('drops their cache entries on the next write, so their files can be pruned', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({
      s2: entry('rotation-unsplash-kept.jpg', [UNSPLASH], 0),
      'screen-deleted': entry('rotation-unsplash-orphan.jpg', [UNSPLASH], 0),
    });
    mockPick.mockResolvedValue(picked('now'));

    await GET(rotateReq());

    expect(Object.keys(cacheState.value).sort()).toEqual(['s1', 's2']);
  });

  it('drops them when every source failed too', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ 'screen-deleted': entry('rotation-unsplash-orphan.jpg', [UNSPLASH], 0) });
    mockPick.mockRejectedValue(new Error('away'));

    await GET(rotateReq());

    expect(Object.keys(cacheState.value)).toEqual(['s1']);
  });
});

describe('GET /api/backgrounds/rotate: rotation file pruning', () => {
  it('deletes old unreferenced rotation files but never user files or referenced ones', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    // Another screen's cache entry still references one rotation file.
    seedCache({ s2: entry('rotation-unsplash-kept.jpg', [UNSPLASH], 0) });
    mockPick.mockResolvedValue(picked('now'));

    const stale = Array.from({ length: 10 }, (_, i) => `rotation-icloud-stale${i}.jpg`);
    libraryHolds([
      ...stale.map((name) => ({ name })),
      { name: 'icloud-userimport.jpg' },        // a household import, no rotation- prefix
      { name: 'rotation-unsplash-kept.jpg' },   // referenced by s2's cache entry
      { name: 'icloud-imports', isFile: false }, // a folder, not a file
    ]);
    // mtimeMs grows with the stale index, so stale0 and stale1 are the oldest.
    fsMock.stat.mockImplementation(async (p: unknown) => ({
      mtimeMs: Number(String(p).match(/stale(\d+)/)?.[1] ?? 99),
    }));

    await GET(rotateReq());
    await settled();

    const unlinked = fsMock.unlink.mock.calls.map(([p]) => String(p).split(/[\\/]/).pop()).sort();
    // 10 unreferenced candidates (the new file is referenced by s1 now), newest 8 kept.
    expect(unlinked).toEqual(['rotation-icloud-stale0.jpg', 'rotation-icloud-stale1.jpg']);
    // Their wall-sized copies go with them.
    expect(vi.mocked(removeThumbnails).mock.calls.map(([name]) => name).sort()).toEqual(unlinked);
  });

  it('never deletes a rotation file a screen names as its own picture', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    liveScreens.pictures = { s2: '/api/backgrounds/serve?file=rotation-unsplash-own.jpg' };
    mockPick.mockResolvedValue(picked('now'));
    const stale = Array.from({ length: 9 }, (_, i) => `rotation-icloud-stale${i + 1}.jpg`);
    libraryHolds([{ name: 'rotation-unsplash-own.jpg' }, ...stale.map((name) => ({ name }))]);
    // The screen's own picture is the oldest file there is.
    fsMock.stat.mockImplementation(async (p: unknown) => ({ mtimeMs: Number(String(p).match(/stale(\d+)/)?.[1] ?? 0) }));

    await GET(rotateReq());
    await settled();

    const unlinked = fsMock.unlink.mock.calls.map(([p]) => String(p).split(/[\\/]/).pop());
    expect(unlinked).toEqual(['rotation-icloud-stale1.jpg']);
  });

  it('does not prune on a request that served from cache', async () => {
    mockFindScreen.mockReturnValue(screen(rotating()));
    seedCache({ s1: entry('rotation-immich-old.jpg') });

    await GET(rotateReq());

    expect(fsMock.readdir).not.toHaveBeenCalled();
    expect(fsMock.unlink).not.toHaveBeenCalled();
  });
});

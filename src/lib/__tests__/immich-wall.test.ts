import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/auth', () => ({ hasEditorSession: vi.fn() }));
vi.mock('@/lib/config-cache', () => ({ readConfigCached: vi.fn() }));
vi.mock('@/lib/immich', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/immich')>();
  return { ...actual, immichFetch: vi.fn() };
});

import { hasEditorSession } from '@/lib/auth';
import { readConfigCached } from '@/lib/config-cache';
import { immichFetch } from '@/lib/immich';
import { mayListImmichSource, mayServeImmichPicture, rememberImmichPictures } from '@/lib/immich-wall';

const ALBUM = 'aaaaaaaa-0000-0000-0000-000000000001';
const OTHER_ALBUM = 'aaaaaaaa-0000-0000-0000-000000000002';
const GRANDMA = 'bbbbbbbb-0000-0000-0000-000000000001';
const PICKED = 'cccccccc-0000-0000-0000-000000000001';
const request = new Request('http://hub.local/api/immich/serve');

/** A fresh picture id each time, so nothing an earlier test was allowed is remembered. */
let n = 0;
const picture = () => `dddddddd-0000-0000-0000-${String(++n).padStart(12, '0')}`;

/** A config whose sources sit where real ones do: a module, a rotation, the screensaver. */
function saved(...sources: object[]) {
  const [first, second, ...rest] = sources;
  vi.mocked(readConfigCached).mockResolvedValue({
    screens: [{ modules: [{ config: { photoSource: first } }], backgroundRotation: { sources: second ? [second] : [] } }],
    settings: { screensaver: { sources: rest } },
  } as never);
}

/** Immich's answers about one picture: what it is, and which albums hold it. */
function immichSays(detail: object | null, albums: string[] = []) {
  vi.mocked(immichFetch).mockImplementation(async (path: string) => {
    if (path.startsWith('/api/albums?assetId=')) return Response.json(albums.map((id) => ({ id })));
    return detail ? Response.json(detail) : new Response('', { status: 404 });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(hasEditorSession).mockResolvedValue(false);
});

describe('mayListImmichSource', () => {
  it('lets a wall list a source that is on a screen, however its ids are ordered or spelled', async () => {
    saved({ kind: 'immich', albumIds: [ALBUM, OTHER_ALBUM], favoritesOnly: true }, { kind: 'immich', personId: GRANDMA });
    expect(await mayListImmichSource(request, { kind: 'immich', albumIds: [OTHER_ALBUM, ALBUM], favoritesOnly: true })).toBe(true);
    expect(await mayListImmichSource(request, { kind: 'immich', personIds: [GRANDMA] })).toBe(true);
  });

  it('refuses a wall any other source, the whole library included', async () => {
    saved({ kind: 'immich', albumIds: [ALBUM] });
    expect(await mayListImmichSource(request, { kind: 'immich' })).toBe(false);
    expect(await mayListImmichSource(request, { kind: 'immich', albumIds: [OTHER_ALBUM] })).toBe(false);
    expect(await mayListImmichSource(request, { kind: 'immich', albumIds: [ALBUM], personIds: [GRANDMA] })).toBe(false);
  });

  it('holds someone signed in to nothing', async () => {
    saved();
    vi.mocked(hasEditorSession).mockResolvedValue(true);
    expect(await mayListImmichSource(request, { kind: 'immich', albumIds: [OTHER_ALBUM] })).toBe(true);
  });
});

describe('mayServeImmichPicture', () => {
  it('serves a picture a list handed out without asking Immich', async () => {
    saved({ kind: 'immich', albumIds: [ALBUM] });
    const id = picture();
    rememberImmichPictures([id]);
    expect(await mayServeImmichPicture(request, id)).toBe(true);
    expect(immichFetch).not.toHaveBeenCalled();
  });

  it('serves a hand-picked picture, and any picture when a source plays the whole library', async () => {
    saved({ kind: 'immich', assetIds: [PICKED] });
    expect(await mayServeImmichPicture(request, PICKED)).toBe(true);
    saved({ kind: 'immich', albumIds: [ALBUM] }, { kind: 'immich', excludePersonIds: [GRANDMA] });
    expect(await mayServeImmichPicture(request, picture())).toBe(true);
    expect(immichFetch).not.toHaveBeenCalled();
  });

  it('after a restart, serves a picture that belongs to a saved source and remembers it', async () => {
    saved({ kind: 'immich', albumIds: [ALBUM], favoritesOnly: true });
    immichSays({ isFavorite: true, people: [] }, [ALBUM]);
    const id = picture();
    expect(await mayServeImmichPicture(request, id)).toBe(true);
    vi.mocked(immichFetch).mockClear();
    expect(await mayServeImmichPicture(request, id)).toBe(true);
    expect(immichFetch).not.toHaveBeenCalled();
  });

  it('refuses a picture outside every saved source', async () => {
    saved({ kind: 'immich', albumIds: [ALBUM], favoritesOnly: true }, { kind: 'immich', personIds: [GRANDMA] });
    // In the album, but not a favorite; and nobody the other source names.
    immichSays({ isFavorite: false, people: [{ id: 'eeeeeeee-0000-0000-0000-000000000009' }] }, [ALBUM]);
    expect(await mayServeImmichPicture(request, picture())).toBe(false);
    // A favorite in another album.
    immichSays({ isFavorite: true, people: [] }, [OTHER_ALBUM]);
    expect(await mayServeImmichPicture(request, picture())).toBe(false);
  });

  it('serves a picture of a named person without asking for its albums', async () => {
    saved({ kind: 'immich', personIds: [GRANDMA] });
    immichSays({ isFavorite: false, people: [{ id: GRANDMA }] });
    expect(await mayServeImmichPicture(request, picture())).toBe(true);
    expect(vi.mocked(immichFetch).mock.calls.map(([path]) => path).some((path) => path.startsWith('/api/albums'))).toBe(false);
  });

  it('refuses when Immich will not describe the picture, and when no Immich source is saved', async () => {
    saved({ kind: 'immich', albumIds: [ALBUM] });
    immichSays(null);
    expect(await mayServeImmichPicture(request, picture())).toBe(false);
    vi.mocked(immichFetch).mockRejectedValue(new Error('down'));
    expect(await mayServeImmichPicture(request, picture())).toBe(false);
    saved({ kind: 'onedrive', folderId: 'holiday' });
    expect(await mayServeImmichPicture(request, picture())).toBe(false);
  });

  it('holds someone signed in to nothing', async () => {
    saved();
    vi.mocked(hasEditorSession).mockResolvedValue(true);
    expect(await mayServeImmichPicture(request, picture())).toBe(true);
  });
});

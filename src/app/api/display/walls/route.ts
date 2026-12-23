import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getIpAllowlistConfig, isAuthEnabled } from '@/lib/auth';
import { parseJsonBody, withAuth, withPasswordAuth } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { getClientIP } from '@/lib/api-utils';
import { CHANGEOVER_WINDOW_MS, isWindowOpen } from '@/lib/display-admission';
import { OPEN_DOOR_FORGET_MS, WallRemovalNotSavedError, letWallIn, readWalls, removeWall, type WallEntry } from '@/lib/display-walls';
import { onAllowedNetwork } from '@/lib/wall-admission-facts';
import type { WallApiEntry } from '@/lib/walls-api-types';

export const dynamic = 'force-dynamic';

/** A wall as the editor lists it. The secret's hash never leaves the hub. */
function describe(wall: WallEntry, all: WallEntry[], allow: { allowlist: string[]; bypassAuth: boolean }): WallApiEntry {
  // Let in as the hub's own screen, or seen as it since (a screen that was
  // showing when the first password was set is let in as `no-password`).
  const hubScreen = wall.admittedBy === 'hub-screen' || wall.hubScreen === true;
  return {
    id: wall.id,
    status: wall.status,
    displayId: wall.displayId,
    address: wall.address,
    userAgent: wall.userAgent,
    viewport: wall.viewport ?? null,
    lastSeenAt: wall.lastSeenAt,
    createdAt: wall.createdAt,
    /** Let in by itself in the days after the update, which is worth a grown-up's glance. */
    letInByItself: wall.admittedBy === 'window',
    hubScreen,
    /**
     * Removed, it is let straight back in the next time it asks, by the same
     * two rules `POST /api/display/claim` applies to a removed browser: the
     * hub's own screen, or an allowed network that lets displays in without
     * asking. The changeover window never takes a removed browser back.
     */
    comesBack: hubScreen || onAllowedNetwork(wall.address, allow),
    /**
     * A waiting browser at the same address, describing itself the same way,
     * as a wall that is already let in: most likely that wall after its
     * browser lost its place. A hint for the row, not a reason to let it in.
     */
    looksFamiliar:
      wall.status === 'waiting' && all.some((w) => w.status === 'in' && w.address === wall.address && w.userAgent === wall.userAgent),
  };
}

/**
 * The walls this hub has let in and the ones waiting, for the editor.
 * `passwordSet: false` means every browser is let in and the lists mean
 * nothing, so none are sent, only how many are showing.
 */
export const GET = withAuth(async () => {
  const passwordSet = await isAuthEnabled();
  const snapshot = await readWalls(passwordSet);
  const now = Date.now();
  if (!passwordSet) {
    // How many walls are showing right now: what the set-a-password window
    // tells a grown-up will stay let in.
    const showingCount = snapshot.walls.filter((w) => w.status === 'in' && now - w.lastSeenAt <= OPEN_DOOR_FORGET_MS).length;
    return NextResponse.json({ passwordSet, windowOpen: false, windowEndsAt: null, showingCount, walls: [] });
  }
  const windowOpen = isWindowOpen(snapshot.windowStartedAt, now);
  const allow = await getIpAllowlistConfig();
  return NextResponse.json({
    passwordSet,
    windowOpen,
    windowEndsAt: windowOpen && snapshot.windowStartedAt !== null ? snapshot.windowStartedAt + CHANGEOVER_WINDOW_MS : null,
    showingCount: snapshot.walls.filter((w) => w.status === 'in').length,
    walls: snapshot.walls.map((w) => describe(w, snapshot.walls, allow)),
  });
}, 'Failed to read the walls');

/** Let a waiting wall in: `{ action: 'let-in', id }`. It keeps its place, so a phone's own sign-in will not do. */
export const POST = withPasswordAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ action?: unknown; id?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  if (body.action !== 'let-in' || typeof body.id !== 'string') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
  if (!(await letWallIn(body.id, 'let-in'))) {
    return NextResponse.json({ error: 'That wall is no longer waiting' }, { status: 404 });
  }
  audit({ action: 'wall_let_in', ip: getClientIP(request) }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to let the wall in');

/** Remove a wall: `?id=`. Its cookie stops working on its next request. */
export const DELETE = withPasswordAuth(async (request: NextRequest) => {
  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  try {
    if (!(await removeWall(id))) return NextResponse.json({ error: 'No such wall' }, { status: 404 });
  } catch (error) {
    // Out for now, but not saved: a restart would bring it back, so this is
    // not a success and is not recorded as one.
    if (error instanceof WallRemovalNotSavedError) return NextResponse.json({ error: error.message, code: 'not_saved' }, { status: 500 });
    throw error;
  }
  audit({ action: 'wall_removed', ip: getClientIP(request) }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to remove the wall');

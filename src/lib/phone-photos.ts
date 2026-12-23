/** A picture sent from the phone app: into the library, and onto a wall for a minute if asked. */
import { NextResponse } from 'next/server';
import { getDisplayStatus } from './display-commands';
import { REMOTE_OFFLINE_AFTER_MS } from './display-liveness';
import { resolveTarget } from './display-target';
import { readConfigCached } from './config-cache';
import { listLibraryFolders, safeLibraryPath } from './library-files';
import { addToLibrary } from './library-uploads';
import { RefusalError, type RefusalBody } from './refusal';
import { DEFAULT_SHOW_PHOTO_SECONDS, showLibraryPhoto } from './show-photo';

/** What the one wall of a household that never set up a list of them is called to the app. */
const ONLY_WALL = 'wall';

/** The walls to choose from. A household with a single unnamed one still has one to choose. */
export function phoneWalls(displays: readonly { id: string; name: string }[] | undefined, name: string): { id: string; name: string }[] {
  return displays?.length ? displays.map((display) => ({ id: display.id, name: display.name })) : [{ id: ONLY_WALL, name }];
}

/** Puts a picture up, and says whether a wall is there to show it: one that is off would only find it stale later. */
async function showOnWall(wallId: string | null, file: string): Promise<boolean> {
  const { displays } = await readConfigCached();
  if (wallId && displays?.length && !displays.some((display) => display.id === wallId)) return false;
  const target = await resolveTarget(displays?.length && wallId ? wallId : undefined);
  const lastSeen = getDisplayStatus(target)?.lastSeen;
  const absolute = safeLibraryPath(file);
  if (!absolute || !lastSeen || Date.now() - lastSeen > REMOTE_OFFLINE_AFTER_MS) return false;
  await showLibraryPhoto(target, { file, absolute, kind: 'image' }, DEFAULT_SHOW_PHOTO_SECONDS * 1000);
  return true;
}

export async function addPhonePhoto(
  { photo, album, wallId, showNow }: { photo: File; album: string; wallId: string | null; showNow: boolean },
): Promise<{ path: string; shown: boolean }> {
  if (photo.type !== 'image/jpeg') throw new RefusalError(400, 'phone.photoKind', 'Send the picture as a JPEG.');
  if (album && !(await listLibraryFolders()).some((folder) => folder.path === album)) {
    throw new RefusalError(404, 'phone.albumGone', 'That album is not here any more. Choose another one.');
  }
  // The ending decides how the library hands a file out, and this one is a JPEG whatever it was called.
  const stem = photo.name.replace(/\.[^.]*$/, '') || 'photo';
  const added = await addToLibrary(album, [new File([photo], `${stem}.jpg`, { type: photo.type })]);
  if (added instanceof NextResponse) {
    const { error, code, params } = await added.json() as RefusalBody;
    throw new RefusalError(added.status, code, error, params ? { params } : {});
  }
  const [path] = added;
  // It is in the library by now, so a wall that will not show it is not a failure to send it.
  const shown = showNow && await showOnWall(wallId, path).catch(() => false);
  return { path, shown };
}

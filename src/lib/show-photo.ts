import { promises as fs } from 'fs';
import { enqueueForTarget } from './display-target';
import { readImageDimensions } from './image-dimensions';
import { mintMediaToken } from './media-token';

/** How long a picture stays on the wall when nobody says. */
export const DEFAULT_SHOW_PHOTO_SECONDS = 60;

/** Puts one file from the library up on a wall for a while (`enqueueForTarget` picks the wall when none is named). */
export async function showLibraryPhoto(
  displayId: string | undefined,
  { file, absolute, kind }: { file: string; absolute: string; kind: 'image' | 'video' },
  durationMs: number,
): Promise<void> {
  let url = `/api/backgrounds/serve?file=${encodeURIComponent(file)}`;
  // The picture's size as people see it, so the wall asks for a copy that fits
  // it whole rather than one that covers the screen.
  const size = kind === 'image' ? await readImageDimensions(absolute, (await fs.stat(absolute)).size) : undefined;
  if (kind === 'video') {
    // Bound to the same `file` value the serve route reads back.
    const token = await mintMediaToken(file);
    if (token) url += `&mt=${encodeURIComponent(token)}`;
  }
  await enqueueForTarget(displayId, 'show-photo', { url, kind, durationMs, expiresAt: Date.now() + durationMs, ...(size ?? {}) });
}

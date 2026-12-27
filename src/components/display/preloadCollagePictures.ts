import type { FullscreenPhotoConfig, MediaListItem, Screen } from '@/types/config';
import { displayCache } from '@/lib/display-cache';
import { photoSlideshowUrl } from '@/lib/fetch-keys';
import { photoMode } from '@/lib/fullscreen-photo-mode';
import { openingCollagePictureUrls } from '@/lib/collage-places';
import { isModuleEnabled } from '@/lib/schedule';
import { assetKey } from '@/components/modules/shared/usePhotoList';
import { preloadAuthImage } from './useAuthImage';

/** How long a collage's opening pictures are held for the screen that asked for them. */
const KEEP_FOR_ARRIVAL_MS = 20_000;

/**
 * Loads the pictures each photo collage on `screen` will open with at `at`,
 * so the screen arrives with its collage up instead of filling it in. Call
 * it once the screen's lists are in the display cache (`prefetchScreen`).
 */
export function preloadCollagePictures(screen: Screen, at: Date, timezone: string | undefined): void {
  for (const mod of screen.modules) {
    if (mod.type !== 'fullscreen-photo' || !isModuleEnabled(mod)) continue;
    const config = mod.config as Partial<FullscreenPhotoConfig>;
    if (photoMode(config) !== 'collage') continue;
    const listUrl = photoSlideshowUrl(config);
    const list = listUrl ? displayCache.peek<MediaListItem[]>(listUrl)?.data : undefined;
    if (!Array.isArray(list)) continue;
    const urls = new Map<string, string>();
    for (const item of list) if (item.type === 'image') urls.set(assetKey(item), item.url);
    const pictures = openingCollagePictureUrls(config, Array.from(urls.keys()), (key) => urls.get(key), { w: mod.size.w, h: mod.size.h }, at, timezone);
    for (const url of pictures) preloadAuthImage(url, KEEP_FOR_ARRIVAL_MS);
  }
}

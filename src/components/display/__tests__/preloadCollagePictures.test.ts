import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Screen } from '@/types/config';
import { displayCache } from '@/lib/display-cache';
import { photoSlideshowUrl } from '@/lib/fetch-keys';
import { preloadCollagePictures } from '../preloadCollagePictures';
import { preloadAuthImage } from '../useAuthImage';

vi.mock('../useAuthImage', () => ({ preloadAuthImage: vi.fn() }));

const at = new Date('2026-12-26T18:30:10Z');
const source = { kind: 'library', folder: 'trips' };
const list = Array.from({ length: 30 }, (_, i) => ({ type: 'image', url: `/api/backgrounds/serve?file=${encodeURIComponent(`trips/p${i}.jpg`)}` }));

function screenWith(config: Record<string, unknown>, enabled = true): Screen {
  return {
    id: 's', name: 'S', backgroundImage: '',
    modules: [{ id: 'm', type: 'fullscreen-photo', enabled, position: { x: 0, y: 0 }, size: { w: 1920, h: 1080 }, zIndex: 1, config, style: {} }],
  } as unknown as Screen;
}

describe('preloadCollagePictures', () => {
  beforeEach(() => {
    displayCache.clear();
    vi.mocked(preloadAuthImage).mockClear();
  });

  it('loads the pictures a collage opens with, sized for its prints, and holds them for the arrival', () => {
    const config = { photoSource: source, collage: true, collageCount: 8 };
    displayCache.set(photoSlideshowUrl(config)!, list, 60_000);
    preloadCollagePictures(screenWith(config), at, 'America/Chicago');
    const calls = vi.mocked(preloadAuthImage).mock.calls;
    expect(calls).toHaveLength(8);
    expect(new Set(calls.map((call) => call[0])).size).toBe(8);
    for (const [url, keepMs] of calls) {
      expect(url).toMatch(/^\/api\/backgrounds\/serve\?file=trips%2Fp\d+\.jpg&w=\d+&h=\d+$/);
      expect(keepMs).toBeGreaterThan(5_000);
    }
  });

  it('leaves a slideshow, a switched-off collage and a collage whose list is not in yet alone', () => {
    const collage = { photoSource: source, collage: true };
    preloadCollagePictures(screenWith(collage), at, undefined);
    displayCache.set(photoSlideshowUrl(collage)!, list, 60_000);
    preloadCollagePictures(screenWith(collage, false), at, undefined);
    const slideshow = { photoSource: source };
    displayCache.set(photoSlideshowUrl(slideshow)!, list, 60_000);
    preloadCollagePictures(screenWith(slideshow), at, undefined);
    expect(preloadAuthImage).not.toHaveBeenCalled();
  });
});

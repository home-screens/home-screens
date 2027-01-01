/**
 * Migration 024: how a painting hangs is four choices instead of one, and it
 * can be drawn from several subjects.
 *
 * `fit` answered three questions at once: how large the painting is, what is
 * around it and what shows behind it. Each is now a field of its own (`size`,
 * `frame`, `mat`, `wall`), and `genre` is a list, `genres`. Every wall looks
 * the same afterwards:
 *
 * - `framed`, or none: nothing to add, it is what the fields mean unset.
 * - `mat`: no frame, the mat as it was. A mat that fills the screen is what
 *   a mat with no frame means.
 * - `matte`: as large as fits, no frame, no mat, a blurred copy behind.
 * - `contain`: the same, near-black behind.
 * - `cover`: fills the screen. No frame and no mat either, so choosing
 *   another size later starts from the bare painting that was there.
 *
 * A `frame`, `mat` or `wall` the old fit did not use could still be saved on
 * the source from an earlier choice; it is replaced, since the new fields
 * would show it. Every source of paintings is walked: the sources of each
 * screen's rotation, and the photo modules' own.
 */

import type { PhotoSource, ScreenConfiguration } from '@/types/config';
import { mapConfigModules, mapConfigScreens } from '@/lib/config-modules';

const BARE = { frame: 'none', mat: 'none' };
const FITS: Record<string, Record<string, unknown>> = {
  matte: { ...BARE, size: 'large', wall: 'blur' },
  contain: { ...BARE, size: 'large', wall: 'dark' },
  cover: { ...BARE, size: 'fill' },
};

/** The source in the new fields, or the very same object when it is not one of paintings or has nothing to change. */
function split<T>(source: T): T {
  if (!source || typeof source !== 'object') return source;
  const s = source as Record<string, unknown>;
  if (s.kind !== 'art' || !('fit' in s || 'genre' in s)) return source;
  const { fit, genre, ...rest } = s;
  const hung = fit === 'mat' ? { ...rest, frame: 'none' } as Record<string, unknown> : { ...rest, ...(typeof fit === 'string' && Object.hasOwn(FITS, fit) ? FITS[fit] : {}) };
  // A mat that filled the screen could not be `none`; one left over from a frame read as the usual cream.
  if (fit === 'mat' && hung.mat === 'none') delete hung.mat;
  return { ...hung, ...(typeof genre === 'string' && genre && !('genres' in rest) ? { genres: [genre] } : {}) } as T;
}

export const v23ToV24 = {
  version: 24,
  description: 'Paintings: size, frame, mat and what is behind are separate choices, and a source can name several subjects',
  up: (config: ScreenConfiguration): ScreenConfiguration => {
    const withModules = {
      ...config,
      ...mapConfigModules(config, (mod) => {
        const cfg = mod?.config as { photoSource?: PhotoSource } | undefined;
        if (!cfg || typeof cfg !== 'object' || !cfg.photoSource) return mod;
        const photoSource = split(cfg.photoSource);
        return photoSource === cfg.photoSource ? mod : { ...mod, config: { ...cfg, photoSource } as typeof mod.config };
      }),
    };
    return {
      ...withModules,
      ...mapConfigScreens(withModules, (screen) => {
        const rotation = screen?.backgroundRotation;
        if (!rotation || typeof rotation !== 'object' || !Array.isArray(rotation.sources)) return screen;
        const sources = rotation.sources.map(split);
        return sources.some((source, i) => source !== rotation.sources[i]) ? { ...screen, backgroundRotation: { ...rotation, sources } } : screen;
      }),
      version: 24,
    };
  },
};

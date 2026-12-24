import type { BackgroundRotation, PhotoSource, Screen } from '@/types/config';
import { displaySizedUrl, type PictureBox } from '@/lib/media-paths';
import { isRotationActive, normalizePhotoSource } from '@/lib/photo-source';
import { hasNothingOfItsOwn } from '@/lib/rotating-screens';

export { isRotationActive };

/**
 * What background rotation has answered for one screen: the photo it is
 * showing, `null` when it has none (the screen's own picture stands), or
 * `undefined` while no answer has come back yet.
 */
export type RotationAnswer = string | null | undefined;

export const DEFAULT_ROTATION_INTERVAL_MINUTES = 60;

/**
 * A screen's rotation after an edit, always a complete `BackgroundRotation`:
 * the one place its shape is built, so no component carries the defaults.
 * `sources` replaces the list when given; `source` adds or replaces the
 * entry of its kind (and, for walls, its group), and `remove` takes that
 * kind's entry out. Entries that are not sources are dropped on the way.
 */
export interface RotationUpdate {
  intervalMinutes?: number;
  /** The whole list, replacing what is there. */
  sources?: PhotoSource[];
  /** One source, added or replacing the entry of its kind (and group, for walls). */
  source?: PhotoSource;
  /** The entry of this kind (and group, for walls) taken out. */
  remove?: { kind: PhotoSource['kind']; group?: 'color' | 'pattern' };
}

export function withRotationUpdate(current: BackgroundRotation | undefined, update: RotationUpdate): BackgroundRotation {
  const same = (a: PhotoSource, b: { kind: PhotoSource['kind']; group?: 'color' | 'pattern' }) =>
    a.kind === b.kind && (a.kind !== 'wall' || b.group === undefined || a.group === b.group);
  let sources = (update.sources ?? current?.sources ?? [])
    .map(normalizePhotoSource)
    .filter((source): source is PhotoSource => source !== null);
  if (update.source) {
    const next = normalizePhotoSource(update.source);
    if (next) {
      const at = sources.findIndex((source) => same(source, next.kind === 'wall' ? { kind: 'wall', group: next.group } : { kind: next.kind }));
      sources = at === -1 ? [...sources, next] : sources.map((source, i) => (i === at ? next : source));
    }
  }
  if (update.remove) sources = sources.filter((source) => !same(source, update.remove!));
  const intervalMinutes = update.intervalMinutes ?? current?.intervalMinutes ?? DEFAULT_ROTATION_INTERVAL_MINUTES;
  return { intervalMinutes, sources };
}

/** The rotation with its sources emptied: the screen keeps its own picture. */
export function stopBackgroundRotation(rotation: BackgroundRotation | undefined): BackgroundRotation | undefined {
  if (!rotation) return undefined;
  return withRotationUpdate(rotation, { sources: [] });
}

/**
 * The picture a screen paints behind its modules, on the wall and in the
 * editor alike. With rotation on, the screen's own picture is only what the
 * rotation falls back to, so nothing paints until the first answer is in:
 * painting the own picture meant every load showed it and then swapped the
 * photo in over it.
 */
export function resolveScreenBackground(
  screen: Pick<Screen, 'backgroundImage' | 'backgroundRotation'>,
  rotation: RotationAnswer,
): string | undefined {
  if (!isRotationActive(screen.backgroundRotation)) return screen.backgroundImage || undefined;
  if (rotation === undefined) return undefined;
  return rotation || screen.backgroundImage || undefined;
}

/**
 * The URL the wall fetches for a screen's picture: a library picture is asked
 * for at the canvas size rather than as the camera original. The rotator's
 * preload and the renderer must agree on it, or the preload warms a picture
 * the screen never asks for.
 */
export function screenBackgroundSrc(
  screen: Pick<Screen, 'backgroundImage' | 'backgroundRotation'>,
  rotation: RotationAnswer,
  canvas: PictureBox,
): string | undefined {
  return displaySizedUrl(resolveScreenBackground(screen, rotation), canvas);
}

/**
 * What picking a background by hand does to a screen, from the Pictures & videos window
 * or an upload: the picture becomes the screen's own, and rotation stops. A
 * rotating screen would paint over the choice within the hour, which reads
 * as "it didn't save".
 */
export function pickedBackground(
  screen: Pick<Screen, 'backgroundRotation'> | undefined,
  backgroundImage: string,
): Pick<Screen, 'backgroundImage' | 'backgroundRotation'> {
  if (!isRotationActive(screen?.backgroundRotation)) return { backgroundImage };
  return { backgroundImage, backgroundRotation: stopBackgroundRotation(screen?.backgroundRotation) };
}

/** Everything the editor's Background and Background effects sections set on a screen. */
const BACKGROUND_FIELDS = ['backgroundImage', 'backgroundRotation', 'shade', 'effects', 'eveningLight'] as const satisfies ReadonlyArray<keyof Screen>;

type ScreenBackground = Pick<Screen, (typeof BACKGROUND_FIELDS)[number]>;

/** Whether two screens have the same background, in every part "Use this background on every screen" carries. */
function sameBackground(a: ScreenBackground, b: ScreenBackground): boolean {
  return BACKGROUND_FIELDS.every((field) => sameValue(a[field], b[field]));
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a).filter((key) => (a as Record<string, unknown>)[key] !== undefined);
  const keysB = Object.keys(b).filter((key) => (b as Record<string, unknown>)[key] !== undefined);
  return keysA.length === keysB.length
    && keysA.every((key) => sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * One screen's background on every other screen in `screens`: the picture,
 * the sources it rotates through and how often, the shade, the picture
 * adjustments and evening light. The screens point at the same picture;
 * nothing is copied. Returns the same array when every screen already matches.
 *
 * A screen the wall skips because it has nothing of its own (an empty one, or
 * one holding only a dock shown on every screen) is left alone: a background
 * is exactly what would give it a turn on the wall.
 */
export function backgroundOnEveryScreen(screens: Screen[], screenId: string): { screens: Screen[]; changed: Screen[] } {
  const source = screens.find((s) => s.id === screenId);
  if (!source) return { screens, changed: [] };
  const changed: Screen[] = [];
  const next = screens.map((screen) => {
    if (screen.id === screenId || hasNothingOfItsOwn(screen) || sameBackground(screen, source)) return screen;
    changed.push(screen);
    const copy: Screen = { ...screen };
    for (const field of BACKGROUND_FIELDS) {
      if (source[field] === undefined) delete copy[field];
      else (copy as unknown as Record<string, unknown>)[field] = structuredClone(source[field]);
    }
    return copy;
  });
  return changed.length === 0 ? { screens, changed } : { screens: next, changed };
}

import { IPAD_CANVAS, TV_CANVAS } from '@/lib/constants';

/**
 * The size a display starts with when it is added from the size its browser
 * reported while it waited.
 *
 * Most screens report their own pixels, and those are the right canvas. An
 * iPad reports far fewer (1024 x 1366, 820 x 1180, 768 x 1024), and so does an
 * Android TV (960 x 540 on a 1080p screen): a canvas that small is scaled up
 * to fill the screen, and every module's text comes out large next to the
 * other walls. So a small window shaped like either starts on a canvas of the
 * same shape with the usual wall's short side. Every other window keeps the
 * numbers it reported.
 */

/**
 * How far from 4:3 (1.333) the long side over the short side may be. Wide
 * enough for the taller iPads (820 x 1180 is 1.44, 834 x 1210 is 1.45) and
 * for a bar of Safari's across the top; narrow enough to leave a 5:4 monitor
 * (1.25), a 3:2 laptop (1.5) and a 16:10 tablet (1.6) alone.
 */
const IPAD_SHAPE_MIN = 1.28;
const IPAD_SHAPE_MAX = 1.46;

/**
 * How far from 16:9 (1.778) a TV's window may be, and the short side from
 * which it is left alone: 1280 x 720 is a size TVs really have.
 */
const TV_SHAPE_MIN = 1.75;
const TV_SHAPE_MAX = 1.8;
const TV_SHORT_MAX = 720;

export interface StartingCanvas {
  width: number;
  height: number;
  /** What the window looks like when it starts on that one's canvas. Null when it keeps the size it reported. */
  looksLike: 'ipad' | 'tv' | null;
}

/** What a small window is by its shape: an iPad, a TV, or something that would fare the same. */
function smallWindowKind(width: number, height: number): StartingCanvas['looksLike'] {
  if (!(width > 0) || !(height > 0)) return null;
  const short = Math.min(width, height);
  const shape = Math.max(width, height) / short;
  // A 4:3 window already as large as the usual wall has nothing to gain.
  if (short < IPAD_CANVAS.short && shape >= IPAD_SHAPE_MIN && shape <= IPAD_SHAPE_MAX) return 'ipad';
  if (short < TV_SHORT_MAX && shape >= TV_SHAPE_MIN && shape <= TV_SHAPE_MAX) return 'tv';
  return null;
}

/** The canvas a display reporting this window starts with, standing the way it reported. */
export function startingCanvasForWindow(width: number, height: number): StartingCanvas {
  const looksLike = smallWindowKind(width, height);
  if (!looksLike) return { width, height, looksLike };
  const { short, long } = looksLike === 'ipad' ? IPAD_CANVAS : TV_CANVAS;
  return height > width ? { width: short, height: long, looksLike } : { width: long, height: short, looksLike };
}

import { IPAD_CANVAS } from '@/lib/constants';

/**
 * The size a display starts with when it is added from the size its browser
 * reported while it waited.
 *
 * A TV's browser reports the screen's own pixels, and those are the right
 * canvas. An iPad reports far fewer (1024 x 1366, 820 x 1180, 768 x 1024):
 * a canvas that small is scaled up to fill the screen, and every module's
 * text comes out large next to the other walls. So a small window shaped
 * like an iPad starts on the iPad canvas instead, the same shape with the
 * usual wall's short side. Every other window keeps the numbers it reported.
 */

/**
 * How far from 4:3 (1.333) the long side over the short side may be. Wide
 * enough for the taller iPads (820 x 1180 is 1.44, 834 x 1210 is 1.45) and
 * for a bar of Safari's across the top; narrow enough to leave a 5:4 monitor
 * (1.25), a 3:2 laptop (1.5) and a 16:10 tablet (1.6) alone.
 */
const IPAD_SHAPE_MIN = 1.28;
const IPAD_SHAPE_MAX = 1.46;

export interface StartingCanvas {
  width: number;
  height: number;
  /** True when the size is the iPad canvas and not what the window reported. */
  iPadShaped: boolean;
}

/** Whether a reported window is a small 4:3 one: an iPad, or something that would fare the same. */
function isSmallIPadShapedWindow(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  // A 4:3 window already as large as the usual wall has nothing to gain.
  if (short >= IPAD_CANVAS.short) return false;
  const shape = long / short;
  return shape >= IPAD_SHAPE_MIN && shape <= IPAD_SHAPE_MAX;
}

/** The canvas a display reporting this window starts with, standing the way it reported. */
export function startingCanvasForWindow(width: number, height: number): StartingCanvas {
  if (!isSmallIPadShapedWindow(width, height)) return { width, height, iPadShaped: false };
  return height > width
    ? { width: IPAD_CANVAS.short, height: IPAD_CANVAS.long, iPadShaped: true }
    : { width: IPAD_CANVAS.long, height: IPAD_CANVAS.short, iPadShaped: true };
}

import type { CSSProperties } from 'react';

/**
 * How the wall's canvas is fitted to the window.
 *
 * `zoom` is the way every browser gets unless it is known to get it wrong:
 * it scales without the compositing boundary a transform makes, which is
 * what keeps frosted glass blurring in Firefox (FF Bug 1782876).
 *
 * `transform` is for an engine that applies an ancestor's `zoom` a second
 * time to what sits inside it. Safari's engine does: a page in an `<iframe>`
 * and anything sized in container units (`cqw`, `cqmin`) come out smaller
 * again by the canvas's scale. Under a transform both draw at their size.
 */
export type CanvasScaleMode = 'zoom' | 'transform';

/** The mode for the server, the first render and any browser the check could not be made in. */
export const DEFAULT_CANVAS_SCALE_MODE: CanvasScaleMode = 'zoom';

/**
 * The style that scales a canvas of `size` (its authored pixels) by `scale`.
 * Spread it into the canvas box's own style; the box keeps its authored
 * width and height either way.
 *
 * In `zoom` mode this is `zoom` alone. In `transform` mode the box is scaled
 * from its top left corner, where the centring padding around it puts it, so
 * it lands where the zoomed one does. A transform leaves the box's place in
 * the layout at its authored size, so the right and bottom margins take the
 * difference back and the box takes up what it is drawn at, as under `zoom`.
 */
export function canvasScaleStyle(
  scale: number,
  mode: CanvasScaleMode,
  size: { w: number; h: number },
): CSSProperties {
  if (mode === 'zoom') return { zoom: scale };
  return {
    transform: `scale(${scale})`,
    transformOrigin: '0 0',
    marginRight: size.w * (scale - 1),
    marginBottom: size.h * (scale - 1),
  };
}

/** The zoom the check puts on its hidden box. Any value clearly away from 1 would do. */
export const ZOOM_CHECK_FACTOR = 0.5;

/**
 * Reads the check: a box of `boxWidth` layout pixels inside a zoomed parent,
 * holding a child asked to be `100cqw` wide. A browser that handles `zoom`
 * gives the child the box's width. One that applies the zoom a second time
 * gives it the box's width times the zoom. A browser without container units
 * drops the child's width, which then fills the box, so it reads as fine.
 * Anything that cannot be read (no layout, a box of no width) is fine too.
 */
export function canvasScaleModeFromCheck(boxWidth: number, childWidth: number): CanvasScaleMode {
  if (!(boxWidth > 0) || !(childWidth > 0)) return DEFAULT_CANVAS_SCALE_MODE;
  // Half way between "the same width" and "the width times the zoom".
  const zoomedAgainBelow = boxWidth * ((1 + ZOOM_CHECK_FACTOR) / 2);
  return childWidth < zoomedAgainBelow ? 'transform' : DEFAULT_CANVAS_SCALE_MODE;
}

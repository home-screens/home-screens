/**
 * Where the "Back to ..." chip of an opened screen sits, so a module shown on
 * every screen (a Display Control dock along the bottom, say) never covers
 * it. Sizes are in the wall's own pixels: the frame is drawn at its authored
 * size and zoomed as one.
 */

export const CHIP_HEIGHT = 72;
/** From the chip to the frame's edges, as usual. */
export const CHIP_INSET = 44;
/** The strip at the bottom of the frame the chip occupies, which the screen's content keeps clear. */
export const CHIP_CLEAR_PX = CHIP_HEIGHT + CHIP_INSET * 2;
/** The chip grows into the strip before it shortens a long name. */
const CHIP_MAX_WIDTH = 900;
/** The narrowest it is squeezed to beside such a module: the arrow and the start of the name. */
const CHIP_MIN_WIDTH = 300;
/** Room kept between the chip and such a module. */
const CHIP_GAP = 24;

export interface ChipBox { x: number; y: number; w: number; h: number }

export interface BackChipPlace {
  /** From the frame's left edge to the chip's. */
  left: number;
  maxWidth: number;
  /** How far the chip (and the strip the screen keeps clear) rises above its usual place. */
  lift: number;
}

export const BACK_CHIP_HOME: BackChipPlace = { left: CHIP_INSET, maxWidth: CHIP_MAX_WIDTH, lift: 0 };

/**
 * The chip's place on a `frame` where `blockers` (the modules drawn over
 * every screen) are. Bottom left as usual; when one of them reaches into the
 * chip's row, the chip stops short of it, or moves along the row to the first
 * gap wide enough, and only when the row has no such gap does it rise above
 * them. If rising would take it off the top, it stays where it is.
 */
export function backChipPlace(blockers: readonly ChipBox[], frame: { w: number; h: number }): BackChipPlace {
  const bottom = frame.h - CHIP_INSET;
  const top = bottom - CHIP_HEIGHT;
  const inRow = blockers.filter((b) => b.y < bottom && b.y + b.h > top && b.x < frame.w && b.x + b.w > 0);
  if (inRow.length === 0) return BACK_CHIP_HOME;

  // The gaps along the chip's row, left to right, with room kept on each side.
  const taken = inRow
    .map((b) => ({ from: b.x - CHIP_GAP, to: b.x + b.w + CHIP_GAP }))
    .sort((a, b) => a.from - b.from);
  let from = CHIP_INSET;
  const end = frame.w - CHIP_INSET;
  for (const span of taken) {
    if (span.from - from >= CHIP_MIN_WIDTH) return { left: from, maxWidth: Math.min(CHIP_MAX_WIDTH, span.from - from), lift: 0 };
    from = Math.max(from, span.to);
  }
  if (end - from >= CHIP_MIN_WIDTH) return { left: from, maxWidth: Math.min(CHIP_MAX_WIDTH, end - from), lift: 0 };

  const highest = Math.min(...inRow.map((b) => b.y));
  const lift = bottom - (highest - CHIP_GAP);
  if (highest - CHIP_GAP - CHIP_HEIGHT < 0) return BACK_CHIP_HOME;
  return { left: CHIP_INSET, maxWidth: Math.min(CHIP_MAX_WIDTH, frame.w - CHIP_INSET * 2), lift };
}

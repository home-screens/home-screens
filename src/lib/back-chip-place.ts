import type { BackButtonCorner, BackButtonLook } from '@/types/config';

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

/** A look the wall really draws: `none` has been settled before a place is asked for. */
export type DrawnBackLook = Exclude<BackButtonLook, 'none'>;

export interface BackChipPlace {
  /** The wide bar along the bottom, or the round button in a corner. */
  look: DrawnBackLook;
  /** From the frame's left edge to the chip's. */
  left: number;
  maxWidth: number;
  /** How far the chip (and the strip the screen keeps clear) rises above its usual place. */
  lift: number;
  /** The small button only: from the frame's top edge to the button's. */
  top?: number;
}

export const BACK_CHIP_HOME: BackChipPlace = { look: 'banner', left: CHIP_INSET, maxWidth: CHIP_MAX_WIDTH, lift: 0 };

/**
 * How much of the frame's foot a screen's content gives up to the way back:
 * the strip under the wide bar, and nothing for the small button (which
 * floats over the content) or for no button.
 */
export function backChipClearPx(place: Pick<BackChipPlace, 'look' | 'lift'> | null | undefined): number {
  return place?.look === 'banner' ? CHIP_CLEAR_PX + place.lift : 0;
}

/** The blockers that reach into the row between `top` and `bottom`. */
function blockersInRow(blockers: readonly ChipBox[], top: number, bottom: number, frameW: number): ChipBox[] {
  return blockers.filter((b) => b.y < bottom && b.y + b.h > top && b.x < frameW && b.x + b.w > 0);
}

/** The free stretches of a row, left to right, with room kept on each side of every blocker. */
function freeSpans(inRow: readonly ChipBox[], frameW: number): Array<{ from: number; to: number }> {
  const taken = inRow
    .map((b) => ({ from: b.x - CHIP_GAP, to: b.x + b.w + CHIP_GAP }))
    .sort((a, b) => a.from - b.from);
  const spans: Array<{ from: number; to: number }> = [];
  let from = CHIP_INSET;
  for (const span of taken) {
    if (span.from > from) spans.push({ from, to: span.from });
    from = Math.max(from, span.to);
  }
  const end = frameW - CHIP_INSET;
  if (end > from) spans.push({ from, to: end });
  return spans;
}

/**
 * The small button's place: its corner, and when a blocker is in the way
 * there, the nearest free spot along the same edge. With no room anywhere on
 * that edge it keeps its corner, over whatever is there.
 */
function smallButtonPlace(blockers: readonly ChipBox[], frame: { w: number; h: number }, corner: BackButtonCorner): BackChipPlace {
  const atTop = corner === 'top-left' || corner === 'top-right';
  const atRight = corner === 'bottom-right' || corner === 'top-right';
  const top = atTop ? CHIP_INSET : frame.h - CHIP_INSET - CHIP_HEIGHT;
  const home = atRight ? frame.w - CHIP_INSET - CHIP_HEIGHT : CHIP_INSET;
  const spans = freeSpans(blockersInRow(blockers, top, top + CHIP_HEIGHT, frame.w), frame.w).filter((s) => s.to - s.from >= CHIP_HEIGHT);
  const span = atRight ? spans[spans.length - 1] : spans[0];
  const left = span ? (atRight ? span.to - CHIP_HEIGHT : span.from) : home;
  return { look: 'small', left, maxWidth: CHIP_HEIGHT, lift: 0, top };
}

/**
 * The chip's place on a `frame` where `blockers` (the modules drawn over
 * every screen) are.
 *
 * The wide bar: bottom left as usual; when a blocker reaches into the chip's
 * row, the chip stops short of it, or moves along the row to the first gap
 * wide enough, and only when the row has no such gap does it rise above them.
 * If rising would take it off the top, it stays where it is.
 *
 * The small button (`back.look === 'small'`): its corner, moved along that
 * edge past a blocker.
 */
export function backChipPlace(
  blockers: readonly ChipBox[],
  frame: { w: number; h: number },
  back: { look: DrawnBackLook; corner?: BackButtonCorner } = { look: 'banner' },
): BackChipPlace {
  if (back.look === 'small') return smallButtonPlace(blockers, frame, back.corner ?? 'bottom-left');

  const bottom = frame.h - CHIP_INSET;
  const top = bottom - CHIP_HEIGHT;
  const inRow = blockersInRow(blockers, top, bottom, frame.w);
  if (inRow.length === 0) return BACK_CHIP_HOME;

  const gap = freeSpans(inRow, frame.w).find((s) => s.to - s.from >= CHIP_MIN_WIDTH);
  if (gap) return { look: 'banner', left: gap.from, maxWidth: Math.min(CHIP_MAX_WIDTH, gap.to - gap.from), lift: 0 };

  const highest = Math.min(...inRow.map((b) => b.y));
  const lift = bottom - (highest - CHIP_GAP);
  if (highest - CHIP_GAP - CHIP_HEIGHT < 0) return BACK_CHIP_HOME;
  return { look: 'banner', left: CHIP_INSET, maxWidth: Math.min(CHIP_MAX_WIDTH, frame.w - CHIP_INSET * 2), lift };
}

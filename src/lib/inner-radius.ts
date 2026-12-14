/** A box's border widths in px, side by side; a side left out has none. */
export interface BorderSides {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/**
 * The rounding of the inside of a box's border, as a CSS `border-radius`,
 * for a layer painted edge to edge inside that border (`inset: 0` on a
 * positioned child). A layer that took the box's own rounding instead would
 * be rounder than the border's inside edge and leave a gap at each corner.
 *
 * CSS draws that edge as the outer rounding less the border on each side,
 * never below zero, so a corner whose two sides have different borders is a
 * little ellipse. A number is the same border all round.
 */
export function innerRadius(outer: number, border: number | BorderSides): string {
  const sides = typeof border === 'number' ? { top: border, right: border, bottom: border, left: border } : border;
  const less = (width = 0) => {
    const r = outer - width;
    return `${r > 0 ? r : 0}px`;
  };
  const top = less(sides.top);
  const right = less(sides.right);
  const bottom = less(sides.bottom);
  const left = less(sides.left);
  if (top === right && right === bottom && bottom === left) return top;
  // Across, corner by corner from the top left, then down.
  return `${left} ${right} ${right} ${left} / ${top} ${top} ${bottom} ${bottom}`;
}

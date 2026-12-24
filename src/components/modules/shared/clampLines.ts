import type { CSSProperties } from 'react';

/**
 * Text held to a number of lines, losing its tail with an ellipsis if it is
 * longer (-webkit-line-clamp, which the kiosk's Chromium and Firefox both draw).
 */
export function clampLines(lines: number): CSSProperties {
  return {
    display: '-webkit-box',
    WebkitLineClamp: Math.max(1, Math.round(lines)),
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  };
}

/**
 * Room for the letters of a big serif name set on tight lines and cut to a
 * number of them. The tails of p and g and the ring of an Å reach a little
 * past such a line, and the overflow that cuts the extra lines sliced them
 * off flat. The padding takes them inside the cut and the margin puts the
 * lines back where they were. No more than they need: a larger one would
 * uncover the top of the first line the cut hides.
 */
export const TIGHT_NAME_ROOM: CSSProperties = {
  paddingTop: '0.06em', paddingBottom: '0.08em', marginTop: '-0.06em', marginBottom: '-0.08em',
};

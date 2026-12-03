import type { CSSProperties } from 'react';

/**
 * `aspect-ratio` in an inline style, written so a browser without it can
 * still be given the shape.
 *
 * Chromium before 88 (a 2022 smart TV's own browser) drops an inline
 * `aspect-ratio`, and a box sized by one then has no height at all. So a
 * wall style spreads `aspectBox(4, 3)` instead, which carries the ratio a
 * second time as a custom property every browser keeps. `AspectRatioFallback`
 * on the wall finds those boxes in an old browser and sets the missing side
 * from the one the layout gave. A current browser never looks at it.
 *
 * `by` names the side the layout sets: the width (the default), or the
 * height for a box that takes its height from its parent and should be as
 * wide as the ratio says.
 */
export const RATIO_VAR = '--hsr';
export const RATIO_BY_VAR = '--hsr-by';

export function aspectBox(width: number, height: number, by: 'width' | 'height' = 'width'): CSSProperties {
  return {
    aspectRatio: `${width} / ${height}`,
    [RATIO_VAR]: String(Number((width / height).toFixed(4))),
    ...(by === 'height' ? { [RATIO_BY_VAR]: 'height' } : {}),
  } as CSSProperties;
}

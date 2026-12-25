/**
 * Where the tabs sit, as the two lengths everything pinned to the page needs.
 * On a phone the tabs are a bar along the bottom; from 1024px up they are a
 * list down the left side (`SideTabBar`) and the bottom edge is free. The
 * numbers live in `globals.css` under `.remote-shell`, which flips them at
 * that width, so a pinned bar reads these and never asks how wide the
 * window is.
 *
 * The fallbacks are the phone's values, for a page with no shell around it.
 */

/** How much of the bottom edge the tab bar takes: 64px on a phone, more when its text is set large (`BottomTabBar` measures it), nothing beside a side list. */
export const TAB_BAR_HEIGHT = 'var(--remote-tabs-bottom, 64px)';

/** How much of the left edge the side list takes: nothing on a phone. */
export const SIDE_TABS_WIDTH = 'var(--remote-tabs-side, 0px)';

/**
 * A `bottom` that clears the tab bar and the phone's safe area, plus
 * `extraPx` of room above them. For a bar or button pinned over the page.
 */
export function aboveTabBar(extraPx = 0): string {
  return `calc(${TAB_BAR_HEIGHT} + ${extraPx}px + env(safe-area-inset-bottom, 0px))`;
}

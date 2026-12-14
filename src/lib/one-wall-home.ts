import type { DisplayNode } from '@/types/config';

/**
 * Whether the editor speaks to this home as a home with one wall: it has no
 * displays of its own yet. Settings then has no Defaults / Per display split,
 * the Screen page is "Settings > Screen" with the wall's size on it, and the
 * toolbar's "Saved" says the wall picks the change up.
 *
 * A list holding only the main display (a second display added and deleted
 * again) is not that home. Main display still owns its own screens, size and
 * whatever it overrides, and its own page under Per display is the only
 * place to change them, so every page keeps naming it and the split stays,
 * the same for one display as for five. Every place that words a page for
 * one wall or several asks this, so no two of them can disagree.
 */
export function isOneWallHome(displays: readonly DisplayNode[] | null | undefined): boolean {
  return !displays || displays.length === 0;
}

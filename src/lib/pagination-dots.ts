import type { DisplayNode, GlobalSettings } from '@/types/config';
import { MAX_PAGINATION_DOTS, PAGINATION_COMPACT_W_PX, PAGINATION_GAP_PX, PAGINATION_HIT_PX, PAGINATION_PLATE_PAD_PX, PAGINATION_PROGRESS_W_PX } from './constants';

/**
 * The screen dots decide more than whether a row of dots is drawn: the
 * double-tap pause gesture and the rotation progress line both live on them.
 * Every surface that shows, arms or offers those asks here, so the display,
 * the editor canvas and both settings pages agree on when they exist.
 */

/** Whether a settings object (global, or already merged for one display) draws the dots. Unset means yes. */
export function showsPaginationDots(settings: Pick<GlobalSettings, 'showPaginationDots'>): boolean {
  return settings.showPaginationDots ?? true;
}

/**
 * How wide the dots are at the foot of the screen, in display pixels, the
 * progress line under them included. 0 for a single screen, which has none.
 */
export function paginationDotsWidth(screenCount: number): number {
  if (screenCount <= 1) return 0;
  const row = screenCount > MAX_PAGINATION_DOTS
    ? PAGINATION_COMPACT_W_PX
    : screenCount * PAGINATION_HIT_PX + (screenCount - 1) * PAGINATION_GAP_PX + 2 * PAGINATION_PLATE_PAD_PX;
  return Math.max(row, PAGINATION_PROGRESS_W_PX);
}

/**
 * How large the dots are drawn. Finger-sized on every wall that is touched;
 * on one nobody touches, a wall smaller than 1080 px across its short side
 * scales them with the rest of the screen.
 */
export function paginationScale(displayW: number, displayH: number, touch: boolean): number {
  return touch ? 1 : Math.min(1, Math.min(displayW, displayH) / 1080);
}

/** One display's effective value: its own override, else the shared default. */
export function displayShowsPaginationDots(
  settings: Pick<GlobalSettings, 'showPaginationDots'>,
  display: Pick<DisplayNode, 'settings'> | undefined,
): boolean {
  return display?.settings?.showPaginationDots ?? showsPaginationDots(settings);
}

/**
 * Whether the shared pause and progress-line defaults still reach any wall:
 * the shared default shows the dots, or some display turns them back on. A
 * display that turns them back on inherits those defaults, so the Defaults
 * page must keep them editable.
 */
export function paginationDotDefaultsInUse(
  sharedShowsDots: boolean,
  displays: readonly Pick<DisplayNode, 'settings'>[] | undefined,
): boolean {
  return sharedShowsDots || (displays ?? []).some((d) => d.settings?.showPaginationDots === true);
}

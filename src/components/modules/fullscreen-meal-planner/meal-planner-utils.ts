import { themedWallScrollLook, type WallScrollLook } from '@/components/modules/shared/wallScrollLook';
import type { FullscreenMealPlannerConfig, MealSettings, SavedMeal, PlannedMeal, MealSlotType, TimeFormat } from '@/types/config';
import { DIFFICULTY_COLORS } from '@/lib/meal-constants';
import { PAGINATION_CLEAR_PX } from '@/lib/constants';
import type { RecipeTapMode } from '../shared/MealTapTarget';

export interface MealPlannerViewProps {
  config: FullscreenMealPlannerConfig;
  /** Shared planning settings from data/meals.json: single source of truth for slots/weekStart/defaultSlotTimes */
  settings: MealSettings;
  /** Effective serving-time format (explicit override, else the household global) */
  timeFormat: TimeFormat;
  savedMeals: SavedMeal[];
  plan: PlannedMeal[];
  now: Date;
  slots: MealSlotType[];
  activeSlot: MealSlotType | null;
  bu: number;
  s: number;
  pad: number;
  showEmoji: boolean;
  showPrepTime: boolean;
  showTags: boolean;
  showDifficulty: boolean;
  showTitle: boolean;
  headerFont: string;
  bodyFont: string;
  recipeTapMode: RecipeTapMode;
  /** Canvas is wider than tall; the today and menu-board views re-flow. */
  landscape: boolean;
  /**
   * The next meal's photo fills the module behind a dark scrim (Next meal
   * view only), so the view draws its text light and leaves out the big
   * picture. Only true once the photo has loaded: light text on the theme's
   * own background would not read.
   */
  photoBackdrop?: boolean;
  /** A real display with taps switched on (`config.interactive`): tick boxes, recipe step buttons, finger scrolling. */
  interactive: boolean;
  /**
   * The fit loop shrank the type as far as it goes (`FIT_MIN_FACTOR`) and the
   * view may still not fit. Only then does a touch wall let the Today view's
   * cards take their own height and scroll; above the floor they share the
   * panel exactly as before.
   */
  fitFloored?: boolean;
  /**
   * The bottom padding for a view that ends in something to read or tap:
   * `own`, or more where the screen dots would cover it (`footPadding`).
   */
  footPad: (own: number, corners?: FootCorners) => number;
}

/** What stands in the two bottom corners of a view, for one that has nothing in the middle. */
export interface FootCorners {
  /** The view's side padding, in px. */
  side: number;
  /** How wide each corner's words and buttons are, in px. */
  widths: readonly number[];
}

/** The least room between a corner and the dots, in px. */
const DOT_GAP_PX = 16;

/**
 * The screen dots are drawn over the middle of the foot of the screen. A view
 * whose last line is centred always stands above them; one that only uses its
 * corners keeps its own padding while both corners end before the dots do.
 */
export function footPadding(own: number, width: number, dotsWidth: number, corners?: FootCorners, clear = PAGINATION_CLEAR_PX): number {
  if (dotsWidth <= 0) return own;
  const room = (width - dotsWidth) / 2 - DOT_GAP_PX;
  if (corners?.widths.every((w) => corners.side + w <= room)) return own;
  return Math.max(own, clear);
}

/** Average glyph width of the views' body font, as a fraction of the font size, erring wide. */
const GLYPH_EM = 0.58;

/** About how wide a line of words is, in px. */
export function wordsWidth(words: string, fontSize: number): number {
  return words.length * GLYPH_EM * fontSize;
}

/**
 * Reference width the today / menu-board / next-meal views are authored
 * against. `s` is 10.8 at 1080 wide and `medium` type, so `px(s, n)` renders
 * `n` canvas pixels there and scales with canvas size, typographySize and the
 * fit factor exactly as every other `s`-multiple does.
 */
const REF_S = 10.8;

/** `n` authored canvas pixels expressed in the module's scale unit. */
export function px(s: number, n: number): number {
  return (s * n) / REF_S;
}

/** The base size, in canvas pixels, every full-screen meal empty state (`FamilyEmptyState`) is drawn at. */
export const EMPTY_STATE_PX = 44;

/**
 * The "Back to today" button and the scroll bar of a list a finger scrolls
 * (`WallScroller`), in the theme: the accent with its own ink, about a dish
 * name's size, and a bar in the theme's text colour.
 */
export function wallScrollLook(s: number): WallScrollLook {
  return themedWallScrollLook({
    accent: 'var(--fmp-accent)',
    onAccent: 'var(--fmp-on-accent)',
    text: 'var(--fmp-text)',
    top: px(s, 18),
    fontSize: px(s, 30),
    thumbWidth: px(s, 8),
  });
}

export function getDifficultyColor(difficulty: string | undefined): string | undefined {
  if (!difficulty) return undefined;
  return DIFFICULTY_COLORS[difficulty];
}

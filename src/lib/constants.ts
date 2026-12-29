import { mixSafe } from '@/lib/color-mix-safe';
import { withAlpha } from '@/lib/hex-color';

// Default display dimensions (portrait 1080p)
export const DEFAULT_DISPLAY_WIDTH = 1080;
export const DEFAULT_DISPLAY_HEIGHT = 1920;

/**
 * The ground a screen is painted on when no background image covers it: the
 * wall's own black, and the colour the editor canvas stands in for it with.
 *
 * Shared by ScreenRenderer and EditorCanvas because the editor exists to judge
 * how a card's transparency, border and text colour will look on the wall, and
 * it cannot do that over a different ground. The canvas used to paint a navy,
 * which made a 40%-black card read as a visible panel in the editor and as
 * almost nothing on the display.
 */
export const DISPLAY_BACKGROUND = '#000';

/**
 * What the wall writes where a value is missing: a time that never comes
 * today, a score before kickoff, a stat a feed left out. One mark everywhere,
 * so an empty cell never reads as an em-dash on one card and "--" on the next.
 */
export const NO_VALUE = '–';

// Orientation-agnostic resolution presets.
// `short` is the smaller dimension, `long` is the larger.
// Portrait: width = short, height = long.  Landscape: width = long, height = short.
// `id` is the value the size picker's select carries; two presets may share a
// short side (1080p and the iPad), so the short side cannot name one.
export const RESOLUTION_PRESETS = [
  { id: '720', label: '720p HD', short: 720, long: 1280 },
  { id: '1080', label: '1080p Full HD', short: 1080, long: 1920 },
  { id: '1440', label: '1440p QHD', short: 1440, long: 2560 },
  { id: '2160', label: '4K UHD', short: 2160, long: 3840 },
  { id: 'ipad', label: 'iPad', short: 1080, long: 1440 },
] as const;

/**
 * The canvas for an iPad, whose screen is 4:3 where a TV's is 16:9. Its short
 * side is 1080 like the usual wall, so text comes out the same size on both.
 */
export const IPAD_CANVAS = RESOLUTION_PRESETS[4];

/** The canvas for a TV whose browser says it is smaller than its screen. */
export const TV_CANVAS = RESOLUTION_PRESETS[1];

/** Derive the wlr-randr transform value from orientation + flip. */
export function deriveDisplayTransform(
  orientation: 'portrait' | 'landscape',
  flipped: boolean,
): 'normal' | '90' | '180' | '270' {
  if (orientation === 'portrait') return flipped ? '270' : '90';
  return flipped ? '180' : 'normal';
}

// Config file path
export const CONFIG_FILE_PATH = 'data/config.json';
/** The family roster. Here, not in family-data, so code that only needs to know where the file is does not load the family store. */
export const FAMILY_FILE_PATH = 'data/family.json';

// Backgrounds directory
export const BACKGROUNDS_DIR = 'public/backgrounds';

// Weather refresh interval (5 minutes)
export const WEATHER_REFRESH_MS = 5 * 60 * 1000;

// Calendar refresh interval (5 minutes)
export const CALENDAR_REFRESH_MS = 5 * 60 * 1000;

// How often the display recomputes the host's shared-state keys
// (calendar-state.ts, weather-state.ts) between fetches. "In 12 minutes",
// "busy now" and "rain in the next 6 hours" go stale on the clock, not on
// new data, so this is a wall-clock tick rather than a refetch. One minute
// matches the granularity the values are published at; the store coalesces
// identical re-publishes, so a quiet day costs nothing downstream.
export const HOST_STATE_REPUBLISH_MS = 60 * 1000;

// Fallback for settings.calendar.daysAhead. The calendar API route and the
// client-side fetch-window computation (getCalendarFetchWindow callers) must
// agree on this value: clients omit timeMax from the URL whenever the default
// window already covers their grids, assuming the server fills in the same
// default.
export const DEFAULT_CALENDAR_DAYS_AHEAD = 7;

// Hard ceiling on a calendar window's span. Bounds two costs that scale with
// span and aren't bounded by the event cap: recurring-event expansion in the
// ICS parser, and the number of distinct cache keys (which embed the window).
// The route clamps every request to it, and the ICS feed cache never parses a
// wider window than it. The widest in-app request is a 12-week multi-week grid
// plus padding (~87 days), so this only ever clamps a hand-crafted LAN request.
export const CALENDAR_MAX_WINDOW_MS = 400 * 86400000;

// Safety cap on the merged `/api/calendar` payload. Not a user setting: the
// grids draw whatever their window holds, and list views trim themselves
// (the calendar module's agenda has its own per-module `maxEvents`). This
// only bounds a pathological feed so a Pi never parses a five-figure
// payload; `budgetEvents` keeps the nearest upcoming rows when it trips.
export const CALENDAR_FETCH_MAX_EVENTS = 2000;

// How often the editor polls GET /api/display/shared-state while a condition
// panel is open. That poll doubles as the "an editor is watching" signal, so
// the hub's interest TTL below is derived from it rather than restated: the
// two live in different files (a client hook and the server command store) and
// drifted apart would silently degrade live shared-state values to the 30s
// heartbeat with nothing erroring.
export const SHARED_STATE_POLL_MS = 5_000;

// Interest expires after three poll intervals, i.e. it survives two missed
// polls. Derived, so raising the poll cadence cannot strand the flag.
export const SHARED_STATE_INTEREST_TTL_MS = 3 * SHARED_STATE_POLL_MS;

// How often the phone's Control page asks how a wall is doing. The ask also
// tells the hub somebody is there, and the wall beats faster meanwhile
// (`phoneWatching`), so it is derived the same way: two missed asks are fine.
export const REMOTE_STATUS_POLL_MS = 5_000;
export const PHONE_INTEREST_TTL_MS = 3 * REMOTE_STATUS_POLL_MS;


// Grid snap size (in display pixels)
export const GRID_SIZE = 20;

/**
 * Narrowest viewport the drag-and-drop editor works at. Below it `/editor`
 * shows the phone hand-off screen and `/` shows the launcher instead of
 * redirecting to the editor.
 */
export const MIN_EDITOR_WIDTH = 768;

export function snapToGrid(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

// Default module sizes live on each entry in the module registry
// (`src/lib/module-registry.ts`); call `getModuleDefinition(type).defaultSize`.
// Moved out of this file so there's one source of truth per module, and so
// plugin-registered modules participate in the same lookup without an extra
// carve-out.

// Semantic text opacity tiers for consistent visual hierarchy across modules.
// 5-tier system: primary → heading → secondary → dim → tertiary
//   primary   (1.0)  main content, large values, active elements
//   heading   (0.8)  section headings (restrained, not harsh white)
//   secondary (0.6)  labels, day names, descriptions
//   dim       (0.45) supplementary data (low temps, feels-like, percentages)
//   tertiary  (0.35) muted metadata, timestamps, decorative text
export const TEXT_OPACITY = {
  primary: 1,
  heading: 0.8,
  secondary: 0.6,
  dim: 0.45,
  tertiary: 0.35,
} as const;

/**
 * The card's ink: the module's `Style > Text color`, as a CSS value.
 *
 * ModuleWrapper publishes it as `--module-ink`, so it is the card's colour
 * even on an element that sets its own `color` (a badge in the accent, an
 * event pill in the event's colour), where `currentcolor` would be that
 * element's colour instead. The pixel gate caught exactly that: a badge whose
 * background was 8% of its own faded text rather than 8% of the card's ink.
 * Outside a card (fullscreen modules paint their own theme) it falls back to
 * `currentcolor`, which is what those already inherit.
 */
export const INK = 'var(--module-ink, currentcolor)';

/**
 * The card's ink at an alpha.
 *
 * For every fill, rule, ring and placeholder that used to be a literal
 * `rgba(255,255,255,x)` and so assumed a dark card. The
 * same idea as DIVIDER, for the alphas the tiers do not cover: at the
 * default white text it resolves to exactly the old value, so nothing already
 * on a wall changes, and on a light card with dark text the element darkens
 * instead of disappearing. Ink painted on a coloured chip for contrast (a tick
 * on a filled checkbox, digits on a flip clock's own dark flap) is not this
 * and stays white on purpose, with a comment saying so.
 *
 * Not for gradient stops: a `color-mix()` stop is a non-legacy colour, which
 * switches the whole gradient to oklab interpolation and moves every pixel
 * of it. Those sites keep their literals, with a comment.
 */
export function ink(alpha: number): string {
  // `in srgb`, not oklab like DIVIDER: mixing white through oklab lands a
  // level off at anti-aliased edges, and the pixel gate caught exactly that
  // on 40 shots. In srgb white at N% is rgba(255,255,255,N/100) to the bit.
  // Lower-case keyword so the value survives a round trip through the DOM's
  // style parser unchanged (jsdom lower-cases it), which is what the unit
  // tests read back.
  // Through `mixSafe` so a browser without `color-mix()` can be handed the
  // colour; a current browser paints the mix exactly as before.
  return mixSafe(`color-mix(in srgb, ${INK} ${Math.round(alpha * 100)}%, transparent)`);
}

/**
 * `ink()` for an element that used to carry a Tailwind `white/N` class
 * (`bg-white/5`, `border-white/10`). Tailwind mixes those in oklab, and white
 * taken through oklab lands a hair off pure white, so the srgb `ink()` in
 * their place moved a handful of anti-aliased pixels by one level. Mixed the
 * way the class was, the element is the same to the pixel at the default
 * white text and still follows the card's ink on a light card.
 */
export function inkLikeTailwind(alpha: number): string {
  return mixSafe(`color-mix(in oklab, ${INK} ${Math.round(alpha * 100)}%, transparent)`);
}

// Divider/separator color tiers for consistent structural elements across modules.
//   subtle  (0.05) faint list grouping, barely-there separators
//   default (0.08) standard dividers and borders
//   visible (0.10) section separators within modules
//   strong  (0.15) emphasized borders, prominent separators
//
// Derived from `currentColor`, which is the module's own `style.textColor`, so
// a card with dark text keeps its structure instead of losing every separator.
// These were literal `rgba(255,255,255,x)` and silently assumed a dark
// background: set a light card and the dividers vanished, while the text they
// separate obeyed the setting. At the default white text these resolve to
// exactly what they always were, so no card already on a wall changes.
//
// Built on `ink()` below since the first version had two traps
// (oklab mixing lands a level off at anti-aliased edges; `currentColor` on an
// element that sets its own colour is that colour, not the card's). Same
// values, now exact at white and anchored to the card's ink.
export const DIVIDER = {
  subtle: ink(0.05),
  default: ink(0.08),
  visible: ink(0.10),
  strong: ink(0.15),
} as const;

/** The stored accent that means "no accent" for the modules that can draw without one. */
export const NO_ACCENT_COLOR = '#000000';

/** Check whether a user-configured accent color is actually set (not the default black). */
export function hasAccentColor(color: string | undefined): color is string {
  return !!color && color !== NO_ACCENT_COLOR;
}

/**
 * Resolve accent color from a module config, returning the color, whether it's
 * active, and a pre-built gradient background style for the common 135° pattern.
 */
export function resolveAccent(config: { accentColor?: string }): {
  accentColor: string;
  hasAccent: boolean;
  gradientStyle: React.CSSProperties;
} {
  const accentColor = config.accentColor ?? NO_ACCENT_COLOR;
  const hasAccent = hasAccentColor(accentColor);
  const gradientStyle: React.CSSProperties = hasAccent
    ? { background: `linear-gradient(135deg, ${withAlpha(accentColor, 0.08)}, ${withAlpha(accentColor, 0.03)})` }
    : {};
  return { accentColor, hasAccent, gradientStyle };
}

/**
 * Past this many screens the display's pagination dots collapse to a
 * "7 / 24" counter with arrows. Shared with the editor's dots guide.
 */
export const MAX_PAGINATION_DOTS = 10;
/** Pagination dot geometry, in display pixels, shared by the kiosk's
 *  PaginationDots and the editor's DotsGuide so a restyle cannot strand the
 *  guide: dot diameter, finger target per dot, gap between targets, distance
 *  of the row from the bottom edge, and the compact `‹ n / N ›` footprint. */
export const PAGINATION_DOT_PX = 10;
export const PAGINATION_HIT_PX = 44;
export const PAGINATION_GAP_PX = 8;
export const PAGINATION_BOTTOM_PX = 16;
/** Bottom padding that lifts what a full-screen module draws last clear of the dots. */
export const PAGINATION_CLEAR_PX = PAGINATION_BOTTOM_PX + PAGINATION_HIT_PX + 8;
/** What the dark plate behind the dots adds at each end of the row. */
export const PAGINATION_PLATE_PAD_PX = 6;
export const PAGINATION_COMPACT_W_PX = 158;
/** The thin progress line under the active dot: width and height in display
 *  pixels. Fills over the current screen's dwell (see PaginationDots). */
export const PAGINATION_PROGRESS_W_PX = 200;
export const PAGINATION_PROGRESS_H_PX = 3;

/**
 * Below this a news or weather screen can change before its data has
 * finished loading, so the editor's per-screen duration field shows a warning
 * under it. Advisory only: whatever is typed is saved and used. Sticky
 * screens (0) are not durations and never warn.
 */
export const SHORT_SCREEN_DURATION_MS = 10_000;

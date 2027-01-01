import type { RewardData } from '@/lib/reward-data';
import type { UpdateChannel } from '@/lib/semver';

export type BuiltinModuleType =
  | 'clock'
  | 'calendar'
  | 'weather'
  | 'countdown'
  | 'dad-joke'
  | 'text'
  | 'image'
  | 'video'
  | 'quote'
  | 'todo'
  | 'notes'
  | 'sticky-note'
  | 'greeting'
  | 'news'
  | 'fullscreen-news'
  | 'stock-ticker'
  | 'crypto'
  | 'word-of-day'
  | 'history'
  | 'moon-phase'
  | 'sunrise-sunset'
  | 'system-health'
  | 'photo-slideshow'
  | 'qr-code'
  | 'year-progress'
  | 'traffic'
  | 'sports'
  | 'air-quality'
  | 'todoist'
  | 'rain-map'
  | 'multi-month'
  | 'garbage-day'
  | 'standings'
  | 'affirmations'
  | 'date'
  | 'display-control'
  | 'quick-timer'
  | 'meal-planner'
  | 'iframe'
  | 'icon'
  | 'shape'
  | 'chore-chart'
  | 'timetable'
  | 'fullscreen-calendar'
  | 'fullscreen-chore-chart'
  | 'fullscreen-meal-planner'
  | 'fullscreen-photo'
  | 'fullscreen-weather';

type PluginModuleType = `plugin:${string}`;

export type ModuleType = BuiltinModuleType | PluginModuleType;

export interface ModuleStyle {
  /** Module opacity, 0 to 1 */
  opacity: number;
  /** Corner rounding in pixels */
  borderRadius: number;
  /** Inner padding in pixels */
  padding: number;
  /** Card background, any CSS color (e.g. `rgba(0,0,0,0.4)`) */
  backgroundColor: string;
  /** Text color, any CSS color */
  textColor: string;
  /** Font id from the built-in list below */
  fontFamily: string;
  /**
   * Text size in pixels (the smallest size, on modules that fit their text to their box). Stands as
   * it is while `textScale` is unset
   */
  fontSize: number;
  /**
   * Text size as a percent, 10 to 450, of what the module shows on its own. Unset leaves `fontSize`
   * as it is
   *
   * Text size, as a percent of what the module shows on its own (10..450):
   * the fitted size on a module that fits its text to its box, the registry
   * base pixel size everywhere else. The editor's only text-size control.
   * Absent on any module not touched since it existed, whose `fontSize` then
   * stands as it is (the size, or the floor on a fitting module), and the
   * editor shows that value as a percent. Kept apart from `fontSize` on
   * purpose: a stored pixel value must never be reinterpreted as a multiplier
   * of a fitted size (that happened once and doubled text on every wall that
   * had touched the slider).
   */
  textScale?: number;
  /**
   * One weight, 100 to 900, for all of the module's text. Unset keeps each module's own weights
   *
   * Numeric weight 100–900. Omitted = normal (400).
   */
  fontWeight?: number;
  /**
   * Centered title strip above the module content; empty or unset = no strip
   *
   * Optional centered header strip rendered at the top of the module card,
   * above the content. Empty/omitted = no strip and no reserved space
   * (layout identical to a title-less module).
   */
  title?: string;
  /**
   * Title strip text size in pixels; unset uses `fontSize`
   *
   * Title strip font size in px. Omitted = falls back to `fontSize`.
   */
  titleFontSize?: number;
  /** Blur behind the card, in pixels */
  backdropBlur: number;
  /** Border width in pixels */
  borderWidth: number;
  /** Border color, any CSS color */
  borderColor: string;
  /** Shadow size in pixels */
  shadowSize: number;
}

export interface ModulePosition {
  x: number;
  y: number;
}

export interface ModuleSize {
  w: number;
  h: number;
}

export interface ModuleSchedule {
  /**
   * Days the window opens, 0 = Sunday through 6 = Saturday. Omit for every day
   *
   * 0=Sun, 1=Mon, ... 6=Sat (omit = every day)
   */
  daysOfWeek?: number[];
  /**
   * Start, as `HH:MM`, or `sunrise` / `sunset` for that moment each day at the household's
   * location. Omit to start at midnight
   *
   * "06:00" (omit = from midnight). A sun time with no location set, or on a
   * day the sun does not rise or set, reads as omitted.
   */
  startTime?: string;
  /**
   * End, as `HH:MM`, or `sunrise` / `sunset`. Omit to end at midnight. An end earlier than the start closes the next
   * morning; an end equal to the start runs a full 24 hours
   *
   * "09:00" (omit = until midnight). An end earlier than the start closes the
   * next morning; an end equal to the start is a full 24 hours from the start,
   * which is how the editor stores a repeating window dragged out to a day.
   */
  endTime?: string;
  /**
   * Days after the start day that the window closes, 0 to 6, for one long stretch such as Monday
   * 08:00 until Thursday 20:00
   *
   * How many days after its start day the window closes. 0-6.
   *
   * Omitted, or 0, means a plain repeating window: same day, or the next
   * morning when `startTime >= endTime`. Above 0 it is one continuous stretch,
   * which the implicit wrap cannot reach. "Monday 08:00 until Thursday 20:00"
   * is `daysOfWeek: [1]`, `startTime: '08:00'`, `endTime: '20:00'`,
   * `endDayOffset: 3`.
   *
   * The editor treats a value above 0 as the stretch shape and gives it exactly
   * one start day, so its windows cannot repeat into each other. An
   * out-of-range or fractional value is ignored rather than trusted.
   */
  endDayOffset?: number;
  /**
   * Hide during the window instead of showing
   *
   * if true, HIDE during this window instead of show
   */
  invert?: boolean;
}

/**
 * Declarative condition over shared-state keys (see `shared-state-store.ts`).
 * A closed, serializable union by design (no templates) so conditions stay
 * visually editable, validatable, and dependency-trackable. Mirrors Home
 * Assistant's conditional schema.
 */
export type VisibilityCondition =
  | {
      /** Compares a published value as text */
      kind: 'state';
      /** Key of the published value */
      sourceKey: string;
      /** Holds when the value is this text, or one of these */
      equals?: string | string[];
      /** Holds when the value is not this text, nor any of these */
      notEquals?: string | string[];
    }
  | {
      /** Compares a published value as a number */
      kind: 'numeric';
      /** Key of the published value */
      sourceKey: string;
      /** Holds when the value is greater than this */
      above?: number;
      /**
       * Count a value equal to `above` as holding
       *
       * When true, `above` is an inclusive bound (>=) instead of strict (>).
       */
      aboveInclusive?: boolean;
      /** Holds when the value is less than this */
      below?: number;
      /**
       * Count a value equal to `below` as holding
       *
       * When true, `below` is an inclusive bound (<=) instead of strict (<).
       */
      belowInclusive?: boolean;
    }
  | {
      /**
       * A day-and-time window on the display's clock, with the same fields as ModuleSchedule. It
       * reads no published value, so it never waits on one
       *
       * Local time-of-day / day-of-week gate: no shared-state key, so it fences
       * a condition tree (or a rule) by the clock ("doorbell takeover only
       * 07:00–21:00"). Fields mirror `ModuleSchedule` exactly (same HH:MM format,
       * same 0=Sun day numbering, same overnight-window semantics where
       * start > end wraps past midnight). Evaluated against the display's
       * configured timezone, like every other schedule. All fields absent means
       * "always true". Never evaluates to unknown, so it does not trip
       * `whenUnknown`.
       */
      kind: 'time';
      /**
       * Days the window opens, 0 = Sunday through 6 = Saturday. Omit for every day
       *
       * 0=Sun … 6=Sat (omit / empty = every day)
       */
      daysOfWeek?: number[];
      /**
       * Start, as `HH:MM`, or `sunrise` / `sunset`. Omit to start at midnight
       *
       * "07:00" (omit = from midnight)
       */
      startTime?: string;
      /**
       * End, as `HH:MM`, or `sunrise` / `sunset`. Omit to end at midnight
       *
       * "21:00" (omit = until midnight)
       */
      endTime?: string;
      /**
       * Days after the start day that the window closes, as in ModuleSchedule
       *
       * Days after the start day that the window closes, exactly as `ModuleSchedule.endDayOffset`.
       */
      endDayOffset?: number;
    }
  | {
      /** Holds when every condition inside it holds */
      kind: 'and';
      /** The conditions in the group */
      conditions: VisibilityCondition[];
    }
  | {
      /** Holds when any condition inside it holds */
      kind: 'or';
      /** The conditions in the group */
      conditions: VisibilityCondition[];
    }
  | {
      /** Holds when none of the conditions inside it hold */
      kind: 'not';
      /** The conditions in the group */
      conditions: VisibilityCondition[];
    };

export interface ModuleVisibility {
  /**
   * Conditions that must all hold for the module to show (see VisibilityCondition)
   *
   * Implicit AND across the array (Home Assistant semantics). Met → show, unmet → hide.
   */
  conditions: VisibilityCondition[];
  /**
   * What to do while a value the conditions read has not been published yet: `hide` or `show`
   *
   * Outcome while ANY referenced key is not yet published (default 'hide').
   * This is an all-or-nothing gate evaluated before the condition tree, so
   * the boolean algebra never sees a three-valued input.
   *
   * @default "hide"
   */
  whenUnknown?: 'hide' | 'show';
}

export interface ModuleInstance {
  /** Unique ID */
  id: string;
  /**
   * Set to `false` to hide the module on the display without deleting it; the editor still shows
   * it, dimmed
   *
   * When `false`, the module is excluded from the live display, prefetch,
   * and schedule evaluation. The module is still rendered (dimmed) in the
   * editor so users can re-enable it. Omitted / `true` = enabled.
   * Mirrors `Screen.enabled`.
   *
   * @default true
   */
  enabled?: boolean;
  /** Module type, such as `clock`, or `plugin:<name>` for an add-on */
  type: ModuleType;
  /** Top-left corner in pixels: `{ x, y }` */
  position: ModulePosition;
  /** Width and height in pixels: `{ w, h }` */
  size: ModuleSize;
  /** Stacking order; higher draws on top */
  zIndex: number;
  /**
   * The module's own settings, listed module by module in the [Module
   * Reference](/docs/module-reference)
   */
  config: Record<string, unknown>;
  /** Card styling (see ModuleStyle) */
  style: ModuleStyle;
  /**
   * Keep the module where it is in the editor: it cannot be moved, resized or deleted until unlocked
   *
   * An editor rule only (`src/lib/layout-lock.ts`); the display never reads
   * it. Omitted = not locked.
   */
  locked?: boolean;
  /** Only show the module during these days and times (see ModuleSchedule) */
  schedule?: ModuleSchedule;
  /**
   * Only show the module while live values meet these conditions (see ModuleVisibility)
   *
   * Conditional visibility over shared state, AND-combined with schedule + enabled.
   */
  visibility?: ModuleVisibility;
  /**
   * Never draw the module; run it in the background instead, so the values it publishes keep
   * updating while other screens show
   *
   * When true, this instance never renders on screen; it mounts once in the
   * hidden BackgroundProviderLayer so its data loop (and any state it
   * publishes) survives screen rotation. Background-ONLY, not "also run in
   * background": a user who wants the module visible adds a second,
   * un-flagged instance.
   */
  backgroundProvider?: boolean;
  /**
   * Show the module on every screen of this display, on top of whatever is there, and keep it in
   * place while the screens change
   *
   * When true, the display draws this instance once in a layer above the
   * rotating canvas (PinnedModuleLayer) instead of on its home screen, so it
   * never remounts on rotation and holds still through the screen
   * transition. The home screen still owns it: position, size, style,
   * schedule and conditions all apply as usual. Exclusive with
   * `backgroundProvider`.
   *
   * @default false
   */
  showOnEveryScreen?: boolean;
  /**
   * Draw a button under the module that opens this screen (its id) when tapped. The button carries
   * the screen's name. Unset means no button
   *
   * The screen must be on the same display and must not be the module's own
   * screen (`validateDisplays`). Deleting the screen clears the field
   * (`pruneDanglingScreenRefs`, `withoutDanglingScreenRefs`). The module's
   * box on the wall draws the button (`OpenScreenButton`); the card frame
   * makes room for it. Opening a screen that takes its turn jumps the
   * rotation there; opening one that shows only when opened pins it until
   * that screen's quiet time (`Screen.goBackAfterMs`) runs out or someone
   * moves on.
   */
  openButtonScreen?: string;
  /**
   * How a tap opens `openButtonScreen`: `button` draws the button under the module, `card` makes
   * a tap anywhere on the card open it, with a small arrow in the corner instead of a button. Unset
   * means `button`
   *
   * `card` applies only to module types that take no taps of their own
   * (`canOpenWithCard` in `src/lib/open-button.ts`, from the registry's
   * `takesTaps`); on any other type it is read as `button`, so a card never
   * has two meanings for one touch.
   */
  openWith?: 'button' | 'card';
}

/**
 * Where a stream of pictures comes from: a library folder or a few chosen library pictures, an
 * Immich library, an iCloud shared album, a OneDrive folder, an Unsplash search, collection or
 * picked photos, NASA's Astronomy Picture of the Day, paintings from open museum collections, or
 * the walls that come with Home Screens.
 * Photo Slideshow, Full-screen Photo and background rotation all use it
 *
 * One rules file (src/lib/photo-source.ts) says what each kind needs and
 * offers, and one adapter per kind (src/lib/photo-sources/) reads it.
 * Google Photos is not a kind: its API only allows importing picked photos
 * into the library, so it lands in a library folder. Inside a kind, picked
 * pictures win over a collection, and a collection over the filters or the
 * search words; the editor clears the other fields when the mode changes.
 */
export type PhotoSource =
  | {
      /** A folder in your media library, or a few pictures chosen from it */
      kind: 'library';
      /** Library folder to show; empty for the top level */
      folder: string;
      /**
       * Only these pictures (library paths such as `holiday/beach.jpg`); when set, the folder is not read
       *
       * Paths relative to the library root, never serve URLs.
       */
      pictures?: string[];
    }
  | {
      /** Your Immich photo library (needs the Immich address and key in Settings > API keys) */
      kind: 'immich';
      /** Only photos in any of these Immich albums */
      albumIds?: string[];
      /** Only photos showing at least one of these people (faces Immich recognized) */
      personIds?: string[];
      /** Leave out photos showing any of these people */
      excludePersonIds?: string[];
      /**
       * Only photos marked as favorites in Immich
       *
       * @default false
       */
      favoritesOnly?: boolean;
      /** Only these photos, picked one by one (Immich asset ids); when set, the filters are not used */
      assetIds?: string[];
    }
  | {
      /** A public iCloud shared album; no key needed */
      kind: 'icloud';
      /**
       * The album's public link (`icloud.com/sharedalbum/#TOKEN` or a `photos.icloud.com/shared/album` link)
       *
       * A bare token is accepted too (icloud-parse.ts).
       */
      albumUrl: string;
    }
  | {
      /** A folder in OneDrive (needs a one-time Microsoft sign-in) */
      kind: 'onedrive';
      /**
       * The OneDrive folder, and everything inside it
       *
       * Graph driveItem ID: stable across renames.
       */
      folderId: string;
      /**
       * Folder name as shown in the editor; display only
       *
       * Captured at pick time. The ID is authoritative.
       */
      folderName?: string;
    }
  | {
      /** Free stock photos from Unsplash (needs an Unsplash key in Settings > API keys) */
      kind: 'unsplash';
      /** Search words, in English (for example `mountains lake`) */
      query: string;
      /** Only photos from these Unsplash collections (collection ids); when set, the search words are not used */
      collections?: string[];
      /** Only these photos, picked one by one (Unsplash photo ids); when set, nothing else is used */
      photoIds?: string[];
    }
  | {
      /** NASA's Astronomy Picture of the Day, newest first; no key needed */
      kind: 'nasa';
    }
  | {
      /**
       * Paintings from Home Screens' own collection of landscapes, seascapes, city views and still lifes; no key needed
       *
       * The collection ships with Home Screens (`src/lib/photo-sources/art-collection.json`): public-domain paintings
       * from museums around the world, each one looked at before it was added. The fields below narrow it down.
       */
      kind: 'art';
      /**
       * Only paintings by this artist (for example `Claude Monet`)
       *
       * Free text, matched against the artist's name; part of a name is enough. Empty or unset means any artist.
       */
      artist?: string;
      /**
       * Only paintings made in or after this year
       *
       * A whole year, 0 to 2100. Unset means no earliest year.
       */
      fromYear?: number;
      /**
       * Only paintings made in or before this year
       *
       * A whole year, 0 to 2100. Unset means no latest year.
       */
      toYear?: number;
      /**
       * Only paintings of these subjects
       *
       * Any of `famous`, `landscape`, `seascape`, `cityscape` and `still-life`; a painting of any one of them matches. Unset or empty means every subject.
       */
      genres?: ArtGenre[];
      /**
       * Only paintings shaped like this
       *
       * `portrait` is taller than wide, `landscape` wider than tall, `any` (the default) takes both.
       */
      orientation?: ArtOrientation;
      /**
       * How far a painting's shape may differ from the screen's before it is skipped
       *
       * A fraction of the aspect ratio, 0 to 1. Unset means any shape is welcome. Smaller is stricter.
       */
      aspectTolerance?: number;
      /**
       * How large a painting is on the screen
       *
       * `room` leaves wall around it, `large` makes it as large as fits with nothing cropped, `fill` fills the screen and crops
       * the edges. Unset means `room`.
       * Applies to a rotating background; a slideshow or full-screen photo fits pictures by its own setting.
       */
      size?: ArtSize;
      /**
       * What shows where the painting does not reach
       *
       * A wall in `charcoal`, `warm-white`, `sage`, or `painting` for a soft colour taken from the painting itself; `blur` for a
       * darkened, blurred copy of the painting; `dark` for near-black. Unset means `charcoal`. Not used when the painting or its mat fills the screen.
       */
      wall?: ArtWall;
      /**
       * The colour of the mat around the painting
       *
       * `cream`, `white`, `charcoal` or `none`. With no frame the mat fills the screen, and can be `painting`, a soft colour
       * taken from the painting itself. Unset means `cream`. Not used when the painting fills the screen.
       */
      mat?: ArtMat;
      /**
       * The frame around the painting
       *
       * `black`, `oak`, `gold`, `white` or `none`. Unset means `black`. Not used when the painting fills the screen.
       */
      frame?: ArtFrame;
      /**
       * Whether a museum label with the title, artist, year and museum is shown
       *
       * `brief` shows it for the first 15 seconds of each painting, `always` keeps it up, `off` never shows it.
       * Unset means `brief`. The small caption in the corner shows whenever the label does not.
       */
      label?: ArtLabel;
      /**
       * A faint canvas weave over the painting
       *
       * Unset means on. Used when the painting has a frame or a mat.
       */
      texture?: boolean;
      /**
       * Let a painting that fills the screen grow and slide very slowly for its first minute
       *
       * Unset means off. Only used when `size` is `fill`.
       */
      drift?: boolean;
    }
  | {
      /**
       * Walls that come with Home Screens, for a rotating background only
       *
       * Never offered to the photo modules (`offeredFor`).
       */
      kind: 'wall';
      /** Which group of walls: the plain colors or the patterns */
      group: 'color' | 'pattern';
      /** The walls from that group to rotate through (their ids); none chosen means nothing from the group */
      ids: string[];
    };

/** The subjects the `art` source can be narrowed to: the ones its collection is made of */
export type ArtGenre = 'famous' | 'landscape' | 'seascape' | 'cityscape' | 'still-life';
/** Which paintings by shape the `art` source takes */
export type ArtOrientation = 'portrait' | 'landscape' | 'any';
/** When a screen's background is warmed and dimmed (see Screen.eveningLight) */
export interface EveningLight {
  /** `sunset`, or a time as `HH:MM` */
  from: string;
  /** A time as `HH:MM` */
  until: string;
}

/** When a screen shows only its picture (see Screen.artMode) */
export interface ArtMode {
  /** Start of the hours, as `HH:MM`; with `until`, or neither */
  from?: string;
  /** End of the hours, as `HH:MM` */
  until?: string;
  /** Hide the screen dots too while art mode is on */
  hideDots?: boolean;
}

/** How large a painting is on the screen */
export type ArtSize = 'room' | 'large' | 'fill';
/** What shows behind a painting */
export type ArtWall = 'charcoal' | 'warm-white' | 'sage' | 'painting' | 'blur' | 'dark';
/** The mat around a painting */
export type ArtMat = 'cream' | 'white' | 'charcoal' | 'painting' | 'none';
/** The frame around a painting */
export type ArtFrame = 'black' | 'oak' | 'gold' | 'white' | 'none';
/** When a painting's museum label is shown */
export type ArtLabel = 'brief' | 'always' | 'off';

export interface BackgroundRotation {
  /** Minutes between pictures */
  intervalMinutes: number;
  /**
   * Where the pictures come from (see PhotoSource): one entry per source, drawn from in turn. An empty
   * list means the screen keeps its own picture. A background is always a still picture, so videos
   * in a source are skipped
   */
  sources: PhotoSource[];
}

/** Overlay dimming/vignette drawn over a screen's background, between the image and its modules */
export interface BackgroundShade {
  /** Turn the shade on */
  enabled: boolean;
  /** How the shade is shaped over the background */
  style: 'even' | 'topBottom' | 'edges' | 'both';
  /** Overlay intensity, 0-100 */
  strength: number;
  /** Shade color (hex or rgb()) */
  color: string;
}

/**
 * Small adjustments to the picture behind a screen, as percentages of the
 * picture as it is. A field that is not set leaves that part of the picture
 * alone, so an empty object and no object mean the same thing.
 *
 * Only the fields a person has moved off their default are stored
 * (`withBackgroundEffects`); the wall turns the set into one CSS `filter` on
 * the background layer alone, never on the modules over it.
 */
export interface BackgroundEffects {
  /** How bright the picture is, 0 to 200; 100 leaves it as it is */
  brightness?: number;
  /** How strong the contrast is, 0 to 200; 100 leaves it as it is */
  contrast?: number;
  /** How vivid the colors are, 0 to 200; 100 leaves it as it is */
  saturation?: number;
  /** A warm (positive) or cool (negative) tint, -100 to 100; 0 adds none */
  warmth?: number;
}

/**
 * How a screen gets on the wall: `turn` takes its turn in the rotation,
 * `opened` waits out of the rotation until something opens it.
 */
export type ScreenRotationMode = 'turn' | 'opened';

/**
 * How the way back from an opened screen is drawn: `banner` is a bar across the bottom that the
 * screen's content stops above, `small` an arrow button in a corner that floats over the content,
 * `none` nothing at all.
 */
export type BackButtonLook = 'banner' | 'small' | 'none';

/** The corner a small back button sits in. */
export type BackButtonCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

/** The way back from a screen that shows only when opened (see Screen.backButton) */
export interface ScreenBackButton {
  /**
   * `banner` (the default) is a bar across the bottom, `small` an arrow button in a corner, `none`
   * no button
   *
   * `none` is honoured only while the screen has another way out
   * (`resolveBackLook` in `src/lib/on-demand-screen.ts`); otherwise the wall
   * draws the small button, so a display cannot be left stuck on a screen.
   */
  look?: BackButtonLook;
  /**
   * The corner a small button sits in. Unset means bottom left
   *
   * It moves along its edge to keep clear of a module shown on every screen
   * (`backChipPlace`).
   */
  corner?: BackButtonCorner;
}

export interface Screen {
  /** Unique ID */
  id: string;
  /** Name shown in the editor */
  name: string;
  /**
   * Whether the screen is in the rotation
   *
   * Off hides the screen from the rotation, open buttons, dock buttons, the
   * rules and the phone. The one exception is the screensaver
   * (`ScreensaverSettings.screenId`), which may name a switched-off screen.
   *
   * @default true
   */
  enabled?: boolean;
  /**
   * Keep every module on the screen where it is in the editor: none can be moved, resized or deleted, and none added, until unlocked
   *
   * An editor rule only (`src/lib/layout-lock.ts`); the display never reads
   * it. Omitted = not locked.
   */
  layoutLocked?: boolean;
  /** Background image path; empty for none */
  backgroundImage: string;
  /** Rotating background images (see BackgroundRotation) */
  backgroundRotation?: BackgroundRotation;
  /** Dim/vignette overlay drawn over the background (see BackgroundShade) */
  shade?: BackgroundShade;
  /** Brightness, contrast, color and warmth adjustments to the background picture (see BackgroundEffects) */
  effects?: BackgroundEffects;
  /**
   * Warm and dim the background in the evening, so a picture looks like paper and not a lit screen
   *
   * `from` is `sunset` (needs the household's location; 8 PM without one) or a time as `HH:MM`, `until` a time as
   * `HH:MM` the next morning. Unset means off. The modules over the background are left as they are.
   */
  eveningLight?: EveningLight;
  /**
   * Art mode: hide this screen's modules and show only its picture and label
   *
   * An empty object means always. With `from` and `until` (both `HH:MM`) the modules are hidden only between those
   * times, which may run past midnight. Unset means off.
   */
  artMode?: ArtMode;
  /** The modules on this screen (see ModuleInstance) */
  modules: ModuleInstance[];
  /**
   * How long this screen shows, in milliseconds. Unset uses the display's rotation interval; `0`
   * keeps the screen up until someone moves on
   *
   * Optional override for auto-rotation duration, in milliseconds.
   * - undefined (default): inherit settings.rotationIntervalMs (after any display override).
   * - 0: sticky: auto-rotation is disabled on this screen (manual advance only).
   * - positive integer: this screen auto-advances after exactly this many ms.
   */
  rotationDurationMs?: number;
  /**
   * `turn` (the default) takes its turn with the other screens; `opened` keeps the screen out of
   * the rotation and shows it only when a module's open button, a display rule or a dock button
   * opens it
   *
   * An `opened` screen stays in `enabledScreens` (rules and the dock can
   * reach it) but never in the rotation list. `enabled: false` still means
   * off for everything but the screensaver. How long it stays once opened is `goBackAfterMs`.
   */
  rotation?: ScreenRotationMode;
  /**
   * For a screen that shows only when opened: how long it stays with nobody touching it, in
   * milliseconds, before the display goes back to where it was. Unset means two minutes; `0`
   * stays until someone taps Back
   *
   * Any touch on the screen starts the count again. One number for every way
   * of opening the screen (a module's open button, a dock button, a rule, a
   * phone command); the module's Open button section edits it in place.
   * Read by ScreenRotator through `resolveGoBackAfterMs`.
   */
  goBackAfterMs?: number;
  /**
   * For a screen that shows only when opened: how the way back is drawn on the wall (see
   * ScreenBackButton). Unset means the wide bar along the bottom
   */
  backButton?: ScreenBackButton;
  /**
   * Only put this screen in the rotation during these days and times (see ModuleSchedule). When no
   * scheduled screen matches, every enabled screen shows
   *
   * When present, screen only rotates in during matching days/times.
   */
  schedule?: ModuleSchedule;
  /**
   * Only put this screen in the rotation while live values meet these conditions (see
   * ModuleVisibility). Works together with the on/off switch and the schedule: all three must
   * agree. When no screen is left, every enabled screen shows
   *
   * Same tree, evaluator and `whenUnknown` gate as `ModuleInstance.visibility`,
   * applied by ScreenRotator in the same filter as `schedule`, before profile
   * resolution. A `showScreen` rule can still pin a screen these conditions
   * keep out of the rotation.
   */
  visibility?: ModuleVisibility;
}

export interface WeatherSettings {
  /** Weather data source */
  provider: 'openweathermap' | 'weatherapi' | 'pirateweather' | 'noaa' | 'open-meteo' | 'yr' | 'smhi' | 'metoffice' | 'envcanada';
  /** `metric` or `imperial` */
  units: 'metric' | 'imperial';
  /**
   * Rain map radar server: any LibreWXR server. Blank uses the public one
   *
   * Radar server the rain map reads from: any LibreWXR (RainViewer v2
   * compatible) instance. Absent or blank = the public LibreWXR server
   * (`DEFAULT_RADAR_SERVER_URL`); set it to point at a self-hosted copy.
   */
  radarServerUrl?: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location?: string;
  description?: string;
  allDay: boolean;
  calendarColor?: string;
  /**
   * The calendar's colour, set only when `calendarColor` is the event's own
   * (Google lets one event be coloured apart from its calendar). Legends and
   * per-calendar rows read `sourceColor ?? calendarColor`, so a few coloured
   * events never repaint their calendar. The household's colour for the
   * calendar (`calendarOverrides`) replaces this and leaves `calendarColor`.
   */
  sourceColor?: string;
  sourceId?: string;
  sourceName?: string;
  /** Set by the birthday/holiday sources; absent means a plain event. */
  kind?: 'birthday' | 'holiday' | 'event';
  /** Birthday only: the person's birth year, when the source can determine it. */
  birthYear?: number;
  /**
   * Render-time decorations stamped by a module's event rules
   * (`applyEventRules`); never set by a source. `icon` replaces the color
   * dot / kind glyph, `opacity` multiplies whatever fade the view applies.
   */
  icon?: string;
  opacity?: number;
  /**
   * Set by a source that can be written (Google today): this account may
   * change events on the event's calendar. The household's own switches
   * decide `canEdit` on top of it.
   */
  writable?: boolean;
  /** Part of a repeating series; `seriesId` names the series where the source has one (Google). */
  repeats?: boolean;
  seriesId?: string;
  /**
   * The source's own address for the event, sent back with a change: the
   * iCloud calendar object's path. Only on events with `canEdit`.
   */
  sourceRef?: string;
  /**
   * The source's version of the event, sent back with a change so a newer
   * edit made elsewhere is never overwritten. Only on events with `canEdit`.
   */
  etag?: string;
  /** The phone and the wall may offer Change and Remove for this event. */
  canEdit?: boolean;
}

/**
 * What a household has changed about one calendar source: the name it is
 * shown under and the colour it is drawn in.
 */
export interface CalendarOverride {
  /** Shown instead of the source's name. Empty or absent keeps the original. */
  name?: string;
  /** Shown instead of the source's colour, as `#rrggbb`. Absent keeps the original. */
  color?: string;
}

export interface ICalSource {
  /** Unique ID */
  id: string;
  /** Always `ical` */
  type: 'ical';
  /** Name shown in the editor and in calendar legends */
  name: string;
  /** Feed address */
  url: string;
  /** Color for this calendar's events */
  color: string;
  /** Whether the feed is shown */
  enabled: boolean;
  /**
   * Let the hub fetch this feed from an address on the home network, for a self-hosted calendar
   * server
   *
   * Let the hub fetch this calendar from a home-network address (self-hosted calendar servers).
   */
  homeNetwork?: boolean;
  /**
   * Your own email address on this calendar. While **Hide events you declined** is on, events this
   * address said no to are left out. Absent means nothing is hidden from this feed
   */
  myEmail?: string;
}

export interface ICloudSource {
  /** Unique ID */
  id: string;
  /**
   * The connected iCloud account, from `data/icloud-accounts.json`. Passwords never live in the
   * config
   *
   * ICloudAccount.id in data/icloud-accounts.json (credentials never live in config)
   */
  accountId: string;
  /**
   * `calendar` for a calendar, `birthdays` for your contacts' birthdays
   *
   * 'calendar' = a CalDAV calendar; 'birthdays' = contact birthdays via CardDAV
   */
  kind: 'calendar' | 'birthdays';
  /**
   * The calendar's address; empty for `birthdays`
   *
   * CalDAV calendar URL; empty for kind 'birthdays'
   */
  url: string;
  /** Calendar name */
  name: string;
  /** Calendar color, kept from iCloud */
  color: string;
  /** Whether the calendar is shown */
  enabled: boolean;
}

/**
 * A household member for the per-person calendar views (family grid, free
 * time). `sourceIds` are the calendar sources (Google id, iCal/iCloud id)
 * whose events belong to this person; a source assigned to nobody is shared
 * by everyone. Optional, so a household that never sets people up still gets
 * the per-source fallback those views render.
 */
export interface CalendarPerson {
  id: string;
  name: string;
  color: string;
  sourceIds: string[];
}

export interface CalendarSettings {
  /** Google calendars to show */
  googleCalendarIds: string[];
  /**
   * Which calendars keep their rows on a day with more events than fit, most
   * wanted first
   *
   * A day on the wall is a fixed number of rows, so something decides which
   * events survive the cap. Going by time alone that decision is arbitrary: a
   * 7am bin collection pushes a birthday off the bottom. Listing the calendars
   * that matter first means those are the ones that stay. The rows that are
   * kept still read in time order.
   *
   * Holds source ids. A calendar missing from the list comes after every
   * listed one, so putting one calendar at the top is a complete instruction
   * rather than the start of ranking them all.
   */
  calendarOrder?: string[];

  /**
   * The colours offered when a calendar is recoloured with the Color button
   * in the wall's Calendars sheet
   *
   * Eight colours, in the order the sheet lays them out, the same ones
   * Settings offers each calendar. Absent means those defaults. A household
   * that keeps every calendar in greens and blues can put the shades it
   * actually uses in reach, instead of hunting the same few each time.
   *
   * Short, overlong or malformed lists are not rejected: each slot falls back
   * to its own default, so one bad colour costs that swatch and nothing else.
   */
  swatches?: string[];

  /**
   * Your own name and color for a Google or iCloud calendar, shown instead of the ones it comes
   * with
   *
   * Keyed by source id: a Google calendar id or an iCloud source id. Calendar
   * links have their own `name` and `color` and need none. An absent entry,
   * or an absent field within one, keeps the provider's value. Every place
   * that names a calendar reads it through `calendarLook`
   * (`src/lib/calendar-overrides.ts`), and the calendar route applies it to
   * events, so a change reaches the wall, the pickers and the add-event
   * forms alike. A change bumps the calendar revision (`updateConfigAtomic`,
   * and any journal that rewrites config.json, such as a restore). An entry
   * stays when its calendar is unticked or signed out of; only Reset removes
   * it.
   */
  calendarOverrides?: Record<string, CalendarOverride>;
  /** iCal (ICS) feeds (see ICalSource) */
  icalSources: ICalSource[];
  /** iCloud calendars picked from connected accounts (see ICloudSource) */
  icloudSources?: ICloudSource[];
  /**
   * An older list of people and their calendars, kept only until it has been moved onto the family
   * list
   *
   * Legacy input, preserved until the family migration durably folds it.
   */
  people?: CalendarPerson[];
  /**
   * Whose calendars are whose: a family member ID to the calendar source IDs that belong to them. A
   * calendar nobody claims is shared by the household
   *
   * Calendar ownership keyed by the shared family member id.
   */
  personSources?: Record<string, string[]>;
  /** How many days ahead to fetch events */
  daysAhead: number;
  /**
   * Country for public holidays, as a two-letter ISO code (e.g. `US`)
   *
   * ISO 3166-1 alpha-2 country code (e.g. 'US')
   */
  holidayCountry?: string;
  /**
   * Skip events you said no to. Google and iCloud calendars know who you are; a calendar link
   * needs your email on it (see `ICalSource.myEmail`)
   */
  hideDeclined?: boolean;
  /**
   * Adding, changing and removing events from the phone and the wall (see CalendarEventEntry).
   * Absent means off
   */
  eventEntry?: CalendarEventEntry;
}

/** Adding, changing and removing calendar events from Home Screens */
export interface CalendarEventEntry {
  /**
   * Let Home Screens add and change events. Google calendars need one more Google sign-in to allow
   * it; iCloud calendars need nothing more
   */
  enabled: boolean;
  /**
   * The calendars events can go on: Google calendar IDs and iCloud calendar IDs. Only calendars the
   * screens show, and that this account may change, are used
   */
  calendarIds: string[];
  /** The calendar a new event starts on. Absent means the first one listed */
  defaultCalendarId?: string;
  /**
   * How long a new event lasts until someone changes it, in minutes: 30, 60, 90 or 120. Absent
   * means 60
   */
  defaultMinutes?: number;
}

export interface SleepSettings {
  /** Turn dimming and sleep on */
  enabled: boolean;
  /**
   * Dim, then sleep, after a stretch with no touches. The schedules below run either way
   *
   * Gates the idle-inactivity dim/sleep machinery only; schedules below run
   * regardless. Absent means true: every config saved before this field
   * existed had idle dimming on, so absence must keep behaving that way.
   *
   * @default true
   */
  idleDimEnabled?: boolean;
  /** Minutes without a touch before the display dims */
  dimAfterMinutes: number;
  /** Minutes without a touch before the display sleeps */
  sleepAfterMinutes: number;
  /** Brightness while dimmed, 0 to 100 */
  dimBrightness: number;
  /** A daily window to stay dimmed: `startTime` and `endTime` as `HH:MM` */
  dimSchedule?: {
    startTime: string; // "23:00"
    endTime: string;   // "06:00"
  };
  /** A daily window to sleep: `startTime` and `endTime` as `HH:MM` */
  schedule?: {
    startTime: string; // "23:00"
    endTime: string;   // "06:00"
  };
  /**
   * How long a wake-up during a scheduled dim or sleep window keeps the display on, in minutes; `0`
   * = not at all
   *
   * How long an explicit wake (touch, remote wake button, remote navigation,
   * a remote brightness command) keeps the display awake when it lands
   * inside an active sleep/dim schedule window, before the schedule
   * re-asserts. Absent means DEFAULT_WAKE_HOLD_MINUTES; 0 means no hold (the
   * schedule re-asserts on the next 10s tick). The hold is only ever armed
   * inside a schedule window, so idle dimming timing stays governed by
   * dimAfterMinutes alone.
   *
   * @default 5
   */
  wakeHoldMinutes?: number;
  /**
   * Also switch the screen's power off while asleep (Raspberry Pi kiosks only)
   *
   * Cut power to the panel itself (not just paint black) while the display
   * is asleep. Opt-in, absent means false: it depends on a Raspberry Pi
   * kiosk running the power agent, and some monitors never come back from
   * a signal loss without help. Only `asleep` cuts power; `dimmed` keeps
   * the panel on because the screensaver is meant to be seen.
   *
   * @default false
   */
  panelPowerOff?: boolean;
}

export type ScreensaverMode = 'clock' | 'blank' | 'screen';

export interface ScreensaverSettings {
  /**
   * What the display shows while it dims by itself: `clock` (a drifting clock), `blank`, or
   * `screen` (one of the display's own screens, named by `screenId`)
   */
  mode: ScreensaverMode;
  /**
   * For `screen`: the ID of the screen to rest on, from the same display. It may be a screen that
   * is switched off, which then shows as the screensaver and nowhere else. A screen that is not
   * found shows the clock
   *
   * Read through `screensaverScreen` (`src/lib/screensaver-screen.ts`). The
   * first touch wakes the display and it goes back to the screen it left.
   * Never cleared when the screen is deleted: the editor says the screen is
   * gone and offers another, and an undone delete finds it still picked.
   */
  screenId?: string;
}

export type TransitionEffect =
  | 'fade' | 'slide' | 'slide-up' | 'zoom'
  | 'flip' | 'blur' | 'crossfade' | 'none';

export type AlertType = 'info' | 'warning' | 'urgent';

export interface AlertSettings {
  /** Show alerts sent to the display */
  enabled: boolean;
  /** Where alerts appear: `top` or `bottom` */
  position: 'top' | 'bottom';
  /** Most alerts shown at once */
  maxVisible: number;
  /**
   * How long an alert stays up, in milliseconds; `0` = each alert type's own default
   *
   * ms: 0 means use per-type defaults
   */
  defaultDuration: number;
  /**
   * Size of the alerts, 0.75 to 2
   *
   * 0.75–2.0, default 1.0
   *
   * @default 1
   */
  scale?: number;
}

export interface BackupReminderSettings {
  /**
   * Remind you when a backup is overdue. A new install starts with it on; a saved config without it reads as off
   *
   * @default false
   */
  enabled: boolean;
  /**
   * Days between reminders
   *
   * default 7
   *
   * @default 7
   */
  intervalDays: number;
}

export interface UpdateNotificationSettings {
  /** Show a banner when a new release is available */
  enabled: boolean;
}

export interface AutoUpdateSettings {
  /**
   * Install new versions from the chosen update channel by itself, once a day. Only moves forward,
   * and never retries a version that did not start
   *
   * @default false
   */
  enabled: boolean;
  /**
   * Time of day to check and install, as `HH:MM` in the display timezone
   *
   * @default "04:00"
   */
  time?: string;
}

/** How often an automatic backup is saved: one day, seven days or thirty days after the last good one. */
export type AutoBackupFrequency = 'day' | 'week' | 'month';

export interface AutoBackupSettings {
  /**
   * Save a backup on the hub by itself on a schedule, keeping the newest ones. A new install starts with it on; a
   * saved config without it reads as off
   *
   * @default false
   */
  enabled: boolean;
  /**
   * How often to back up: every day, every week or every month, counted from the last backup that worked
   *
   * @default "day"
   */
  every?: AutoBackupFrequency;
  /**
   * Time of day to back up, as `HH:MM` in the display timezone. A hub that was off at that time backs up
   * as soon as it is on again
   *
   * @default "03:00"
   */
  time?: string;
  /**
   * How many backups to keep on the hub, and in the storage folder when one is set up. Older ones are
   * removed
   *
   * Whole number from 1 to 30.
   *
   * @default 7
   */
  keep?: number;
  /**
   * Which pictures each backup carries: none, only the ones the screens use, or the whole picture library.
   * A backup with pictures is a zip file
   *
   * @default "off"
   */
  pictures?: 'off' | 'used' | 'all';
  /**
   * Include keys and connected accounts, always locked with the backup password saved on the hub. Needs
   * an editor password
   *
   * @default false
   */
  includeKeys?: boolean;
}

/** Which Google app signs the household in once it has saved its own: its own, or Home Screens'. */
export type GoogleAppPreference = 'own' | 'hosted';

export interface GlobalSettings {
  /**
   * Paintings the household does not want to see again
   *
   * Wikidata ids of paintings from the art collection, added from the phone's "Don't show again". They are left out
   * of every slideshow and rotating background. Unset means none.
   */
  artHidden?: string[];
  /**
   * What the family calls this Home Screens
   *
   * Phones and the website show this name. Unset means the main display's name, or the computer's name on the
   * network while there are no displays. Adding the first display writes down the name in use, so the home keeps it.
   */
  homeName?: string;
  /**
   * How long each screen shows before the next one, in milliseconds. `0` turns automatic rotation
   * off: the display stays on a screen until someone taps, swipes or sends it somewhere
   *
   * 0 wins over a screen's own `rotationDurationMs` (see resolveScreenDuration).
   */
  rotationIntervalMs: number;
  /** Canvas width in pixels */
  displayWidth: number;
  /** Canvas height in pixels */
  displayHeight: number;
  /**
   * Screen rotation: `normal`, `90`, `180`, or `270`. `90` and `270` turn the screen to portrait
   */
  displayTransform?: 'normal' | '90' | '180' | '270';
  /**
   * Six numbers that line touch up with the picture on the hub's own screen. Leave unset and touch follows the screen rotation; `[1, 0, 0, 0, 1, 0]` leaves touch as it is
   */
  touchMatrix?: number[];
  /** Household latitude */
  latitude: number;
  /** Household longitude */
  longitude: number;
  /** Name of the location, as shown in settings */
  locationName?: string;
  /** IANA timezone the displays keep time in (e.g. `America/Chicago`) */
  timezone?: string;
  /**
   * Which Google app signs the household in when it has saved its own: `own` (its own app) or
   * `hosted` (Home Screens' app, keeping the saved details for later). Without saved details,
   * Home Screens' app is used either way
   *
   * @default "own"
   */
  googleApp?: GoogleAppPreference;
  /** Weather source, location, and units (see WeatherSettings) */
  weather: WeatherSettings;
  /** Calendar sources and options (see CalendarSettings) */
  calendar: CalendarSettings;
  /** Dimming and sleep (see SleepSettings) */
  sleep?: SleepSettings;
  /** What a dimmed display shows (see ScreensaverSettings) */
  screensaver?: ScreensaverSettings;
  /**
   * Seconds without mouse movement before the pointer hides
   *
   * @default 3
   */
  cursorHideSeconds?: number;
  /** ID of the profile used whenever no scheduled profile matches */
  activeProfile?: string;
  /** How one screen changes to the next (see TransitionEffect) */
  transitionEffect?: TransitionEffect;
  /**
   * Length of the screen transition in seconds
   *
   * @default 0.6
   */
  transitionDuration?: number;
  /**
   * Which builds the update check offers: `stable`, `rc`, `beta`, or `nightly`. Each channel also
   * sees everything more stable than itself
   *
   * Which builds the update check offers. See `UpdateChannel` in `@/lib/semver`.
   *
   * @default "stable"
   */
  updateChannel?: UpdateChannel;
  /**
   * Show the developer settings: the Test builds choice, build details, and the Plugins > Developer
   * tab
   *
   * @default false
   */
  advancedMode?: boolean;
  /** Alert overlay (see AlertSettings) */
  alerts?: AlertSettings;
  /**
   * Send anonymous usage statistics
   *
   * @default true
   */
  telemetryEnabled?: boolean;
  /**
   * Theme for every full-screen module that does not set its own: `linen`, `paper`, `mist`,
   * `sandstone`, `vellum`, or `bloom` (light), `charcoal`, `midnight`, `slate`, `aurora`,
   * `obsidian`, or `horizon` (dark)
   */
  fullscreenTheme?: string;
  /**
   * Double-tap the active pagination dot to pause screen rotation
   *
   * @default true
   */
  pauseEnabled?: boolean;
  /**
   * Seconds before a paused display starts rotating again on its own; `0` = never
   *
   * @default 300
   */
  pauseTimeoutSeconds?: number;
  /**
   * Flick left or right on a touchscreen to change screens
   *
   * Flick left/right on the touchscreen to change screens. Default true.
   *
   * @default true
   */
  swipeEnabled?: boolean;
  /**
   * Show a faint note with the editor address on a display that has no screens to show. Turn it off
   * to keep a deliberately blank display blank
   *
   * Show the faint "no screens yet, here's the editor address" watermark on a
   * display that resolves zero screens. Default true: a freshly-flashed Pi is
   * otherwise a black rectangle with no clue where the hub lives. Turn it off
   * to keep an intentionally-blank display genuinely blank.
   *
   * @default true
   */
  setupHintEnabled?: boolean;
  /**
   * Draw a thin line under the active pagination dot that fills while the screen is showing
   *
   * Draw a thin line under the active pagination dot that fills over the
   * current screen's dwell, so a long screen and a stuck one look different
   * from across the room. Default true.
   *
   * @default true
   */
  showRotationProgress?: boolean;
  /**
   * Show the row of screen dots at the bottom of the display
   *
   * Show the row of dots (or the compact "3 / 8" counter with lots of
   * screens) at the bottom of the display that shows which screen is active
   * and lets you tap to jump between them. Turning this off also removes the
   * double-tap-to-pause gesture, since that lives on the dots. Default true.
   *
   * @default true
   */
  showPaginationDots?: boolean;
  /**
   * Shift the whole picture by a few pixels once a minute so nothing sits on the same spot for
   * long. For OLED and other screens that can burn in
   *
   * The wall's root box is translated along a 25-spot lattice (see
   * `src/lib/pixel-shift.ts`), stepping on the minute boundary with no
   * transition, and enlarged by the lattice's reach so no edge uncovers
   * the page behind it. Off by default.
   *
   * @default false
   */
  pixelShift?: boolean;
  /**
   * Let the walls add, change and remove calendar events too, once adding events is on in the
   * Calendar settings. Each display can turn this off for itself
   *
   * Absent means on. The per-display override is enforced on the wall only: the display token is
   * shared by every kiosk, so the hub cannot tell which display sent a write.
   *
   * @default true
   */
  calendarWallEntry?: boolean;
  /**
   * Modules added from now on start with their touch switches off. Set by "All off" under
   * Settings > Screen > Touch and cleared by "All on"; never edit it by hand
   *
   * The last press of the Touch box (`src/lib/touch-all.ts`). The switches themselves are the
   * truth; this only decides how a new module starts. Absent means new modules start as the registry says.
   */
  newCardsTouchOff?: boolean;
  /** Backup reminder (see BackupReminderSettings) */
  backupReminder?: BackupReminderSettings;
  /** New-release banner (see UpdateNotificationSettings) */
  updateNotification?: UpdateNotificationSettings;
  /** Install updates by itself at a set time (see AutoUpdateSettings). Hub only */
  autoUpdate?: AutoUpdateSettings;
  /** Save backups on the hub by itself on a schedule (see AutoBackupSettings). Hub only */
  autoBackup?: AutoBackupSettings;
  /**
   * Language for every display, as a BCP-47 tag (e.g. `en-US`, `de-DE`). Also sets how dates, times
   * and numbers are written unless `formattingLocale` overrides it
   *
   * BCP-47 tag (e.g. "en-US", "de-DE"). Defaults to "en-US".
   *
   * @default "en-US"
   */
  locale?: string;
  /**
   * A BCP-47 tag that changes only how dates, times and numbers are written, leaving the language
   * alone. Unset follows `locale`
   *
   * Optional override for date, time and number formatting only. Falls back to `locale`.
   */
  formattingLocale?: string;
  /**
   * Household 12/24-hour preference: `12h` or `24h`. Every module that shows a time follows it;
   * clocks do when their `hourFormat` is `inherit`, and the meal planner unless its own time format
   * is set. Unset follows the usual clock of the formatting language
   *
   * Household 12/24-hour preference. Calendar module time lines and grid
   *  pills resolve against this; the meal planner follows it unless its own
   *  timeFormat override is set. Absent = the formatting language's own hour
   *  cycle (`householdTimeFormat` in `src/lib/clock-time.ts`); the picker
   *  always saves a value. Global-only like `locale`.
   */
  timeFormat?: TimeFormat;
}

/** Household 12/24-hour clock preference (`GlobalSettings.timeFormat`). */
export type TimeFormat = '12h' | '24h';

export interface Profile {
  /** Unique ID */
  id: string;
  /** Name shown in the editor (e.g. `Morning`) */
  name: string;
  /** IDs of the screens this profile shows */
  screenIds: string[];
  /** When the profile turns itself on (see ModuleSchedule) */
  schedule?: ModuleSchedule;
}

/**
 * What a display rule does when its conditions become true.
 * A closed, serializable union for the same reasons `VisibilityCondition`
 * is one: actions stay visually editable, validatable, and safe to evaluate.
 * Deliberately NOT in v1: webhooks, service calls, sounds, module-level
 * actions, else-branches.
 */
export type RuleAction =
  | {
      /** Show one screen */
      kind: 'showScreen';
      /**
       * The screen to show, from the rule's own display
       *
       * Target screen id, resolved against the owning display's full screen list.
       */
      screenId: string;
      /**
       * `while` keeps the screen up as long as the conditions hold (at least 5 seconds); `for`
       * shows it for `seconds`, then rotation carries on
       *
       * 'while': pinned while the condition holds (min hold 5s to ride out
       * flaps; the shared-state tombstone grace already smooths producer
       * restarts). 'for': shown for `seconds`, then rotation resumes.
       */
      mode: 'while' | 'for';
      /**
       * How long to show the screen; required when `mode` is `for`
       *
       * Required when mode === 'for'.
       */
      seconds?: number;
    }
  | {
      /** Wake the display; nothing happens if it is already awake */
      kind: 'wake';
    }
  | {
      /**
       * Put the display to sleep, like the remote sleep command, and end any screen a rule is
       * holding
       */
      kind: 'sleep';
    };

/**
 * A condition → action rule owned by a display. Rules reuse the visibility
 * condition tree and evaluator unchanged; they are edge-triggered (fire on
 * the false→true transition only, so a reboot never slams the display onto
 * an alert screen for a condition that has been true for days).
 */
export interface DisplayRule {
  /** Unique ID */
  id: string;
  /**
   * Name shown in the editor, e.g. `Doorbell → front camera`
   *
   * "Doorbell → front camera"
   */
  name: string;
  /**
   * Set to `false` to switch the rule off
   *
   * Default true, mirrors ModuleInstance.enabled.
   *
   * @default true
   */
  enabled?: boolean;
  /**
   * Conditions that must all become true for the rule to fire (see VisibilityCondition)
   *
   * Implicit AND, same tree + evaluator as ModuleVisibility.
   */
  when: VisibilityCondition[];
  /** What happens when it fires (see RuleAction) */
  action: RuleAction;
  /**
   * Seconds after firing before the rule can fire again
   *
   * Seconds after a firing during which the rule will not re-fire. Default 0.
   *
   * @default 0
   */
  cooldownSeconds?: number;
}

/**
 * Per-display settings overrides. Any field omitted falls back to GlobalSettings.
 * Nested objects (sleep, screensaver, alerts) are full-replacement, NOT deep-merged:
 * partial overrides would create surprising fallback chains. Override the whole
 * object or omit it.
 *
 * A new override here must also be listed in `DISPLAY_NODE_SETTINGS_KEYS`
 * (`src/lib/display-override-fields.ts`; the compiler says so). That list is
 * what `filterConfigForDisplay` merges, so a key this type does not declare,
 * such as a hand-edited `timezone`, never overrides the shared settings.
 */
export interface DisplayNodeSettings {
  /** Canvas width in pixels */
  displayWidth?: number;
  /** Canvas height in pixels */
  displayHeight?: number;
  /** Screen rotation */
  displayTransform?: 'normal' | '90' | '180' | '270';
  /** How long each screen shows, in milliseconds; `0` turns automatic rotation off for this display */
  rotationIntervalMs?: number;
  /** How one screen changes to the next */
  transitionEffect?: TransitionEffect;
  /** Length of the transition in seconds */
  transitionDuration?: number;
  /** Dimming and sleep, replacing the shared object as a whole */
  sleep?: SleepSettings;
  /** What a dimmed display shows, replacing the shared object as a whole */
  screensaver?: ScreensaverSettings;

  // Per-display rendering / interaction overrides
  /** Theme for full-screen modules */
  fullscreenTheme?: string;
  /** Seconds before the pointer hides */
  cursorHideSeconds?: number;
  /** Double-tap the active dot to pause rotation */
  pauseEnabled?: boolean;
  /** Seconds before a pause ends on its own */
  pauseTimeoutSeconds?: number;
  /** Swipe to change screens */
  swipeEnabled?: boolean;
  /** Show the setup note on a display with no screens */
  setupHintEnabled?: boolean;
  /** Show the rotation progress line */
  showRotationProgress?: boolean;
  /** Show the row of screen dots */
  showPaginationDots?: boolean;
  /** Shift the picture a few pixels once a minute against burn-in */
  pixelShift?: boolean;
  /** Alert overlay, replacing the shared object as a whole */
  alerts?: AlertSettings;
  /** Add, change and remove calendar events on this wall */
  calendarWallEntry?: boolean;

  // NOTE: per-display location overrides (latitude/longitude/locationName/
  // timezone) were intentionally NOT added. The server-side API routes
  // that fetch weather/air-quality/calendar data read location via
  // `readConfig()` directly, not through `filterConfigForDisplay`, so a
  // per-display override would only affect client-side rendering: the
  // actual weather module would still hit the hub's coordinates. Ship
  // this properly by threading displayId into those routes first, then
  // re-introduce the override fields here.
}

/**
 * A named display device. Each display owns its own list of screens, designed
 * at its own resolution and orientation: this is how a portrait kitchen
 * touchscreen can live alongside a landscape living-room TV without either
 * of them squashing the other's layout.
 *
 * When `displays` is undefined/empty on the parent ScreenConfiguration, the
 * system runs in single-display mode (no DisplayNode exists at all; the
 * root `ScreenConfiguration.screens` is rendered directly).
 */
export interface DisplayNode {
  /**
   * URL-safe ID, which is also the display's address: `/display/<id>`
   *
   * URL-safe slug used as the route segment: /display/<id>
   */
  id: string;
  /**
   * Name shown in the editor
   *
   * Human-readable label shown in the editor
   */
  name: string;
  /**
   * This display's own screens, laid out at its resolution
   *
   * Screens owned by this display. Each display has its own independent list,
   * laid out at this display's resolution.
   */
  screens: Screen[];
  /**
   * Canvas width in pixels, instead of the shared one
   *
   * Canvas width in pixels (overrides GlobalSettings.displayWidth)
   */
  displayWidth?: number;
  /**
   * Canvas height in pixels, instead of the shared one
   *
   * Canvas height in pixels (overrides GlobalSettings.displayHeight)
   */
  displayHeight?: number;
  /**
   * Screen rotation for this display: `normal`, `90`, `180`, or `270`
   *
   * wlr-randr transform applied at boot on the display-only Pi (informational on the hub side)
   */
  displayTransform?: 'normal' | '90' | '180' | '270';
  /**
   * Six numbers that line touch up with the picture, instead of following the screen rotation
   *
   * libinput calibration matrix written to labwc's rc.xml. Only read from the
   * display the hub itself renders; a display-only Pi keeps its own rc.xml.
   */
  touchMatrix?: number[];
  /**
   * This display's own profiles. Their `screenIds` point at this display's screens
   *
   * Profiles owned by this display. When present, this display ignores the
   * global `config.profiles` pool. Owned profile `screenIds` reference this
   * display's own `screens`.
   */
  profiles?: Profile[];
  /**
   * Profile used when no scheduled one matches; unset uses the shared `activeProfile`
   *
   * Per-display active profile (falls back to GlobalSettings.activeProfile)
   */
  activeProfile?: string;
  /**
   * Settings this display overrides (see DisplayNodeSettings)
   *
   * Per-display setting overrides (rotation interval, sleep, etc.)
   */
  settings?: DisplayNodeSettings;
  /**
   * Whether modules added to this display start with their touch switches off, instead of following the shared `newCardsTouchOff`
   *
   * Set by the Touch box on this display's own page. On the node, not in
   * `settings`: it is read by the editor when a module is added, never by a wall.
   */
  newCardsTouchOff?: boolean;
  /**
   * This display's own rules (see DisplayRule). There is no shared set in multi-display mode
   *
   * Condition → action rules owned by this display. Owned like `screens`:
   * there is no shared pool or global fallback in multi-display mode.
   */
  rules?: DisplayRule[];
}

export interface ScreenConfiguration {
  /**
   * Config schema version. The app updates it when it upgrades an older file; never edit it by hand
   */
  version: number;
  /** Settings shared by every display (see GlobalSettings) */
  settings: GlobalSettings;
  /**
   * The screens shown in single-display mode. Once `displays` is set, each display owns its own
   * screens instead
   */
  screens: Screen[];
  /** Named groups of screens in single-display mode (see Profile) */
  profiles?: Profile[];
  /** Display rules for single-display mode (multi-display rules live on each DisplayNode). */
  rules?: DisplayRule[];
  /**
   * The multi-display registry (see DisplayNode). Omitted or empty means single-display mode
   *
   * Multi-display registry. Omitted = single-display mode, the default.
   */
  displays?: DisplayNode[];
  /**
   * Set on a brand-new install until its first setup is finished or skipped. Never add it by hand
   *
   * Only a config made from nothing carries it (`DEFAULT_CONFIG`, the seed in
   * `scripts/install.sh`, the Pi image's seed). Absent means "not a fresh
   * install": the setup pages never show, which is every updated install and
   * every restored backup. Rules in `src/lib/setup-wizard.ts`.
   */
  setupPending?: true;
}

// Default style for new modules
export const DEFAULT_MODULE_STYLE: ModuleStyle = {
  opacity: 1,
  borderRadius: 12,
  padding: 16,
  backgroundColor: 'rgba(0, 0, 0, 0.4)',
  textColor: '#ffffff',
  fontFamily: 'inter',
  fontSize: 16,
  backdropBlur: 12,
  borderWidth: 1,
  borderColor: 'rgba(255, 255, 255, 0.15)',
  shadowSize: 8,
};

// Clock module config
// Two curated dropdowns, not free-form pickers: `elapsedFormat` covers the
// issue's "50d 20h 13m" / "50:20:13" / "50 days" / "50D" shapes, and
// `elapsedPrecision` covers "how much detail": a fixed unit set shown
// unconditionally, deliberately not an open unit checklist, since most
// combinations (e.g. hours+seconds only) are not something anyone would pick.
export type ElapsedFormat = 'units' | 'unitsUpper' | 'unitsShort' | 'colon' | 'words' | 'wordsTitle';
export type ElapsedPrecision = 'auto' | 'days' | 'daysHours' | 'daysHoursMinutes' | 'daysHoursMinutesSeconds';

export type ClockView =
  | 'classic' | 'digital' | 'analog' | 'minimal' | 'flip'
  | 'word' | 'binary' | 'vertical' | 'split' | 'progress'
  | 'fuzzy' | 'world' | 'dot-matrix' | 'radial' | 'arc'
  | 'neon' | 'bar' | 'elapsed';

export interface WorldClockZone {
  label: string;
  timezone: string;
}

/**
 * Where a clock takes its 12/24-hour choice from. `inherit` follows the
 * household `GlobalSettings.timeFormat`; the other two pin it per clock.
 */
export type ClockHourFormat = 'inherit' | '12h' | '24h';

export interface ClockConfig {
  /**
   * Display style: `classic`, `digital`, `analog`, `minimal`, `flip`, `word`, `binary`, `vertical`,
   * `split`, `progress`, `fuzzy`, `world`, `dot-matrix`, `radial`, `arc`, `neon`, `bar`, or
   * `elapsed`
   */
  view: ClockView;
  /**
   * Where the 12/24-hour choice comes from: `inherit` follows the display's **Time format**
   * setting, `12h` or `24h` pins it for this clock
   *
   * Every clock carries it since schema 17 (the per-clock `format24h` toggle
   * was folded into it); a hand-edited clock without it reads `inherit`.
   */
  hourFormat: ClockHourFormat;
  /** Display seconds */
  showSeconds: boolean;
  /** Show date below time */
  showDate: boolean;
  /** Date format string (date-fns); empty shows the whole date the way the household's language writes it */
  dateFormat: string;
  /**
   * Display current week number, counted the way the household's language usually does: Monday weeks
   * the way most of Europe numbers them, Sunday weeks in the US and Brazil
   *
   * The week start comes from the formatting locale's region (`localeWeekStart`), then `weekNumberFor`.
   */
  showWeekNumber: boolean;
  /** Display day of year (e.g. "Day 67 of 365") */
  showDayOfYear: boolean;
  /**
   * IANA timezone to show (e.g. `"Asia/Tokyo"`); empty = follow the display setting
   *
   * IANA zone id (e.g. "Asia/Tokyo"); empty/absent = follow the display setting.
   *
   * @default ""
   */
  timezone?: string;
  /**
   * Where the clock sits across its box: `left`, `center`, or `right`. Unset centers it
   *
   * Where the clock sits in its box; absent = centered both ways. Every view
   * honours it, so a clock whose Text size overflows the box grows from the
   * corner it is pinned to instead of from the middle.
   */
  alignment?: 'left' | 'center' | 'right';
  /** Where the clock sits down its box: `top`, `center`, or `bottom`. Unset centers it */
  verticalAlign?: 'top' | 'center' | 'bottom';
  /**
   * How the clock is sized. `fit` (absent) sizes it off the box height with
   * Text size as a percent of that, and shrinks a one-line view to the box
   * width. `fixed` renders Text size alone (a percent of the 16px base) and
   * never reads the box, which then only places the clock.
   */
  sizeMode?: 'fit' | 'fixed';
  /**
   * Minimal, Digital, Flip and Dot matrix: add AM/PM in 12-hour mode. The other views that
   * print the hour always show it
   *
   * Absent = off, so a clock placed before this existed keeps its bare time.
   */
  showAmPm?: boolean;
  // View-specific
  /**
   * Show hour numbers on the analog clock face
   *
   * analog: hour numbers on face
   */
  showNumerals: boolean;
  /**
   * Show flip animation on digit change (flip view)
   *
   * flip: show flip animation on digit change
   */
  animateFlip: boolean;
  /**
   * Accent color used by several views
   *
   * shared accent for several views
   */
  accentColor: string;
  /**
   * Additional timezones for the world view (max 3), each with `label` and `timezone`
   *
   * world: additional timezones (max 3)
   */
  worldZones: WorldClockZone[];
  /**
   * ISO timestamp or time string for elapsed view
   *
   * elapsed: ISO timestamp or time string
   */
  referenceTime: string;
  /**
   * Label for elapsed view (e.g. "market open", "shift start")
   *
   * elapsed: label ("market open", "shift start")
   */
  referenceLabel: string;
  /**
   * Count up (true) or down (false) from reference time (elapsed view)
   *
   * elapsed: count up (true) or down (false)
   */
  countUp: boolean;
  /**
   * How the elapsed view renders units: `units` (50d 20h 13m), `unitsUpper` (50D 20H 13M),
   * `unitsShort` (50day 20hr 13min), `colon` (50:20:13:00), `words` (50 days, 20 hours), or
   * `wordsTitle` (50 Days, 20 Hours). The two word styles are localized.
   *
   * elapsed: how units are rendered
   */
  elapsedFormat: ElapsedFormat;
  /**
   * Which units the elapsed view shows: `auto`, `days`, `daysHours`, `daysHoursMinutes`, or
   * `daysHoursMinutesSeconds`. Named precisions always show their full set including zeros; `auto`
   * hides days and hours while they are zero and shows seconds only under an hour. The `colon`
   * format is the exception: it always keeps a seconds segment, so its rightmost column always
   * means seconds and the counter never appears to reset at the hour or day mark.
   *
   * elapsed: which units are shown
   */
  elapsedPrecision: ElapsedPrecision;
}

// Fullscreen calendar module config (Skylight-inspired ambient display)
export type FullscreenCalendarView =
  | 'schedule' | 'week-list' | 'month-grid' | 'day-timeline' | 'agenda'
  | 'family-grid' | 'up-next' | 'free-time' | 'rolling' | 'multi-week';
// Time-grid hour range: the configured fixed hours, or a window of
// `rollingHours` that slides with the clock so what is next stays full size.
export type HourWindowMode = 'fixed' | 'rolling';
export type CalendarDensity = 'cozy' | 'snug';
export type FullscreenTypographySize =
  | 'small' | 'medium' | 'large' | 'extra-large' | '2x-large' | '3x-large' | '4x-large';
export type TodayHighlightStyle = 'full' | 'subtle' | 'minimal' | 'off';
export type EventOverlapMode = 'columns' | 'stacked';
export type EventTapStyle = 'sheet' | 'card';
export type WeekStartDay = 'sunday' | 'monday';
// Where forecast data renders: module header pill, day headers (daily
// forecast), event rows (hourly at the event's start time), or both.
export type WeatherPlacement = 'off' | 'header' | 'days' | 'events' | 'days-and-events';
// Source legend (one dot + name per source with an event in the rendered
// window): hidden, a row in the module header, or a footer strip.
export type CalendarLegendPlacement = 'off' | 'header' | 'footer';
// What the color key lists: one row per calendar, per family member who owns
// a calendar, or per family group (members in no group get their own row).
export type CalendarLegendMode = 'calendars' | 'people' | 'groups';

/**
 * "Show only these people": family member ids and family group ids, resolved
 * to calendar sources through Settings > Calendar > Whose calendars? at render time.
 * Empty member and group lists mean no people filter.
 */
export interface CalendarPeopleFilter {
  memberIds: string[];
  groupIds: string[];
  /** Keep events from calendars nobody owns (household calendars, holidays). Default true. */
  includeShared: boolean;
}

// Case-insensitive substring match against the event title. Empty terms = no filter.
export interface CalendarTitleFilter {
  mode: 'include' | 'exclude';
  terms: string[];
}

// ─── Rules engines (event looks / day looks) ───
// Every set field in a match must hold (AND); an empty match matches
// everything. Rules run top to bottom and the first rule that sets a
// property wins for that property, so list order is the priority.

export type CalendarRuleTextMatch = 'contains' | 'exact' | 'regex';

export interface CalendarEventMatch {
  /** Matched against the event title per `textMatch` (case-insensitive). */
  text?: string;
  textMatch?: CalendarRuleTextMatch;   // default 'contains'
  /** Any of these source ids (Google id, iCal/iCloud id, 'holidays'). */
  sourceIds?: string[];
  /** Case-insensitive substring of the location. */
  location?: string;
  allDay?: boolean;
  /** true = already ended, false = still upcoming or running. */
  past?: boolean;
  kind?: 'birthday' | 'holiday' | 'event';
}

export interface CalendarEventRule {
  id: string;
  /** Editor-only label ("Trash pickup"), unique within the list; never rendered on the display. */
  name?: string;
  match: CalendarEventMatch;
  hide?: boolean;
  color?: string;       // replaces the source color
  opacity?: number;     // 0.1-1, multiplies the view's own fade
  icon?: string;        // emoji / short text in place of the dot or kind glyph
  title?: string;       // display title override
}

export type CalendarDayWhen = 'today' | 'past' | 'future';
export type CalendarDayEvents = 'any' | 'none' | 'matching';

/** Which occurrence of a weekday within a month: 1st through 5th, or the last one. */
export type CalendarNthWeek = 1 | 2 | 3 | 4 | 5 | 'last';

export interface CalendarWeekdayOfMonth {
  /** 1-5, or 'last' for the final occurrence in the month. */
  week: CalendarNthWeek;
  /** 0 = Sunday, matching `daysOfWeek`. */
  weekday: number;
}

export interface CalendarDayMatch {
  when?: CalendarDayWhen;
  /** 0 = Sunday. Empty or unset = every day. */
  daysOfWeek?: number[];
  /** 0 = January. Empty or unset = every month. */
  months?: number[];
  /** 1-31. Months without that day simply don't match (no clamping). */
  dayOfMonth?: number;
  /** True = the final day of the month, whatever its length. */
  lastDayOfMonth?: boolean;
  /** e.g. the 2nd Tuesday, or the last Friday. */
  weekdayOfMonth?: CalendarWeekdayOfMonth;
  /** 'any' = has at least one event, 'none' = empty day, 'matching' = has an event matching `eventMatch`. */
  withEvents?: CalendarDayEvents;
  eventMatch?: CalendarEventMatch;
}

export interface CalendarDayRule {
  id: string;
  /** Editor-only label ("Halloween"), unique within the list; never rendered on the display. */
  name?: string;
  match: CalendarDayMatch;
  /** CSS color, or 'auto' = tinted from that day's event colors. */
  background?: string;
  /** Art painted behind the day cell: a built-in /starter-day-art/... path or a media-library serve URL. */
  backgroundImage?: string;
  /** 0-1, how far the art itself fades (its opacity is 1 minus this); default 0.4. */
  backgroundDim?: number;
  /** Art size, 10-100. 100 (the default) fills the cell like before (cover); below that, the art spans this percent of the cell's longer axis. */
  backgroundScale?: number;
  /** Art horizontal placement, 0-100 (0% = left edges aligned, 100% = right edges); default 50. */
  backgroundPositionX?: number;
  /** Art vertical placement, 0-100 (0% = top edges aligned, 100% = bottom edges); default 50. */
  backgroundPositionY?: number;
  opacity?: number;
  borderColor?: string;
  badgeIcon?: string;
  badgeText?: string;
  badgeColor?: string;
}

/**
 * Health of one calendar source in the shared `/api/calendar` payload. `id`
 * matches the event `sourceId` (Google calendar id, iCal/iCloud source id, or
 * 'holidays'). `name` is best-effort: a source that has never succeeded may
 * not have one. `fetchedAt` is when this source last delivered events; null
 * means never this session. `error` is plain family-friendly wording.
 */
export interface CalendarSourceStatus {
  id: string;
  name?: string;
  ok: boolean;
  error?: string;
  /** i18n key under the editor's `settings.calendarPage.health.errors.*`; preferred over `error` at render time. */
  messageKey?: string;
  messageParams?: Record<string, string | number>;
  fetchedAt: number | null;
}

/**
 * Health of the shared calendar fetch, passed to calendar modules only while
 * the latest attempt failed (the events alongside it are kept last-good
 * data). `updatedAt` is when that data was last successfully fetched; null
 * means no fetch has ever succeeded this session.
 */
export interface CalendarFetchStatus {
  error: string | null;
  updatedAt: number | null;
}
// Agenda boundary separators; month beats week when boundaries coincide.
export type AgendaSeparators = 'none' | 'weeks' | 'weeks-and-months';

/** How the calendars' day grids draw an event of several days: one bar across them, or a copy on each. */
export type CalendarMultiDayEvents = 'bars' | 'each-day';

/** How the Calendar module's daily and agenda views draw an all-day event. */
export type CalendarAllDayStyle = 'full' | 'title-only';
// Schedule view first column: sliding today, calendar-stable week start,
// or the upcoming weekend (Saturday, held through Sunday).
export type ScheduleStartAnchor = 'today' | 'start-of-week' | 'next-weekend';
export interface FullscreenCalendarConfig {
  /**
   * Display style: `schedule`, `week-list`, `month-grid`, `day-timeline`, `agenda`, `family-grid`,
   * `up-next`, `free-time`, or `rolling`
   */
  view: FullscreenCalendarView;
  /** Layout density: `cozy` or `snug` */
  density: CalendarDensity;
  /** Text size: `small`, `medium`, `large`, `extra-large`, `2x-large`, `3x-large`, or `4x-large` */
  typographySize: FullscreenTypographySize;
  /**
   * Accent color for event indicators and highlights. Leave empty to follow the theme's own accent;
   * set a color to pin it
   */
  accentColor: string;
  // Dims whole past day columns/cells; default ON. Deliberately different
  // from CalendarConfig.dimPastEvents (compact daily view, default off,
  // today's-column rows only): same name, two view-specific behaviors.
  /** Reduce opacity of past events */
  dimPastEvents: boolean;
  /** Subtle background tint on weekend columns, rows, or (rolling view) cells */
  shadeWeekends: boolean;
  /**
   * Where weather appears: `off`, `header` (temperature pill at the top), `days` (daily forecast on
   * day headers), `events` (forecast for each event's start time), or `days-and-events`. Day
   * placement renders in the schedule, week list, and agenda views; event placement in week list
   * and agenda. Views without that surface fall back to the header pill, so weather never
   * disappears when switching views
   *
   * Every calendar carries it since schema 17 (the older `showWeather` toggle
   * was folded into it); a hand-edited calendar without it reads `header`.
   */
  weatherPlacement?: WeatherPlacement;
  /** Show a line indicating the current time */
  showNowLine: boolean;
  /** Calendar source IDs to display (empty = all). New events added from this module go on these calendars only */
  sourceFilter?: string[];
  /**
   * Keyword filter on event titles: `{ mode, terms }` where `mode` is `include` (keep only matching
   * events) or `exclude` (drop them). Terms are case-insensitive substrings; an empty `terms` list
   * means no filter
   */
  titleFilter?: CalendarTitleFilter;
  /**
   * One of the twelve shared full-screen palettes (see [Themes](#full-screen) above). Unset =
   * inherit the display default from Settings > Screen, or Linen when that is unset too
   */
  theme?: string;
  /**
   * How strongly today is highlighted: `full` (accent-tinted fill), `subtle` (faint background),
   * `minimal` (marker only), or `off`
   *
   * default 'full'; 'subtle' = faint bg, 'minimal' = marker only, 'off' = none
   */
  todayHighlightStyle?: TodayHighlightStyle;
  /**
   * How overlapping events are laid out in schedule and day timeline views: `columns`
   * (side-by-side, with a "+N" indicator when events don't fit) or `stacked` (cascading overlap)
   *
   * default 'columns' (side-by-side); 'stacked' = cascading overlap
   */
  eventOverlap?: EventOverlapMode;
  /**
   * Wrap long event titles onto a second line in schedule and month views instead of truncating
   *
   * default false; wrap long titles to 2 lines (schedule + month views)
   */
  wrapEventTitles?: boolean;
  /**
   * On touch displays, tap an event to open a detail panel with its time, location, and description.
   * In the grid views a busy day's "+N more" (and the day itself) opens every event that day. Lists
   * that run past the box scroll with a finger and go back to today a minute later
   *
   * New modules have it on; omitted (a module saved before it existed) = off. Touch displays: tap an
   * event to open a detail overlay, "+N more" or a day to open the day sheet
   */
  eventTapDetails?: boolean;
  /**
   * Show "Add event" when a day is tapped, and Change and Remove on an event, once adding events
   * is on in the Calendar settings. A new event is offered only the calendars this module shows.
   * Absent means on
   */
  addEvents?: boolean;
  /**
   * Other views a family can switch to from buttons on a touch wall, beside this calendar's own
   * view, for a minute at a time. Up to three
   *
   * Views in `FULLSCREEN_CALENDAR_VIEW_ORDER`; the own `view` is always
   * offered and needs no entry. Omitted or empty = no view buttons, which is
   * how every calendar saved before this option behaves. New calendars get
   * Week and Month from the registry. Rules in `src/lib/calendar-wall-switch.ts`.
   */
  wallViews?: FullscreenCalendarView[];
  /**
   * On a touch wall, a button that shows one person's events (or one family group's) with the
   * family's, then goes back to everyone a minute later. Needs people with their own calendars
   *
   * Omitted = off; new calendars get it on from the registry.
   */
  showOnePerson?: boolean;
  /**
   * How the event detail opens: `sheet` (slides up from the bottom) or `card` (centered card)
   *
   * default 'sheet' (bottom sheet); 'card' = centered card
   */
  eventTapStyle?: EventTapStyle;
  /**
   * First day of the week (`sunday` or `monday`) for every view laid out by week: the week list,
   * month grid and family grid, the schedule's `start-of-week` anchor, and the agenda's week separators
   *
   * first day of the week wherever a view is week-anchored (week/month grids, family grid, the schedule 'start-of-week' anchor, agenda week separators). Default sunday
   */
  startDay?: WeekStartDay;

  // List views (agenda + week-list): one shared status slot per event row:
  // a countdown pill before the event starts, replaced by a progress bar
  // while it runs. All-day rows opt into countdowns separately ("in 0 days"
  // noise on all-day events is the known failure mode).
  /**
   * Week list and agenda views: show a "in 2 hours" style countdown next to upcoming events
   *
   * default false
   */
  showCountdown?: boolean;
  /**
   * Week list and agenda views: show a progress bar on events happening right now
   *
   * default false
   */
  showProgressBar?: boolean;
  /**
   * Also show day countdowns on all-day events (off by default so "in 0 days" noise never appears)
   *
   * default false; only meaningful with showCountdown
   */
  countdownAllDay?: boolean;
  // Custom wording for empty days ("Free day!", "Leftovers"); '' = default.
  /**
   * Custom wording for days with no events (for example "Free day!"); empty = the standard message
   */
  emptyDayText?: string;

  // Time grids (schedule + day timeline): fixed configured hours, or a
  // window that slides with the clock. Rolling starts one hour before now
  // and always fits inside the configured fixed range's day.
  /**
   * Schedule and day timeline hours: `fixed` (the start and end hours below) or `rolling` (a window
   * that follows the clock, starting an hour before now, so what is next is always full size; a
   * footer strip names the window and counts today's earlier events it is not showing)
   *
   * default 'fixed'
   */
  hourWindow?: HourWindowMode;
  /**
   * Length of the rolling window in hours (4–16)
   *
   * 4-16, default 8; only with hourWindow 'rolling'
   */
  rollingHours?: number;

  // Schedule view
  /**
   * Days visible in schedule view (1–7, 0 = auto)
   *
   * 1-7, 0 = auto
   */
  scheduleDaysToShow: number;
  /**
   * Schedule view start hour (0–23)
   *
   * 0-23
   */
  scheduleHourStart: number;
  /**
   * Schedule view end hour (1–24)
   *
   * 1-24
   */
  scheduleHourEnd: number;
  /** Show the event description under the title in schedule view */
  scheduleShowDescription?: boolean;
  /**
   * First column of the schedule view: `today` (slides forward each day), `start-of-week` (days
   * keep their place all week), or `next-weekend` (Saturday and Sunday planning board)
   *
   * default 'today'
   */
  scheduleStartAnchor?: ScheduleStartAnchor;

  // Week list view
  /** Collapse past days in week list view */
  weekCollapsePastDays: boolean;
  /** Show the event description under the title in week list view */
  weekShowDescription?: boolean;
  // Household data on the week list: the day's planned meals (from the
  // meal planner) and one aggregate chore row per day (from the chore chart).
  /**
   * Week list view: add the day's planned meals from the meal planner under its events
   *
   * default false
   */
  showMeals?: boolean;
  /**
   * Week list view: add one chore progress row per day (done/total, a bar, and who has a chore)
   * from the chore chart
   *
   * default false
   */
  showChores?: boolean;

  // Family grid view (people as rows, the week as columns)
  /**
   * Family grid view: an Everyone row for events on calendars that belong to nobody in particular
   *
   * default true; shared events on their own row
   */
  familyShowEveryoneRow?: boolean;
  /**
   * Family grid view: show the first two lines of the event description under each title
   *
   * default false; two clamped lines under each chip title
   */
  familyShowDescription?: boolean;

  // Rolling weeks view: weeks rendered, 1-8 (row 1 starts today)
  /**
   * Rolling weeks view: how many weeks to show (1–8), always starting with today in the top-left
   *
   * @default 6
   */
  rollingWeeksToShow?: number;

  // Multi-week grid view: weeks rendered, 2-12 (row 1 is the current week)
  /**
   * Multi-week grid view: how many whole weeks to show (2–12), starting with the week today is in
   *
   * @default 6
   */
  weeksToShow?: number;

  // Up next view
  /**
   * Up next view: how many more events from the same day to list under the big one (0–6)
   *
   * 0-6, default 3: rows under the hero
   */
  upNextLaterCount?: number;
  /**
   * Up next view: list today's running and finished events
   *
   * default true: today's finished / running events
   */
  upNextShowEarlier?: boolean;
  /**
   * Up next view: list tomorrow's events
   *
   * default true
   */
  upNextShowTomorrow?: boolean;
  /**
   * Up next view: show the event description on the big card and under each listed event
   *
   * default false; under the hero's time line and each row's title
   */
  upNextShowDescription?: boolean;

  // Free time view
  /**
   * Free time view start hour (0–23)
   *
   * 0-23, default 7
   */
  freeTimeHourStart?: number;
  /**
   * Free time view end hour (1–24)
   *
   * 1-24, default 22
   */
  freeTimeHourEnd?: number;
  /**
   * Free time view: add a compact row per person for tomorrow
   *
   * default true
   */
  freeTimeShowTomorrow?: boolean;

  /**
   * Show the week number: down the side of the Month grid, and in the title of the Week list,
   * the Family grid and a Schedule that starts on the first day of the week ("Week 25 · June 14 – 20")
   *
   * Rolling weeks has none: its rows start on today, not on a week.
   */
  showWeekNumbers: boolean;
  /**
   * Show where an event is, in the views that have room for it (Day timeline, Week list, Agenda
   * and Up next)
   *
   * default true; read as on unless it is exactly false
   */
  showLocation: boolean;

  // Month grid view
  /**
   * Month grid and Rolling weeks: show each event's start time in front of its title
   *
   * default false. A timed event over several days shows its start on the first day, nothing on
   * the days between and "Until" with the end on the last (`gridPillTimeLabel`).
   */
  gridShowTimes?: boolean;
  /**
   * Month, multi-week and rolling weeks views: how an event over several days is drawn. `bars`
   * draws one long bar with the title once a week; `each-day` repeats it on every day. New
   * calendars start with `bars`, and event titles keep to one line while it is on
   *
   * Unset reads as `each-day`, so a calendar saved before this existed looks as it did.
   *
   * @default "each-day"
   */
  multiDayEvents?: CalendarMultiDayEvents;
  /**
   * Max events per cell in month grid (0 = auto)
   *
   * 0 = auto
   */
  monthMaxEventsPerCell: number;

  // Day timeline view
  /** Day timeline view start hour */
  dayHourStart: number;
  /** Day timeline view end hour */
  dayHourEnd: number;
  /** Show the event description under the title in day timeline view */
  dayShowDescription?: boolean;

  // Agenda view
  /**
   * Days ahead to show in agenda view (7–30)
   *
   * 7-30
   */
  agendaDaysAhead: number;
  /** Hide days with no events in agenda view */
  agendaHideEmptyDays: boolean;
  // Keep events that already ended today on the list (dimmed via
  // dimPastEvents) until midnight instead of dropping them as they end.
  // This view has no row cap, so it keeps only the most recent few finished
  // rows (FINISHED_TODAY_MAX in calendar-utils); the Calendar card's agenda
  // keeps room for as many inside maxEvents, and more where there is room left.
  /**
   * Agenda view keeps events that already ended today on the list (dimmed) until midnight instead
   * of dropping them as they end
   *
   * default false
   */
  agendaShowFinishedToday?: boolean;
  /** Show the event description under the title in agenda view */
  agendaShowDescription?: boolean;
  /**
   * Boundary markers in agenda view: `none`, `weeks` (a "Week of" rule at each week start), or
   * `weeks-and-months` (plus a month divider; the month marker wins when both land on the same day)
   *
   * default 'none'
   */
  agendaSeparators?: AgendaSeparators;
  // Sources present in the rendered window, as dot + name. Default 'off'.
  /** A color key naming each calendar the module is showing: `off`, `header`, or `footer` */
  showLegend?: CalendarLegendPlacement;
  /**
   * Name tags: put the owning family member's initials, in their color, where the calendar dot
   * goes. Who owns which calendar is set under Whose calendars? in Settings > Calendar.
   * Calendars nobody owns keep a plain dot
   *
   * default false
   */
  showNameTags?: boolean;
  /**
   * Day notes: show the short note someone wrote for a day on the phone (Notes, then Calendar),
   * above that day's events
   *
   * Unset means on. The notes live in data/day-notes.json, shared by every calendar.
   */
  showDayNotes?: boolean;
  /**
   * What the color key lists: `calendars` (one row per calendar), `people` (one avatar per family
   * member who owns a calendar with an event in view, plus Everyone for shared calendars) or
   * `groups` (one row per family group as a stack of avatars, then members in no group, then
   * Everyone)
   *
   * default 'calendars'
   */
  legendMode?: CalendarLegendMode;
  /**
   * Show only these people: family member ids and family group ids. Groups are expanded and
   * people are mapped to their calendars when the screen renders, so adding someone to a group
   * updates every screen that shows it. Applies together with `sourceFilter`
   */
  peopleFilter?: CalendarPeopleFilter;
  // Rules engines: per-event looks and per-day looks / badges. Unset = off.
  /**
   * Restyle or hide individual events by what they match. See [Event and day
   * rules](#event-and-day-rules) below
   */
  eventRules?: CalendarEventRule[];
  /**
   * Tint whole days and add badges to them. See [Event and day rules](#event-and-day-rules) below
   */
  dayRules?: CalendarDayRule[];
}

// Calendar module config
export type CalendarViewMode = 'daily' | 'agenda' | 'week' | 'multi-week' | 'month' | 'rolling';

export type CalendarGridTheme = 'banner' | 'clean' | 'minimal' | 'vivid';

export interface CalendarConfig {
  /** View mode: `daily`, `agenda`, `week`, `multi-week`, `month`, or `rolling` */
  viewMode: CalendarViewMode;
  /** Number of days ahead to display */
  daysToShow: number;
  /** Show event times */
  showTime: boolean;
  /** Show event locations */
  showLocation: boolean;
  /** Daily and agenda views: show the background surface behind each event row. Defaults to true. */
  showEventBackground?: boolean;
  // Daily + agenda: 'title-only' draws an all-day row (and the middle day of
  // a timed multi-day event, which reads "All day" too) as one line, so a
  // day with several of them leaves room for the timed events.
  /**
   * Daily and agenda views: how all-day events are drawn. `full` gives them the same card as timed
   * events; `title-only` shrinks each one to a single line with just its title, leaving more room
   * for the day's timed events. Tapping one still opens its details
   *
   * @default "full"
   */
  allDayStyle?: CalendarAllDayStyle;
  /** Maximum number of events to display */
  maxEvents: number;
  /** Show week numbers in week/multi-week/month views */
  showWeekNumbers: boolean;
  // Grid views (multi-week / rolling): total weeks rendered. 2-12 on
  // multi-week (row 1 = the current week), 1-8 on rolling (row 1 starts
  // today, so weekday columns shift one left each midnight).
  /**
   * Multi-week and rolling views: how many weeks to show, 2–12 in multi-week (starting with the
   * current week) and 1–8 in rolling (starting today)
   *
   * @default 6
   */
  weeksToShow?: number;
  // Grid views (week / month / multi-week / rolling): event pills per day
  // cell before "+N more", 2-10. Unset = 5 on the week grid (its cells run a
  // full column tall), 4 on the shorter month, multi-week and rolling cells.
  /**
   * Week/multi-week/month/rolling grids: event pills per day cell before "+N more" (2–10). Unset
   * shows 5 in the week grid and 4 in the shorter multi-week, month and rolling cells
   */
  gridMaxEventsPerCell?: number;
  // Grid views (week / month / multi-week): first column day. Default sunday.
  // Rolling ignores it: nothing is week-anchored; its columns follow today.
  /** First day of the week in the week/multi-week/month grids: `sunday` or `monday` (the rolling view ignores it; its columns follow today) */
  startDay?: WeekStartDay;
  // Grid views (week / month / multi-week / rolling): event rendering style.
  // 'classic' (default) = colored dot + faint light pill + default text.
  // 'colored' = timed events render time + title in the calendar's color
  // with no background; all-day events render a solid calendar-color pill.
  /**
   * Event rendering in the week/multi-week/month/rolling grids: `classic` (colored dot on a light
   * pill) or `colored` (see below)
   *
   * @default "classic"
   */
  gridEventStyle?: 'classic' | 'colored';
  // Colored style only: faint light pill background behind timed events.
  /**
   * Colored style: faint background behind timed events
   *
   * @default false
   */
  gridEventPillBackground?: boolean;
  // Month, multi-week and rolling grid theme (the three share one renderer;
  // rolling anchors at today, the others at the month or week start).
  // 'banner' (default when unset) is the original look: tinted day-number
  // strips, padded times, pills driven by gridEventStyle. 'clean' /
  // 'minimal' / 'vivid' share the modern skeleton (month or month-range
  // header, corner day numbers, today ring, stitched multi-day pills) and
  // differ only in pill treatment: they supersede gridEventStyle and
  // gridEventPillBackground for these views.
  /**
   * Multi-week, month and rolling grid look: `banner` (the original tinted day strips), `clean`
   * (month header, quiet day numbers, compact times next to bold titles), `minimal` (titles only,
   * with a colored edge per calendar), or `vivid` (solid color pills). The three newer looks style
   * their own events, so `gridEventStyle` doesn't apply to them
   */
  gridTheme?: CalendarGridTheme;
  /**
   * Multi-week, month and rolling grids: how an event over several days is drawn. `bars` draws one
   * long bar with the title once a week; `each-day` repeats it on every day. New calendars start
   * with `bars`
   *
   * Unset reads as `each-day`, so a card saved before this existed looks as it did.
   *
   * @default "each-day"
   */
  multiDayEvents?: CalendarMultiDayEvents;
  // Grid views (week / month / multi-week / rolling): multiplier on the
  // day-name and day-number type only, 0.8-2, default 1. Every size in these views is an
  // `em` off the module font size, so growing the module to read the dates
  // from across the room grows the event pills with it and costs rows per
  // cell. This scales the date furniture alone (headers, day numbers, week
  // numbers, and the badges sharing their row); event pills keep tracking
  // the module font size by themselves.
  /**
   * Week/multi-week/month/rolling grids: size of the date furniture (day names, day numbers, week
   * numbers, and the badges sharing their row), 0.8 to 2. Event pills keep tracking the module's
   * own font size, so this makes the dates readable from across the room without costing rows per
   * cell
   *
   * @default 1
   */
  gridDayLabelScale?: number;
  /**
   * Calendar source IDs this module shows (empty or unset = all sources merged). Use it to give one
   * screen a single family member's calendar. New events added from this module go on these
   * calendars only
   *
   * undefined or empty = all sources (merged)
   */
  sourceFilter?: string[];
  /**
   * Keyword filter on event titles: `{ mode, terms }` where `mode` is `include` (keep only matching
   * events) or `exclude` (drop them). Terms are case-insensitive substrings; an empty `terms` list
   * means no filter
   */
  titleFilter?: CalendarTitleFilter;
  /**
   * Event indicator bar and today highlights
   *
   * Event indicator bar and today highlights; default '#3b82f6'
   */
  accentColor?: string;
  // Per-view: render the sanitized event description under the title.
  /** Show the event description under the title (daily view) */
  dailyShowDescription?: boolean;
  /** Show the event description under the title (agenda view) */
  agendaShowDescription?: boolean;
  /**
   * On touch displays, tap an event to open a detail panel with its time, location, and description.
   * In the grid views a busy day's "+N more" (and the day itself) opens every event that day. Lists
   * that run past the box scroll with a finger and go back to today a minute later
   *
   * New modules have it on; omitted (a module saved before it existed) = off. Touch displays: tap an
   * event to open a detail overlay, "+N more" or a day to open the day sheet
   */
  eventTapDetails?: boolean;
  /**
   * Show "Add event" when a day is tapped, and Change and Remove on an event, once adding events
   * is on in the Calendar settings. A new event is offered only the calendars this module shows.
   * Absent means on
   */
  addEvents?: boolean;
  /**
   * Other views a family can switch to from buttons on a touch wall, beside this calendar's own
   * view, for a minute at a time. Up to three. Shown on a card at least 400 pixels tall
   *
   * Views in `CALENDAR_CARD_VIEW_ORDER`; the own `viewMode` is always
   * offered and needs no entry. Omitted or empty = no view buttons, which is
   * how every card saved before this option behaves. New cards get Week and
   * Month from the registry. Rules in `src/lib/calendar-wall-switch.ts`.
   */
  wallViews?: CalendarViewMode[];
  /**
   * On a touch wall, a button that shows one person's events (or one family group's) with the
   * family's, then goes back to everyone a minute later. Needs people with their own calendars
   *
   * Omitted = off; new cards get it on from the registry.
   */
  showOnePerson?: boolean;
  /**
   * How the event detail opens: `sheet` (slides up from the bottom) or `card` (centered card)
   *
   * default 'sheet' (bottom sheet); 'card' = centered card
   */
  eventTapStyle?: EventTapStyle;
  // List views (daily + agenda): shared status slot, same semantics as the
  // fullscreen calendar's: countdown pill before start, progress bar while
  // running. Timed events only; compact grid pills are untouched.
  /**
   * Daily and agenda views: show a "in 2 hours" style countdown next to upcoming events
   *
   * default false
   */
  showCountdown?: boolean;
  /**
   * Daily and agenda views: show a progress bar on events happening right now
   *
   * default false
   */
  showProgressBar?: boolean;
  // Custom wording for an empty day; '' = default. The agenda only draws an
  // empty day in a week someone stepped to with the look-ahead arrows.
  /** Daily and agenda views: custom wording for days with no events (for example "Free day!") */
  emptyDayText?: string;
  // Agenda view: week/month boundary separators (month beats week).
  /**
   * Agenda view boundary markers: `none`, `weeks`, or `weeks-and-months`
   *
   * default 'none'
   */
  agendaSeparators?: AgendaSeparators;
  // Agenda view: keep events that already ended today on the list (dimmed)
  // until midnight instead of dropping them the moment they end, and group
  // an ongoing multi-day event under Today rather than the day it started.
  // How many: see the note on FullscreenCalendarConfig.agendaShowFinishedToday.
  /**
   * Agenda view keeps events that already ended today on the list (dimmed) until midnight, and an
   * event that spans several days (a trip, a race weekend) groups under today while it's still
   * running instead of under the day it started
   *
   * default false
   */
  agendaShowFinishedToday?: boolean;
  // Sources present in the rendered window, as dot + name. Default 'off'.
  /** A color key naming each calendar the module is showing: `off`, `header`, or `footer` */
  showLegend?: CalendarLegendPlacement;
  /**
   * Name tags: put the owning family member's initials, in their color, where the calendar dot
   * goes. Who owns which calendar is set under Whose calendars? in Settings > Calendar.
   * Calendars nobody owns keep a plain dot
   *
   * default false
   */
  showNameTags?: boolean;
  /**
   * Day notes: show the short note someone wrote for a day on the phone (Notes, then Calendar),
   * above that day's events
   *
   * Unset means on. The notes live in data/day-notes.json, shared by every calendar.
   */
  showDayNotes?: boolean;
  /**
   * What the color key lists: `calendars` (one row per calendar), `people` (one avatar per family
   * member who owns a calendar with an event in view, plus Everyone for shared calendars) or
   * `groups` (one row per family group as a stack of avatars, then members in no group, then
   * Everyone)
   *
   * default 'calendars'
   */
  legendMode?: CalendarLegendMode;
  /**
   * Show only these people: family member ids and family group ids. Groups are expanded and
   * people are mapped to their calendars when the screen renders, so adding someone to a group
   * updates every screen that shows it. Applies together with `sourceFilter`
   */
  peopleFilter?: CalendarPeopleFilter;
  // Daily view: dim events in today's column that have already ended.
  // Default off: deliberately different from the fullscreen module's
  // same-named toggle (whole past days, default on).
  /**
   * Daily view: fade events in today's column that have already ended. Deliberately different from
   * the Full-Screen Calendar's same-named option, which fades whole past days and defaults on
   *
   * default false
   */
  dimPastEvents?: boolean;
  // Daily view: thin accent rule between today's ended and upcoming events.
  /**
   * Daily view: a thin accent rule between today's finished and upcoming events
   *
   * default false
   */
  showNowRule?: boolean;
  // Rules engines: per-event looks and per-day looks / badges. Unset = off.
  /**
   * Restyle or hide individual events by what they match. See [Event and day
   * rules](#event-and-day-rules) below
   */
  eventRules?: CalendarEventRule[];
  /**
   * Tint whole days and add badges to them. See [Event and day rules](#event-and-day-rules) below
   */
  dayRules?: CalendarDayRule[];
}

// Unified weather module config
/**
 * The last six came with the Full-Screen Weather pieces. Five are those
 * pieces, one per option: `ribbon` the temperature curve, `week` the day
 * bands, `timeline` the hour-by-hour chart, `stats` the readouts, `sun` the
 * sun arc and moon. `narrative` is the written forecast, one row per day.
 */
export type WeatherView = 'current' | 'hourly' | 'daily' | 'combined' | 'compact' | 'table' | 'precipitation' | 'alerts'
  | 'ribbon' | 'week' | 'timeline' | 'stats' | 'sun' | 'narrative';

export type WeatherIconSet = 'outline' | 'color';
export type WeatherProviderOption = 'global' | 'openweathermap' | 'weatherapi' | 'pirateweather' | 'noaa' | 'open-meteo' | 'yr' | 'smhi' | 'metoffice' | 'envcanada';

export interface WeatherConfig {
  /** Which view to render (see list above) */
  view: WeatherView;
  /** Icon style: `outline` or `color` */
  iconSet: WeatherIconSet;
  /**
   * Weather provider: `global` (use global setting), `openweathermap`, `weatherapi`,
   * `pirateweather`, `noaa`, `open-meteo`, `yr`, `smhi`, `metoffice`, or `envcanada`
   */
  provider: WeatherProviderOption;
  /** Number of hours to display (hourly view) */
  hoursToShow: number;
  /** Show "feels like" temperature */
  showFeelsLike: boolean;
  /** Number of forecast days (daily view) */
  daysToShow: number;
  /**
   * Daily view: show the first forecast day as a larger featured block before the remaining days
   *
   * @default true
   */
  showFeaturedDay?: boolean;
  /**
   * Daily view: label the first two days as Today and Tmrw instead of weekday names
   *
   * @default true
   */
  showRelativeDayLabels?: boolean;
  /** Show high/low temperatures */
  showHighLow: boolean;
  /** Show precipitation amount */
  showPrecipAmount: boolean;
  /** Show precipitation chance */
  showPrecipitation: boolean;
  /** Show humidity percentage */
  showHumidity: boolean;
  /** Show wind speed */
  showWind: boolean;
  /**
   * Show barometric pressure
   *
   * @default false
   */
  showPressure: boolean;
  /**
   * Show visibility distance
   *
   * @default false
   */
  showVisibility: boolean;
  /**
   * Show dew point temperature
   *
   * @default false
   */
  showDewPoint: boolean;
  /**
   * Show the UV index (current and compact views)
   *
   * @default false
   */
  showUV?: boolean;
  /**
   * Show today's sunrise and sunset times (current and compact views)
   *
   * @default false
   */
  showSunTimes?: boolean;
  /** Hide the alerts view when there are no active alerts */
  hideWhenNoAlerts: boolean;
  /**
   * Show a place-name header above the view
   *
   * Render a place-name header above the view. Off by default so upgrades
   *  don't reflow any deployed weather module.
   */
  showLocation: boolean;
  /**
   * Custom text for the location header. Empty falls back to the geocoded place name, then to the
   * formatted coordinates
   *
   * Overrides the geocoded name when set: the escape hatch for the long
   *  strings Nominatim returns and for hand-entered coordinates.
   */
  locationLabel?: string;
  /**
   * Show the "Forecast" / "Hourly forecast" heading (hourly, daily, and table views)
   *
   * Show the "Forecast" / "Hourly forecast" heading (hourly, daily, table views). Omitted = shown.
   */
  showTitle?: boolean;
}


// Countdown config
export type CountdownView = 'all' | 'next';

// Two curated dropdowns, mirroring the Clock elapsed view (`CountdownFormat`
// shares its unit styles with `formatDuration`). `'flip'` is the classic
// flip-card look and the default; the rest render as text. Countdown's
// `'auto'` keeps seconds ticking regardless of how far off the event is,
// unlike clock's elapsed `'auto'` which drops seconds past an hour.
export type CountdownFormat = 'flip' | 'units' | 'unitsUpper' | 'unitsShort' | 'colon' | 'words' | 'wordsTitle';
export type CountdownPrecision = 'auto' | 'days' | 'daysHours' | 'daysHoursMinutes' | 'daysHoursMinutesSeconds';

export interface CountdownEvent {
  id: string;
  name: string;
  date: string; // ISO date string
  recurring?: 'yearly';
  source?: 'custom' | 'holiday';
  backgroundImage?: string;
  /** On (the default), the picture fills the whole screen behind every module. Off, it stays behind this countdown only. */
  backgroundFullscreen?: boolean;
  /** When set, the picture fills the screen only starting this many full days before the event. Until then it stays behind the countdown. */
  backgroundFullscreenFromDays?: number;
  /** 0 to 0.9, how far the picture fades behind the countdown; default 0.4. Same as a calendar day's picture. */
  backgroundDim?: number;
  /** 10 to 100, picture size behind the countdown; 100 (the default) fills the box, smaller values span that percent of the box's longer side. */
  backgroundScale?: number;
  /** 0 to 100, where the picture sits left to right when it is smaller than the box; 50 is centered. */
  backgroundPositionX?: number;
  /** 0 to 100, where the picture sits top to bottom when it is smaller than the box; 50 is centered. */
  backgroundPositionY?: number;
}

export interface CountdownConfig {
  /**
   * List of events, each with an id, name and date, an optional yearly repeat, and an optional
   * picture that can fill the screen or sit behind the countdown.
   */
  events: CountdownEvent[];
  /** Continue showing events after they pass */
  showPastEvents: boolean;
  /**
   * Keep an event that has reached zero on screen until the end of that day, so a birthday or
   * anniversary stays up all day instead of vanishing at midnight
   *
   * When true, an event that has hit zero stays visible until the end of the calendar day in the configured timezone.
   *
   * @default false
   */
  stayUntilEndOfDay?: boolean;
  /**
   * Visual scale factor (0.5–5.2). View-independent: the same value renders the same size in every
   * view
   *
   * 0.5 – 5.2, default 1. View-independent: the same value renders the same pixel size in every CountdownView.
   */
  scale: number;
  /** Display mode: `all` (show all events) or `next` (show only the next upcoming event) */
  view: CountdownView;
  /** ISO country code to auto-populate holiday countdowns (e.g. `"US"`) */
  holidayCountry?: string;
  /**
   * How the numbers render: `flip` (animated flip cards), or one of the Clock elapsed text styles:
   * `units`, `unitsUpper`, `unitsShort`, `colon`, `words`, `wordsTitle`
   *
   * how units render: flip cards (default) or a text style shared with Clock's elapsed view
   */
  format: CountdownFormat;
  /**
   * Which units are shown: `auto`, `days`, `daysHours`, `daysHoursMinutes`, or
   * `daysHoursMinutesSeconds`. `auto` shows days only when there is at least one, and always shows
   * hours, minutes, and seconds.
   *
   * which units are shown; 'auto' = days only when > 0, hours/minutes/seconds always
   */
  precision: CountdownPrecision;
}

// Dad joke config
export interface DadJokeConfig {
  /** How often to fetch a new joke (1 min) */
  refreshIntervalMs: number;
  /** Accent color for background tint and decorative elements */
  accentColor?: string;
  /** Show decorative dividers */
  showDividers?: boolean;
}

// Text module config
export type TextEffect =
  | 'none'
  | 'typewriter'
  | 'fade-in'
  | 'gradient-sweep'
  | 'glow'
  | 'outline'
  | 'shadow'
  | '3d'
  | 'neon'
  | 'wave'
  | 'bounce'
  | 'shake'
  | 'color-cycle';

export type TextDecoration = 'none' | 'underline' | 'overline' | 'line-through';
export type TextRevealOnRotation = 'none' | 'fade' | 'slide-up' | 'slide-down' | 'zoom';
export type TextWrapMode = 'normal' | 'nowrap' | 'balance' | 'pretty';

export interface TextConfig {
  /** Text content (supports markdown when enabled) */
  content: string;
  /** Text alignment: `left`, `center`, or `right` */
  alignment: 'left' | 'center' | 'right';
  /** Text direction: `horizontal`, `vertical`, or `sideways` */
  orientation?: 'horizontal' | 'vertical' | 'sideways';
  /** Vertical alignment: `top`, `center`, or `bottom` */
  verticalAlign?: 'top' | 'center' | 'bottom';
  // Rich text
  /**
   * Enable markdown rendering
   *
   * @default false
   */
  markdown?: boolean;
  // Auto-fit to container
  /**
   * Auto-fit text size to fill the container
   *
   * @default false
   */
  autoFit?: boolean;
  // Text effects
  /**
   * Text effect: `none`, `typewriter`, `fade-in`, `gradient-sweep`, `glow`, `outline`, `shadow`,
   * `3d`, `neon`, `wave`, `bounce`, `shake`, or `color-cycle`
   */
  effect?: TextEffect;
  // Content rotation (split by separator)
  /**
   * Rotate through content split by separator
   *
   * @default false
   */
  rotationEnabled?: boolean;
  /**
   * Rotation interval in milliseconds
   *
   * @default 5000
   */
  rotationIntervalMs?: number;
  /**
   * Separator string for splitting content into rotation items
   *
   * @default "---"
   */
  rotationSeparator?: string;
  // Gradient text
  /**
   * Enable gradient text coloring
   *
   * @default false
   */
  gradientEnabled?: boolean;
  /** Gradient start color */
  gradientFrom?: string;
  /** Gradient end color */
  gradientTo?: string;
  /** Gradient angle in degrees */
  gradientAngle?: number;
  // Typography
  /** Text transform: `none`, `uppercase`, `lowercase`, or `capitalize` */
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  /** Letter spacing in pixels */
  letterSpacing?: number;
  /**
   * Font registry id overriding the module's Style font (see [Module Styling](#module-styling) for
   * the list). Unset = use the Style font
   *
   * Font registry id (or raw CSS stack) overriding the module's global font.
   */
  fontFamily?: string;
  /**
   * Italicize the text
   *
   * @default false
   */
  italic?: boolean;
  /**
   * Line height as a multiple of the font size
   *
   * Unitless line-height multiplier.
   *
   * @default 1.2
   */
  lineHeight?: number;
  /**
   * Word spacing in pixels
   *
   * @default 0
   */
  wordSpacing?: number;
  // Icon prefix (emoji or short text)
  /**
   * Icon prefix (emoji or short text shown before content)
   *
   * @default ""
   */
  icon?: string;
  // Dynamic template variables ({{time}}, {{date}}, {{greeting}}, etc.)
  /**
   * Enable dynamic variables like `{{time}}` and `{{date}}` (see below)
   *
   * @default false
   */
  templateVariables?: boolean;
  // Marquee scrolling
  /**
   * Enable marquee (scrolling) text
   *
   * @default false
   */
  marquee?: boolean;
  /**
   * Seconds for one full scroll pass (5–120). Higher is slower
   *
   * @default 30
   */
  marqueeSpeed?: number;
  /**
   * Marquee direction: `left`, `right`, `up`, or `down`
   *
   * @default "left"
   */
  marqueeDirection?: 'left' | 'right' | 'up' | 'down';
  // Visual effect knobs (only applied when matching `effect` is selected)
  /**
   * Stroke width in pixels (outline effect)
   *
   * @default 2
   */
  outlineWidth?: number;
  /**
   * Stroke color (outline effect)
   *
   * @default "#000000"
   */
  outlineColor?: string;
  /**
   * Horizontal shadow offset in pixels (shadow effect)
   *
   * @default 2
   */
  shadowOffsetX?: number;
  /**
   * Vertical shadow offset in pixels (shadow effect)
   *
   * @default 2
   */
  shadowOffsetY?: number;
  /**
   * Shadow blur radius in pixels (shadow effect)
   *
   * @default 4
   */
  shadowBlur?: number;
  /**
   * Shadow color (shadow effect)
   *
   * @default "rgba(0,0,0,0.5)"
   */
  shadowColor?: string;
  // Text decoration
  /**
   * Line decoration: `none`, `underline`, `overline`, or `line-through`
   *
   * @default "none"
   */
  textDecoration?: TextDecoration;
  /**
   * Color of that line
   *
   * @default "#ffffff"
   */
  textDecorationColor?: string;
  /**
   * Thickness of that line in pixels
   *
   * @default 2
   */
  textDecorationThickness?: number;
  // Animation knobs
  /**
   * Seconds per cycle for the animated effects
   *
   * seconds per cycle
   *
   * @default 2
   */
  animationSpeed?: number;
  /**
   * Colors the `color-cycle` effect cycles through
   *
   * Palette for color-cycle effect.
   *
   * @default 6 preset colors
   */
  colorCyclePalette?: string[];
  /**
   * How each new item appears: `none`, `fade`, `slide-up`, `slide-down`, or `zoom`. Only used while
   * rotation is on
   *
   * Reveal animation when rotation advances (only used when rotationEnabled).
   *
   * @default "none"
   */
  revealOnRotation?: TextRevealOnRotation;
  // Layout polish
  /**
   * Maximum text width in pixels (0 = no limit)
   *
   * Max width in px (0 or undefined = no limit).
   *
   * @default 0
   */
  maxWidth?: number;
  /**
   * Line-wrapping style: `normal`, `nowrap`, `balance` (even line lengths), or `pretty` (avoids
   * lonely last words)
   *
   * @default "normal"
   */
  wrapMode?: TextWrapMode;
  /**
   * Enlarge the first letter as a drop cap
   *
   * @default false
   */
  dropCap?: boolean;
  /** Drop cap color (falls back to `accentColor`, then the text color) */
  dropCapColor?: string;
  /**
   * Color drawn directly behind the glyphs, separate from the module's own background
   *
   * Background color drawn behind the text glyphs (separate from module wrapper).
   */
  textBackground?: string;
  /**
   * Padding around that background in pixels
   *
   * @default 4
   */
  textBackgroundPadding?: number;
  /**
   * Corner rounding of that background in pixels
   *
   * @default 4
   */
  textBackgroundRadius?: number;
  // Decorative
  /**
   * Show decorative divider lines above and below the text
   *
   * @default false
   */
  showDividers?: boolean;
  /**
   * Color for the dividers and the typewriter cursor
   *
   * @default "#ffffff"
   */
  accentColor?: string;
  // Looks: conditional colors, icon and words. Unset = off.
  /**
   * Change the colors, icon or words when live values match. See [Text looks](#text-looks) below
   *
   * Rules run top to bottom and the first rule that sets a property wins for
   * that property, as `CalendarEventRule` does. The module's own style is the
   * fallback, so there is no default row.
   */
  looks?: TextLook[];
}

/**
 * One rule on a Text module: conditions over the shared state bus, and the
 * changes to make while they hold. Evaluated by `src/lib/text-looks.ts`.
 */
export interface TextLook {
  /** Stable identifier for the rule */
  id: string;
  /** Name shown in the editor, never on the display */
  name?: string;
  /**
   * Conditions that must all hold for the look to apply (see VisibilityCondition). Empty means
   * always
   *
   * Same tree and evaluator as `ModuleVisibility.conditions`. A look whose
   * key has not been published yet is unknown and changes nothing.
   */
  when: VisibilityCondition[];
  /** Text color while the look holds */
  textColor?: string;
  /** Border color while the look holds */
  borderColor?: string;
  /** Card background color while the look holds */
  backgroundColor?: string;
  /** Icon shown before the text while the look holds, in place of the module's own */
  icon?: string;
  /** Words shown in place of the content while the look holds. Tokens and template variables still work */
  text?: string;
  /** 0.1 to 1, how solid the whole module looks while the look holds, words and card together; the card part multiplies the card's own setting */
  opacity?: number;
}

// Image module config
export interface ImageConfig {
  /** Image URL or path */
  src: string;
  /** How the image fills the container: `cover`, `contain`, or `fill` */
  objectFit: 'cover' | 'contain' | 'fill';
  /** Alt text */
  alt: string;
  /**
   * The paper around the picture: `none`, `border` (a thin white edge) or `polaroid` (white paper
   * with a wide foot). Unset means none
   *
   * Rules in `src/lib/picture-frame.ts`. A framed or tilted picture is drawn
   * as a print on a bare card: the card's own background, border and shadow
   * step aside.
   */
  frame?: PictureFrame;
  /** A line written on a Polaroid's foot. Shows with the `polaroid` frame only */
  caption?: string;
  /**
   * How far the picture is turned, in degrees, from -45 (left) to 45 (right). Unset or 0 is straight
   *
   * The print is made smaller as it turns so it stays whole inside the
   * card's box (`fitTiltedPrint`): the wall cuts a module off at its box.
   */
  tilt?: number;
}

// Quote module config
export interface QuoteConfig {
  /** Refresh interval (1 hour) */
  refreshIntervalMs: number;
  /** Accent color for decorative quotation mark, left border, and attribution divider */
  accentColor?: string;
}

// Todo module config
export type TodoView = 'list' | 'focus' | 'progress' | 'board' | 'compact';
/** Where checked-off items go: sink below the open ones, stay in place, or leave the wall. */
export type TodoCompletedPlacement = 'bottom' | 'inline' | 'hidden';

/**
 * A To-Do module shows one shared list from `data/todos.json` (see
 * `types/todos.ts` and `lib/todo-data.ts`). Items are never stored on the
 * module: the phone remote, the wall and the editor all edit the store, so a
 * check-off from a phone never touches `config.json` and one list can sit on
 * any number of screens.
 */
export interface TodoConfig {
  /**
   * Which shared list to show. Unset renders a "pick a list" placeholder. Ignored by the board view
   *
   * The shared list to show. Unset renders the "pick a list" empty state. Ignored by the board view.
   */
  listId?: string;
  /**
   * `list`, `focus` (next three in big type), `progress` (ring), `board` (every list as a column)
   * or `compact`
   */
  view: TodoView;
  /**
   * Heading override. Empty shows the list's own name
   *
   * Overrides the list's own name as the heading. Empty = the list name.
   */
  title?: string;
  /**
   * Show the heading. The done count stays either way
   *
   * Show the heading (the done count stays). Omitted = shown.
   */
  showTitle?: boolean;
  /** Accent for checkboxes, strikethrough and the progress ring */
  accentColor?: string;
  /**
   * Render items as tap targets so anyone at the kiosk can tick them, and let a finger scroll the
   * List and Compact views past the rows that fit. A tap writes to the shared list, never to the layout
   *
   * Render each item as a tap target so a kiosk user can check it off on the
   * wall. A tap writes to the shared store, not to `config.json`. Defaults
   * to true for new modules; instances created before lists were shared keep
   * whatever they had.
   */
  interactive?: boolean;
  /**
   * An Add row under the list on a touch wall, so anyone at the wall can put something on it with
   * the wall's keyboard. Changing and removing stay on the phone. Needs taps on
   *
   * Omitted = off, so a card made before this keeps its look; the registry
   * default turns it on for new cards. Drawn by the List, Compact and Board
   * views. The hub takes the wall's add only for a list some card shows with
   * this on (`wallMayAddToList` in `src/lib/todo-wall.ts`).
   */
  wallAdd?: boolean;
  /** Where done items go: `bottom` (sink under the open ones), `inline` (stay put) or `hidden` */
  completedPlacement?: TodoCompletedPlacement;
  /**
   * Due-day chips (Today, Tomorrow, Overdue, a weekday, a date) on items that carry a date
   *
   * Due-day chips ("Today", "Overdue") next to items that carry a date.
   */
  showDueDates?: boolean;
  /**
   * Initials, in their colours, of the people an item is for (two, then "+N"); people come from
   * Settings > Family
   *
   * Initials of the people an item is for, in their colours.
   */
  showAssignees?: boolean;
}

// Timetable module config
/** Week cards across the screen, or one above the other. */
export type TimetableLayout = 'side-by-side' | 'stacked';
/** How much of each lesson fits in its cell. */
export type TimetableDetail = 'less' | 'some' | 'more';
/** The whole school week per person, or one school day for the whole family on a shared clock. */
export type TimetableView = 'week' | 'day';

/**
 * A School Timetable module shows one week card per person from
 * `data/timetables.json` (see `types/timetables.ts` and
 * `lib/timetable-data.ts`). Lessons are never stored on the module: it names
 * the people to show and how their week is laid out, so the same plan can sit
 * on two displays and one edit reaches both.
 */
export interface TimetableConfig {
  /**
   * Whose school week to show. Cards follow the order Settings > Family lists people in, and
   * anyone without a timetable yet is left out
   *
   * Family member ids (see `types/family.ts`). Ids with no timetable, and ids
   * of people who have left the roster, are skipped at render.
   */
  memberIds: string[];
  /**
   * `week` shows each person's whole week. `day` puts everyone's next school day on one clock,
   * with when each of them starts and finishes and what goes in the bag. Omitted = week
   */
  view?: TimetableView;
  /**
   * Day view only. Before this time of day the card shows today; from it on, the next school
   * day. 'HH:MM' on a 24 hour clock. Omitted = 16:00
   */
  tomorrowFrom?: string;
  /** Day view only. A line across the clock at the current time while the card shows today. Omitted = shown */
  showNowLine?: boolean;
  /**
   * Week cards side by side across the screen, or stacked one above the other. The module keeps
   * the arrangement you pick and never swaps it to fit the box
   */
  layout: TimetableLayout;
  /**
   * How much each lesson shows: `less` keeps short subject codes, `some` adds full names and
   * rooms, `more` adds start and end times, the A or B week letter and a packing line
   */
  detail: TimetableDetail;
  /** Show the time each period starts beside its number. Omitted = shown */
  showStartTimes?: boolean;
  /**
   * Once the last lesson of the school week is over, show next week instead of an empty weekend.
   * Omitted = on
   */
  nextWeekFromFriday?: boolean;
}

// Notes module config
export type NotesView =
  | 'board' | 'cards' | 'sticky' | 'bubbles' | 'spotlight' | 'compact' | 'count'
  | 'strip' | 'ticker' | 'timeline' | 'focus' | 'by-person' | 'pinned-new' | 'latest'
  | 'chalkboard' | 'letterboard' | 'whiteboard' | 'fridge' | 'notebook' | 'receipt' | 'neon' | 'headline';
/** Which notes a view draws: every live note, only the pinned ones, or only the important ones. */
export type NotesFilter = 'all' | 'pinned' | 'important';

/**
 * A Notes module shows the family notes board from `data/notes.json` (see
 * `types/notes.ts` and `lib/notes-data.ts`). Notes are posted from the phone
 * and never stored on the module, so one board can sit on any number of
 * screens, each in its own view.
 */
export interface NotesConfig {
  /**
   * How the board is drawn. `board` (rows), `cards`, `sticky` (paper in each person's colour),
   * `bubbles` (a family chat), `spotlight` (one note at a time, large), `compact` (one line each),
   * `count` (a tile with the number of notes), `strip` (a one-line bar that steps through the notes),
   * `ticker` (a one-line bar that scrolls), `timeline` (notes under day headings), `focus` (the first
   * note large, the next two small), `by-person` (one row per family member), `pinned-new` (pinned
   * notes beside new ones) or `latest` (the newest note alone). The materials draw their own surface
   * and typeface in place of the card's style: `chalkboard`, `letterboard` (one note at a time in
   * block letters), `whiteboard`, `fridge`, `notebook`, `receipt`, `neon` (one note at a time, glowing)
   * and `headline` (a newspaper front page)
   */
  view: NotesView;
  /**
   * Heading override. Empty shows "Notes"
   *
   * Read by every view that draws a heading (not spotlight, strip, ticker, count, latest,
   * letterboard or fridge; the list is `NOTES_HEADING_VIEWS`).
   */
  title?: string;
  /**
   * Show the heading. Omitted = shown
   *
   * Read by the same views as `title`.
   */
  showTitle?: boolean;
  /**
   * How many notes to draw before "and N more" (1 to 20). Omitted = 5
   *
   * Read by board, cards, sticky, bubbles, compact, timeline, focus and pinned-new. The stepping
   * and scrolling views walk every note; count, latest and by-person ignore it.
   */
  maxNotes?: number;
  /**
   * Show who wrote each note. Omitted = shown
   *
   * Ignored by count and by-person, which are about people.
   */
  showAuthor?: boolean;
  /**
   * Show how long ago each note was posted. Omitted = shown
   *
   * Ignored by count and by-person, which draw no age.
   */
  showAge?: boolean;
  /**
   * Show every note, only pinned notes, or only important notes. Omitted = every note
   *
   * Ignored by timeline and by-person, which show the whole board by design.
   */
  filter?: NotesFilter;
  /**
   * Seconds each note stays before the spotlight and strip views move to the next (5 to 60). Omitted = 10
   */
  stepSeconds?: number;
  /**
   * How slowly the ticker scrolls: seconds per note (3 to 30). Omitted = 8
   */
  tickerSpeed?: number;
  /**
   * Show a "Draw a note" button on a touch wall, so anyone can leave a drawing on the board. Omitted = off
   *
   * On for new cards (the registry default); a card made before it stays as it was. Read by the
   * views that list notes (`NOTES_DRAW_VIEWS`); the hub takes a drawing from a wall only while
   * some card has this on (`wallMayDraw`).
   */
  wallDraw?: boolean;
  /**
   * Show a "Write a note" button on a touch wall, so anyone can type a short note onto the board. With drawing on too, one "Leave a note" button offers both. Omitted = off
   *
   * On for new cards (the registry default); a card made before it stays as it was. Read by the
   * same views as `wallDraw`; the hub takes typed words from a wall only while some card has
   * this on (`wallMayWrite`).
   */
  wallWrite?: boolean;
}

// Sticky note module config
export interface StickyNoteConfig {
  /** Note text content */
  content: string;
  /** Background color of the note */
  noteColor: string;
}

// Greeting module config
export interface GreetingConfig {
  /** Name to greet (e.g. "Good morning, Taylor"). Leave it empty for the greeting alone ("Good morning"). */
  name: string;
  /** Accent color for the greeting text */
  accentColor?: string;
  /**
   * Show a contextual weather subtitle beneath the greeting. Set to `false` to keep the behavior it
   * had before the event bus. Requires latitude/longitude configured in
   * Settings > Location & language, the editor surfaces a hint in the Greeting config section if
   * location is missing.
   *
   * @default true
   */
  weatherAware?: boolean;
}

// News module config
export type NewsView = 'headline' | 'list' | 'ticker' | 'compact' | 'cards';
export type NewsTapAction = 'none' | 'qr' | 'details';
export type NewsTickerSeparator = 'dot' | 'pipe' | 'slash';

/**
 * One feed a news module follows. `url` is either a real feed URL (RSS, RDF,
 * Atom, or JSON Feed) or a virtual source the server resolves:
 *   - `local`               news near the household location (Settings > Location & language)
 *   - `topic:<keywords>`    a keyword search feed
 *   - `youtube:<channelId>` a YouTube channel's uploads
 *   - `reddit:<subreddit>`  a subreddit's newest posts
 */
export interface NewsFeedSource {
  id: string;
  url: string;
  /** Shown as the story source; falls back to the feed's own title. */
  label?: string;
  /** Source dot / pill colour; unset = neutral. */
  color?: string;
  /** Let the hub fetch this feed from a home-network address (self-hosted readers). */
  homeNetwork?: boolean;
  /** Cap on stories from this feed before merging; unset = no per-feed cap. */
  maxItems?: number;
}

/** Fields shared by the news tile and the full-screen news module. */
export interface NewsSourceOptions {
  /**
   * Feeds to follow, in order (up to 12). `label` overrides the name shown as the story source;
   * `color` tints the source dot; `homeNetwork` lets the hub read a feed from a device on your own
   * network (a self-hosted reader); `maxItems` caps stories from that feed before merging
   */
  feeds: NewsFeedSource[];
  /** How often to fetch new stories (5 min) */
  refreshIntervalMs: number;
  /** Stories to show after merging every feed (3 to 24) */
  maxItems: number;
  /**
   * Hide stories older than this many hours; `0` = any age
   *
   * Hide stories older than this many hours; 0 or unset = no limit.
   */
  maxAgeHours?: number;
  /**
   * Comma or newline separated words; a story mentioning any of them in its headline or summary is
   * hidden
   *
   * Comma or newline separated words; a story mentioning any of them is hidden.
   */
  blockedWords?: string;
  /**
   * Comma or newline separated words; only stories mentioning one of them show
   *
   * Comma or newline separated words; only stories mentioning one of them show.
   */
  requiredWords?: string;
  /**
   * Keep each feed's own order instead of sorting newest first
   *
   * Keep each feed's own order instead of sorting newest first.
   */
  preserveOrder?: boolean;
  /**
   * What a tap does on a touch display: `qr` (a code that opens the story on your phone), `details`
   * (the summary, with a small code), or `none`
   *
   * What a tap on a story does on a touch display. Default 'qr'.
   */
  tapAction?: NewsTapAction;
}

export interface NewsConfig extends NewsSourceOptions {
  /**
   * Display mode: `headline` (one story at a time), `list`, `ticker`, `compact`, or `cards` (photo
   * grid)
   */
  view: NewsView;
  /**
   * How often the headline view moves to the next story, and how often list and cards views turn
   * the page when stories do not all fit (10 sec)
   */
  rotateIntervalMs: number;
  /** Show how long ago each story was published */
  showTimestamp: boolean;
  /** Show the story summary (headline, list, and cards views) */
  showDescription: boolean;
  /** Seconds per story in the ticker view */
  tickerSpeed?: number;
  /**
   * Colour of the list bullet, the ticker separator, the "Just in" pill, the new-story dot and the
   * block that stands in for a missing picture (optional)
   *
   * A feed's own colour wins where a feed has one. Default undefined.
   */
  accentColor?: string;
  /**
   * Header text; unset shows "News" in the display language
   *
   * Header text; unset = the translated "News".
   */
  title?: string;
  /**
   * Show the built-in header (headline and list views)
   *
   * Show the built-in "News" header (headline + list views). Omitted = shown.
   */
  showTitle?: boolean;
  /**
   * Show the feed name next to each story
   *
   * Show the feed name next to each story. Default true.
   */
  showSource?: boolean;
  /**
   * Show story pictures where the view has room (headline, list, cards)
   *
   * Show story thumbnails where the view has room (list, cards, headline). Default true.
   */
  showImages?: boolean;
  /**
   * Lines of summary before it is cut off (1 to 4)
   *
   * Description clamp, 1 to 4 lines. Default 2.
   */
  descriptionLines?: number;
  /**
   * Cut headlines to one line
   *
   * Clamp headlines to one line. Default false.
   */
  singleLineTitles?: boolean;
  /**
   * "3 of 12" in the header of the headline view, and the page count on list and cards
   *
   * Headline view: "3 of 12" counter. Default true.
   */
  showCounter?: boolean;
  /**
   * Mark stories under an hour old with a "Just in" pill
   *
   * Mark stories under an hour old. Default false.
   */
  highlightBreaking?: boolean;
  /**
   * Dot stories that arrived since the display's last refresh
   *
   * Mark stories that arrived since the last refresh. Default false.
   */
  showNewMarker?: boolean;
  /**
   * Columns in the cards view (1 to 3); rows are however many fit
   *
   * Cards view columns, 1 to 3. Default 2.
   */
  cardColumns?: number;
  /**
   * Glyph between ticker stories: `dot`, `pipe`, or `slash`
   *
   * Ticker view separator glyph. Default 'dot'.
   */
  tickerSeparator?: NewsTickerSeparator;
}

export type FullscreenNewsView = 'story' | 'front-page';

export interface FullscreenNewsConfig extends NewsSourceOptions {
  /**
   * `story` (one story at a time, its picture filling the top of the screen) or `front-page` (a
   * lead story plus the next five)
   */
  view: FullscreenNewsView;
  /** Seconds per story, or per front page */
  rotateIntervalMs: number;
  /** Show the story summary */
  showDescription: boolean;
  /** Show the feed name */
  showSource: boolean;
  /** Show how long ago each story was published */
  showTimestamp: boolean;
  /** Show story pictures */
  showImages: boolean;
  /**
   * Clock and date in the corner
   *
   * Clock + date in the corner, like the full-screen photo viewer.
   */
  showTime: boolean;
  /** `small`, `medium`, `large`, `extra-large`, `2x-large`, `3x-large`, or `4x-large` */
  typographySize: FullscreenTypographySize;
  /**
   * Progress bar and pill colour; empty follows the theme
   *
   * Unset = follow the theme accent.
   */
  accentColor: string;
  /**
   * Name across the top of the front page; unset shows the feed's name when there is one feed, and
   * "News" in the display language when there are several
   */
  title?: string;
  /**
   * Mark stories under an hour old with a "Just in" pill (on unless switched off)
   *
   * Drawn beside the story in the Story view and the front page's lead story. Default true.
   */
  highlightBreaking?: boolean;
  /**
   * Dot stories that arrived since the display's last refresh
   *
   * Mark stories that arrived since the last refresh. Default false.
   */
  showNewMarker?: boolean;
  /**
   * One of the shared full-screen palettes (see [Themes](#full-screen) above); unset inherits the
   * display default
   */
  theme?: string;
}

// Stock ticker module config
// 'single' dedicates the tile to the first symbol: quote header + full-space chart.
export type StockTickerView = 'cards' | 'ticker' | 'table' | 'compact' | 'single';

export interface StockTickerConfig {
  /** Comma-separated stock symbols */
  symbols: string;
  /** Refresh interval (30 sec) */
  refreshIntervalMs: number;
  /**
   * Display mode: `cards`, `ticker`, `table`, `compact`, or `single`. `single` dedicates the tile
   * to the first symbol: ticker and company name, large price with change, and one chart filling
   * the tile (min/max axis labels; in the `shaded` theme, hour marks on the day chart and day marks
   * on the week chart, in the symbol's own exchange hours). Only that first symbol is fetched
   */
  view: StockTickerView;
  /**
   * Size multiplier for the cards, table, and compact views (0.5–3). The quickest way to make
   * prices readable across a room. Not used by the ticker or single views
   *
   * @default 1
   */
  cardScale?: number;
  /** Scroll speed for ticker view */
  tickerSpeed?: number;
  /**
   * Draw a small trend line on each card in the cards view
   *
   * Trend line on cards view; default true
   */
  showSparkline?: boolean;
  // Which chart(s) the cards view draws; default 'day'
  /**
   * Which chart each card shows: `day`, `week`, or `both` (the week chart sits left of the day
   * chart, so the pair reads chronologically)
   */
  sparklineMode?: 'day' | 'week' | 'both';
  // 'classic' keeps the exact current rendering (plain line, even spacing,
  // day-change color); 'shaded' adds backdrop + tint, time-scaled day chart,
  // and per-chart colors. Default 'classic'.
  /**
   * Chart look: `classic` (plain line, evenly spaced) or `shaded` (soft backdrop and tint, day
   * chart scaled to trading hours)
   */
  sparklineTheme?: 'classic' | 'shaded';
  // Caption each chart with its range (1D / 5D) and, in the shaded theme,
  // tick the week chart into its sessions. Default false.
  /**
   * Caption each chart with its range (`1D` for today, `5D` for the past week) so the two are easy
   * to tell apart. In the `shaded` theme the week chart is also ticked into its trading sessions
   */
  sparklineLabels?: boolean;
}

// Crypto module config
export type CryptoView = 'cards' | 'ticker' | 'table' | 'compact';

export interface CryptoConfig {
  /** Comma-separated CoinGecko IDs */
  ids: string;
  /** Refresh interval (30 sec) */
  refreshIntervalMs: number;
  /** Display mode: `cards`, `ticker`, `table`, or `compact` */
  view: CryptoView;
  /**
   * Size multiplier for the cards, table, and compact views (0.5–3). Not used by the ticker view
   *
   * @default 1
   */
  cardScale?: number;
  /** Scroll speed for ticker view */
  tickerSpeed?: number;
  /**
   * Draw a small trend line on each card in the cards view
   *
   * Trend line on cards view; default true
   */
  showSparkline?: boolean;
  /**
   * Chart look: `classic` (plain line) or `shaded` (soft backdrop and tint). The line is always the
   * past seven days, in green when the coin ended the week higher than it began and red when lower
   *
   * Omitted = classic.
   */
  sparklineTheme?: 'classic' | 'shaded';
  /**
   * Caption each chart with its range (`7D`), since the number beside it is the last 24 hours
   *
   * Omitted = off.
   */
  sparklineLabels?: boolean;
}

// Word of the day module config
export interface WordOfDayConfig {
  /** Accent color for underline and part-of-speech tag */
  accentColor?: string;
  /** Show decorative dividers between sections */
  showDividers?: boolean;
}

// This day in history module config
export interface HistoryConfig {
  /** Data refresh interval (1 hour) */
  refreshIntervalMs: number;
  /** How often to rotate between events (10 sec) */
  rotationIntervalMs: number;
  /** Accent color for years-ago badge and dividers */
  accentColor?: string;
  /** Show decorative dividers */
  showDividers?: boolean;
  /**
   * Enable MuffinLabs data source
   *
   * @default true
   */
  sourceMuffinLabs?: boolean;
  /**
   * Enable Wikipedia "On This Day" data source
   *
   * @default true
   */
  sourceWikipedia?: boolean;
  /**
   * Show the "On this day" header. Turning it off hides the divider under it too
   *
   * Show the built-in "On this day" header. Omitted = shown.
   */
  showTitle?: boolean;
}

// Moon phase module config
export interface MoonPhaseConfig {
  /** Show illumination percentage */
  showIllumination: boolean;
  /** Show moonrise/moonset times */
  showMoonTimes: boolean;
}

// Sunrise / Sunset module config
export type SunriseSunsetView = 'default' | 'arc' | 'circle';

/** Circle-view ring coloring. 'simple' (default when unset) paints the flat
    day/twilight/dark segments; 'sky' paints a gradient through event-anchored
    stops with stars in the astrodark window. */
export type SunriseSunsetTheme = 'simple' | 'sky';

export interface SunriseSunsetConfig {
  /** Display style: `default`, `arc`, or `circle` */
  view: SunriseSunsetView;
  /** Show total daylight hours */
  showDayLength: boolean;
  /** Show golden hour times */
  showGoldenHour: boolean;
  /**
   * Show when full darkness starts and ends, and how long it lasts (always on with the `sky` theme)
   */
  showAstroDark?: boolean;
  /**
   * Circle-view ring coloring: `simple` (flat daylight/twilight/darkness segments) or `sky` (a
   * gradient through the day's sun colors, with stars in the full-darkness window). The `sky` theme
   * always shows the astro-dark times.
   */
  theme?: SunriseSunsetTheme;
}

// System Health module config
/**
 * How a System Health card draws. `displays` lists every display; `thermometer`
 * and `hours` are about temperature only; `number` has no card of its own.
 */
export type SystemHealthView =
  | 'gauge' | 'compact' | 'tiles' | 'chart' | 'displays'
  | 'thermometer' | 'list' | 'face' | 'hours' | 'number';

/** A reading a System Health card can make its main one. */
export type SystemHealthReading = 'temperature' | 'busy' | 'memory' | 'storage';

/** A reading a System Health card can list beside its main one. */
export type SystemHealthExtra = 'temperature' | 'busy' | 'memory' | 'storage' | 'power' | 'uptime';

/**
 * Which computer a System Health card reads. `self` is the computer the wall
 * runs on; `display` is the one named by `displayId`.
 */
export type SystemHealthComputer = 'self' | 'hub' | 'display';

export interface SystemHealthConfig {
  /**
   * How it looks: `gauge`, `compact`, `tiles`, `chart`, `displays` (every display, one line each),
   * `thermometer`, `list`, `face`, `hours` or `number`
   */
  view: SystemHealthView;
  /**
   * Which computer: `self` (the one this wall runs on), `hub` (Home Screens itself) or `display` (the
   * one in `displayId`)
   */
  computer: SystemHealthComputer;
  /**
   * The display to read when `computer` is `display`
   *
   * A display id from `displays`. A display that has since been deleted reads
   * as having no readings rather than falling back to another computer.
   */
  displayId?: string;
  /**
   * The main reading for the Gauge, Compact, Chart and Big number views: `temperature`, `busy`,
   * `memory` or `storage`
   *
   * The Chart has no storage history; set to `storage` it charts temperature.
   */
  reading: SystemHealthReading;
  /**
   * Readings shown beside the main one, in this order: `temperature`, `busy`, `memory`, `storage`,
   * `power`, `uptime`
   *
   * Tiles and List show these; Compact shows them after its main reading; the
   * Gauge shows `power`, `storage` and `memory` only as a notice when one
   * needs a look.
   */
  extras: SystemHealthExtra[];
  /**
   * Show temperatures in `celsius` or `fahrenheit`. Leave it unset to follow Settings > Weather
   */
  temperatureUnit?: 'celsius' | 'fahrenheit';
  /** How much history the trend lines and the Chart cover: `off`, `6h` or `24h` */
  trend: 'off' | '6h' | '24h';
  /**
   * Show the card only when something needs a look: too hot, slowing down, weak power, storage or
   * memory running out, or not answering
   */
  onlyWhenAttention: boolean;
}

// Photo slideshow module config
/**
 * One entry in the media list `/api/photo-source/media` (and the library's
 * own `/api/backgrounds` listing) answers with.
 */
export interface MediaListItem {
  url: string;
  type: 'image' | 'video';
  /** Thumbnail for video entries (shown while the decoder spins up, and in the editor). */
  posterUrl?: string;
  /**
   * The moving half of a Live Photo, on an `image` entry whose still has a
   * `.live.mov` (or `.live.mp4`) companion beside it. Deliberately not a
   * `video` entry: a video ends the slide when it ends, and a second and a
   * half is not a slide. The still owns the slide, this plays over it.
   */
  liveUrl?: string;
  /** Source-reported duration, when the backend knows it (Immich does; local files don't). */
  durationMs?: number;
  /** Who took the photo, or which painting this is, when the source asks to be credited on screen (Unsplash, art). */
  credit?: { name: string; source: string };
}

/** Which media kinds a slideshow should pull from its source. */
export type SlideshowMediaTypes = 'photos' | 'videos' | 'both';

/** What a slideshow does with the moving half of a Live Photo. */
export type LivePhotoMotion = 'still' | 'once' | 'twice' | 'loop';

export interface PhotoSlideshowConfig {
  /** Where the pictures come from (see PhotoSource) */
  photoSource: PhotoSource;
  /**
   * Pictures to load per refresh, 1 to 200 (up to 30 for Unsplash). A library folder always plays
   * every picture in it
   *
   * @default 50
   */
  count?: number;
  /** Time between transitions (30 sec) */
  intervalMs: number;
  /** Transition effect: `fade`, `slide`, `zoom`, or `none` */
  transition: FullscreenPhotoTransition;
  /** Image fit mode */
  objectFit: 'cover' | 'contain' | 'fill';
  /**
   * Play the pictures in a random order
   *
   * Absent means off. Cloud albums are already dealt in a random order by the hub; this is what
   * mixes a library folder or hand-picked pictures.
   */
  shuffle?: boolean;
  /**
   * Slow pan and zoom on each picture
   *
   * Absent means off.
   */
  kenBurns?: boolean;
  /** How often to load a fresh set of pictures (10 min) */
  refreshIntervalMs: number;
  /**
   * What to show: `photos`, `videos`, or `both` (videos only from a library folder, Immich or iCloud)
   *
   * Default 'photos'. Sources that can't play video (canPlayVideo) answer pictures only.
   */
  mediaTypes?: SlideshowMediaTypes;
  /**
   * What to do with a Live Photo's movement: `still` shows only the photo, `once` plays it as the photo arrives, `twice` plays it again halfway through the slide, `loop` repeats it for the whole slide
   *
   * Only pictures in a library folder with a `<name>.live.mov` (or
   * `.live.mp4`) clip beside them move; every other photo is unaffected.
   * `once` is the default because the clip runs about three seconds, so
   * looping it across a ten or thirty second slide repeats the same few
   * seconds three or ten times and reads as a fault rather than as motion.
   * A slide with movement skips Ken Burns.
   *
   * @default "once"
   */
  livePhotos?: LivePhotoMotion;
  /**
   * Longest a video slide can play before moving on (60 sec)
   *
   * Force-advance cap for video slides. Default 60000.
   */
  maxVideoDurationMs?: number;
  /**
   * Tap on the wall: on touch displays, a tap on the photo shows back, pause and next, and which
   * album it is from. Unset means on
   *
   * Absent reads as on (a tap did nothing before this existed, so turning it
   * on changes nothing until someone touches the photo). Off also hides the
   * module's open button, as `interactive` does on To-do and the meal
   * planners (`openButtonHidden`).
   */
  interactive?: boolean;
  /**
   * The paper around the pictures: `none`, `border` (a thin white edge) or `polaroid` (white paper
   * with a wide foot). Unset means none
   *
   * The frame stays put and the pictures change inside it. Rules in
   * `src/lib/picture-frame.ts`.
   */
  frame?: PictureFrame;
  /**
   * How far the slideshow is turned, in degrees, from -45 (left) to 45 (right). Unset or 0 is straight
   *
   * The print is made smaller as it turns so it stays whole inside the
   * card's box.
   */
  tilt?: number;
}

// QR code module config
type QRCodeMode = 'custom' | 'wifi';
export type WifiAuthType = 'WPA' | 'WEP' | 'nopass';

export interface QRCodeConfig {
  /** QR code mode: `custom` (arbitrary data) or `wifi` (Wi-Fi network) */
  mode: QRCodeMode;
  // Custom mode
  /** Content to encode (custom mode) */
  data: string;
  /** Label text below the code (custom mode) */
  label: string;
  // Wi-Fi mode
  /** Wi-Fi network name (wifi mode) */
  ssid: string;
  /** Wi-Fi password (wifi mode) */
  password: string;
  /** Wi-Fi authentication type: `WPA`, `WEP`, or `nopass` (wifi mode) */
  authType: WifiAuthType;
  /** Whether the Wi-Fi network is hidden (wifi mode) */
  hiddenNetwork: boolean;
  /** Show the password below the QR code (wifi mode) */
  showPassword: boolean;
  /** Show the network name below the QR code (wifi mode) */
  showNetworkName: boolean;
  // Shared
  /** Foreground color */
  fgColor: string;
  /** Background color */
  bgColor: string;
}

// Year progress module config
export interface YearProgressConfig {
  /** Show year progress */
  showYear: boolean;
  /** Show month progress */
  showMonth: boolean;
  /** Show week progress */
  showWeek: boolean;
  /** Show day progress */
  showDay: boolean;
  /** Show percentage labels */
  showPercentage: boolean;
  /** Accent color for progress bars and glow effects */
  accentColor?: string;
}

// Traffic / Commute module config
export interface TrafficRoute {
  label: string;
  origin: string;
  destination: string;
}

export interface TrafficConfig {
  /** Routes, each with `label`, `origin`, and `destination` */
  routes: TrafficRoute[];
  /** Refresh interval (5 min) */
  refreshIntervalMs: number;
  /**
   * Show the built-in "Traffic" header
   *
   * Show the built-in "Traffic" header. Omitted = shown.
   */
  showTitle?: boolean;
}

// Sports scores module config
export type SportsView = 'scoreboard' | 'cards' | 'list' | 'ticker' | 'team';

export interface SportsConfig {
  /** Display mode: `scoreboard`, `cards`, `list`, `ticker`, or `team` (one card per favorite team) */
  view: SportsView;
  /**
   * Leagues to show: `nfl`, `ncaaf`, `nba`, `ncaam`, `wnba`, `ncaaw`, `mlb`, `nhl`, `mls`,
   * `epl`, `laliga`, `bundesliga`, `seriea`, `ligue1`, `liga_mx`
   */
  leagues: string[];
  /**
   * Teams whose games come first, as `<league>:<abbreviation>` (for example `nfl:MIN`,
   * `ncaaf:MINN`). The first team gets the top spot. The `team` view shows one card per entry.
   *
   * @default []
   */
  favoriteTeams?: string[];
  /**
   * Show only games with a favorite team
   *
   * @default false
   */
  favoritesOnly?: boolean;
  /** Refresh interval (1 min) */
  refreshIntervalMs: number;
  /**
   * Scroll speed for ticker view: seconds per game
   *
   * @default 4
   */
  tickerSpeed?: number;
  /**
   * How long each game, team or page of games stays up before the next
   * (scoreboard, team, cards and list views), in milliseconds
   *
   * @default 10000
   */
  rotateIntervalMs?: number;
}

// Todoist module config
type TodoistViewMode = 'list' | 'board' | 'focus';
export type TodoistGroupBy = 'none' | 'project' | 'priority' | 'date' | 'label';
type TodoistSortBy = 'default' | 'priority' | 'due_date' | 'alphabetical';

export interface TodoistConfig {
  /** View mode: `list`, `board`, or `focus` */
  viewMode: TodoistViewMode;
  /** How to group tasks: `none`, `project`, `priority`, `date`, or `label` */
  groupBy: TodoistGroupBy;
  /** Sort order: `default`, `priority`, `due_date`, or `alphabetical` */
  sortBy: TodoistSortBy;
  /** Comma-separated project names to show (empty = all) */
  projectFilter: string;
  /** Comma-separated label names to filter by (empty = all) */
  labelFilter: string;
  /** Show tasks without a due date */
  showNoDueDate: boolean;
  /** Show subtasks indented under parents */
  showSubtasks: boolean;
  /** Show task labels */
  showLabels: boolean;
  /** Show project name and color dot */
  showProject: boolean;
  /** Show task description text */
  showDescription: boolean;
  /** Maximum number of tasks to display */
  maxTasks: number;
  /** How often to fetch tasks (1 min) */
  refreshIntervalMs: number;
  /** Module header title */
  title: string;
  /**
   * Show the title text. The task count stays either way
   *
   * Show the title text (the task count stays). Omitted = shown.
   */
  showTitle?: boolean;
  // When true, tapping a task on a touchscreen closes it via Todoist's API.
  /**
   * Show a tappable circle on each task. Tapping marks the task complete in Todoist (optimistic,
   * with cache invalidation so the task disappears immediately). When off, the priority bar is
   * shown instead.
   *
   * @default false
   */
  allowComplete?: boolean;
}

// Air quality module config
export interface AirQualityConfig {
  /** Show air quality index */
  showAQI: boolean;
  /** Show individual pollutant levels (PM2.5, PM10, O3) */
  showPollutants: boolean;
  /** Refresh interval (5 min) */
  refreshIntervalMs: number;
}

// Multi-month calendar config
type MultiMonthView = 'vertical' | 'horizontal';

/**
 * How today's date is marked in a month grid. Every style paints the same
 * `accentColor`: they differ only in where it lands (fill, ring, rule, ink),
 * so the color means the same thing whichever style is picked.
 */
export type MultiMonthTodayStyle = 'filled' | 'square' | 'outline' | 'underline' | 'text' | 'none';

export interface MultiMonthConfig {
  /** Layout direction: `vertical` or `horizontal` */
  view: MultiMonthView;
  /** Number of months to display */
  monthCount: number;
  /** First day of week: `sunday` or `monday` */
  startDay: WeekStartDay;
  /**
   * Show week numbers, counted the way the first day of the week says: Monday weeks the way most of
   * Europe numbers them, Sunday weeks the US way, so they match a calendar that starts on the same day
   *
   * `weekNumberFor` in `src/lib/week-number.ts`: ISO 8601 for Monday, US for Sunday.
   */
  showWeekNumbers: boolean;
  /** Dim weekend days */
  highlightWeekends: boolean;
  /** Show days from adjacent months in empty cells */
  showAdjacentDays: boolean;
  /**
   * Show the name of the current month above its grid (later months always keep theirs)
   *
   * Show the month name + year heading over the CURRENT month's grid. The
   * later months always keep their heading; without it there is nothing left
   * to tell them apart. Omitted = shown.
   */
  showCurrentMonthLabel?: boolean;
  /**
   * How today is marked: `filled`, `square`, `outline`, `underline`, `text`, or `none`
   *
   * How today's date is marked. Omitted = 'filled'.
   */
  todayStyle?: MultiMonthTodayStyle;
  /**
   * Color of today's marker
   *
   * Color of today's marker. Omitted = '#3b82f6'.
   */
  accentColor?: string;
  /**
   * Size the calendar to the module instead of to the text size setting.
   *
   * Off, the grid is built from `style.fontSize` and only ever shrinks to fit,
   * so a calendar in a card taller than about 600px stops at the text size and
   * leaves the rest of the card empty. On, it grows to fill the card the way
   * every other measured module does, and the text size becomes a bias on that.
   *
   * Omitted = off, which is how every calendar built before this option
   * behaved. New ones get it from the registry default.
   */
  fitToBox?: boolean;
  /**
   * Mark each day that has something on it with up to three dots, one per event, in the colour of
   * its calendar
   *
   * Reads the same calendar events as the Calendar card (the module lists
   * `calendar` in its registry `dataRequirements`, and `calendar-window.ts`
   * widens the shared fetch to the months drawn). Omitted = off, so a card
   * already on a wall keeps its look; new cards get it from the registry.
   */
  showEventMarks?: boolean;
  /**
   * On touch displays, tap a day with something on it to see that day's events, and tap one of
   * them for its details
   *
   * The same day sheet and event detail as the Calendar card's
   * `eventTapDetails`. A day with nothing on it does nothing, unless events
   * can be added from it (`addEvents`). Omitted = off; new cards get it from
   * the registry.
   */
  eventTapDetails?: boolean;
  /**
   * Show "Add event" when a day is tapped, and Change and Remove on an event, once adding events
   * is on in the Calendar settings. A new event is offered only the calendars this module shows.
   * Absent means on
   *
   * The same switch as `CalendarConfig.addEvents`. While adding is offered
   * here every day opens, including one with nothing on it.
   */
  addEvents?: boolean;
  /**
   * Which calendars count. Empty or omitted means all of them. New events added from this module go
   * on these calendars only
   *
   * Source ids, the same shape and meaning as `CalendarConfig.sourceFilter`.
   */
  sourceFilter?: string[];
  /**
   * Count the family's calendar day notes too: a day with only a note gets a mark, and the day's
   * notes show when it is tapped
   *
   * Omitted = off here, unlike the Calendar card, where an omitted
   * `showDayNotes` means on: a month grid has no room to draw a note, so a
   * note only shows as a mark and in the day sheet.
   */
  showDayNotes?: boolean;
}

// Garbage day module config
export type GarbageFrequency = 'weekly' | 'biweekly';

export interface GarbageDayConfig {
  /**
   * Trash collection day (0=Sun through 6=Sat, -1=disabled)
   *
   * 0=Sun, 1=Mon, ..., 6=Sat, -1=disabled
   */
  trashDay: number;
  /** Collection frequency: `weekly` or `biweekly` */
  trashFrequency: GarbageFrequency;
  /**
   * Anchor date for biweekly calculation (ISO date)
   *
   * ISO date anchor for biweekly calculation
   */
  trashStartDate: string;
  /** Trash icon color */
  trashColor: string;
  /** Recycling collection day (same format as `trashDay`) */
  recyclingDay: number;
  /** Recycling frequency: `weekly` or `biweekly` */
  recyclingFrequency: GarbageFrequency;
  /** Anchor date for biweekly recycling */
  recyclingStartDate: string;
  /** Recycling icon color */
  recyclingColor: string;
  /** Custom collection day (-1 = disabled) */
  customDay: number;
  /** Custom frequency: `weekly` or `biweekly` */
  customFrequency: GarbageFrequency;
  /** Anchor date for biweekly custom collection */
  customStartDate: string;
  /** Custom icon color */
  customColor: string;
  /** Label for the custom collection type */
  customLabel: string;
  /** When to highlight: `day-of` or `day-before` */
  highlightMode: 'day-of' | 'day-before';
  /**
   * Show the built-in "Collection schedule" header
   *
   * Show the built-in "Collection schedule" header. Omitted = shown.
   */
  showTitle?: boolean;
}

// Rain map module config

export interface RainMapConfig {
  /** Map center latitude (falls back to global setting) */
  latitude: number;
  /** Map center longitude (falls back to global setting) */
  longitude: number;
  /** Map zoom level (1–12) */
  zoom: number;
  /** Delay between animation frames */
  animationSpeedMs: number;
  /** Extra pause on the last frame before looping */
  extraDelayLastFrameMs: number;
  /** Radar color scheme (0–8, the RainViewer numbering LibreWXR keeps; 2 is Universal Blue) */
  colorScheme: number;
  /** Smooth radar rendering */
  smooth: boolean;
  /** Show snow on radar */
  showSnow: boolean;
  /** Radar overlay opacity (0–1) */
  opacity: number;
  /** Show relative timestamp label */
  showTimestamp: boolean;
  /** Show timeline dots at the bottom */
  showTimeline: boolean;
  /** How often to fetch new radar data (10 min) */
  refreshIntervalMs: number;
  /** Base map style: `dark`, `standard` or `light` (faded, so the radar is the only colour) */
  mapStyle: FullscreenWeatherMapStyle;
  /**
   * Play the last two hours of radar as a loop
   *
   * Default true, and a map saved before this setting existed plays as it
   * always did. Off holds the newest frame, with no loop and no timeline.
   */
  animate?: boolean;
}

// Standings module config
export type StandingsView = 'table' | 'compact' | 'conference';
export type StandingsGrouping = 'division' | 'conference' | 'league';

export interface StandingsConfig {
  /** Display mode: `table`, `compact`, or `conference` */
  view: StandingsView;
  /** League to display (see list below) */
  league: string;
  /** How to group teams: `division`, `conference`, or `league` */
  grouping: StandingsGrouping;
  /**
   * Names of the divisions or conferences to show (for example `NFC North`). Empty shows
   * every one, turning through them
   *
   * @default []
   */
  onlyGroups?: string[];
  /**
   * Teams whose rows stand out, as `<league>:<abbreviation>` (for example `nfl:MIN`)
   *
   * @default []
   */
  favoriteTeams?: string[];
  /** Limit number of teams per group (0 = show all) */
  teamsToShow: number;
  /** Draw a visual line below the last playoff spot */
  showPlayoffLine: boolean;
  /** How often to rotate between groups (10 sec) */
  rotationIntervalMs: number;
  /** Data refresh interval (5 min) */
  refreshIntervalMs: number;
}

// Affirmations module config
export type AffirmationsView = 'elegant' | 'card' | 'minimal' | 'typewriter';
export type AffirmationsCategory = 'affirmations' | 'compliments' | 'motivational' | 'gratitude' | 'mindfulness';

export interface CustomAffirmation {
  id: string;
  text: string;
  attribution?: string;
}

export interface AffirmationsConfig {
  /** Display style: `elegant`, `card`, `minimal`, or `typewriter` */
  view: AffirmationsView;
  /**
   * Categories to include: `affirmations`, `compliments`, `motivational`, `gratitude`,
   * `mindfulness`
   */
  categories: AffirmationsCategory[];
  /** How often to rotate to the next affirmation (15 sec) */
  rotationIntervalMs: number;
  /** Show the category label below the affirmation */
  showCategoryLabel: boolean;
  /** Select affirmations based on time of day, day of week, and season */
  timeAware: boolean;
  /**
   * Give entries tagged with a matching weather condition a +2 score boost. Non-matching entries
   * are never hidden. Only takes effect while **Time-aware content** is on, since the weather
   * boost is part of the same scoring pass. Requires latitude/longitude configured in
   * Settings > Location & language, the editor surfaces a hint in the Affirmations config section
   * if location is missing.
   *
   * @default true
   */
  weatherAware?: boolean;
  /** Custom affirmations, each with `id`, `text`, and optional `attribution` */
  customEntries: CustomAffirmation[];
  /** Accent color for card/typewriter views */
  accentColor: string;
}

// Meal planner module config
export type MealPlannerView = 'week' | 'today' | 'next-meal' | 'compact' | 'list' | 'grocery' | 'recipes';
export type MealSlotType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export type GroceryCategory = 'produce' | 'dairy' | 'meat' | 'seafood' | 'bakery' | 'pantry' | 'frozen' | 'beverages' | 'other';

export interface MealIngredient {
  /** Ingredient */
  name: string;
  /** Amount, as text (e.g. `2 cups`) */
  amount?: string;
  /** Grocery aisle */
  category?: GroceryCategory;
}

export interface SavedMeal {
  /** Unique ID */
  id: string;
  /** Meal name */
  name: string;
  /** Emoji shown with the meal */
  emoji?: string;
  /**
   * Kind of dish: a main dish, a side, a dessert or a drink. Unset means a main dish.
   *
   * The same kinds a planned meal's courses use (`MealCourseKind`).
   */
  category?: MealCourseKind;
  /** Free-form tags */
  tags?: string[];
  /**
   * Prep time in minutes
   *
   * minutes
   */
  prepTime?: number;
  /**
   * Cook time in minutes
   *
   * minutes
   */
  cookTime?: number;
  /** How hard it is to make */
  difficulty?: 'easy' | 'medium' | 'hard';
  /** How many people it serves */
  servings?: number;
  /** Ingredients, for the grocery list (see MealIngredient) */
  ingredients?: MealIngredient[];
  /** Link to the recipe, which a display can open */
  recipeUrl?: string;
  /** Notes */
  notes?: string;
  /** Marked as a favorite */
  isFavorite?: boolean;
  /**
   * A picture of the dish, when it comes from Mealie
   *
   * A hub URL (`/api/mealie/image/<recipe id>`), set only on meals read from
   * Mealie while the plan lives there; meals in `meals.json` never carry one.
   */
  photoUrl?: string;
}

/** What a course adds to a planned meal: another main dish, a side, a dessert or a drink. */
export type MealCourseKind = 'main' | 'side' | 'dessert' | 'drink';

export interface MealCourse {
  /** `main` (another main dish), `side`, `dessert` or `drink` */
  kind: MealCourseKind;
  /**
   * The saved meal, by ID
   *
   * references SavedMeal.id
   */
  mealId?: string;
  /** Text instead of a saved meal (e.g. `Garlic bread`) */
  customText?: string;
  /**
   * Set when the course was read from Mealie
   *
   * `mealie:<plan entry id>`. Lets a save tell Mealie which entry it changes.
   * Never stored in `meals.json`.
   */
  sourceId?: string;
  /**
   * How many batches of the recipe Mealie plans (2 is a double batch). Absent means one
   *
   * Mealie's `recipeScale`, read with the plan and sent back on a save so it is
   * never reset. Never stored in `meals.json`.
   */
  scale?: number;
}

export interface PlannedMeal {
  /**
   * Day, as `YYYY-MM-DD`
   *
   * ISO date "2026-04-04"
   */
  date: string;
  /** Which meal of the day */
  slot: MealSlotType;
  /**
   * The saved meal, by ID
   *
   * references SavedMeal.id
   */
  mealId?: string;
  /**
   * Text instead of a saved meal (e.g. `Eating out`)
   *
   * "Eating out", "Leftovers"
   */
  customText?: string;
  /** Notes */
  notes?: string;
  /**
   * Serving time, as 24-hour `HH:MM`, instead of the slot's default for this one day
   *
   * Optional serving time in 24-hour "HH:MM" format (e.g. "18:30"). Per-instance: Tuesday's dinner can be at 6:30 while Friday's is at 7:00.
   */
  time?: string;
  /**
   * More dishes served with this meal: sides, desserts, drinks or another main dish (see MealCourse)
   *
   * In the order they were added. A meal can hold courses with no main dish of
   * its own (a dinner planned as just a salad); views then lead with the first.
   */
  courses?: MealCourse[];
  /**
   * Set when the meal was read from Mealie
   *
   * `mealie:<plan entry id>` of the main dish. Lets a save tell Mealie which
   * entry it changes. Never stored in `meals.json`: `PUT /api/meals/data`
   * refuses a plan that carries one.
   */
  sourceId?: string;
  /**
   * How many batches of the main dish's recipe Mealie plans (2 is a double batch). Absent means one
   *
   * Mealie's `recipeScale`, read with the plan and sent back on a save so it is
   * never reset. Never stored in `meals.json`.
   */
  scale?: number;
}

/** Where the household's meal plan lives: unset for Home Screens itself, `mealie` for a connected Mealie. */
export type MealPlanSource = 'mealie';

/**
 * Shared meal-planner settings stored in `data/meals.json` (NOT per-module config).
 * These describe the household's planning model (what slots exist, when the week starts,
 * default times) and are edited from `/remote` so all meal modules stay consistent.
 */
export interface MealSettings {
  /**
   * Which meals of the day are planned
   *
   * Which meal slots are enabled across all meal-planner modules
   */
  enabledSlots: MealSlotType[];
  /**
   * First day of the planning week
   *
   * First day of the planning week
   */
  weekStartDay: WeekStartDay;
  /**
   * Default serving time per slot, as 24-hour `HH:MM`. A planned meal's own `time` wins
   *
   * Default serving time per slot in 24-hour "HH:MM" format. Used as a fallback
   * when a `PlannedMeal` does not have its own `time` set. Always present (may
   * be empty `{}`); per-slot keys are optional since not every slot needs a default.
   *
   * `normalizeMealSettings` guarantees this object exists at every read/write
   * boundary (server read, server write, client fetch), so consumers can access
   * `settings.defaultSlotTimes[slot]` directly without an outer optional check.
   */
  defaultSlotTimes: Partial<Record<MealSlotType, string>>;
  /**
   * `12h` or `24h` for meal times. Unset follows the household time format
   *
   * Time display format override for meal serving times. Absent (the
   * default) follows the household `GlobalSettings.timeFormat`; an explicit
   * '12h' / '24h' wins everywhere meals are shown. Kept in the shared
   * settings block so /remote and all meal-planner module instances agree.
   */
  timeFormat?: TimeFormat;
  /**
   * Where the meal plan lives: unset for Home Screens, `mealie` for a connected Mealie
   *
   * With `mealie`, Mealie's plan replaces the one in `meals.json` on every
   * surface and plan edits are written to Mealie. The local plan is kept and
   * comes back when this is cleared.
   */
  planSource?: MealPlanSource;
  /**
   * A to-do list for the other things to buy (paper towels, dog food). Its open items show at the
   * end of the grocery list on the phone and the wall, and the wall's grocery card adds to it.
   * Unset = none
   *
   * Read only while the plan is kept in Home Screens; a Mealie plan shops from
   * Mealie's own list. A list that has been removed reads as unset.
   */
  groceryExtrasListId?: string;
}

/**
 * What tapping a meal does on the display: 'qr' shows a fullscreen QR overlay
 * of its recipe link, 'card' draws the recipe (ingredients and steps) on a
 * card over the wall, 'iframe' embeds the recipe page. 'qr' and 'iframe'
 * need a recipe link; 'card' needs a recipe (a Mealie recipe, or a saved
 * meal with ingredients or notes). In the editor preview a recipe link
 * always opens in a new tab instead.
 */
export type RecipeTapAction = 'off' | 'qr' | 'card' | 'iframe';

export interface MealPlannerConfig {
  /**
   * Display style: `week`, `today`, `next-meal`, `compact`, `list`, `grocery` (the grocery list), or
   * `recipes` (the family's recipes to browse and search, each opening on a recipe card)
   */
  view: MealPlannerView;
  /** Show each meal's picture: its photo from Mealie, or its emoji */
  showEmoji: boolean;
  /**
   * Show how long each meal takes to make, prep and cooking together
   *
   * The key keeps its name from when it showed prep time only.
   */
  showPrepTime: boolean;
  /** Show meal tags */
  showTags: boolean;
  /**
   * Show the family's star ratings on meals, and the buttons for rating them
   *
   * Omitted = visible. Hiding a module's ratings does not delete votes or disable phone access.
   */
  showFamilyRatings?: boolean;
  /** Accent color for highlights */
  accentColor: string;
  /**
   * What tapping a meal does: `off`, `qr` (fullscreen QR code of its recipe link), `card` (the
   * recipe's ingredients and steps on a card over the wall), or `iframe` (embed the recipe page)
   */
  tapRecipeAction?: RecipeTapAction;
  /**
   * Show the "Today's meals" label in the today view and the list's name in the grocery view
   *
   * Omitted = shown. The other views have no title of their own
   * (`mealViewOptions` in `src/lib/meal-view-options.ts`).
   */
  showTitle?: boolean;
  /**
   * Let people use the wall on a touch screen: tick things off the grocery list, open recipes,
   * rate dinner, search the recipe view, and scroll a list or week that runs past the box (it goes
   * back to today a minute later). Every view follows it. A tick writes to the family's list,
   * never to the layout
   *
   * Omitted = on, the same as the registry default, so a module made before
   * the grocery view existed takes taps too.
   */
  interactive?: boolean;
  /**
   * In the grocery view on a touch wall, an Add row under the list, so anyone at the wall can put
   * something on the family's shopping list with the wall's keyboard. Needs taps on
   *
   * Omitted = off, so a card made before this keeps its look; the registry
   * default turns it on for new cards. It adds to the Mealie list the family
   * shops from while the plan lives in Mealie, otherwise to the to-do list
   * picked as `MealSettings.groceryExtrasListId` (no Add row without one).
   */
  wallAdd?: boolean;
  /**
   * On a touch wall, lets anyone put a recipe on the menu: a "Put on the menu" button on every
   * recipe card, and a plus on the empty meals of the Week and List views. Needs taps on
   *
   * Omitted = off, so a card made before this keeps its look; the registry
   * default turns it on for new cards. The wall plans recipes only (typed
   * meals stay on the phone), for this week and next, and the hub takes the
   * change only while some card has this on (`meal-plan-wall.ts`).
   */
  wallPlan?: boolean;
}

// Icon module config (Font Awesome)
export type IconStyle = 'solid' | 'regular' | 'brands';
export type IconAnimation =
  | 'none'
  | 'spin'
  | 'spin-pulse'
  | 'spin-reverse'
  | 'beat'
  | 'fade'
  | 'beat-fade'
  | 'bounce'
  | 'shake'
  | 'flip';
export type IconFlip = 'none' | 'horizontal' | 'vertical' | 'both';
export type IconRotation = 0 | 90 | 180 | 270;

export interface IconConfig {
  /**
   * An emoji or one of the family's own icons to show in place of a Font Awesome icon
   *
   * A stored icon value (see `lib/icon-value.ts`): an emoji, or `custom:<id>`. Omitted = the
   * Font Awesome icon named by `iconName` and `style`. A Font Awesome pick is never stored here.
   */
  icon?: string;
  /**
   * Icon name without the `fa-` prefix (e.g. `"house"`, `"cloud-sun"`, `"github"`). A full class
   * string with spaces is used verbatim and ignores `style`
   *
   * Icon name without the `fa-` prefix (e.g. "house", "cloud-sun", "github").
   * If the user pastes a full class string (anything containing a space or
   * starting with `fa-`), it is used verbatim and `style` is ignored.
   */
  iconName: string;
  /**
   * Free Font Awesome style. `solid` covers most icons; `brands` is required for logos like GitHub
   * or Slack
   *
   * Free Font Awesome style: solid, regular, or brands.
   */
  style: IconStyle;
  /** Icon glyph color (CSS color) */
  color: string;
  /**
   * Background tint behind the glyph, separate from the module wrapper background
   *
   * Background tint behind the icon glyph (separate from module wrapper bg).
   */
  iconBackground?: string;
  /** Rotate the icon in 90° increments */
  rotation: IconRotation;
  /** Mirror the icon */
  flip: IconFlip;
  /**
   * One of `none`, `spin`, `spin-pulse`, `spin-reverse`, `beat`, `fade`, `beat-fade`, `bounce`,
   * `shake`, `flip`
   */
  animation: IconAnimation;
  /**
   * Animation cycle length in seconds (Font Awesome `--fa-animation-duration`)
   *
   * Animation duration in seconds (Font Awesome --fa-animation-duration).
   */
  animationDuration: number;
  /**
   * Glyph size as a fraction of the smaller container dimension (`cqmin`). Ignored when `autoFit`
   * is true
   *
   * Icon size as a fraction of the smaller container dimension (cqmin units).
   * 1.0 = fills the box, 0.5 = half. Ignored when `autoFit` is true.
   */
  scale: number;
  /**
   * When true, locks `scale` to `0.85` so the glyph has a comfortable margin on all sides
   *
   * When true, scale is locked to 0.85 to leave a comfortable breathing margin.
   */
  autoFit: boolean;
}

// Shape & Divider module config
export type ShapeView =
  | 'divider'
  | 'double-line'
  | 'wave'
  | 'zigzag'
  | 'dotted-row'
  | 'rectangle'
  | 'circle'
  | 'triangle'
  | 'polygon'
  | 'star'
  | 'arrow'
  | 'glow'
  | 'gradient'
  | 'grid'
  | 'frame';

export type ShapeFillMode = 'solid' | 'gradient';
export type ShapeOrientation = 'horizontal' | 'vertical' | 'diagonal';
export type ShapeLineStyle = 'solid' | 'dashed' | 'dotted';
export type ShapeEndStyle = 'flat' | 'fade' | 'rounded';
export type ShapeArrowDirection = 'up' | 'right' | 'down' | 'left';
export type ShapeGridPattern = 'dots' | 'lines' | 'cross';
export type ShapeFrameStyle = 'rectangle' | 'brackets';

export interface ShapeConfig {
  /** Which shape to render (see list above) */
  view: ShapeView;

  // Fill & color (shared)
  /** Use a flat color or a linear gradient between `gradientFrom` and `gradientTo` */
  fillMode: ShapeFillMode;
  /** Solid fill color */
  color: string;
  /** Gradient start color (used when `fillMode = "gradient"`) */
  gradientFrom: string;
  /** Gradient end color */
  gradientTo: string;
  /** Gradient angle in degrees */
  gradientAngle: number;

  // Line variants (divider, double-line, wave, zigzag, dotted-row)
  /** Direction for line views (divider, double-line, wave, zigzag, dotted-row) */
  orientation: ShapeOrientation;
  /** Line thickness in px (line views) */
  thickness: number;
  /** Stroke pattern for the divider line */
  lineStyle: ShapeLineStyle;
  /**
   * Edge treatment: flat ends, fade-to-transparent, or rounded caps
   *
   * Edge treatment for divider lines: flat ends, fade-to-transparent, or rounded caps.
   */
  endStyle: ShapeEndStyle;
  /**
   * Wave/zigzag amplitude as % of viewBox height (0–50)
   *
   * Wave/zigzag amplitude as % of viewBox height (0-50).
   */
  waveAmplitude: number;
  /**
   * Number of full wave/zigzag cycles across the width
   *
   * Number of full wave/zigzag cycles across the width.
   */
  waveFrequency: number;
  /**
   * Number of dots in the `dotted-row` view
   *
   * Number of dots in the dotted-row view.
   */
  dotCount: number;
  /**
   * Dot radius in px for `dotted-row`
   *
   * Dot radius in px for dotted-row.
   */
  dotSize: number;
  /**
   * Pixel gap between the two parallel lines in `double-line` view
   *
   * Pixel gap between the two parallel lines in double-line view.
   */
  doubleLineGap: number;

  // Geometric (rectangle, circle, triangle, polygon, star, arrow)
  /** Render geometric shapes as outlines instead of filled */
  outline: boolean;
  /** Outline stroke width in px */
  strokeWidth: number;
  /** Corner radius in px for `rectangle` */
  cornerRadius: number;
  /**
   * Polygon side count (3–12)
   *
   * Polygon side count (3-12).
   */
  sides: number;
  /**
   * Star point count (3–12)
   *
   * Star point count (3-12).
   */
  starPoints: number;
  /**
   * Star inner-to-outer radius ratio (0.2–0.8). Lower = pointier
   *
   * Star inner-to-outer radius ratio (0.2-0.8). Lower = pointier.
   */
  starInnerRatio: number;
  /**
   * Rotation in degrees applied to geometric shapes
   *
   * Rotation in degrees applied to geometric shapes.
   */
  rotation: number;
  /** Arrow head direction */
  arrowDirection: ShapeArrowDirection;
  /**
   * Arrow head length as ratio of total length (0.1–0.6)
   *
   * Arrow head length as ratio of total length (0.1-0.6).
   */
  arrowHeadRatio: number;

  // Atmospheric (glow, gradient, grid)
  /**
   * Glow gradient falloff (0 = hard edge, 1 = soft edge)
   *
   * Glow gradient falloff: 0 = hard edge, 1 = soft edge.
   */
  softness: number;
  /**
   * Glow center max alpha (0–1)
   *
   * Glow center max alpha (0-1).
   */
  intensity: number;
  /** Pattern used by the `grid` view */
  gridPattern: ShapeGridPattern;
  /**
   * Grid spacing in px
   *
   * Grid spacing in px.
   */
  gridSpacing: number;
  /**
   * Grid dot/line thickness in px
   *
   * Grid dot/line thickness in px.
   */
  gridDotSize: number;

  // Frame
  /** Frame border style */
  frameStyle: ShapeFrameStyle;
  /**
   * Bracket length as % of side length (5–50) when `frameStyle = "brackets"`
   *
   * Bracket length as % of side length (5-50).
   */
  bracketLength: number;
}

// iFrame / Web embed module config
export interface IframeConfig {
  /** URL of the page to embed */
  url: string;
  /** Auto-refresh interval in ms (0 = off) */
  refreshIntervalMs: number;
  /** Allow scrolling within the embedded page */
  scrollable: boolean;
  /** Apply sandbox restrictions to the iframe */
  sandboxEnabled: boolean;
  /** Sandbox permission tokens (when enabled) */
  sandbox: string;
  /** Accessibility title for the iframe */
  title: string;
}

// Date module config
export type DateView = 'full' | 'minimal' | 'stacked' | 'editorial' | 'banner';

export interface DateConfig {
  /** Display style: `full`, `minimal`, `stacked`, `editorial`, or `banner` */
  view: DateView;
  /** Date format string (date-fns format, used in minimal view) */
  dateFormat: string;
  /**
   * IANA timezone to show (e.g. `"Asia/Tokyo"`); empty = follow the display setting
   *
   * IANA zone id; empty/absent = follow the display setting.
   *
   * @default ""
   */
  timezone?: string;
  /** Show day of week name */
  showDayName: boolean;
  /** Show year */
  showYear: boolean;
  /**
   * Show week number (e.g. "Week 12"), counted the way the household's language usually does: Monday
   * weeks the way most of Europe numbers them, Sunday weeks in the US and Brazil
   *
   * The week start comes from the formatting locale's region (`localeWeekStart`), then `weekNumberFor`.
   */
  showWeekNumber: boolean;
  /** Show day of year (e.g. "Day 75") */
  showDayOfYear: boolean;
  /** Accent color for day number and dividers */
  accentColor: string;
}

/** One button of a Display Control dock (see DisplayControlConfig.dockButtons) */
export interface DockButton {
  /** The screen this button opens */
  screenId: string;
  /** The words under the tile. Unset uses the screen's name */
  label?: string;
  /**
   * The tile's icon: an emoji, a Font Awesome pick or one of your own pictures. Unset uses the icon
   * of the screen's biggest module
   *
   * Same stored forms as the calendar badge icons (`parseIconValue`).
   */
  icon?: string;
  /** The tile's colour. Unset uses the dock's own palette, by position */
  color?: string;
}

// Display control module config
// Quick Timer module config
export interface QuickTimerConfig {
  /**
   * Timer lengths the buttons start, in whole minutes
   *
   * Drawn in the order given. Six is the most that stays tappable in a
   * wall-sized box; the editor offers a menu rather than free entry so a
   * preset can always be read at a glance from across the room.
   */
  presetMinutes: number[];
  /**
   * Let the running timer cover the whole display
   *
   * On, a tap here fills every display the timer runs on with the big
   * countdown until it ends. Off, the timer stays in this box, which is the
   * one to pick when the rest of the screen is wanted while it runs. Either
   * way the countdown, the buttons and the chimes are the same.
   *
   * Travels with the session rather than being read by the display, because
   * the takeover cannot tell which module started the timer. A display that
   * is sent a boxed timer and has no Quick Timer module on its screen shows
   * nothing, so this usually goes with "Show it on this display".
   */
  fullScreen: boolean;
  /**
   * Which full-screen timer the wall shows while one of these runs
   *
   * The same four the phone offers. Kept as a literal union rather than an
   * import so the generated schema stays self-contained; it is passed
   * straight to the session as a `TimerView`, so tsc catches any drift.
   * Unused when the timer stays in its box.
   */
  timerView: 'ring' | 'face' | 'cascade' | 'path';
  /**
   * Soft chimes on the display while the timer runs
   */
  timerSound: boolean;
  /**
   * Which displays show the timer this module starts
   *
   * 'this' resolves to the display the module is rendered on, falling back to
   * every display on the single-display route, which has no id.
   */
  timerTarget: 'all' | 'this';
  /**
   * Show the built-in "Quick timer" heading
   *
   * Show the built-in "Quick timer" heading. Omitted = shown. The box also
   * drops it by itself when it is too small to spare the line.
   */
  showTitle?: boolean;
}

export interface DisplayControlConfig {
  /**
   * Control layout, `bar` is a single row, `pad` a grid of large buttons with brightness on tap,
   * `panel` a grid with the brightness slider always visible, `nav` just two big Previous and Next
   * buttons, `dock` one button per screen of this display, tap to jump straight to it
   *
   * 'nav' is the pared-back one: just Previous and Next, nothing else. 'dock'
   * lists the display's own rotation (from RotationContext) and jumps locally
   * when the target is this display.
   */
  layout: 'bar' | 'pad' | 'panel' | 'nav' | 'dock';
  /**
   * With the `dock` layout: also show Sleep and Brightness after a divider at the end of the dock
   *
   * Ignored by the other layouts.
   *
   * @default false
   */
  dockExtras?: boolean;
  /**
   * With the `dock` or `panel` layout: also show a Timers button, which opens a sheet that starts
   * one of the family's routines or a quick timer on this display. The dock puts it last, after
   * the divider; the panel puts it in a row under the four buttons
   *
   * Ignored by the other layouts. The timer starts on the display the module
   * is on (`wallTimerTargets`); routines are made on the phone.
   * @default false
   */
  showTimers?: boolean;
  /**
   * With the `dock` layout: which screens get a button, in this order, each with an optional name,
   * icon and colour of its own (see DockButton). Unset gives every screen of the rotation a button
   *
   * Ignored by the other layouts. A button whose screen no longer exists or
   * is switched off is skipped on the wall. An empty list draws no buttons.
   */
  dockButtons?: DockButton[];
  /**
   * Which display the buttons control. `self` resolves to the display the module is rendered on
   *
   * Target at mount time. 'self' resolves to the display this module renders
   * on (via useDisplayId). 'all' broadcasts. A display id targets that queue;
   * an unknown id falls back to 'self'.
   */
  defaultTarget: 'all' | 'self' | string;
  /**
   * Show a "Controls" dropdown of display names (with "Every wall" last) so people can retarget
   * on the wall (hidden in single-display mode)
   *
   * When false, the in-module picker is hidden even in multi-display mode.
   */
  allowRetargeting: boolean;
  /**
   * Icons only, no words (the buttons keep their spoken labels)
   *
   * Icons only, no words on the buttons.
   */
  compact: boolean;
}

// Chore chart module config
export type ChoreChartView = 'board' | 'star-chart' | 'today' | 'progress' | 'compact' | 'reward-history' | 'rewards-store';
/**
 * How the card's rewards store lays itself out.
 * - `list`       pick a person, then one reward per row (default)
 * - `tiles`      pick a person, then a grid of reward tiles
 * - `price-list` every reward with how many people can afford it; tapping one asks who it is for
 */
export type ChoreChartStoreLayout = 'list' | 'tiles' | 'price-list';
export type ChoreTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';
export type ChoreRotation = 'fixed' | 'rotate-daily' | 'rotate-weekly' | 'schedule';
export type ChoreResetFrequency = 'daily' | 'weekly' | 'biweekly' | 'once';

export interface ChoreDefinition {
  /** Unique ID */
  id: string;
  /** Chore name */
  name: string;
  /** Emoji shown with the chore */
  emoji: string;
  /** Tickets earned for doing it; 0 or more (0 = no reward) */
  points: number;
  /** How often it comes around */
  frequency: ChoreResetFrequency;
  /** Days it happens, 0 = Sunday through 6 = Saturday */
  daysOfWeek: number[];
  /**
   * The day, as `YYYY-MM-DD`, when `frequency` is `once`
   *
   * YYYY-MM-DD: required when frequency is 'once'
   */
  specificDate?: string;
  /** When in the day it belongs */
  timeOfDay: ChoreTimeOfDay;
  /** Family members it can go to */
  assigneeIds: string[];
  /**
   * Family groups it goes to, expanded to their members when the chore is resolved
   *
   * Kept apart from `assigneeIds` and never merged into it when saved, so someone added to a group
   * later gets the chore too.
   */
  assigneeGroupIds?: string[];
  /**
   * How it is shared among the people it goes to: everyone every time (`fixed`), taking turns by
   * day or by week, or by `schedule`, where each person and each group has its own days.
   */
  rotation: ChoreRotation;
  /** With `rotation` set to `schedule`: each member ID to the days (0 to 6) they have the chore */
  schedule?: Record<string, number[]>;
  /**
   * With `rotation` set to `schedule`: each family group ID to the days (0 to 6) everyone in it has the chore
   *
   * The group is expanded to its members when the chore is resolved, so someone who joins the group
   * later has the chore on those days too. Every group here is also named in `assigneeGroupIds`.
   */
  groupSchedule?: Record<string, number[]>;
  /**
   * Set on a bonus chore: an extra that only earns tickets and never counts against anyone
   *
   * A bonus chore is open to everyone in `assigneeIds` and `assigneeGroupIds`, on the days in
   * `daysOfWeek`. `frequency` is always `daily` and `rotation` always `fixed` on one.
   */
  bonus?: ChoreBonus;
  /**
   * How to do it, one step per line, shown under the chore on the phone when the kid asks
   *
   * Plain text, at most 12 lines and 500 characters; `normalizeChoreSteps` is what the forms save.
   * The wall never shows it.
   */
  steps?: string;
  /**
   * Which starter chore this was picked from, so the starter list can mark it as added in any language
   *
   * A `StarterChoreId` from the catalog; `buildStarterChores` sets it. A chore written by hand has none,
   * and `starterIdsAlreadyAdded` falls back to its name in every shipped language.
   */
  starterId?: string;
}

/**
 * Who gets a bonus chore's tickets.
 * - `first` up for grabs: one person grabs it and gets the tickets
 * - `each`  everyone it is open to can do it once and get the tickets
 */
export type ChoreBonusClaim = 'first' | 'each';

/**
 * When a done bonus chore is open again.
 * - `daily`  the next day it shows up
 * - `weekly` the next week (weeks run Monday to Sunday)
 * - `manual` when a grown-up puts it back
 */
export type ChoreBonusComesBack = 'daily' | 'weekly' | 'manual';

export interface ChoreBonus {
  /** Who gets the tickets */
  claim: ChoreBonusClaim;
  /** When it is open again once done */
  comesBack: ChoreBonusComesBack;
  /**
   * When it became a bonus chore, as an ISO timestamp. Ticks from before it do not count, so a
   * regular chore turned into a bonus one does not start out done. Set by the chore save when a
   * chore becomes a bonus chore, and kept through later edits; missing on older bonus chores
   */
  since?: string;
}

/**
 * How long a grab of an up-for-grabs chore lasts when it is not finished.
 * - `day`        until the end of the day it was grabbed
 * - `until-back` until the chore comes back (the end of the week for a weekly one)
 */
export type ChoreGrabHold = 'day' | 'until-back';

/** Household settings for chores, kept in `data/chores.json` beside the chores. */
export interface ChoreSettings {
  /** How many up-for-grabs chores one person can hold at once; 0 = no limit */
  grabLimit: number;
  /** How long an unfinished grab lasts */
  grabHold: ChoreGrabHold;
}

export interface ChoreCompletion {
  /** The chore */
  choreId: string;
  /** Who did it */
  memberId: string;
  /** The day it was done, as `YYYY-MM-DD` */
  date: string;
  /**
   * `skipped` marks a chore a grown-up set to "not today" for this person: it pays nothing and
   * leaves every count. Omitted = done.
   */
  status?: 'skipped';
  /** When it was marked, as an ISO timestamp. Missing on entries saved before it was recorded. */
  at?: string;
  /**
   * The tickets it paid when it was ticked. Un-ticking takes back exactly these, whatever the chore
   * is worth by then. Missing on entries saved before it was recorded: those paid what the chore is worth.
   */
  paid?: number;
  /**
   * The day of the person's own grab this finished, as `YYYY-MM-DD`. Un-ticking hands that grab
   * back, with its own date, so a tick and an un-tick never restart how long it lasts; un-ticking
   * a tick nobody had grabbed for (a grown-up's slip) hands nothing back.
   */
  endedGrab?: string;
}

/** Someone has grabbed an up-for-grabs chore and not finished it yet. */
export interface ChoreGrab {
  /** The chore */
  choreId: string;
  /** Who grabbed it */
  memberId: string;
  /** The day it was grabbed, as `YYYY-MM-DD` */
  date: string;
}

/** Request body for POST /api/chores: toggles a single completion on or off. */
export interface ChoreToggleRequest {
  choreId: string;
  memberId: string;
  /** YYYY-MM-DD; must be within the retention window (last 90 days through today). */
  date: string;
  /**
   * Idempotent mode for callers that can repeat a request (voice assistants):
   * 'complete' only ever adds the completion, 'uncomplete' only ever removes
   * it: a redundant request is a no-op with no points movement. Omitted =
   * plain toggle (the tap-to-flip behavior every UI surface uses).
   */
  direction?: 'complete' | 'uncomplete';
}

/** Response body for GET and POST /api/chores. */
export interface ChoreToggleResponse {
  completions: ChoreCompletion[];
  /** Up-for-grabs chores someone is holding. */
  grabs?: ChoreGrab[];
  /** When a grown-up last put each "when I put it back" bonus chore back, by chore ID (ISO timestamp). */
  bonusResets?: Record<string, string>;
  /** Present on POST responses so the client can update its rewards cache
   *  instantly after toggling, instead of waiting for the next rewards poll. */
  rewards?: RewardData;
  /** Set when a chore is un-ticked after its tickets were already spent, which
   *  left the balance below zero. Numbers only: whoever shows it builds the
   *  sentence in their own language. */
  overspent?: { memberId: string; balance: number };
  /** POST only: false when a directional request was a no-op (already in the
   *  requested state), so callers can tell "just done" from "already done". */
  changed?: boolean;
}

/**
 * Per-module display settings for the chore chart. Members and chores are
 * deliberately absent: they are household data shared by every chore surface
 * and live in `data/chores.json`, served by `/api/chores/data`. Putting them
 * in module config would mean each placed module carried its own private copy.
 */
export interface ChoreChartConfig {
  /** Display style: `board`, `star-chart`, `today`, `progress`, `compact`, `reward-history`, or `rewards-store` */
  view: ChoreChartView;
  /** First day of week: `sunday` or `monday` */
  weekStartDay: WeekStartDay;
  /** Show ticket values for chores */
  showPoints: boolean;
  /** Show completion streaks, on the Progress and Star chart views */
  showStreaks: boolean;
  /**
   * Group the Today view by time of day (morning, afternoon, evening) and put the Board's chores in
   * that order; off, Today is one list with no headings
   */
  showTimeOfDay: boolean;
  /** Allow marking chores complete from the display view */
  allowDisplayComplete: boolean;
  /** Accent color for highlights */
  accentColor: string;
  /**
   * Show the built-in view title ("Family chores", "Star chart", and so on)
   *
   * Show the built-in view title ("Family chores", "Star chart", ...). Omitted = shown.
   */
  showTitle?: boolean;
  /** Maximum number of redemptions shown in Reward history. Omitted = 5. */
  historyLimit?: number;
  /** Rewards store layout: `list`, `tiles`, or `price-list`. Omitted = `list`. */
  storeLayout?: ChoreChartStoreLayout;
}

/**
 * - `chores`           the daily chore board
 * - `rewards-store`    browse and redeem rewards
 * - `reward-history`   what the family redeemed, grouped by how long ago
 * - `reward-totals`    the last 30 days summed up, over a one-line list
 * - `reward-spotlight` the newest redemption as a hero, the rest under it
 */
export type FullscreenChoreChartView = 'chores' | 'rewards-store' | 'reward-history' | 'reward-totals' | 'reward-spotlight';

/**
 * How the week's stars are shown on the fullscreen chore board.
 * - `chips` seven small stars inside each member chip (default)
 * - `strip` one aggregate cell per day for the whole household
 * - `grid`  the per-member star grid at the bottom
 * - `off`   nothing; every spare pixel goes to the chore list
 */
export type FullscreenChoreChartWeekProgress = 'chips' | 'strip' | 'grid' | 'off';
/**
 * How the fullscreen chore board groups its rows: by time of day (one row per
 * chore, a dot per person) or by person (one section per member, a row per
 * chore they have). Omitted = `by-time`.
 */
export type FullscreenChoreChartLayout = 'by-time' | 'by-person';

/**
 * What the chart does when someone finishes every chore they have today.
 * - `off`    nothing
 * - `simple` a card over the dimmed chart with confetti
 * - `big`    the whole screen, in that person's color
 */
export type FullscreenChoreCelebration = 'off' | 'simple' | 'big';

export interface FullscreenChoreChartConfig {
  /**
   * Display mode: `chores` (daily chore board), `rewards-store` (browse and redeem rewards), or one
   * of the read-only reward histories: `reward-history` (day by day), `reward-totals` (30-day totals
   * over a list) or `reward-spotlight` (the newest reward up top)
   */
  view: FullscreenChoreChartView;
  /** Show a toggle button in the chore board header to switch to the rewards store view */
  showRewardsButton: boolean;
  /** First day of week: `sunday` or `monday` */
  weekStartDay: WeekStartDay;
  /** Where the week's stars render. Omitted = `chips`. */
  weekProgress?: FullscreenChoreChartWeekProgress;
  /**
   * Group chores by: `by-time` (one row per chore, a dot per person, with the person's name under
   * each dot when the row has room) or `by-person` (one section per person with their own chores).
   * By person works best for up to four people
   *
   * Row grouping. Omitted = `by-time`.
   */
  layout?: FullscreenChoreChartLayout;
  /** Show ticket values for chores */
  showPoints: boolean;
  /** Show completion streaks */
  showStreaks: boolean;
  /**
   * Group chores by time of day (morning, afternoon, evening); by person, this only orders each
   * person's chores
   */
  showTimeOfDay: boolean;
  /** Let anyone tap a chore on the display itself to mark it done */
  allowDisplayComplete: boolean;
  /** Layout density: `cozy` or `snug` */
  density: 'cozy' | 'snug';
  /** Text size: `small`, `medium`, `large`, `extra-large`, `2x-large`, `3x-large`, or `4x-large` */
  typographySize: FullscreenTypographySize;
  /**
   * Accent color for highlights and active time-of-day. Leave empty to follow the theme's own
   * accent; set a color to pin it
   */
  accentColor: string;
  /**
   * One of the twelve shared full-screen palettes (see [Themes](#full-screen) above). Unset =
   * inherit the display default from Settings > Screen, or Charcoal when that is unset too
   */
  theme?: string;
  /**
   * What happens when someone finishes every chore they have today: `off`, `simple` (a card over
   * the chart with confetti) or `big` (the whole screen). Omitted = `simple`
   *
   * The phone follows the same choice. A tick from any phone or display counts: the chart notices
   * the day finishing in the data, not in its own taps.
   */
  celebration?: FullscreenChoreCelebration;
  /**
   * Play a short chime with the celebration. Off by default, so a wall in a kitchen stays quiet
   * at six in the morning
   */
  celebrationSound?: boolean;
}

// Fullscreen meal planner module config
export type FullscreenMealPlannerView = 'week' | 'today' | 'menu-board' | 'next-meal' | 'recipe' | 'grocery' | 'recipes';

export interface FullscreenMealPlannerConfig {
  /**
   * Display style: `week`, `today`, `menu-board`, `next-meal`, `recipe` (the next meal's recipe),
   * `grocery` (the grocery list), or `recipes` (the recipe book: every recipe to browse and search,
   * each opening on a recipe card to cook from)
   */
  view: FullscreenMealPlannerView;
  /** Layout density: `cozy` or `snug` */
  density: 'cozy' | 'snug';
  /** Text size: `small`, `medium`, `large`, `extra-large`, `2x-large`, `3x-large`, or `4x-large` */
  typographySize: FullscreenTypographySize;
  /**
   * Accent color for highlights. Leave empty to follow the theme's own accent; set a color to pin
   * it
   */
  accentColor: string;
  /**
   * Show how long each meal takes to make, prep and cooking together
   *
   * The key keeps its name from when it showed prep time only.
   */
  showPrepTime: boolean;
  /** Show meal tags */
  showTags: boolean;
  /**
   * Show the family's star ratings on meals, and the buttons for rating them
   *
   * Omitted = visible. Hiding a module's ratings does not delete votes or disable phone access.
   */
  showFamilyRatings?: boolean;
  /** Show each meal's picture: its photo from Mealie, or its emoji */
  showEmoji: boolean;
  /** Show difficulty indicator */
  showDifficulty: boolean;
  /**
   * One of the twelve shared full-screen palettes (see [Themes](#full-screen) above). Unset =
   * inherit the display default from Settings > Screen
   */
  theme?: string;
  /**
   * What tapping a meal does: `off`, `qr` (fullscreen QR code of its recipe link), `card` (the
   * recipe's ingredients and steps on a card over the wall), or `iframe` (embed the recipe page)
   */
  tapRecipeAction?: RecipeTapAction;
  /**
   * Show the view title ("Today's meals", "This week's meals", "Today's menu", the grocery list's
   * name, "Recipe book")
   *
   * Omitted = shown. Next meal and Recipe have no title.
   */
  showTitle?: boolean;
  /**
   * Let people use the wall on a touch screen: tick things off the grocery list, open and step
   * through recipes, rate dinner, search the recipe book, and scroll a view that runs past the
   * screen. Every view follows it. A tick writes to the family's list, never to the layout
   *
   * Omitted = on, the same as the registry default.
   */
  interactive?: boolean;
  /**
   * In the grocery view on a touch wall, an Add button by the list's name, so anyone at the wall can
   * put something on the family's shopping list with the wall's keyboard. Needs taps on
   *
   * The same as `MealPlannerConfig.wallAdd`: omitted = off, on for new cards
   * through the registry default, and it adds to the Mealie list the family
   * shops from or to `MealSettings.groceryExtrasListId`.
   */
  wallAdd?: boolean;
  /**
   * On a touch wall, lets anyone put a recipe on the menu: a "Put on the menu" button on every
   * recipe card, and a plus on the empty meals of the Week view. Needs taps on
   *
   * The same as `MealPlannerConfig.wallPlan`: omitted = off, on for new cards
   * through the registry default.
   */
  wallPlan?: boolean;
}

// Fullscreen weather module config
/**
 * panorama: the flagship stack; strip: Panorama's parts side by side; almanac:
 * instrument bento; ambient: huge read-from-across-the-room; week: the daily
 * forecast as the whole screen; hourly: the next 24 hours as a timeline (down
 * the page in portrait, across it in landscape); forecast: the phone weather
 * app's page (hero, hour strip, day list, rain map, two instrument cards; the
 * tablet arrangement in landscape); conditions: the rest of that page as a
 * bento of instrument cards.
 */
export type FullscreenWeatherView = 'panorama' | 'strip' | 'almanac' | 'ambient' | 'week' | 'hourly' | 'forecast' | 'conditions';

/**
 * 'living' is an animated sky (drifting clouds, rain, snow, stars, fog) picked
 * by the conditions and the sun's height; 'still' is a flat wash tinted the
 * same way; 'off' is the plain theme background. The sky is painted behind
 * the cards, so none of these changes any text contrast.
 */
export type FullscreenWeatherSky = 'living' | 'still' | 'off';

/**
 * Base map under the rain map card. `standard` is the OpenStreetMap tile as
 * drawn, `dark` is the same tile inverted, and `light` fades it to near-white
 * with grey labels so the radar is the only colour on it.
 */
export type FullscreenWeatherMapStyle = 'standard' | 'dark' | 'light';

/**
 * The instrument cards of the Forecast and Conditions views: the phone
 * weather page's cards. `nowcast` is the minute-by-minute strip as a card and
 * `airQuality` needs an OpenWeatherMap key.
 */
export type FullscreenWeatherCard =
  | 'wind' | 'sun' | 'moon' | 'uv' | 'feelsLike' | 'humidity' | 'precipitation' | 'visibility' | 'pressure' | 'nowcast' | 'airQuality';

export interface FullscreenWeatherConfig {
  /** `panorama`, `strip` (Wide strip), `almanac`, `ambient`, `week`, `hourly`, `forecast`, or `conditions` */
  view: FullscreenWeatherView;
  /**
   * Weather source for this module. Absent or `global` follows the household
   * source in Settings; otherwise one of the provider ids, as on the Weather
   * module.
   */
  provider?: WeatherProviderOption;
  /** `cozy` or `snug`. Controls padding, gaps, and chart heights */
  density: 'cozy' | 'snug';
  /** Text size. Scales type only, so the layout keeps its proportions */
  typographySize: FullscreenTypographySize;
  /**
   * Leave empty to let the accent follow the weather (amber for clear, blue for rain, violet for
   * storms); set a colour to pin it
   */
  accentColor: string;
  /** Full-screen palette; unset inherits the display default */
  theme?: string;
  /**
   * `living` animates the sky to match the weather, `still` tints it, `off` uses the plain theme
   * background. Pick `still` if the display stutters on older hardware
   *
   * Default 'living'. The living sky is CSS layers moved by transform and
   * opacity only, so the compositor does all of it; `still` is the flat wash
   * for a Pi that cannot keep up.
   */
  skyLayer?: FullscreenWeatherSky;
  /**
   * Next-hour rain strip (Panorama and Wide strip, Pirate Weather only)
   *
   * The minute-by-minute strip. Renders only when the provider returns
   * minutely data (Pirate Weather today); hides itself otherwise. The
   * Forecast and Conditions pages have a card for the same data, which is
   * on the `cards` list instead.
   */
  showNowcast: boolean;
  /**
   * Rain map card (Forecast)
   *
   * Forecast: the radar card. Reads the same radar the Rain Map module does.
   * Default true.
   */
  showMap?: boolean;
  /**
   * Zoom of the rain map card, 1 to 12 (Forecast)
   *
   * Default 6, the Rain Map module's default.
   */
  mapZoom?: number;
  /**
   * Base map of the rain map card: `light` (faded, radar is the only colour), `standard` (plain OpenStreetMap) or `dark` (Forecast)
   *
   * Default 'light': the faded map reads well inside a dark card on any sky and keeps the eye on the rain.
   */
  mapStyle?: FullscreenWeatherMapStyle;
  /**
   * Play the rain map's last two hours as a loop (Forecast)
   *
   * Default true. Off holds the newest frame.
   */
  mapAnimate?: boolean;
  /**
   * The cards that are on, in the order they show (Forecast and Conditions)
   *
   * Conditions draws every card on the list, in this order, two across (four
   * in landscape); the air quality card keeps its wide shape wherever it
   * sits. Forecast draws the first two under its map in portrait; in
   * landscape the order fills the tablet grid's cells. A card not on the
   * list is off. A card on the list still hides itself when the weather
   * source does not send what it shows (no UV index, no minutely rain, no
   * OpenWeatherMap key for air quality). Unset means the default order with
   * every card on.
   */
  cards?: FullscreenWeatherCard[];
  /**
   * Severe-weather banner
   *
   * Panorama + Almanac: severe-weather banner.
   */
  showAlerts: boolean;
  /**
   * Clock in the header. Follows your 12/24-hour setting and the display's time zone
   *
   * Clock in the header. Applies to every view. Default true.
   */
  showTime: boolean;
  /**
   * Temperature curve (Panorama)
   *
   * Panorama: the 48h temperature ribbon.
   */
  showRibbon: boolean;
  /**
   * Bottom stats row (Panorama)
   *
   * Panorama: the bottom wind/humidity/UV/pressure/sunset rail.
   */
  showStatRail: boolean;
  /**
   * Days in the outlook list, 3–7 (Panorama and Week ahead)
   *
   * Panorama + Week: how many forecast days the daily list shows (3-7).
   */
  daysToShow: number;
  /**
   * Overrides the place name shown in the header
   *
   * Optional place-name override, mirroring WeatherConfig.locationLabel.
   */
  locationLabel?: string;
}

// Fullscreen photo viewer module config
export type FullscreenPhotoTransition = 'fade' | 'slide' | 'zoom' | 'none';

/** The paper around a picture: none, a thin white border, or a Polaroid with a wide foot. */
export type PictureFrame = 'none' | 'border' | 'polaroid';
/** What a collage replaces when it changes: the whole collage, or one picture at a time. */
export type CollageChange = 'all' | 'one';
/** How close a collage's pictures sit: piled over the whole screen, or spread out with the background showing. */
export type CollageSpacing = 'piled' | 'spread';
/** What is behind a collage: the theme's own color, or a photograph of a corkboard. */
export type CollageBackground = 'theme' | 'cork' | 'cork-fine' | 'cork-chunky';
/** Who places a collage's pictures: the collage itself, a new scatter each time, or the household, by hand. */
export type CollageLayout = 'scattered' | 'arranged';
/** The shape of a print in a place: the photo's own, or always tall, wide or square. */
export type CollageSpotShape = 'photo' | 'tall' | 'wide' | 'square';

/** One place in a collage arranged by hand. The pictures change in it; the place stays. */
export interface CollageSpot {
  /** The middle of the print across the module, 0 (left edge) to 1 (right edge) */
  x: number;
  /** The middle of the print down the module, 0 (top edge) to 1 (bottom edge) */
  y: number;
  /** The print's longer side as a share of the module's shorter side, 0.1 to 0.6 */
  size: number;
  /** Degrees the print is turned, -45 to 45 */
  tilt: number;
  /**
   * The print's shape: `photo` follows each picture, `tall`, `wide` and `square` trim every
   * picture to that shape. Unset = `photo`
   */
  shape?: CollageSpotShape;
  /** Its place in the pile; a higher number lies on top. Unset = the order of the list */
  z?: number;
}

export interface FullscreenPhotoConfig {
  /** Where the slideshow's pictures come from (see PhotoSource) */
  photoSource: PhotoSource;
  /**
   * Pictures to load per refresh, 1 to 200 (up to 30 for Unsplash). A library folder always plays
   * every picture in it
   *
   * @default 50
   */
  count?: number;
  /**
   * Path to a single pinned photo. When set, the viewer shows this image statically and ignores
   * `photoSource`/`intervalMs`/`transition`/`shuffle`. Until one is chosen, the screen asks for a
   * photo to be picked in the editor.
   */
  file?: string;
  /** Time between photos in milliseconds */
  intervalMs: number;
  /** Transition effect: `fade`, `slide`, `zoom`, or `none` */
  transition: FullscreenPhotoTransition;
  /** Image fit mode: `cover`, `contain`, or `fill` */
  objectFit: 'cover' | 'contain' | 'fill';
  /** Randomize photo order */
  shuffle: boolean;
  /** Show clock overlay on photos */
  showClock: boolean;
  /**
   * How solid the backdrop behind the clock overlay is, from 0 (none) to 100 (a solid band behind
   * the clock). Unset = 72 for a light backdrop, 55 for a dark one
   *
   * The opacity at the bottom edge of the fade; see clockOverlayPaint in
   * src/lib/fullscreen-photo-theme.ts for how the rest of the fade follows it.
   */
  clockBackdrop?: number;
  /**
   * Color of the backdrop behind the clock overlay (hex or rgb()). The clock's text switches to
   * dark or light, whichever reads best on it. Unset = white on light themes and black on dark
   * ones, with the theme's own text colors
   */
  clockBackdropColor?: string;
  /**
   * Show a collage: many pictures at once, scattered, tilted and overlapping, with a new set dealt
   * on a timer. Ignored when `file` is set
   *
   * The third mode beside the slideshow and the single photo; `photoMode`
   * in `src/lib/fullscreen-photo-mode.ts` is the one reading of it. A collage
   * is stills only and ignores `intervalMs`, `transition`, `objectFit`,
   * `shuffle`, `kenBurns`, `mediaTypes` and `livePhotos`. Rules in
   * `src/lib/photo-collage.ts`.
   */
  collage?: boolean;
  /**
   * Pictures in the collage at once, 4 to 24
   *
   * @default 12
   */
  collageCount?: number;
  /**
   * The paper around each picture in the collage: `none`, `border` or `polaroid`
   *
   * @default "polaroid"
   */
  collageFrame?: PictureFrame;
  /**
   * The most a collage picture is turned either way, in degrees, 0 to 30
   *
   * @default 12
   */
  collageTilt?: number;
  /**
   * How often the collage gets new pictures, in milliseconds (15 min)
   *
   * Changes follow the household's clock, not the time the page loaded: an
   * hourly collage changes on the hour and a daily one at midnight.
   *
   * @default 900000
   */
  collageEveryMs?: number;
  /**
   * What a change replaces: `all` deals a whole new collage, `one` swaps one picture at a time so
   * the whole collage is new once per interval
   *
   * @default "all"
   */
  collageChange?: CollageChange;
  /**
   * How close the pictures sit: `piled` covers the screen, `spread` leaves the background showing
   * between them. Unset = `piled` on the theme's color and `spread` on a corkboard
   */
  collageSpacing?: CollageSpacing;
  /**
   * What is behind the collage: `theme` (the theme's own color), `cork`, `cork-fine` or
   * `cork-chunky` (photographs of a corkboard)
   *
   * @default "theme"
   */
  collageBackground?: CollageBackground;
  /**
   * Who places the pictures: `scattered` (a new scatter with every change) or `arranged` (each
   * picture in the place given to it in `collageSpots`)
   *
   * @default "scattered"
   */
  collageLayout?: CollageLayout;
  /**
   * The places of a collage arranged by hand, one per picture, in the order they are numbered in
   * the editor. The pictures still change; each place keeps its position, size, shape and tilt
   *
   * Read through `arrangedSpots`: a list shorter than `collageCount` is filled out with scattered
   * places and a longer one is cut, so the count can change without losing the arrangement.
   */
  collageSpots?: CollageSpot[];
  /**
   * How big every picture of an arranged collage is, as a percentage of the size given to its
   * place, 50 to 170
   *
   * @default 100
   */
  collageScale?: number;
  /** Enable Ken Burns (slow pan/zoom) effect */
  kenBurns: boolean;
  /**
   * How often to load a fresh set of pictures (10 min)
   *
   * Absent means ten minutes. No editor control; the Photo Slideshow reads the same field.
   */
  refreshIntervalMs?: number;
  /**
   * Palette for the clock overlay and empty states; one of the twelve shared full-screen palettes
   * (see [Themes](#full-screen) above). Unset = inherit the display default from Settings > Screen,
   * and Midnight if that is unset too
   */
  theme?: string;
  /**
   * What to show: `photos`, `videos`, or `both` (videos only from a library folder, Immich or iCloud)
   *
   * Default 'photos'. Sources that can't play video (canPlayVideo) answer pictures only.
   */
  mediaTypes?: SlideshowMediaTypes;
  /**
   * What to do with a Live Photo's movement: `still` shows only the photo, `once` plays it as the photo arrives, `twice` plays it again halfway through the slide, `loop` repeats it for the whole slide
   *
   * Only pictures in a library folder with a `<name>.live.mov` (or
   * `.live.mp4`) clip beside them move; every other photo is unaffected.
   * `once` is the default because the clip runs about three seconds, so
   * looping it across a ten or thirty second slide repeats the same few
   * seconds three or ten times and reads as a fault rather than as motion.
   * A slide with movement skips Ken Burns.
   *
   * @default "once"
   */
  livePhotos?: LivePhotoMotion;
  /**
   * Longest a video slide can play before moving on (60 sec)
   *
   * Force-advance cap for video slides. Default 60000.
   */
  maxVideoDurationMs?: number;
  /**
   * Tap on the wall: on touch displays, a tap on the photo shows back, pause and next, and which
   * album it is from. Unset means on
   *
   * Absent reads as on (a tap did nothing before this existed, so turning it
   * on changes nothing until someone touches the photo). Off also hides the
   * module's open button, as `interactive` does on To-do and the meal
   * planners (`openButtonHidden`).
   */
  interactive?: boolean;
}

// Video module config
export interface VideoConfig {
  /** Where the video comes from: `file` (media library) or `url` (direct link or YouTube) */
  source: 'file' | 'url';
  /**
   * Path to a video in the media library (file source)
   *
   * Relative path under data backgrounds (same store as photo slideshows).
   */
  file?: string;
  /**
   * Direct link to an MP4/WebM video, or any YouTube link (url source)
   *
   * Direct https mp4/webm URL. HLS is deliberately not supported yet.
   */
  url?: string;
  /** How the video fills the container: `cover`, `contain`, or `fill` */
  objectFit: 'cover' | 'contain' | 'fill';
  /**
   * Keep the video silent. Turning sound on also needs the display's autoplay setting (see below)
   *
   * Default true. Sound additionally requires the kiosk autoplay launcher flag.
   */
  muted: boolean;
  /** Start the video over when it ends */
  loop: boolean;
  /**
   * Stop playing after this many milliseconds (0 or unset = keep playing)
   *
   * Safety cap that force-advances a stalled clip; 0/undefined = uncapped (loop covers it).
   */
  maxDurationMs?: number;
}

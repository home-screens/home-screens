import type { ScreenConfiguration, Screen, TimeFormat } from '@/types/config';
import type { LayoutExport } from '@/types/layout-export';
import { LOCALES, DEFAULT_LOCALE, isRegisteredLocale } from '@/i18n/manifest';
import { deriveDisplayTransform } from '@/lib/constants';
import { FIRST_SCREEN_ID, FIRST_SCREEN_NAME, renameUntouchedFirstScreen } from '@/lib/first-screen-name';
import { importLayout } from '@/lib/layout-export';

/**
 * The rules of first setup: which hub is asked, what it is asked, and what
 * each answer does to the saved config. The pages under `/setup` draw these
 * and hold none of their own, and every answer is saved through a route that
 * was already there (`PUT /api/config`, `PUT /api/family`,
 * `POST /api/auth/password`).
 *
 * Only a config made from nothing carries `setupPending`, so no update and no
 * restored backup ever meets these pages. Finishing or skipping takes the
 * mark off, and nothing puts it back (`keepSetupMark`).
 */

/** True while a brand-new hub has not been set up or had setup skipped. */
export function needsSetup(config: Pick<ScreenConfiguration, 'setupPending'> | null | undefined): boolean {
  return config?.setupPending === true;
}

/** The pages that ask something, in order. Welcome comes before them and Done after. */
const SETUP_QUESTIONS = ['screen', 'place', 'people', 'look', 'lock'] as const;
export type SetupQuestion = (typeof SETUP_QUESTIONS)[number];
export type SetupStep = 'welcome' | SetupQuestion | 'done';

export interface SetupFacts {
  /** A sign-in password exists already (it came with a restored backup's keys, say). */
  passwordSet: boolean;
  /** The hub has a list of displays, so its screens were arranged on purpose. */
  hasDisplaysRegistry: boolean;
}

/**
 * The questions this hub is asked. The password is left out when there is
 * one already: whoever is here signed in with it. The screen's shape is left
 * out once displays exist, since each display then has its own, and so is
 * the look: every display has its own screens then, arranged in the editor.
 */
export function setupQuestions(facts: SetupFacts): SetupQuestion[] {
  return SETUP_QUESTIONS.filter((step) => {
    if (step === 'lock') return !facts.passwordSet;
    if (step === 'screen' || step === 'look') return !facts.hasDisplaysRegistry;
    return true;
  });
}

/** Every page of setup for this hub, Welcome first and Done last. */
export function setupSteps(facts: SetupFacts): SetupStep[] {
  return ['welcome', ...setupQuestions(facts), 'done'];
}

/** The step a `?step=` value names, or Welcome for anything else. */
export function stepFromQuery(value: string | null | undefined, steps: readonly SetupStep[]): SetupStep {
  return steps.find((step) => step === value) ?? 'welcome';
}

/**
 * The registered language that best fits a browser: an exact tag first, then
 * the same language in whichever country we have it ("de-AT" reads German).
 * Takes an `Accept-Language` header or `navigator.languages`. English when
 * nothing fits.
 */
export function matchLocale(wanted: string | readonly string[] | null | undefined): string {
  const tags = typeof wanted === 'string'
    ? wanted.split(',')
      .map((part) => {
        const [tag, ...params] = part.trim().split(';');
        const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
        const weight = q ? Number(q.slice(2)) : 1;
        return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0 };
      })
      .filter((entry) => entry.tag && entry.tag !== '*' && entry.weight > 0)
      // A stable sort keeps the browser's own order among equal weights.
      .sort((a, b) => b.weight - a.weight)
      .map((entry) => entry.tag)
    : [...(wanted ?? [])];
  const registered = Object.keys(LOCALES);
  for (const tag of tags) {
    const exact = registered.find((locale) => locale.toLowerCase() === tag.toLowerCase());
    if (exact) return exact;
    const language = tag.split('-')[0].toLowerCase();
    const sameLanguage = registered.find((locale) => locale.split('-')[0].toLowerCase() === language);
    if (sameLanguage) return sameLanguage;
  }
  return DEFAULT_LOCALE;
}

/** The countries that read the weather in Fahrenheit. */
const FAHRENHEIT_COUNTRIES = new Set(['US', 'LR', 'MM', 'BS', 'BZ', 'KY', 'PW', 'FM', 'MH']);

/** Fahrenheit or Celsius for a country code ("US", "DE"); Celsius when it is not known. */
export function unitsForCountry(countryCode: string | null | undefined): 'imperial' | 'metric' {
  return countryCode && FAHRENHEIT_COUNTRIES.has(countryCode.toUpperCase()) ? 'imperial' : 'metric';
}

export type ScreenOrientation = 'portrait' | 'landscape';

/** Which way the saved screen stands, and whether it hangs upside down. */
export function screenOrientation(settings: Pick<ScreenConfiguration['settings'], 'displayWidth' | 'displayHeight' | 'displayTransform'>): { orientation: ScreenOrientation; flipped: boolean } {
  // The shape is the truth; the transform of an older file can disagree with
  // it. A size nobody has read yet (the Pi image seeds 0 by 0 until its first
  // start) leaves only the rotation to go by.
  const sized = settings.displayWidth > 0 && settings.displayHeight > 0;
  const upright = settings.displayTransform === '90' || settings.displayTransform === '270';
  const orientation: ScreenOrientation = (sized ? settings.displayWidth < settings.displayHeight : upright) ? 'portrait' : 'landscape';
  const flipped = orientation === 'portrait' ? settings.displayTransform === '270' : settings.displayTransform === '180';
  return { orientation, flipped };
}

/**
 * A screen's width and height for an orientation: the long side across for
 * landscape, upright for portrait. A size nobody has read yet (the Pi image
 * seeds 0 by 0) becomes 1080p.
 */
export function sizeForOrientation(width: number, height: number, orientation: ScreenOrientation): { displayWidth: number; displayHeight: number } {
  const known = width > 0 && height > 0;
  const short = known ? Math.min(width, height) : 1080;
  const long = known ? Math.max(width, height) : 1920;
  return orientation === 'portrait'
    ? { displayWidth: short, displayHeight: long }
    : { displayWidth: long, displayHeight: short };
}

/**
 * The language chosen on Welcome. The first screen, still unnamed by anyone,
 * takes `firstScreenName`, that language's name for it. `previousName` is
 * what setup itself called the screen in the language being left, so going
 * back to Welcome and picking another language does not leave the first
 * one's name behind.
 */
export function withLanguage(
  config: ScreenConfiguration,
  locale: string,
  firstScreenName?: string,
  previousName: string = FIRST_SCREEN_NAME,
): ScreenConfiguration {
  if (!isRegisteredLocale(locale)) return config;
  const next = { ...config, settings: { ...config.settings, locale } };
  return firstScreenName ? renameUntouchedFirstScreen(next, previousName, firstScreenName) : next;
}

/** True when the hub knows its screen's size. The Pi image seeds 0 by 0 and fills it in at first start, if a screen answers then. */
function sizeKnown(settings: Pick<ScreenConfiguration['settings'], 'displayWidth' | 'displayHeight'>): boolean {
  return settings.displayWidth > 0 && settings.displayHeight > 0;
}

/** The size a layout is drawn at: the saved one, or 1080p the way the screen stands while none has been read. */
export function layoutSize(settings: Pick<ScreenConfiguration['settings'], 'displayWidth' | 'displayHeight' | 'displayTransform'>): { width: number; height: number } {
  if (sizeKnown(settings)) return { width: settings.displayWidth, height: settings.displayHeight };
  const size = sizeForOrientation(0, 0, screenOrientation(settings).orientation);
  return { width: size.displayWidth, height: size.displayHeight };
}

/**
 * The screen turned to stand up or lie down, its size and its rotation saved
 * together. A standing screen whose size nobody has read keeps 0 by 0: the
 * wall draws that as 1080 by 1920 already, and a size written here would
 * become a forced screen mode where the panel's own was being used. Lying
 * down has to be written, since nothing else says the wall is wide.
 */
export function withScreenOrientation(config: ScreenConfiguration, orientation: ScreenOrientation, flipped: boolean): ScreenConfiguration {
  const { displayWidth, displayHeight } = config.settings;
  const size = !sizeKnown(config.settings) && orientation === 'portrait'
    ? {}
    : sizeForOrientation(displayWidth, displayHeight, orientation);
  return {
    ...config,
    settings: {
      ...config.settings,
      ...size,
      displayTransform: deriveDisplayTransform(orientation, flipped),
    },
  };
}

export interface SetupPlace {
  latitude: number;
  longitude: number;
  locationName?: string;
  timezone?: string;
  units: 'imperial' | 'metric';
  /** Given only when the family chose a clock themselves; left out, the clock follows the language. */
  timeFormat?: TimeFormat;
}

/** Where the household lives, saved where Settings saves it: the place on the household, °F or °C on the weather. */
export function withPlace(config: ScreenConfiguration, place: SetupPlace): ScreenConfiguration {
  const { timeFormat: _before, ...settings } = config.settings;
  return {
    ...config,
    settings: {
      ...settings,
      latitude: place.latitude,
      longitude: place.longitude,
      ...(place.locationName ? { locationName: place.locationName } : {}),
      ...(place.timezone ? { timezone: place.timezone } : {}),
      ...(place.timeFormat ? { timeFormat: place.timeFormat } : {}),
      weather: { ...config.settings.weather, units: place.units },
    },
  };
}

/** A hub's one empty first screen, as a new hub has it. */
function emptyFirstScreen(name: string): Screen {
  return { id: FIRST_SCREEN_ID, name, backgroundImage: '', modules: [] };
}

/**
 * The look picked in setup, in place of whatever setup put there before.
 * Going back and picking another look swaps it again, so the hub ends with
 * one finished screen and never a stack of tries.
 */
export function applyStarterLayout(config: ScreenConfiguration, layout: LayoutExport): ScreenConfiguration {
  if (sizeKnown(config.settings)) return importLayout(layout, config, { mode: 'replace', applyVisual: true });
  // No size read yet: fit the cards to the size the wall draws, and leave the unread size as it is.
  const { width, height } = layoutSize(config.settings);
  const fitted = importLayout(layout, { ...config, settings: { ...config.settings, displayWidth: width, displayHeight: height } }, { mode: 'replace', applyVisual: true });
  const { displayWidth, displayHeight } = config.settings;
  return { ...fitted, settings: { ...fitted.settings, displayWidth, displayHeight } };
}

/** What a look is known by whatever language named its screens: which cards each screen holds. */
export function lookSignature(screens: readonly Pick<Screen, 'modules'>[]): string {
  return screens
    .filter((screen) => screen.modules.length > 0)
    .map((screen) => screen.modules.map((m) => m.type).sort().join(','))
    .join('|');
}

/**
 * Which starter template is on the hub, or null when it is none of them as
 * they come (no look yet, or one somebody has added to or taken from since).
 */
export function matchLook(config: ScreenConfiguration, looks: readonly { id: string; signatures: readonly string[] }[]): string | null {
  const signature = lookSignature(config.screens);
  if (!signature) return null;
  return looks.find((look) => look.signatures.includes(signature))?.id ?? null;
}

/** True while every card lies inside the screen: false once the screen has been turned under a look made for the other way. */
export function lookFitsScreen(config: ScreenConfiguration): boolean {
  const { width, height } = layoutSize(config.settings);
  return config.screens.every((screen) => screen.modules.every((m) => m.position.x + m.size.w <= width && m.position.y + m.size.h <= height));
}

/** "Blank screen": back to one empty screen, as the hub started. */
export function withBlankScreen(config: ScreenConfiguration, firstScreenName: string = FIRST_SCREEN_NAME): ScreenConfiguration {
  const { profiles: _profiles, ...rest } = config;
  return { ...rest, screens: [emptyFirstScreen(firstScreenName)] };
}

/** Setup is over, finished or skipped: the mark comes off for good. */
export function withSetupComplete(config: ScreenConfiguration): ScreenConfiguration {
  if (config.setupPending === undefined) return config;
  const { setupPending: _mark, ...rest } = config;
  return rest;
}

/**
 * What a whole-config save may do to the mark: take it off, never put it on.
 * A config sent with the mark while the saved one has none (an editor tab
 * left open since before setup finished, a hand-written request) is saved
 * without it, so a hub that is set up can never be sent back to setup.
 */
export function keepSetupMark(saved: ScreenConfiguration | null, incoming: ScreenConfiguration): ScreenConfiguration {
  if (incoming.setupPending === undefined) return incoming;
  return needsSetup(saved) && incoming.setupPending === true ? incoming : withSetupComplete(incoming);
}

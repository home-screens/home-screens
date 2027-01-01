import { familyPageOffered, sourceOffered, type ModuleManifest } from '@/lib/module-manifest';
import type { ModuleSourceId } from '@/lib/module-sources';
import type {
  DefaultPageId,
  PanelIdFor,
  SettingsRoute,
  TabbedPageId,
} from '@/lib/settings-route';
import { WEATHER_PROVIDER_IDS } from '@/lib/weather-providers';
import { weatherProviderName } from '@/lib/weather-provider-names';

/**
 * One searchable field on a `Defaults → X` page. `fieldId` matches the
 * `data-field-id` attribute on the field's wrapper element in the section
 * component, so the settings page can scroll to and highlight it after a
 * search-result click. `labelKey` is resolved through `t()` at search time
 * (not stored as literal text) so the index never drifts from what's
 * actually rendered under the active locale. A few fields (e.g. weather
 * provider brand names) render a literal, untranslated string instead of
 * an i18n key; those use `label` instead of `labelKey`. Exactly one of
 * the two must be set.
 *
 * `panel` names the owning tab on tabbed pages (Screen, Automation). The
 * sidebar puts it in the result link as `?panel=…` so the page opens the
 * right tab AND stays on it; without it, the tab is only inferred from
 * `?highlight=`, and when the settings page strips that param after the
 * pulse the page snaps back to its first tab. Fields on untabbed pages
 * omit it.
 */

/**
 * What the destination page needs to be true for a conditionally-rendered
 * field to actually exist in the DOM.
 *
 * Without this, a search hit for a hidden field navigated to its page, polled
 * for `[data-field-id=...]` for three seconds, and then gave up silently: no
 * highlight, no message, no explanation. Worst for the advanced-mode and
 * multi-display cases, where there is nothing the user can do ON the
 * destination page to make the field appear.
 */
export interface SettingsFieldVisibilityContext {
  advancedMode: boolean;
  isMultiDisplay: boolean;
  profileCount: number;
  transitionEffect: string;
  /** Some wall still draws the screen dots, so the pause and progress-line defaults render (`paginationDotDefaultsInUse`). */
  dotDefaultsInUse: boolean;
  /** The shared default rotates (interval above 0), so the interval slider is on the page at all. */
  rotationOn: boolean;
  /** What this install can do to its own computer (`HostCapabilities`); a Docker hub leaves these controls out. */
  selfUpdate: boolean;
  restartDevice: boolean;
  systemUpdates: boolean;
  systemSettings: boolean;
  hubScreen: boolean;
  /** The hub offers remote access, so its page exists at all. */
  remoteAccess: boolean;
  /** The hub's modules file (`module-manifest.ts`), or null when everything is offered. */
  offer: ModuleManifest | null;
}

/**
 * `pageId` correlated with the panel union that page owns (mirroring
 * `DefaultsRoute`), so a row pairing an untabbed page with a panel, or a
 * tabbed page with another page's panel, is a compile error rather than a
 * search result whose link the canonicalizer strips.
 */
type SettingsFieldPageBinding = {
  [P in DefaultPageId]: { pageId: P } & (P extends TabbedPageId
    ? { panel?: PanelIdFor<P> }
    : { panel?: never });
}[DefaultPageId];

interface SettingsFieldEntryBase {
  fieldId: string;
  /**
   * More of the field's own dictionary keys to match against: the option
   * labels and the help line printed under the control. Search used to compare
   * the label and nothing else, so the words actually on screen found nothing:
   * "24 hour" is written on the time-format option and "metric" on the units
   * option, and both answered "No settings found" for a setting one click
   * away. Resolved through `t()` at search time like the label, so they work
   * in every locale.
   */
  keywordKeys?: readonly string[];
  /**
   * Words a person types that appear nowhere on the control: "celsius" for a
   * control that prints "°C". Matched verbatim in every locale, so keep this
   * to names spelled much the same across the shipped languages and put
   * anything translatable in `keywordKeys` instead.
   */
  keywords?: readonly string[];
  /**
   * Omitted for the ~90% of fields that always render. When set, the field is
   * only offered as a search result while the predicate holds.
   */
  visibleWhen?: (ctx: SettingsFieldVisibilityContext) => boolean;
}

export type SettingsFieldEntry = SettingsFieldPageBinding &
  SettingsFieldEntryBase &
  ({ labelKey: string; label?: undefined } | { labelKey?: undefined; label: string });

/**
 * Route for a field's destination page + owning tab. The cast is sound:
 * `SettingsFieldPageBinding` enforces the same page↔panel correlation
 * `DefaultsRoute` encodes; TS just can't track it through the two separate
 * property reads.
 */
export function settingsFieldRoute(entry: SettingsFieldEntry): SettingsRoute {
  return { kind: 'defaults', page: entry.pageId, panel: entry.panel } as SettingsRoute;
}

/** Resolves an entry's visible label: translated if `labelKey` is set, verbatim if `label` is set. */
export function resolveSettingsFieldLabel(entry: SettingsFieldEntry, t: (key: string) => string): string {
  return entry.label ?? t(entry.labelKey);
}

/**
 * Lowercase, with every run of punctuation flattened to one space, so what a
 * person types matches what is printed however either side is punctuated:
 * "24 hour" has to find the option that reads "24-hour · 20:00".
 */
export function normalizeSettingsSearch(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Everything a search query is matched against for one field, normalized: its
 * label, the option and help text it carries, and any verbatim aliases.
 */
export function settingsFieldSearchText(entry: SettingsFieldEntry, t: (key: string) => string): string {
  const parts = [resolveSettingsFieldLabel(entry, t)];
  for (const key of entry.keywordKeys ?? []) parts.push(t(key));
  for (const word of entry.keywords ?? []) parts.push(word);
  return normalizeSettingsSearch(parts.join(' '));
}

/** True when the field will actually be rendered on its destination page. */
export function isSettingsFieldReachable(
  entry: SettingsFieldEntry,
  ctx: SettingsFieldVisibilityContext,
): boolean {
  return entry.visibleWhen ? entry.visibleWhen(ctx) : true;
}

// Named predicates so the intent reads at each use site and the conditions
// stay in one place if a guard changes.
const singleDisplayOnly = (ctx: SettingsFieldVisibilityContext) => !ctx.isMultiDisplay;
const hasProfiles = (ctx: SettingsFieldVisibilityContext) => ctx.profileCount > 0;
const hasTransition = (ctx: SettingsFieldVisibilityContext) => ctx.transitionEffect !== 'none';
const hasDots = (ctx: SettingsFieldVisibilityContext) => ctx.dotDefaultsInUse;
const rotationOn = (ctx: SettingsFieldVisibilityContext) => ctx.rotationOn;
const advancedOnly = (ctx: SettingsFieldVisibilityContext) => ctx.advancedMode;
const selfUpdate = (ctx: SettingsFieldVisibilityContext) => ctx.selfUpdate;
const systemUpdates = (ctx: SettingsFieldVisibilityContext) => ctx.systemUpdates;
const restartDevice = (ctx: SettingsFieldVisibilityContext) => ctx.restartDevice;
const systemSettings = (ctx: SettingsFieldVisibilityContext) => ctx.systemSettings;
const remoteAccessOffered = (ctx: SettingsFieldVisibilityContext) => ctx.remoteAccess;
const mealsOffered = (ctx: SettingsFieldVisibilityContext) => familyPageOffered(ctx.offer, 'meals');
const choresOffered = (ctx: SettingsFieldVisibilityContext) => familyPageOffered(ctx.offer, 'chores');
/** A card for a service the hub's modules file leaves out is not on the page. */
const serviceOffered = (id: ModuleSourceId) => (ctx: SettingsFieldVisibilityContext) => sourceOffered(ctx.offer, id);
const ownScreenOnHub = (ctx: SettingsFieldVisibilityContext) => !ctx.isMultiDisplay && ctx.hubScreen;

export const SETTINGS_FIELD_INDEX: SettingsFieldEntry[] = [
  { pageId: 'screen', fieldId: 'display.canvasOrientation', labelKey: 'common.orientation', panel: 'appearance', visibleWhen: singleDisplayOnly, keywordKeys: ['settings.searchWords.orientation', 'settings.defaultDisplayPage.canvas.heading'] },
  { pageId: 'screen', fieldId: 'display.canvasResolution', labelKey: 'common.resolution', panel: 'appearance', visibleWhen: singleDisplayOnly, keywordKeys: ['settings.defaultDisplayPage.canvas.heading'] },
  { pageId: 'screen', fieldId: 'display.canvasFlip', labelKey: 'settings.defaultDisplayPage.canvas.flipLabel', panel: 'appearance', visibleWhen: ownScreenOnHub, keywordKeys: ['settings.defaultDisplayPage.canvas.flipHelp', 'settings.defaultDisplayPage.canvas.flipToggle'] },
  { pageId: 'screen', fieldId: 'display.touchAlignment', labelKey: 'settings.touchAlignment.label', panel: 'appearance', visibleWhen: ownScreenOnHub, keywordKeys: ['settings.touchAlignment.help'] },
  { pageId: 'screen', fieldId: 'display.touchAll', labelKey: 'settings.touchAll.title', panel: 'appearance', keywordKeys: ['settings.touchAll.help', 'settings.touchAll.allOn', 'settings.touchAll.allOff'] },
  { pageId: 'screen', fieldId: 'display.rotateAutomatically', labelKey: 'settings.defaultDisplayPage.fields.rotateLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.rotateToggle', 'settings.defaultDisplayPage.fields.rotateHelp', 'settings.searchWords.rotation', 'settings.screenPage.rotationAppearanceHeading'] },
  { pageId: 'screen', fieldId: 'display.rotationInterval', labelKey: 'settings.defaultDisplayPage.fields.rotationIntervalLabel', panel: 'appearance', visibleWhen: rotationOn, keywordKeys: ['settings.defaultDisplayPage.fields.rotationIntervalHelp', 'settings.searchWords.rotation'] },
  { pageId: 'screen', fieldId: 'display.pauseEnabled', labelKey: 'settings.defaultDisplayPage.fields.pauseEnabledLabel', panel: 'appearance', visibleWhen: hasDots, keywordKeys: ['settings.defaultDisplayPage.fields.pauseEnabledHelp', 'settings.defaultDisplayPage.fields.pauseTimeoutLabel'] },
  { pageId: 'screen', fieldId: 'display.swipeEnabled', labelKey: 'settings.defaultDisplayPage.fields.swipeEnabledLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.swipeEnabledHelp'] },
  { pageId: 'screen', fieldId: 'display.setupHintEnabled', labelKey: 'settings.defaultDisplayPage.fields.setupHintLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.setupHintHelp'] },
  { pageId: 'screen', fieldId: 'display.showRotationProgress', labelKey: 'settings.defaultDisplayPage.fields.rotationProgressLabel', panel: 'appearance', visibleWhen: hasDots, keywordKeys: ['settings.defaultDisplayPage.fields.rotationProgressHelp'] },
  { pageId: 'screen', fieldId: 'display.showPaginationDots', labelKey: 'settings.defaultDisplayPage.fields.paginationDotsLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.paginationDotsHelp'] },
  { pageId: 'screen', fieldId: 'display.transitionEffect', labelKey: 'settings.defaultDisplayPage.fields.transitionEffectLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.transitionEffectHelp'], keywords: ['animation'] },
  { pageId: 'screen', fieldId: 'display.transitionDuration', labelKey: 'settings.defaultDisplayPage.fields.transitionDurationLabel', panel: 'appearance', visibleWhen: hasTransition, keywordKeys: ['settings.defaultDisplayPage.fields.transitionDurationHelp'] },
  { pageId: 'screen', fieldId: 'display.cursorHideSeconds', labelKey: 'settings.defaultDisplayPage.fields.cursorHideLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.cursorHideHelp'] },
  { pageId: 'screen', fieldId: 'display.pixelShift', labelKey: 'settings.defaultDisplayPage.fields.pixelShiftLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.pixelShiftHelp'], keywords: ['oled', 'pixel shift', 'burn in', 'burn-in'] },
  { pageId: 'screen', fieldId: 'display.fullscreenTheme', labelKey: 'settings.defaultDisplayPage.fields.fullscreenThemeLabel', panel: 'appearance', keywordKeys: ['settings.defaultDisplayPage.fields.fullscreenThemeHelp'] },

  // The sleep rows deliberately carry no `visibleWhen`: every gate that can
  // hide one of these fields (`sleepEnabled`, `idleDimEnabled`,
  // `somethingDims`) is a toggle the user can flip right there on the
  // destination page, and the mechanism is scoped to fields with nothing the
  // user can do on the page to make them appear (see the design comment
  // above). Search may land on a field that's currently collapsed; the
  // control that reveals it is adjacent.
  { pageId: 'screen', fieldId: 'sleep.sleepEnabled', labelKey: 'settings.sleepFormFields.enableLabel', panel: 'sleep', keywordKeys: ['settings.sleepFormFields.enableHelp', 'settings.screenPage.sleepHeading'] },
  { pageId: 'screen', fieldId: 'sleep.idleDimEnabled', labelKey: 'settings.sleepFormFields.idleDimLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.dimAfterMinutes', labelKey: 'settings.sleepFormFields.dimAfterLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.sleepAfterMinutes', labelKey: 'settings.sleepFormFields.sleepAfterLabel', panel: 'sleep', keywordKeys: ['settings.sleepFormFields.sleepAfterHelp'] },
  { pageId: 'screen', fieldId: 'sleep.dimBrightness', labelKey: 'settings.sleepFormFields.dimBrightnessLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.screensaverMode', labelKey: 'settings.sleepFormFields.screensaverLabel', panel: 'sleep', keywordKeys: ['settings.sleepFormFields.screensaverScreen', 'settings.sleepFormFields.screensaverAddPictureScreen'] },
  { pageId: 'screen', fieldId: 'sleep.screensaverScreenId', labelKey: 'settings.sleepFormFields.screensaverScreenLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.dimScheduleEnabled', labelKey: 'settings.sleepFormFields.dimScheduleLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.dimStartTime', labelKey: 'settings.sleepFormFields.dimAtLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.dimEndTime', labelKey: 'settings.sleepFormFields.brightenAtLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.sleepScheduleEnabled', labelKey: 'settings.sleepFormFields.sleepScheduleLabel', panel: 'sleep', keywordKeys: ['settings.sleepFormFields.sleepScheduleHelp', 'settings.searchWords.sleep'] },
  { pageId: 'screen', fieldId: 'sleep.sleepStartTime', labelKey: 'settings.sleepFormFields.sleepAtLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.sleepEndTime', labelKey: 'settings.sleepFormFields.wakeAtLabel', panel: 'sleep' },
  { pageId: 'screen', fieldId: 'sleep.wakeHoldMinutes', labelKey: 'settings.sleepFormFields.wakeHoldLabel', panel: 'sleep', keywordKeys: ['settings.sleepFormFields.wakeHoldHelp'] },
  { pageId: 'screen', fieldId: 'sleep.panelPowerOff', labelKey: 'settings.sleepFormFields.panelPowerOffLabel', panel: 'sleep', keywordKeys: ['settings.sleepFormFields.panelPowerOffHelp'] },

  { pageId: 'screen', fieldId: 'alerts.enabled', labelKey: 'settings.alertFormFields.enableLabel', panel: 'alerts', keywordKeys: ['settings.alertFormFields.enableHelp'] },
  { pageId: 'screen', fieldId: 'alerts.position', labelKey: 'settings.alertFormFields.positionLabel', panel: 'alerts' },
  { pageId: 'screen', fieldId: 'alerts.maxVisible', labelKey: 'settings.alertFormFields.maxVisibleLabel', panel: 'alerts' },
  { pageId: 'screen', fieldId: 'alerts.defaultDuration', labelKey: 'settings.alertFormFields.defaultDurationLabel', panel: 'alerts', keywordKeys: ['settings.alertFormFields.defaultDurationHelp'] },
  { pageId: 'screen', fieldId: 'alerts.scale', labelKey: 'settings.alertFormFields.alertSizeLabel', panel: 'alerts' },

  // The last row of the tab, under the sliders: what is on the wall right now.
  { pageId: 'screen', fieldId: 'alerts.clearAll', labelKey: 'settings.alertFormFields.clearAllButton', panel: 'alerts', keywordKeys: ['settings.alertFormFields.activeAlertsHeading', 'settings.alertFormFields.clearHelp'] },

  { pageId: 'location', fieldId: 'location.query', labelKey: 'settings.locationPage.queryLabel' },
  { pageId: 'location', fieldId: 'location.timezone', labelKey: 'settings.locationPage.timezoneLabel', keywordKeys: ['settings.locationPage.timezoneHelp', 'settings.locationPage.timezoneSearchWords'] },
  { pageId: 'location', fieldId: 'location.latitude', labelKey: 'settings.locationPage.latitudeLabel' },
  { pageId: 'location', fieldId: 'location.longitude', labelKey: 'settings.locationPage.longitudeLabel' },
  { pageId: 'location', fieldId: 'location.language', labelKey: 'languageAndRegion.languageLabel', keywordKeys: ['languageAndRegion.languageHelp'] },
  { pageId: 'location', fieldId: 'location.formattingLocale', labelKey: 'languageAndRegion.formattingLocaleLabel', keywordKeys: ['languageAndRegion.formattingLocaleHelp'] },
  { pageId: 'location', fieldId: 'location.timeFormat', labelKey: 'languageAndRegion.timeFormatLabel', keywordKeys: ['languageAndRegion.timeFormat12h', 'languageAndRegion.timeFormat24h', 'languageAndRegion.timeFormatHelp'], keywords: ['clock'] },

  { pageId: 'weather', fieldId: 'weather.units', labelKey: 'settings.weatherPage.unitsLabel', keywordKeys: ['settings.weatherPage.imperialOption', 'settings.weatherPage.metricOption'], keywords: ['celsius', 'fahrenheit'] },
  { pageId: 'weather', fieldId: 'weather.radarServer', labelKey: 'settings.weatherPage.radar.heading' },
  // One row per weather source, named as its card names it.
  ...WEATHER_PROVIDER_IDS.map((id): SettingsFieldEntry => (
    { pageId: 'weather', fieldId: `weather.provider.${id}`, label: weatherProviderName(id), visibleWhen: serviceOffered(id) }
  )),

  // Where an account or a link is added. Each block is on the page whether or
  // not anything is connected yet.
  { pageId: 'calendar', fieldId: 'calendar.googleCalendar', labelKey: 'settings.calendarPage.google.heading', keywords: ['gmail', 'connect', 'sign in', 'account'] },
  { pageId: 'calendar', fieldId: 'calendar.icloudCalendar', labelKey: 'settings.calendarPage.icloud.heading', keywords: ['apple', 'caldav', 'app password', 'connect', 'account'] },
  { pageId: 'calendar', fieldId: 'calendar.calendarLinks', labelKey: 'modals.icalFeeds.title', keywordKeys: ['modals.icalFeeds.helpText', 'modals.icalFeeds.addFeed'], keywords: ['ical', 'ics', 'webcal', 'feed', 'link', 'url', 'subscribe', 'outlook'] },
  { pageId: 'calendar', fieldId: 'calendar.personSources', labelKey: 'settings.calendarPage.people.heading', keywordKeys: ['settings.calendarPage.people.help'] },
  { pageId: 'calendar', fieldId: 'calendar.holidayCountry', labelKey: 'settings.calendarPage.holidays.heading' },
  { pageId: 'calendar', fieldId: 'calendar.daysAhead', labelKey: 'settings.calendarPage.shared.daysAheadLabel' },
  { pageId: 'calendar', fieldId: 'calendar.hideDeclined', labelKey: 'settings.calendarPage.google.hideDeclinedLabel' },
  // The rows under it (which calendars, where new events go, usual length,
  // the walls' switch) only show while it is on, so searches for them land here.
  { pageId: 'calendar', fieldId: 'calendar.eventEntry', labelKey: 'settings.calendarPage.adding.switch', keywordKeys: ['settings.calendarPage.adding.heading', 'settings.calendarPage.adding.wallSwitch', 'settings.calendarPage.adding.defaultLabel', 'settings.calendarPage.adding.lengthLabel'], keywords: ['add event', 'new event', 'edit event', 'change event', 'remove event', 'write', 'wall', 'repeat'] },
  { pageId: 'calendar', fieldId: 'calendar.calendarOverrides', labelKey: 'settings.calendarPage.appearance.searchLabel', keywords: ['rename', 'rename calendar', 'recolor', 'recolour', 'color', 'colour', 'calendar name', 'calendar color', 'calendar colour'] },
  { pageId: 'calendar', fieldId: 'calendar.calendarOrder', labelKey: 'settings.calendarPage.ordering.heading', keywordKeys: ['settings.calendarPage.ordering.help'], keywords: ['order', 'priority', 'rank', 'busy day', 'drop off'] },
  { pageId: 'calendar', fieldId: 'calendar.hiddenEvents', labelKey: 'settings.calendarPage.hidden.heading', keywordKeys: ['settings.calendarPage.hidden.description'], keywords: ['hide event', 'hidden event', 'unhide', 'show again', 'missing event', 'bring back'] },
  { pageId: 'calendar', fieldId: 'calendar.swatches', labelKey: 'settings.calendarPage.swatches.heading', keywordKeys: ['settings.calendarPage.swatches.help', 'settings.calendarPage.swatches.wallHint'], keywords: ['palette', 'colour', 'color', 'swatches', 'hide', 'hidden', 'hide calendar', 'missing calendar', 'color key', 'colour key'] },

  // The list has no heading of its own, so the row is named for what it is there to do.
  { pageId: 'family', fieldId: 'family.people', labelKey: 'settings.familyPage.people.searchLabel', keywordKeys: ['settings.familyPage.people.searchWords', 'settings.familyPage.description'] },
  { pageId: 'family', fieldId: 'family.grabLimit', visibleWhen: choresOffered, labelKey: 'settings.familyPage.chores.grabLimitLabel', keywordKeys: ['settings.familyPage.chores.heading', 'settings.familyPage.chores.description'], keywords: ['bonus', 'grab', 'grab limit', 'up for grabs', 'chores', 'chore settings', 'extra tickets', 'at once'] },
  { pageId: 'family', fieldId: 'family.grabHold', visibleWhen: choresOffered, labelKey: 'settings.familyPage.chores.grabHoldLabel', keywordKeys: ['settings.familyPage.chores.heading', 'settings.familyPage.chores.description'], keywords: ['bonus', 'grab', 'up for grabs', 'chores', 'chore settings', 'bedtime', 'extra tickets', 'comes back'] },
  { pageId: 'family', fieldId: 'family.askFirst', visibleWhen: choresOffered, labelKey: 'settings.familyPage.askFirst.label', keywordKeys: ['settings.familyPage.askFirst.heading'], keywords: ['reward', 'redeem', 'tickets', 'approve', 'approval', 'permission', 'kids', 'parental'] },
  { pageId: 'family', fieldId: 'family.grownUpCode', labelKey: 'settings.familyPage.grownUp.heading', keywordKeys: ['settings.familyPage.grownUp.description'], keywords: ['pin', 'code', 'parent', 'lock', 'kids', 'child lock', 'parental'] },
  { pageId: 'family', fieldId: 'family.grownUpJobs', labelKey: 'settings.familyPage.grownUp.jobsLabel', keywordKeys: ['settings.familyPage.grownUp.heading'], keywords: ['pin', 'redeem', 'rewards', 'untick', 'todoist', 'lock'] },
  { pageId: 'family', fieldId: 'family.grownUpUnlock', labelKey: 'settings.familyPage.grownUp.unlockLabel', keywordKeys: ['settings.familyPage.grownUp.heading'], keywords: ['pin', 'unlocked', 'minutes'] },

  { pageId: 'meals', fieldId: 'meals.planSource', visibleWhen: mealsOffered, labelKey: 'settings.mealsPage.planSource.heading', keywordKeys: ['settings.mealsPage.planSource.description'], keywords: ['mealie', 'recipes', 'meal plan'] },
  { pageId: 'meals', fieldId: 'meals.groceryExtrasList', visibleWhen: mealsOffered, labelKey: 'settings.mealsPage.groceryExtras.heading', keywordKeys: ['settings.mealsPage.groceryExtras.description'], keywords: ['grocery', 'shopping', 'shopping list', 'groceries', 'add on the wall'] },
  { pageId: 'meals', fieldId: 'meals.enabledSlots', visibleWhen: mealsOffered, labelKey: 'settings.mealsPage.slots.heading' },
  { pageId: 'meals', fieldId: 'meals.weekStartDay', visibleWhen: mealsOffered, labelKey: 'settings.mealsPage.weekStart.heading', keywordKeys: ['settings.mealsPage.weekStart.heading'] },
  { pageId: 'meals', fieldId: 'meals.timeFormat', visibleWhen: mealsOffered, labelKey: 'settings.mealsPage.timeFormat.heading', keywordKeys: ['settings.mealsPage.timeFormat.description', 'settings.mealsPage.timeFormat.twelveHourLabel', 'settings.mealsPage.timeFormat.twentyFourHourLabel'], keywords: ['clock'] },
  { pageId: 'meals', fieldId: 'meals.defaultSlotTimes', visibleWhen: mealsOffered, labelKey: 'settings.mealsPage.defaultTimes.heading' },

  // Found before a profile exists: the list is where the first one is made.
  { pageId: 'automation', fieldId: 'profiles.list', labelKey: 'settings.profilesPage.heading', panel: 'profiles', keywordKeys: ['settings.profilesPage.description', 'settings.searchWords.profiles'] },
  { pageId: 'automation', fieldId: 'profiles.activeProfile', labelKey: 'settings.profilesPage.active.label', panel: 'profiles', visibleWhen: hasProfiles },
  // Like the profile list: found before a rule exists, since this is where the first one is made.
  { pageId: 'automation', fieldId: 'rules.list', labelKey: 'settings.rulesPage.heading', panel: 'rules', keywordKeys: ['settings.rulesPage.description', 'settings.rulesPage.addButton'], keywords: ['trigger', 'when', 'doorbell'] },
  { pageId: 'automation', fieldId: 'liveValues.list', labelKey: 'settings.sharedStatePage.heading', panel: 'live', keywordKeys: ['settings.sharedStatePage.intro.body1', 'settings.sharedStatePage.intro.body2'], keywords: ['shared state', 'state', 'home assistant'] },

  // The phone apps send people here by name: "open Settings, then On your phone. The code and the address are there."
  { pageId: 'phone', fieldId: 'onYourPhone.app', labelKey: 'settings.phonePage.app.title', keywordKeys: ['settings.phonePage.app.description', 'settings.phonePage.app.cardTitle', 'settings.phonePage.app.codeLabel'] },
  { pageId: 'phone', fieldId: 'onYourPhone.browser', labelKey: 'settings.phonePage.browser.title', keywordKeys: ['settings.phonePage.browser.description'] },
  { pageId: 'phone', fieldId: 'onYourPhone.password', labelKey: 'settings.phonePage.password.label', keywordKeys: ['settings.phonePage.description'], keywords: ['remote', 'chores page', 'kids'] },
  { pageId: 'phone', fieldId: 'onYourPhone.print', labelKey: 'settings.phonePage.print.label', keywordKeys: ['settings.phonePage.print.description'], keywords: ['qr', 'qr code', 'scan', 'fridge'] },

  { pageId: 'media', fieldId: 'media.library', labelKey: 'photoSources.kinds.library', keywordKeys: ['settings.mediaPage.description', 'settings.searchWords.pictures', 'settings.mediaPage.pairButton'] },

  { pageId: 'integrations', fieldId: 'integrations.google', labelKey: 'settings.integrationsPage.google.name', keywordKeys: ['settings.integrationsPage.google.calendarBand.title', 'settings.integrationsPage.google.photosBand.title', 'settings.integrationsPage.google.mapsBand.title', 'settings.integrationsPage.google.clientIdLabel', 'settings.integrationsPage.google.mapsKeyLabel', 'settings.integrationsPage.google.ownApp.title'] },
  { pageId: 'integrations', fieldId: 'integrations.immich', visibleWhen: serviceOffered('immich'), labelKey: 'settings.integrationsPage.immich.name' },
  { pageId: 'integrations', fieldId: 'integrations.mealie', labelKey: 'settings.integrationsPage.mealie.name', keywordKeys: ['settings.integrationsPage.mealie.description', 'settings.integrationsPage.mealie.linkLabel'], keywords: ['recipes', 'meal plan', 'api token', 'docker'] },
  { pageId: 'integrations', fieldId: 'integrations.microsoft', labelKey: 'settings.integrationsPage.microsoft.name' },
  { pageId: 'integrations', fieldId: 'integrations.unsplash', visibleWhen: serviceOffered('unsplash'), labelKey: 'settings.integrationsPage.unsplash.name' },
  { pageId: 'integrations', fieldId: 'integrations.todoist', visibleWhen: serviceOffered('todoist'), labelKey: 'settings.integrationsPage.todoist.name' },
  { pageId: 'integrations', fieldId: 'integrations.tomtom', visibleWhen: serviceOffered('tomtom'), labelKey: 'settings.integrationsPage.tomtom.name', keywordKeys: ['settings.integrationsPage.tomtom.description'] },

  { pageId: 'network', fieldId: 'network.hiddenNetworkConnect', labelKey: 'settings.networkPage.hiddenNetwork.connectButton', visibleWhen: systemSettings },
  // The three Wi-Fi rows need a Wi-Fi adapter, which search cannot see; the
  // hidden-network row above has always had the same gap.
  { pageId: 'network', fieldId: 'network.wifiScan', labelKey: 'settings.networkPage.wifiScan.heading', visibleWhen: systemSettings, keywordKeys: ['settings.networkPage.wifiScan.scanButton'], keywords: ['wifi', 'wi-fi', 'wireless', 'ssid', 'internet', 'join', 'connect'] },
  { pageId: 'network', fieldId: 'network.savedNetworks', labelKey: 'settings.networkPage.savedNetworks.heading', visibleWhen: systemSettings, keywordKeys: ['settings.networkPage.savedNetworks.forgetButton'], keywords: ['wifi', 'wi-fi', 'wifi password'] },
  { pageId: 'network', fieldId: 'network.interfaces', labelKey: 'settings.networkPage.interfaces.heading', visibleWhen: systemSettings, keywordKeys: ['settings.networkPage.interface.ipSettingsButton', 'settings.networkPage.ipSettings.addressLabel', 'settings.networkPage.ipSettings.gatewayLabel', 'settings.networkPage.ipSettings.dnsLabel', 'settings.networkPage.interface.disconnectButton'], keywords: ['static ip', 'dhcp', 'ethernet', 'subnet'] },
  { pageId: 'network', fieldId: 'network.diagnostics', labelKey: 'settings.networkPage.diagnostics.heading', visibleWhen: systemSettings, keywordKeys: ['settings.networkPage.diagnostics.testButton'], keywords: ['ping', 'wifi', 'offline', 'no internet'] },
  { pageId: 'network', fieldId: 'network.hostname', labelKey: 'settings.networkPage.hostname.heading', visibleWhen: systemSettings, keywords: ['hostname'] },

  { pageId: 'data', fieldId: 'data.shareLayoutExport', labelKey: 'settings.dataPage.shareLayout.exportButton', keywordKeys: ['settings.dataPage.groups.layouts.title'] },
  { pageId: 'data', fieldId: 'data.shareLayoutImport', labelKey: 'settings.dataPage.shareLayout.importButton', keywordKeys: ['settings.dataPage.groups.layouts.title'] },
  { pageId: 'data', fieldId: 'data.fullBackupExport', labelKey: 'settings.dataPage.fullBackup.backupButton' },
  { pageId: 'data', fieldId: 'data.fullBackupIncludeIcons', labelKey: 'settings.dataPage.fullBackup.includeIconsLabel', keywordKeys: ['settings.iconsPage.searchWords'] },
  // The family asked for "custom emoji"; the page is called Your icons.
  { pageId: 'icons', fieldId: 'icons.add', labelKey: 'settings.iconsPage.addPictures', keywordKeys: ['settings.iconsPage.searchWords', 'settings.iconsPage.description'] },
  { pageId: 'savedNotes', fieldId: 'savedNotes.keepDrawings', labelKey: 'settings.savedNotesPage.keepDrawings', keywordKeys: ['settings.savedNotesPage.searchWords', 'settings.savedNotesPage.description'] },
  { pageId: 'savedNotes', fieldId: 'savedNotes.download', labelKey: 'settings.savedNotesPage.download', keywordKeys: ['settings.savedNotesPage.downloadWords'] },
  { pageId: 'savedNotes', fieldId: 'savedNotes.clear', labelKey: 'settings.savedNotesPage.clear' },
  { pageId: 'data', fieldId: 'data.fullBackupPictures', labelKey: 'settings.dataPage.fullBackup.picturesLabel', keywordKeys: ['settings.dataPage.fullBackup.picturesSearchWords'] },
  { pageId: 'data', fieldId: 'data.fullBackupRestore', labelKey: 'settings.dataPage.fullBackup.restoreButton' },
  { pageId: 'data', fieldId: 'data.fullBackupIncludeCredentials', labelKey: 'settings.dataPage.fullBackup.includeCredentialsLabel', keywordKeys: ['settings.dataPage.fullBackup.includeCredentialsHelp'] },
  { pageId: 'data', fieldId: 'data.fullBackupProtectCredentials', labelKey: 'settings.dataPage.fullBackup.protectLabel' },
  // Everything else in the block shows only once it is switched on, right
  // below the switch, so the switch carries their words.
  {
    pageId: 'data',
    fieldId: 'data.autoBackupEnabled',
    labelKey: 'settings.dataPage.autoBackup.toggleLabel',
    keywordKeys: [
      'settings.dataPage.autoBackup.heading',
      'settings.dataPage.autoBackup.keepLabel',
      'settings.dataPage.autoBackup.offsite.heading',
      'settings.dataPage.autoBackup.folder.name',
      'settings.dataPage.autoBackup.folder.kindShare',
      'settings.dataPage.autoBackup.link.name',
      'settings.dataPage.autoBackup.copies.heading',
    ],
    keywords: ['WebDAV', 'Nextcloud', 'Synology', 'NAS', 'SMB', 'Samba', 'Windows share', 'UniFi', 'UNAS', 'TrueNAS', 'QNAP'],
  },
  { pageId: 'data', fieldId: 'data.earlierSaves', labelKey: 'settings.dataPage.earlierSaves.title' },
  { pageId: 'data', fieldId: 'data.configBackups', labelKey: 'settings.dataPage.groups.update.title', keywordKeys: ['settings.dataPage.configBackups.heading'] },
  { pageId: 'data', fieldId: 'data.backupReminderEnabled', labelKey: 'settings.dataPage.backupReminder.enableLabel', keywordKeys: ['settings.dataPage.backupReminder.heading'] },
  { pageId: 'data', fieldId: 'data.backupReminderInterval', labelKey: 'settings.dataPage.backupReminder.remindAfterLabel', keywordKeys: ['settings.dataPage.backupReminder.heading'] },

  { pageId: 'system', fieldId: 'system.advancedMode', labelKey: 'settings.systemPage.advanced.toggleLabel' },
  { pageId: 'system', fieldId: 'system.version', labelKey: 'settings.systemPage.version.heading' },
  { pageId: 'system', fieldId: 'system.checkForUpdates', labelKey: 'settings.systemPage.version.checkButton' },
  { pageId: 'system', fieldId: 'system.raspberryPi', labelKey: 'settings.systemPage.raspberryPi.heading', visibleWhen: systemUpdates, keywords: ['apt', 'security', 'kernel', 'os'] },
  { pageId: 'system', fieldId: 'system.updateChannel', labelKey: 'settings.systemPage.channel.heading', visibleWhen: selfUpdate },
  { pageId: 'system', fieldId: 'system.autoUpdate', labelKey: 'settings.systemPage.autoUpdate.toggleLabel', visibleWhen: (ctx) => advancedOnly(ctx) && selfUpdate(ctx), keywordKeys: ['settings.systemPage.autoUpdate.heading', 'settings.systemPage.autoUpdate.timeLabel'] },
  { pageId: 'system', fieldId: 'system.updateNotification', labelKey: 'settings.systemPage.updateNotification.enableLabel', keywordKeys: ['settings.systemPage.updateNotification.heading'] },
  { pageId: 'system', fieldId: 'system.changelog', labelKey: 'settings.systemPage.changelog.heading' },
  { pageId: 'system', fieldId: 'system.rollback', labelKey: 'settings.systemPage.history.heading', visibleWhen: selfUpdate },
  
  { pageId: 'system', fieldId: 'system.restartService', labelKey: 'settings.systemPage.actions.restartService', keywordKeys: ['settings.systemPage.actions.heading'] },
  { pageId: 'system', fieldId: 'system.rebootSystem', labelKey: 'settings.systemPage.actions.rebootSystem', visibleWhen: restartDevice, keywords: ['reboot'] },

  { pageId: 'stats', fieldId: 'stats.telemetry', labelKey: 'settings.statsSection.telemetryToggle', keywordKeys: ['settings.statsSection.telemetryTitle', 'settings.statsSection.telemetryDescription'], keywords: ['telemetry', 'privacy', 'analytics', 'tracking'] },
  { pageId: 'stats', fieldId: 'stats.gettingHelp', labelKey: 'settings.statsSection.helpTitle', keywordKeys: ['settings.statsSection.diagnosticsBundle', 'settings.statsSection.bundleDescription'], keywords: ['logs', 'support', 'bug', 'report a problem'] },

  { pageId: 'security', fieldId: 'security.changePassword', labelKey: 'settings.securityPage.actions.changePassword' },
  { pageId: 'security', fieldId: 'security.ipAllowlistBypassAuth', labelKey: 'settings.securityPage.ipAllowlist.bypassAuth.label', keywordKeys: ['settings.securityPage.ipAllowlist.heading', 'settings.securityPage.advanced.heading'] },
  { pageId: 'security', fieldId: 'security.ipAllowlistRestrictAccess', labelKey: 'settings.securityPage.ipAllowlist.restrictAccess.label', keywordKeys: ['settings.securityPage.ipAllowlist.heading', 'settings.securityPage.advanced.heading'] },
  { pageId: 'security', fieldId: 'security.ipAllowlistAddEntry', labelKey: 'settings.securityPage.ipAllowlist.addPlaceholder', keywordKeys: ['settings.securityPage.ipAllowlist.heading'] },
  { pageId: 'security', fieldId: 'security.displayTokenReveal', labelKey: 'settings.securityPage.displayToken.reveal', keywordKeys: ['settings.securityPage.displayToken.heading'] },
  { pageId: 'security', fieldId: 'security.displayTokenRegenerate', labelKey: 'settings.securityPage.displayToken.regenerateButton', keywordKeys: ['settings.securityPage.displayToken.heading'] },
  { pageId: 'security', fieldId: 'security.revokeSessions', labelKey: 'settings.securityPage.revokeSessions.button' },
  { pageId: 'security', fieldId: 'security.phones', labelKey: 'settings.securityPage.phones.heading', keywordKeys: ['settings.securityPage.phones.hint'] },
  // The page's opening box is there in every state, so a hit always has somewhere to land.
  { pageId: 'remoteAccess', fieldId: 'remoteAccess.status', labelKey: 'settings.remoteAccessPage.intro.gives.remoteTitle', visibleWhen: remoteAccessOffered, keywordKeys: ['settings.remoteAccessPage.description', 'settings.remoteAccessPage.intro.gives.remoteBody', 'settings.remoteAccessPage.intro.gives.backupsBody'] },
  { pageId: 'remoteAccess', fieldId: 'remoteAccess.switch', labelKey: 'settings.remoteAccessPage.switch.label', visibleWhen: remoteAccessOffered, keywordKeys: ['settings.remoteAccessPage.switch.on'] },
];

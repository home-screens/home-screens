import { expect } from '@playwright/test';
import type { ConfigVariant } from './types';
import { has, count, lacks, matches, notMatches, dayAt, localIso } from './shared';
import { localDate } from '../dates';
import { dayGridFontSize } from '@/lib/day-grid-type';

/**
 * Config-variant rows for the fullscreen-calendar module.
 *
 * The module's five views (schedule / week-list / month-grid / day-timeline /
 * agenda) each expose their own config cluster plus a shared cross-view set
 * (theme, accent, typography, density, weather pill, now-line, weekend shading,
 * overlap mode, title wrapping, source filter). The `view` discriminator and
 * `todayHighlightStyle` is already covered by CORE_VARIANTS, so
 * these rows flip everything else.
 *
 * Every row renders on /display via `stubKey: 'calendar'`. With no `stubBody`
 * the spec serves `todayCalendarEvents()`: one timed event spanning today
 * (00:01 → next-day 23:59) with location "123 Main St", enough to un-gate the
 * per-view render (the module shows an EmptyState when there are zero events).
 * Rows that need specific event shapes (overlap, descriptions, multi-day range,
 * source ids) supply their own `stubBody` built relative to `new Date()`.
 *
 * All hour-window assertions key off the fixed gutter labels (config-driven,
 * not wall-clock), and every date is stamped at row-definition time, so the
 * suite is deterministic at any run time.
 */

// --- Event fixture builders (local naive ISO, matching todayCalendarEvents) --


const BLUE = '#4073ff';

/** One timed event today, 10:00–13:00, with a description tall enough to surface. */
const SCHEDULE_DESC = [
  { id: 'sd1', title: 'SCHED DESC EVENT', start: localIso(0, 10, 0), end: localIso(0, 13, 0), allDay: false, description: 'SCHED DESC E2E', calendarColor: BLUE },
];

/** Two overlapping events today, so stacked mode actually layers one block
 *  over another: the only case that composites an opaque background. */
const OVERLAPPING = [
  { id: 'ov1', title: 'OVERLAP BASE', start: localIso(0, 10, 0), end: localIso(0, 13, 0), allDay: false, calendarColor: BLUE },
  { id: 'ov2', title: 'OVERLAP TOP', start: localIso(0, 11, 0), end: localIso(0, 12, 0), allDay: false, calendarColor: '#e11d48' },
];

/** Two events today with distinct source ids: the filter keeps one, drops the other. */
const SOURCE_FILTER = [
  { id: 'sf1', title: 'KEEP EVENT', start: localIso(0, 10, 0), end: localIso(0, 11, 0), allDay: false, calendarColor: BLUE, sourceId: 'keep-src', sourceName: 'Keep' },
  { id: 'sf2', title: 'DROP EVENT', start: localIso(0, 12, 0), end: localIso(0, 13, 0), allDay: false, calendarColor: '#e11d48', sourceId: 'drop-src', sourceName: 'Drop' },
];

/** One timed event this week with a description (week-list EventRow). */
const WEEK_DESC = [
  { id: 'wd1', title: 'WEEK DESC EVENT', start: localIso(0, 10, 0), end: localIso(0, 11, 0), allDay: false, description: 'WEEK DESC E2E', calendarColor: BLUE },
];

/** Three timed events today so a per-cell cap of 1 forces a "+2 more" overflow. */
const ROAD_TRIP = [
  { id: 'rt1', title: 'ROAD TRIP E2E', start: localDate(1), end: localDate(4), allDay: true, calendarColor: BLUE },
];
const MONTH_MANY = [
  { id: 'mm1', title: 'MONTH EV1', start: localIso(0, 9, 0), end: localIso(0, 10, 0), allDay: false, calendarColor: BLUE },
  { id: 'mm2', title: 'MONTH EV2', start: localIso(0, 11, 0), end: localIso(0, 12, 0), allDay: false, calendarColor: BLUE },
  { id: 'mm3', title: 'MONTH EV3', start: localIso(0, 13, 0), end: localIso(0, 14, 0), allDay: false, calendarColor: BLUE },
];

/** One all-day event today with a description (day-timeline all-day strip). */
const DAY_DESC = [
  { id: 'dd1', title: 'DAY DESC EVENT', start: localDate(0), end: localDate(1), allDay: true, description: 'DAYDESC E2E', calendarColor: BLUE },
];

/** A near (today) and a far (+20d) upcoming all-day event to probe the agenda window. */
const AGENDA_RANGE = [
  { id: 'ar1', title: 'AGENDA NEAR', start: localDate(0), end: localDate(1), allDay: true, calendarColor: BLUE },
  { id: 'ar2', title: 'AGENDA FAR', start: localDate(20), end: localDate(21), allDay: true, calendarColor: BLUE },
];

/** A single upcoming all-day event today (rest of the window is empty). */
const AGENDA_ONE = [
  { id: 'ao1', title: 'AGENDA ONLY', start: localDate(0), end: localDate(1), allDay: true, calendarColor: BLUE },
];

/** One upcoming all-day event today with a description (agenda card). */
const AGENDA_DESC = [
  { id: 'ag1', title: 'AGENDA DESC EVENT', start: localDate(0), end: localDate(1), allDay: true, description: 'AGENDADESC E2E', calendarColor: BLUE },
];

/** A one-hour timed event two days out at noon: its countdown reads "in 2 days" at any run time (whole-calendar-day diff). */
const COUNTDOWN_EVENT = [
  { id: 'cd1', title: 'COUNTDOWN EVENT', start: localIso(2, 12, 0), end: localIso(2, 13, 0), allDay: false, calendarColor: BLUE },
];

/** An all-day event three days out (all-day countdown opt-in). */
const ALLDAY_FUTURE = [
  { id: 'af1', title: 'ALLDAY FUTURE', start: localDate(3), end: localDate(4), allDay: true, calendarColor: BLUE },
];

/**
 * Weather payload with forecast entries dated today/tomorrow. The shared
 * weather fixture pins fixed 2099 dates, which can never match a rendered
 * day, so weather-placement rows bring their own. Hourly is left empty to
 * pin the deterministic daily-fallback path (hourly matching is unit-tested
 * in event-weather.test.ts).
 */
const LIVE_WEATHER = {
  hourly: [],
  forecast: [
    { date: localDate(0), high: 87, low: 61, icon: 'sun', description: 'Sunshowers' },
    { date: localDate(1), high: 80, low: 55, icon: 'sun', description: 'Cloudy' },
  ],
};

/** Today's short weekday label, matching the schedule column-header format. */
const TODAY_EEE = dayAt(0).toLocaleDateString('en-US', { weekday: 'short' });

/** A timed event tomorrow morning: always upcoming, whatever the run time. */
const TOMORROW_MORNING = [
  { id: 'tm1', title: 'UPNEXT HERO', start: localIso(1, 9, 0), end: localIso(1, 10, 0), allDay: false, calendarColor: BLUE, sourceId: 'src-a', sourceName: 'Alpha' },
  { id: 'tm2', title: 'LATER EVENT', start: localIso(1, 11, 0), end: localIso(1, 12, 0), allDay: false, calendarColor: BLUE, sourceId: 'src-a', sourceName: 'Alpha' },
];

/** The shared running event (today 00:01 to tomorrow 23:59) plus tomorrow's hero. */
const RUNNING_PLUS_TOMORROW = [
  { id: 'rn1', title: 'RUNNING NOW', start: localIso(0, 0, 1), end: localIso(1, 23, 59), allDay: false, calendarColor: BLUE, sourceId: 'src-a', sourceName: 'Alpha' },
  ...TOMORROW_MORNING.slice(0, 1),
];

/** A running event today (so the hero is today's) plus an all-day event tomorrow. */
const RUNNING_PLUS_TOMORROW_ALLDAY = [
  RUNNING_PLUS_TOMORROW[0],
  { id: 'ta1', title: 'TOMORROW ALLDAY', start: localDate(1), end: localDate(2), allDay: true, calendarColor: BLUE, sourceId: 'src-a', sourceName: 'Alpha' },
];

/** One event this week with no source id: unclaimed, so it lands on the Everyone row. */
const UNCLAIMED_WEEK = [
  { id: 'uc1', title: 'SHARED EVENT', start: localIso(0, 10, 0), end: localIso(0, 11, 0), allDay: false, calendarColor: BLUE },
];

/** The unclaimed event again, carrying an HTML-wrapped description as school
 *  feeds send them; the chip must show the sanitized text. */
const UNCLAIMED_WEEK_DESC = [
  { ...UNCLAIMED_WEEK[0], description: '<p>FAMILY DESC E2E</p>' },
];

/** Eight unclaimed events today with CJK titles and descriptions. Wide
 *  glyphs wrap far sooner than a Latin character count suggests, so this is
 *  the feed that catches a cell budget that guesses at line breaks. */
const UNCLAIMED_CJK_DESC = Array.from({ length: 8 }, (_, i) => ({
  id: `cjk${i + 1}`, title: `家族会議と学校の遠足の準備 ${i + 1}`,
  start: localIso(0, 8 + i, 0), end: localIso(0, 8 + i, 45),
  allDay: false, calendarColor: BLUE,
  description: '持ち物：水筒、お弁当、帽子、雨具。集合は正門前、八時十五分厳守。',
}));

/** Three owned-or-shared events tomorrow morning: Alpha's, Beta's and one nobody owns. */
const PEOPLE_EVENTS = [
  { id: 'ps1', title: 'ALPHA EVENT', start: localIso(1, 9, 0), end: localIso(1, 10, 0), allDay: false, calendarColor: BLUE, sourceId: 'src-a', sourceName: 'Alpha' },
  { id: 'ps2', title: 'BETA EVENT', start: localIso(1, 10, 0), end: localIso(1, 11, 0), allDay: false, calendarColor: '#059669', sourceId: 'src-b', sourceName: 'Beta' },
  { id: 'ps3', title: 'SHARED EVENT', start: localIso(1, 11, 0), end: localIso(1, 12, 0), allDay: false, calendarColor: '#6b7280', sourceId: 'src-shared', sourceName: 'Household' },
];
const PEOPLE_ROSTER = [
  { id: 'p1', name: 'Alpha Person', color: '#db2777' },
  { id: 'p2', name: 'Beta Person', color: '#059669' },
  { id: 'p3', name: 'Quiet Person', color: '#2563eb' },
];
/** The same roster with Alpha and Alma sharing a first letter: a tag that stands alone must grow until the two differ. */
const COLLIDING_ROSTER = [
  { id: 'p1', name: 'Alpha Person', color: '#db2777' },
  { id: 'p2', name: 'Alma Person', color: '#059669' },
  { id: 'p3', name: 'Quiet Person', color: '#2563eb' },
];
const PEOPLE_GROUPS = [{ id: 'g-kids', name: 'Kids', memberIds: ['p1'] }];
/** A configured feed for each id below: only calendars that still exist give their owner a row. */
const icalStub = (id: string) => ({ id, type: 'ical', name: id, url: `https://example.com/${id}.ics`, color: BLUE, enabled: true });
const PEOPLE_SETTINGS = { calendar: {
  googleCalendarIds: ['primary'], icalSources: [icalStub('src-a'), icalStub('src-b')], daysAhead: 7,
  personSources: { p1: ['src-a'], p2: ['src-b'] },
} };

/** Tomorrow's hero and its later row, both with descriptions: the hero card
 *  and a list row each draw their own. */
const TOMORROW_MORNING_DESC = [
  { ...TOMORROW_MORNING[0], description: '<p>UPNEXT HERO DESC E2E</p>' },
  { ...TOMORROW_MORNING[1], description: 'UPNEXT ROW DESC E2E' },
];

/** A packed tomorrow: the hero, six later rows and five Tomorrow rows, every
 *  one with a long description. With descriptions drawn on every row the
 *  board overflows its fixed box, so the view must shed them rather than
 *  push the last Tomorrow row off the bottom. */
const LONG_DESC = 'UPNEXT OVERFLOW DESC E2E. ' + 'Bring the permission slip, a packed lunch and a water bottle. '.repeat(3);
const TOMORROW_PACKED_DESC = Array.from({ length: 12 }, (_, i) => ({
  id: `tp${i + 1}`, title: `PACKED EVENT ${i + 1}`,
  start: localIso(1, 7 + i, 0), end: localIso(1, 7 + i, 45),
  allDay: false, calendarColor: BLUE, sourceId: 'src-a', sourceName: 'Alpha',
  description: LONG_DESC,
}));

/** Parse a rolling-window strip label ("2 PM", "12 AM", "14:00") to an hour 0..23. */
function hourOfLabel(label: string): number {
  const m24 = label.match(/^(\d{1,2}):00$/);
  if (m24) return Number(m24[1]);
  const m12 = label.match(/^(\d{1,2}) (AM|PM)$/);
  if (!m12) throw new Error(`unexpected hour label ${label}`);
  const h = Number(m12[1]) % 12;
  return m12[2] === 'PM' ? h + 12 : h;
}

// --- The matrix ------------------------------------------------------------

export const FULLSCREEN_CALENDAR_VARIANTS: ConfigVariant[] = [
  // ================= CROSS-VIEW =================

  {
    // Resolved accent (light theme) lands verbatim in the `--cal-accent` custom
    // property on the root. The default is empty ("follow the theme"), which
    // resolves to the theme's own accent or, on the original themes, #EA580C.
    type: 'fullscreen-calendar', name: 'accent-color', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', accentColor: '#ff0000' },
    expect: async (mod) => { await expect(mod.locator('.fsc-root')).toHaveAttribute('style', /#ff0000/i); },
  },
  {
    // A named theme on the module: slate's background token is #0f172a
    // (default linen is #f5f1ea).
    type: 'fullscreen-calendar', name: 'theme-slate', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', theme: 'slate' },
    expect: async (mod) => { await expect(mod.locator('.fsc-root')).toHaveAttribute('style', /0f172a/i); },
  },
  {
    // Sandstone paints events `solid`: the block is filled with the source
    // color verbatim (#4073ff from the stub, light theme = no adjustment) and
    // owns its ink, so the title is white on the fill. The theme's own accent
    // (#C2410C) takes over from the orange default while accentColor is empty.
    type: 'fullscreen-calendar', name: 'theme-sandstone-solid', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', theme: 'sandstone', accentColor: '' },
    expect: async (mod) => {
      const block = mod.locator('.fsc-event-block').first();
      await expect(block).toBeVisible();
      await expect(block).toHaveCSS('background-color', 'rgb(64, 115, 255)');
      await expect(block.locator('div').first()).toHaveCSS('color', 'rgb(255, 255, 255)');
      await expect(mod.locator('.fsc-root')).toHaveAttribute('style', /--cal-accent:\s*#C2410C/i);
    },
  },
  {
    // Vellum paints events `rule`: the theme surface (#ffffff) with a 3px
    // colored edge and no tint.
    type: 'fullscreen-calendar', name: 'theme-vellum-rule', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', theme: 'vellum' },
    expect: async (mod) => {
      const block = mod.locator('.fsc-event-block').first();
      await expect(block).toBeVisible();
      await expect(block).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(block).toHaveCSS('border-left-width', '3px');
      await expect(block).toHaveCSS('border-left-color', 'rgb(64, 115, 255)');
    },
  },
  {
    // Aurora paints events `glass` (a 1px hairline all round, no bar) over a
    // radial-gradient atmosphere layer, and its dark on-accent ink lands on
    // the today circle instead of the original white.
    type: 'fullscreen-calendar', name: 'theme-aurora-glass', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', theme: 'aurora', accentColor: '' },
    expect: async (mod) => {
      const block = mod.locator('.fsc-event-block').first();
      await expect(block).toBeVisible();
      await expect(block).toHaveCSS('border-top-width', '1px');
      await expect(block).toHaveCSS('border-left-width', '1px');
      const rootBg = await mod.locator('.fsc-root').evaluate((el) => getComputedStyle(el).backgroundImage);
      expect(rootBg).toContain('radial-gradient');
      await expect(mod.locator('.fsc-today-pulse').first()).toHaveCSS('color', 'rgb(4, 33, 29)');
    },
  },
  {
    // Header title font-size = bu * 3.5 * typoMul; 4x-large (2.15) clears any
    // smaller size. Measured against the root's own base unit so it holds at
    // any render scale. In the month view, whose short title fits at that size:
    // a title wider than the header is set smaller until it does.
    type: 'fullscreen-calendar', name: 'typography-4x-large', kind: 'networked', stubKey: 'calendar',
    config: { view: 'month-grid', typographySize: '4x-large' },
    expect: async (mod) => {
      await expect(mod.locator('.fsc-header-title')).toBeVisible();
      const ratio = await mod.locator('.fsc-root').evaluate((root) => {
        const bu = Math.min(root.clientWidth, root.clientHeight) / 100;
        const title = root.querySelector('.fsc-header-title') as HTMLElement;
        return parseFloat(getComputedStyle(title).fontSize) / bu;
      });
      expect(ratio).toBeGreaterThan(3.5 * 2.0);
      expect(ratio).toBeLessThan(3.5 * 2.3);
    },
  },
  {
    // The month grid's type follows its cells (dayGridFontSize) and the
    // density moves it: the day-of-week header is 0.7 of the size snug's
    // densityMul 1.0 gives, about 9% under cozy's 1.2. At the Medium text
    // size, so the density is the only thing scaling the type.
    type: 'fullscreen-calendar', name: 'density-snug', kind: 'networked', stubKey: 'calendar',
    config: { view: 'month-grid', density: 'snug', typographySize: 'medium' },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"]').first()).toBeVisible();
      const m = await mod.locator('.fsc-root').evaluate((root) => {
        const ch = root.querySelector('[role="columnheader"]') as HTMLElement;
        return {
          w: root.clientWidth,
          h: root.clientHeight,
          weeks: root.querySelectorAll('[role="gridcell"]').length / 7,
          header: parseFloat(getComputedStyle(ch).fontSize),
        };
      });
      const bu = Math.min(m.w, m.h) / 100;
      const header = (densityMul: number) => 0.7 * dayGridFontSize({
        width: m.w / 7, height: (m.h - bu * 7) / m.weeks, textScale: densityMul, settingFont: bu * densityMul,
      });
      expect(m.header).toBeCloseTo(header(1.0), 0);
      expect(Math.abs(m.header - header(1.2))).toBeGreaterThan(0.5);
    },
  },
  {
    // The placement enum's off member removes the pill exactly like the
    // legacy boolean did.
    type: 'fullscreen-calendar', name: 'weather-placement-off', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', weatherPlacement: 'off' },
    expect: async (mod) => {
      await expect(mod.locator('.fsc-header-title')).toBeVisible();
      await expect(mod.locator('.fsc-weather-pill')).toHaveCount(0);
    },
  },
  {
    // 'days' placement puts the daily forecast (high / low) on agenda day
    // headers; the row's own forecast is dated today so it must match.
    type: 'fullscreen-calendar', name: 'weather-placement-days', kind: 'networked', stubKey: 'calendar',
    extraStubs: { weather: LIVE_WEATHER },
    config: { view: 'agenda', weatherPlacement: 'days' },
    expect: async (mod) => { await has('87°')(mod); await has('61°')(mod); },
  },
  {
    // 'events' placement adds a forecast line to each timed event row. With
    // hourly empty, the daily fallback must supply it (high + condition).
    type: 'fullscreen-calendar', name: 'weather-placement-events', kind: 'networked', stubKey: 'calendar',
    extraStubs: { weather: LIVE_WEATHER },
    config: { view: 'agenda', weatherPlacement: 'events' },
    expect: has('Sunshowers'),
  },
  {
    // Schedule columns carry the compact day badge (high only) under the day
    // number; the header pill is header-placement-only, so 87° can only come
    // from the column badge.
    type: 'fullscreen-calendar', name: 'weather-placement-days-schedule', kind: 'networked', stubKey: 'calendar',
    extraStubs: { weather: LIVE_WEATHER },
    config: { view: 'schedule', weatherPlacement: 'days', scheduleDaysToShow: 2 },
    expect: async (mod) => {
      await has('87°')(mod);
      await expect(mod.locator('.fsc-weather-pill')).toHaveCount(0);
    },
  },
  {
    // A placement carried from another view degrades to the header pill on a
    // view without that surface: weather must never vanish on view switch.
    // The shared weather fixture supplies the pill's current temp (72°).
    type: 'fullscreen-calendar', name: 'weather-placement-carried-fallback', kind: 'networked', stubKey: 'calendar',
    config: { view: 'day-timeline', weatherPlacement: 'days' },
    expect: async (mod) => {
      await expect(mod.locator('.fsc-weather-pill')).toBeVisible();
    },
  },
  {
    // Hour window 0–24 keeps "now" in range at any wall-clock time, so the
    // now-line (aria-label "Current time: …") would render if enabled. Off
    // removes it while the timeline itself still renders.
    type: 'fullscreen-calendar', name: 'now-line-off', kind: 'networked', stubKey: 'calendar',
    config: { view: 'day-timeline', showNowLine: false, dayHourStart: 0, dayHourEnd: 24 },
    expect: async (mod) => {
      await expect(mod.locator('[aria-label="Day timeline"]')).toBeVisible();
      await expect(mod.locator('[aria-label^="Current time"]')).toHaveCount(0);
    },
  },
  {
    // 7-day schedule always spans a Saturday and Sunday; with shading off no
    // day cell carries the linen weekend shade (#ede8e0 = rgb(237,232,224)).
    type: 'fullscreen-calendar', name: 'shade-weekends-off', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', shadeWeekends: false, scheduleDaysToShow: 7 },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"]')).toHaveCount(7);
      const shaded = await mod.locator('[role="gridcell"]').evaluateAll(
        (cells) => cells.filter((c) => getComputedStyle(c).backgroundColor === 'rgb(237, 232, 224)').length,
      );
      expect(shaded).toBe(0);
    },
  },
  {
    // Week list shades its weekend day groups. A 7-day week
    // always spans Sat and Sun; today's group takes the today fill instead, so
    // at least one weekend group carries linen's shade (#ede8e0).
    type: 'fullscreen-calendar', name: 'shade-weekends-week-list', kind: 'networked', stubKey: 'calendar',
    config: { view: 'week-list', shadeWeekends: true },
    expect: async (mod) => {
      await expect(mod.getByText('Dentist Appointment').first()).toBeVisible();
      const shaded = await mod.locator('div').evaluateAll(
        (els) => els.filter((e) => getComputedStyle(e).backgroundColor === 'rgb(237, 232, 224)').length,
      );
      expect(shaded).toBeGreaterThan(0);
    },
  },
  {
    // Same shading in the agenda, whose 14-day window always spans a weekend.
    type: 'fullscreen-calendar', name: 'shade-weekends-agenda', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', shadeWeekends: true, agendaHideEmptyDays: false },
    expect: async (mod) => {
      await expect(mod.getByText('Dentist Appointment').first()).toBeVisible();
      const shaded = await mod.locator('div').evaluateAll(
        (els) => els.filter((e) => getComputedStyle(e).backgroundColor === 'rgb(237, 232, 224)').length,
      );
      expect(shaded).toBeGreaterThan(0);
    },
  },
  {
    // The list views used to read todayHighlightStyle as
    // on/off only, so 'full' and 'minimal' were identical. 'full' now tints
    // today's group with --cal-today-fill, which on linen with the default
    // accent is rgba(234,88,12,0.1).
    type: 'fullscreen-calendar', name: 'today-highlight-full-week-list', kind: 'networked', stubKey: 'calendar',
    config: { view: 'week-list', todayHighlightStyle: 'full' },
    expect: async (mod) => {
      await expect(mod.getByText('Dentist Appointment').first()).toBeVisible();
      const tinted = await mod.locator('div').evaluateAll(
        (els) => els.filter((e) => getComputedStyle(e).backgroundColor === 'rgba(234, 88, 12, 0.1)').length,
      );
      expect(tinted).toBeGreaterThan(0);
    },
  },
  {
    // ...and 'minimal' keeps the marker without the tint, which is the
    // distinction those two views previously could not express.
    type: 'fullscreen-calendar', name: 'today-highlight-minimal-agenda', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', todayHighlightStyle: 'minimal', agendaHideEmptyDays: false },
    expect: async (mod) => {
      await expect(mod.getByText('Dentist Appointment').first()).toBeVisible();
      const tinted = await mod.locator('div').evaluateAll(
        (els) => els.filter((e) => getComputedStyle(e).backgroundColor === 'rgba(234, 88, 12, 0.1)').length,
      );
      expect(tinted).toBe(0);
      await expect(mod.locator('.fsc-root')).toBeVisible();
    },
  },
  {
    // Stacked overlap paints the block that sits ON TOP of another with a
    // layered linear-gradient background so what is beneath cannot read
    // through; columns mode (default) uses a flat rgba fill. Needs two
    // overlapping events: a lone block is never layered over anything, so
    // it stays flat in both modes.
    type: 'fullscreen-calendar', name: 'event-overlap-stacked', kind: 'networked', stubKey: 'calendar', stubBody: OVERLAPPING,
    config: { view: 'schedule', eventOverlap: 'stacked', scheduleDaysToShow: 1 },
    expect: async (mod) => {
      await expect(mod.locator('.fsc-event-block').first()).toBeVisible();
      const bgs = await mod.locator('.fsc-event-block').evaluateAll(
        (els) => els.map((e) => getComputedStyle(e).backgroundImage),
      );
      expect(bgs.some((b) => b.includes('gradient'))).toBe(true);
    },
  },
  {
    // Wrapping switches the title clamp from single-line ellipsis to a 2-line
    // -webkit-box; the computed -webkit-line-clamp becomes "2".
    type: 'fullscreen-calendar', name: 'wrap-event-titles', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', wrapEventTitles: true },
    expect: async (mod) => {
      const title = mod.locator('.fsc-event-block [data-block-title]').first();
      await expect(title).toBeVisible();
      const clamp = await title.evaluate((el) => getComputedStyle(el).webkitLineClamp);
      expect(clamp).toBe('2');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'source-filter', kind: 'networked', stubKey: 'calendar', stubBody: SOURCE_FILTER,
    config: { view: 'schedule', scheduleDaysToShow: 1, sourceFilter: ['keep-src'] },
    expect: async (mod) => { await has('KEEP EVENT')(mod); await expect(mod).not.toContainText('DROP EVENT'); },
  },
  {
    type: 'fullscreen-calendar', name: 'title-filter', kind: 'networked', stubKey: 'calendar', stubBody: SOURCE_FILTER,
    config: { view: 'schedule', scheduleDaysToShow: 1, titleFilter: { mode: 'exclude', terms: ['DROP'] } },
    expect: async (mod) => { await has('KEEP EVENT')(mod); await expect(mod).not.toContainText('DROP EVENT'); },
  },
  {
    // Event rule: hide by source, rename by title: both lists run in one pass.
    type: 'fullscreen-calendar', name: 'event-rules', kind: 'networked', stubKey: 'calendar', stubBody: SOURCE_FILTER,
    config: {
      view: 'schedule', scheduleDaysToShow: 1,
      eventRules: [
        { id: 'r1', match: { sourceIds: ['drop-src'] }, hide: true },
        { id: 'r2', match: { text: 'keep' }, title: 'RULE RENAMED', icon: '⭐' },
      ],
    },
    expect: async (mod) => {
      await has('⭐ RULE RENAMED')(mod);
      await expect(mod).not.toContainText('KEEP EVENT');
      await expect(mod).not.toContainText('DROP EVENT');
    },
  },
  {
    // Day rule with a nested event match stamps a badge on today's column header.
    type: 'fullscreen-calendar', name: 'day-rules', kind: 'networked', stubKey: 'calendar', stubBody: SOURCE_FILTER,
    config: {
      view: 'schedule', scheduleDaysToShow: 1,
      dayRules: [{ id: 'd1', match: { withEvents: 'matching', eventMatch: { text: 'keep' } }, badgeText: 'RULE BADGE', badgeColor: '#f97316', background: 'auto' }],
    },
    expect: async (mod) => { await expect(mod.locator('[data-day-badge]')).toHaveText('RULE BADGE'); },
  },
  {
    // Specific-days matching: a rule pinned to today's month and day-of-month
    // badges only today's cell in the month grid. The month constraint matters:
    // the grid's spillover rows show the neighbouring months' days too, so a
    // bare day-of-month rule also badges last month's 30th when today is the 30th.
    type: 'fullscreen-calendar', name: 'day-rules-specific-days', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, badgeText: 'MATCH DAY', badgeColor: '#f97316' }],
    },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-badge]', { hasText: 'MATCH DAY' })).toBeVisible();
    },
  },
  {
    // A picture background resolves to a scrim + cover image on the cell.
    type: 'fullscreen-calendar', name: 'day-rules-art', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg' }],
    },
    expect: async (mod) => {
      await expect(mod.locator('[style*="starter-day-art"]').first()).toBeVisible();
    },
  },
  {
    // Last-day matching: the month grid always shows the current month's
    // final day, so the rule's badge lands on that cell.
    type: 'fullscreen-calendar', name: 'day-rules-last-day', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { lastDayOfMonth: true }, badgeText: 'LAST DAY', badgeColor: '#f97316' }],
    },
    expect: async (mod) => {
      // The grid applies decor to out-month padding cells too, so the last
      // day of the trailing month badges alongside the current month's.
      await expect(mod.locator('[data-day-badge]', { hasText: 'LAST DAY' }).first()).toBeVisible();
    },
  },
  {
    // Nth-weekday matching covers both ends of the union: the first Monday
    // and the last Sunday of the current month both badge in the month grid.
    type: 'fullscreen-calendar', name: 'day-rules-nth-weekday', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [
        { id: 'd1', match: { weekdayOfMonth: { week: 1, weekday: 1 } }, badgeText: 'FIRST MON' },
        { id: 'd2', match: { weekdayOfMonth: { week: 'last', weekday: 0 } }, badgeText: 'LAST SUN' },
      ],
    },
    expect: async (mod) => {
      // Padding cells badge too (see day-rules-last-day), hence .first().
      await expect(mod.locator('[data-day-badge]', { hasText: 'FIRST MON' }).first()).toBeVisible();
      await expect(mod.locator('[data-day-badge]', { hasText: 'LAST SUN' }).first()).toBeVisible();
    },
  },
  {
    // Art dimming is the art layer's element opacity (per-pixel: opaque
    // art fades, transparent pixels leave the cell untouched), so dim 0.7
    // renders the layer at opacity 0.3.
    type: 'fullscreen-calendar', name: 'day-rules-art-dim', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg', backgroundDim: 0.7 }],
    },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-art]').first()).toHaveCSS('opacity', '0.3');
    },
  },
  {
    // Art sits under the day's content. At full strength (dim 0) the digit
    // and event pills still paint on top: hiding them changes the cell's
    // pixels, which it could not if the art covered them. The layer's
    // negative z-index only stays inside the cell because the cell isolates.
    type: 'fullscreen-calendar', name: 'day-rules-art-under-content', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg', backgroundDim: 0 }],
    },
    expect: async (mod) => {
      const art = mod.locator('[data-day-art]').first();
      const cell = art.locator('..');
      await expect(art).toHaveCSS('z-index', '-1');
      await expect(art).toHaveCSS('opacity', '1');
      await expect(cell).toHaveCSS('isolation', 'isolate');
      const withContent = await cell.screenshot();
      await cell.evaluate((el) => {
        for (const child of Array.from(el.children)) {
          if (!child.hasAttribute('data-day-art')) (child as HTMLElement).style.visibility = 'hidden';
        }
      });
      const artOnly = await cell.screenshot();
      expect(withContent.equals(artOnly), 'the digit and events paint over the art').toBe(false);
    },
  },
  {
    // A hand-edited rule with both a color and art: the color stays the
    // cell's own background and the art rides the layer above it, at any
    // dim value, since the per-pixel dimming never darkens the cell itself.
    type: 'fullscreen-calendar', name: 'day-rules-art-color', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/sprinkles.svg', background: '#3b82f6', backgroundDim: 0.5 }],
    },
    expect: async (mod) => {
      const cell = mod.locator('[data-day-art]').first().locator('..');
      await expect(cell).toHaveCSS('background-color', 'rgb(59, 130, 246)');
      await expect(mod.locator('[data-day-art]').first()).toHaveCSS('opacity', '0.5');
    },
  },
  {
    // Art size binds to the cell's longer axis: at 40% the painted
    // background height is 40% of the month cell, and it never tiles
    // (no-repeat matters the moment cover stops filling).
    type: 'fullscreen-calendar', name: 'day-rules-art-scale', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg', backgroundScale: 40 }],
    },
    expect: async (mod) => {
      const art = mod.locator('[data-day-art-image]').first();
      await expect(art).toHaveCSS('--day-art-scale', '40');
      await expect(art).toHaveCSS('background-repeat', 'no-repeat');
      // Computed background-size may come back resolved (px) or specified
      // (%); both must equal 40% of the layer box along the cell's height.
      const check = await art.evaluate((el) => {
        const second = getComputedStyle(el).backgroundSize.split(' ')[1];
        if (second.endsWith('%')) return parseFloat(second) === 40;
        return Math.abs(parseFloat(second) - el.clientHeight * 0.4) <= 2;
      });
      expect(check, 'art height is 40% of the cell height').toBe(true);
    },
  },
  {
    // Position percentages are native background-position semantics:
    // 0% aligns the art's left edge with the cell's, 100% the bottom edges.
    type: 'fullscreen-calendar', name: 'day-rules-art-position', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg', backgroundScale: 40, backgroundPositionX: 0, backgroundPositionY: 100 }],
    },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-art-image]').first()).toHaveCSS('background-position', '0% 100%');
    },
  },
  {
    // The default size is plain cover, on the portrait month cell and on
    // any other cell shape: no scale opt-in on the painter, so the
    // @container axis-bound rules never match and existing rules render
    // exactly as they did before the size control existed.
    type: 'fullscreen-calendar', name: 'day-rules-art-default-cover', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'month-grid',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg', backgroundScale: 100 }],
    },
    expect: async (mod) => {
      const art = mod.locator('[data-day-art-image]').first();
      await expect(art).toHaveCSS('background-size', 'cover');
      await expect(art).not.toHaveAttribute('data-day-art-scaled');
    },
  },
  {
    // Week-list day rows are landscape (full width, a fraction of the
    // height), the shape the month cell never takes on a portrait display.
    // Cover must hold there too: 3:2 art bound to the width of a wide row
    // would leave the row's top and bottom unpainted.
    type: 'fullscreen-calendar', name: 'day-rules-art-default-cover-landscape', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'week-list',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg' }],
    },
    expect: async (mod) => {
      const art = mod.locator('[data-day-art-image]').first();
      await expect(art).toHaveCSS('background-size', 'cover');
      const landscape = await art.evaluate((el) => { const r = el.getBoundingClientRect(); return r.width > r.height; });
      expect(landscape, 'the week-list day row is a landscape box').toBe(true);
    },
  },
  {
    // Below 100 in a landscape box the art binds to the width (the longer
    // axis) and the height follows the art's own ratio. The month-grid row
    // above covers the portrait branch; this is the other @container rule.
    type: 'fullscreen-calendar', name: 'day-rules-art-scale-landscape', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: {
      view: 'week-list',
      dayRules: [{ id: 'd1', match: { months: [new Date().getMonth()], dayOfMonth: new Date().getDate() }, backgroundImage: '/starter-day-art/celebrate.svg', backgroundScale: 40 }],
    },
    expect: async (mod) => {
      const art = mod.locator('[data-day-art-image]').first();
      await expect(art).toHaveAttribute('data-day-art-scaled', '');
      await expect(art).toHaveCSS('background-size', '40% auto');
    },
  },
  {
    // A Font Awesome pick stores a `fa:<style>:<name>` token instead of a
    // glyph. Both rule icons and day badges have to render it as the icon
    // font's <i>, not print the token as text.
    type: 'fullscreen-calendar', name: 'rule-icons-font-awesome', kind: 'networked', stubKey: 'calendar', stubBody: SOURCE_FILTER,
    config: {
      view: 'schedule', scheduleDaysToShow: 1,
      eventRules: [{ id: 'r1', match: { text: 'keep' }, icon: 'fa:solid:futbol' }],
      dayRules: [{ id: 'd1', match: { withEvents: 'any' }, badgeIcon: 'fa:regular:star', badgeText: 'RULE BADGE', badgeColor: '#f97316' }],
    },
    expect: async (mod) => {
      await expect(mod.locator('i.fa-solid.fa-futbol').first()).toBeVisible();
      await expect(mod.locator('[data-day-badge] i.fa-regular.fa-star')).toBeVisible();
      await expect(mod).not.toContainText('fa:solid:futbol');
    },
  },

  // ================= SCHEDULE VIEW =================

  {
    // scheduleDaysToShow drives one column header per day.
    type: 'fullscreen-calendar', name: 'schedule-days-to-show', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', scheduleDaysToShow: 3 },
    expect: count('[role="columnheader"]', 3),
  },
  {
    // Gutter labels run from scheduleHourStart to scheduleHourEnd: 10–14 shows
    // "10 AM" and never the default "6 AM".
    type: 'fullscreen-calendar', name: 'schedule-hour-window', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', scheduleHourStart: 10, scheduleHourEnd: 14 },
    // Word-bounded: the live "now" badge reads e.g. "10:16 AM", and a bare
    // "6 AM" substring matches inside it, so this row failed for one minute in
    // ten of every morning. The boundary only matches a gutter label.
    expect: async (mod) => { await has('10 AM')(mod); await expect(mod).not.toContainText(/\b6 AM/); },
  },
  {
    type: 'fullscreen-calendar', name: 'schedule-show-description', kind: 'networked', stubKey: 'calendar', stubBody: SCHEDULE_DESC,
    config: { view: 'schedule', scheduleDaysToShow: 1, scheduleShowDescription: true },
    expect: has('SCHED DESC E2E'),
  },
  {
    // Default anchor: the first column is today at any run time.
    type: 'fullscreen-calendar', name: 'schedule-anchor-today', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', scheduleStartAnchor: 'today', scheduleDaysToShow: 3 },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"]').first()).toContainText(TODAY_EEE);
    },
  },
  {
    // Calendar-stable anchor: the first column is the configured week start
    // (Sunday here) no matter which weekday the test runs on.
    type: 'fullscreen-calendar', name: 'schedule-anchor-start-of-week', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', scheduleStartAnchor: 'start-of-week', startDay: 'sunday', scheduleDaysToShow: 7 },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"]').first()).toContainText('Sun');
    },
  },
  {
    // Weekend anchor with two columns renders a Sat + Sun planning board,
    // including on a Sunday, when the running weekend is kept on screen.
    type: 'fullscreen-calendar', name: 'schedule-anchor-weekend', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', scheduleStartAnchor: 'next-weekend', scheduleDaysToShow: 2 },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"]').first()).toContainText('Sat');
      await expect(mod.locator('[role="columnheader"]').nth(1)).toContainText('Sun');
    },
  },

  // ================= WEEK-LIST VIEW =================

  {
    type: 'fullscreen-calendar', name: 'week-show-description', kind: 'networked', stubKey: 'calendar', stubBody: WEEK_DESC,
    config: { view: 'week-list', weekShowDescription: true },
    expect: has('WEEK DESC E2E'),
  },

  // ================= MONTH-GRID VIEW =================

  {
    // The week-number column adds one empty header cell ahead of the 7 weekday
    // headers (7 → 8).
    type: 'fullscreen-calendar', name: 'month-week-numbers', kind: 'networked', stubKey: 'calendar',
    config: { view: 'month-grid', showWeekNumbers: true },
    expect: count('[role="columnheader"]', 8),
  },
  {
    // Start times are off unless chosen; on, each timed pill leads with one.
    type: 'fullscreen-calendar', name: 'month-show-times', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: { view: 'month-grid', gridShowTimes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-event-id="mm1"] [data-pill-time]')).toHaveText('9a');
      await expect(mod.locator('[data-event-id="mm3"] [data-pill-time]')).toHaveText('1p');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'month-show-times-off', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: { view: 'month-grid', gridShowTimes: false },
    expect: count('[data-pill-time]', 0),
  },
  {
    // One bar over the days, its title once: the rolling grid's first row starts today.
    type: 'fullscreen-calendar', name: 'rolling-multi-day-bars', kind: 'networked', stubKey: 'calendar', stubBody: ROAD_TRIP,
    config: { view: 'rolling', multiDayEvents: 'bars' },
    expect: count('[data-event-id="rt1"]', 1),
  },
  {
    type: 'fullscreen-calendar', name: 'rolling-multi-day-each-day', kind: 'networked', stubKey: 'calendar', stubBody: ROAD_TRIP,
    config: { view: 'rolling', multiDayEvents: 'each-day' },
    expect: count('[data-event-id="rt1"]', 3),
  },
  {
    // In a view that draws one week the number goes in the title.
    type: 'fullscreen-calendar', name: 'week-list-week-number', kind: 'networked', stubKey: 'calendar',
    config: { view: 'week-list', showWeekNumbers: true },
    expect: async (mod) => { await expect(mod.locator('.fsc-header-title')).toHaveText(/^Week \d{1,2} · /); },
  },
  {
    // Cap of 1 with three same-day events forces a "+2 more" overflow row.
    type: 'fullscreen-calendar', name: 'month-max-events', kind: 'networked', stubKey: 'calendar', stubBody: MONTH_MANY,
    config: { view: 'month-grid', monthMaxEventsPerCell: 1 },
    expect: has('+2 more'),
  },
  {
    // startDay monday shifts the grid so the first day-of-week header reads
    // Mon instead of the Sunday default.
    type: 'fullscreen-calendar', name: 'month-start-day', kind: 'networked', stubKey: 'calendar',
    config: { view: 'month-grid', startDay: 'monday' },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"]').first()).toHaveText('Mon');
    },
  },

  // ================= DAY-TIMELINE VIEW =================

  {
    type: 'fullscreen-calendar', name: 'day-hour-window', kind: 'networked', stubKey: 'calendar',
    config: { view: 'day-timeline', dayHourStart: 9, dayHourEnd: 15 },
    // See the schedule-hour-window row: word-bounded so the "now" badge's
    // "10:16 AM" cannot satisfy it.
    expect: async (mod) => { await has('9 AM')(mod); await expect(mod).not.toContainText(/\b6 AM/); },
  },
  {
    // The default event carries location "123 Main St"; hiding locations drops
    // it while the event title stays.
    type: 'fullscreen-calendar', name: 'day-show-location-off', kind: 'networked', stubKey: 'calendar',
    config: { view: 'day-timeline', showLocation: false },
    expect: async (mod) => { await has('Dentist Appointment')(mod); await expect(mod).not.toContainText('123 Main St'); },
  },
  {
    // The one switch reaches the list views too.
    type: 'fullscreen-calendar', name: 'agenda-show-location-off', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', showLocation: false },
    expect: async (mod) => { await has('Dentist Appointment')(mod); await expect(mod).not.toContainText('123 Main St'); },
  },
  {
    type: 'fullscreen-calendar', name: 'agenda-show-location', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', showLocation: true },
    expect: has('123 Main St'),
  },
  {
    type: 'fullscreen-calendar', name: 'day-show-description', kind: 'networked', stubKey: 'calendar', stubBody: DAY_DESC,
    config: { view: 'day-timeline', dayShowDescription: true },
    expect: has('DAYDESC E2E'),
  },

  // ================= AGENDA VIEW =================

  {
    // The +20d event only falls inside the window once agendaDaysAhead exceeds
    // the default 14.
    type: 'fullscreen-calendar', name: 'agenda-days-ahead', kind: 'networked', stubKey: 'calendar', stubBody: AGENDA_RANGE,
    config: { view: 'agenda', agendaDaysAhead: 30 },
    expect: has('AGENDA FAR'),
  },
  {
    // Hiding empty days collapses the window to just the one populated day, so
    // no "No events" placeholder is emitted.
    type: 'fullscreen-calendar', name: 'agenda-hide-empty-days', kind: 'networked', stubKey: 'calendar', stubBody: AGENDA_ONE,
    config: { view: 'agenda', agendaHideEmptyDays: true },
    expect: async (mod) => { await has('AGENDA ONLY')(mod); await expect(mod).not.toContainText('No events'); },
  },
  {
    // agendaShowFinishedToday: an event that ended at 00:01 today is present
    // with the flag and gone from the flag-off companion (same feed), so the
    // row fails if the agenda ever stops filtering finished events.
    type: 'fullscreen-calendar', name: 'agenda-show-finished-today', kind: 'networked', stubKey: 'calendar',
    stubBody: [{ id: 'aft1', title: 'AGENDA ENDED TODAY', start: localIso(0, 0, 0), end: localIso(0, 0, 1), allDay: false, calendarColor: BLUE }],
    pageTime: localIso(0, 12),
    companions: [{ type: 'fullscreen-calendar', config: { view: 'agenda', agendaShowFinishedToday: false } }],
    config: { view: 'agenda', agendaShowFinishedToday: true },
    expect: async (mod, page) => {
      await has('AGENDA ENDED TODAY')(mod);
      const off = page.locator('[data-module-id="companion-0"]');
      await expect(off).toBeVisible();
      await expect(off).not.toContainText('AGENDA ENDED TODAY');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'agenda-show-description', kind: 'networked', stubKey: 'calendar', stubBody: AGENDA_DESC,
    config: { view: 'agenda', agendaShowDescription: true },
    expect: has('AGENDADESC E2E'),
  },
  {
    // Countdown pill on an upcoming timed event; +2 days at noon reads
    // "in 2 days" at any run time (whole-calendar-day diff beyond 24h).
    type: 'fullscreen-calendar', name: 'agenda-show-countdown', kind: 'networked', stubKey: 'calendar', stubBody: COUNTDOWN_EVENT,
    config: { view: 'agenda', showCountdown: true },
    expect: async (mod) => { await has('COUNTDOWN EVENT')(mod); await has('in 2 days')(mod); },
  },
  {
    // All-day rows are countdown-opt-in (whole days to the row's own date).
    type: 'fullscreen-calendar', name: 'agenda-countdown-all-day', kind: 'networked', stubKey: 'calendar', stubBody: ALLDAY_FUTURE,
    config: { view: 'agenda', showCountdown: true, countdownAllDay: true },
    expect: async (mod) => { await has('ALLDAY FUTURE')(mod); await has('in 3 days')(mod); },
  },
  {
    // The default fixture event spans all of today, so it is running at any
    // run time and the progress bar face of the status slot renders.
    type: 'fullscreen-calendar', name: 'week-show-progress-bar', kind: 'networked', stubKey: 'calendar',
    config: { view: 'week-list', showProgressBar: true },
    expect: async (mod) => {
      await expect(mod.locator('[role="progressbar"]').first()).toBeVisible();
    },
  },
  {
    // Custom wording replaces "No events" on every empty day of the window.
    type: 'fullscreen-calendar', name: 'agenda-empty-day-text', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', emptyDayText: 'FREE DAY E2E' },
    expect: async (mod) => { await has('FREE DAY E2E')(mod); await expect(mod).not.toContainText('No events'); },
  },
  {
    // A 14-day agenda window always crosses at least one week start after
    // today, so the "Week of" rule renders. 'weeks' alone keeps the assertion
    // date-proof: with 'weeks-and-months' a month divider takes precedence
    // whenever that week start lands on the 1st, which it did on a Sunday
    // October 25 with November 1 the next Sunday.
    type: 'fullscreen-calendar', name: 'agenda-separators', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', agendaSeparators: 'weeks' },
    expect: has('Week of'),
  },
  {
    // Assert on the legend's own list element, not bare source-name text:
    // AgendaView (and any future view) may render sourceName in event rows,
    // which would make a text-only assertion pass with the legend deleted.
    type: 'fullscreen-calendar', name: 'legend-header', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', showLegend: 'header' },
    expect: async (mod) => {
      await expect(mod.locator('[role="list"][aria-label="Calendar sources"]')).toContainText('Personal');
    },
  },
  {
    // Footer placement of the same legend, on a list view.
    type: 'fullscreen-calendar', name: 'legend-footer', kind: 'networked', stubKey: 'calendar',
    config: { view: 'agenda', showLegend: 'footer' },
    expect: async (mod) => {
      await expect(mod.locator('[role="list"][aria-label="Calendar sources"]')).toContainText('Personal');
    },
  },

  // ================= ROLLING HOURS (schedule + day timeline) =================

  {
    // A rolling window renders its footer strip; the fixed default never does.
    type: 'fullscreen-calendar', name: 'hour-window-rolling', kind: 'networked', stubKey: 'calendar',
    config: { view: 'schedule', hourWindow: 'rolling' },
    expect: async (mod) => {
      await expect(mod.locator('[data-rolling-window]')).toContainText('Showing');
    },
  },
  {
    // The strip names the window, so its span is the configured length at
    // any run time: 4 hours here, modulo the midnight clamp.
    type: 'fullscreen-calendar', name: 'rolling-hours-4', kind: 'networked', stubKey: 'calendar',
    config: { view: 'day-timeline', hourWindow: 'rolling', rollingHours: 4 },
    expect: async (mod) => {
      const strip = mod.locator('[data-rolling-window]');
      await expect(strip).toContainText('Showing');
      const text = (await strip.textContent()) ?? '';
      const m = text.match(/Showing (.+?) – (.+?),/);
      expect(m, text).not.toBeNull();
      const span = (hourOfLabel(m![2].trim()) - hourOfLabel(m![1].trim()) + 24) % 24;
      expect(span).toBe(4);
    },
  },

  // ================= DAY NOTES =================
  // The family's note for a day, written on the phone, drawn on that day in
  // every calendar whose Day notes switch is on (unset = on).

  {
    type: 'calendar', name: 'day-notes-daily', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    config: { viewMode: 'daily', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]').first()).toContainText('E2E DAY NOTE TODAY');
      await expect(mod.locator('[data-day-note]').nth(1)).toContainText('E2E DAY NOTE TOMORROW');
    },
  },
  {
    // Several notes on one day: each is its own line, in the order written.
    type: 'calendar', name: 'day-notes-several-daily', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    seedData: { 0: ['E2E FIRST NOTE', 'E2E SECOND NOTE', 'E2E THIRD NOTE'] },
    config: { viewMode: 'daily', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]')).toHaveText([/E2E FIRST NOTE/, /E2E SECOND NOTE/, /E2E THIRD NOTE/]);
    },
  },
  {
    type: 'fullscreen-calendar', name: 'day-notes-several-month', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    seedData: { 0: ['E2E FIRST NOTE', 'E2E SECOND NOTE'] },
    config: { view: 'month-grid', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]')).toHaveText([/E2E FIRST NOTE/, /E2E SECOND NOTE/]);
      await has('Dentist Appointment')(mod);
    },
  },
  {
    // Off: the events still draw, the notes do not.
    type: 'calendar', name: 'day-notes-off', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    config: { viewMode: 'daily', showDayNotes: false },
    expect: async (mod) => {
      await has('Dentist Appointment')(mod);
      await expect(mod.locator('[data-day-note]')).toHaveCount(0);
    },
  },
  {
    // A day with a note and no events still gets its own heading in the agenda.
    type: 'calendar', name: 'day-notes-agenda-note-only-day', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    seedData: { 3: 'E2E NOTE ONLY DAY' },
    config: { viewMode: 'agenda', showDayNotes: true },
    expect: async (mod) => {
      await has('Dentist Appointment')(mod);
      await expect(mod.locator('[data-day-note]')).toContainText('E2E NOTE ONLY DAY');
    },
  },
  {
    // Taller than the default: a month over six week rows (January 2027) leaves
    // a default card's cells too short for a note, and they draw dots alone.
    type: 'calendar', name: 'day-notes-month', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    size: { w: 540, h: 600 },
    config: { viewMode: 'month', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]').first()).toContainText('E2E DAY NOTE TODAY');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'day-notes-week-list', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    config: { view: 'week-list', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]').first()).toContainText('E2E DAY NOTE TODAY');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'day-notes-schedule', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    config: { view: 'schedule', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[role="columnheader"] [data-day-note]').first()).toContainText('E2E DAY NOTE TODAY');
    },
  },
  {
    // No calendar picked yet: the notes still draw, in place of the setup card.
    type: 'calendar', name: 'day-notes-no-sources', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    settings: { calendar: { googleCalendarIds: [], icalSources: [], daysAhead: 7 } },
    config: { viewMode: 'daily', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]').first()).toContainText('E2E DAY NOTE TODAY');
      await expect(mod).not.toContainText('No calendars picked yet');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'day-notes-no-sources-fullscreen', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    settings: { calendar: { googleCalendarIds: [], icalSources: [], daysAhead: 7 } },
    config: { view: 'week-list', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-note]').first()).toContainText('E2E DAY NOTE TODAY');
      await expect(mod).not.toContainText('No calendars picked yet');
    },
  },
  {
    // Free Time: today's note beside the title, tomorrow's in the Tomorrow list.
    type: 'fullscreen-calendar', name: 'day-notes-free-time', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    config: { view: 'free-time', showDayNotes: true },
    expect: async (mod) => {
      await expect(mod.locator('header [data-day-note]')).toContainText('E2E DAY NOTE TODAY');
      await expect(mod.locator('[data-day-note]').filter({ hasText: 'E2E DAY NOTE TOMORROW' })).toBeVisible();
    },
  },
  {
    type: 'fullscreen-calendar', name: 'day-notes-fullscreen-off', kind: 'networked', stubKey: 'calendar', seed: 'dayNotes',
    config: { view: 'week-list', showDayNotes: false },
    expect: async (mod) => {
      await has('Dentist Appointment')(mod);
      await expect(mod.locator('[data-day-note]')).toHaveCount(0);
    },
  },

  // ================= WEEK LIST HOUSEHOLD ROWS =================

  {
    // Tonight's planned dinner from the shared meals store renders as a meal row.
    type: 'fullscreen-calendar', name: 'week-show-meals', kind: 'networked', stubKey: 'calendar', seed: 'meals',
    config: { view: 'week-list', showMeals: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-meal]').first()).toContainText('Spaghetti Night');
    },
  },
  {
    // One aggregate chore row per day: the seeded daily chore is 0/1 done.
    type: 'fullscreen-calendar', name: 'week-show-chores', kind: 'networked', stubKey: 'calendar', seed: 'chores',
    config: { view: 'week-list', showChores: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-day-chores]').first()).toContainText('0/1');
    },
  },

  // ================= FAMILY GRID =================

  {
    // An event with no source is unclaimed: it lands on the Everyone row.
    type: 'fullscreen-calendar', name: 'family-everyone-row', kind: 'networked', stubKey: 'calendar',
    stubBody: UNCLAIMED_WEEK,
    config: { view: 'family-grid', familyShowEveryoneRow: true },
    expect: async (mod) => { await has('Everyone')(mod); await has('SHARED EVENT')(mod); },
  },
  {
    // With the Everyone row off, unclaimed events have no row and draw nowhere.
    type: 'fullscreen-calendar', name: 'family-everyone-row-off', kind: 'networked', stubKey: 'calendar',
    stubBody: UNCLAIMED_WEEK,
    config: { view: 'family-grid', familyShowEveryoneRow: false },
    expect: async (mod) => { await lacks(TODAY_EEE, 'Everyone')(mod); await expect(mod).not.toContainText('SHARED EVENT'); },
  },
  {
    type: 'fullscreen-calendar', name: 'family-show-description', kind: 'networked', stubKey: 'calendar',
    stubBody: UNCLAIMED_WEEK_DESC,
    config: { view: 'family-grid', familyShowDescription: true },
    expect: async (mod) => { await has('SHARED EVENT')(mod); await has('FAMILY DESC E2E')(mod); await expect(mod).not.toContainText('<p>'); },
  },
  {
    // Every visible chip and the "+N" line stay inside the cell, even with
    // wide-script titles and descriptions that wrap early.
    type: 'fullscreen-calendar', name: 'family-show-description-cjk-fit', kind: 'networked', stubKey: 'calendar',
    stubBody: UNCLAIMED_CJK_DESC,
    config: { view: 'family-grid', familyShowDescription: true },
    expect: async (mod) => {
      const cell = mod.locator('[role="gridcell"]', { hasText: /\+\d+/ }).first();
      const more = cell.getByText(/^\+\d+/);
      await expect(more).toBeVisible();
      const cellBox = (await cell.boundingBox())!;
      const bottom = cellBox.y + cellBox.height + 1;
      for (const chip of await cell.locator('.fsc-event-block').all()) {
        const box = (await chip.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(bottom);
      }
      const moreBox = (await more.boundingBox())!;
      expect(moreBox.y + moreBox.height).toBeLessThanOrEqual(bottom);
      await expect(cell).toContainText('持ち物');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'family-show-description-off', kind: 'networked', stubKey: 'calendar',
    stubBody: UNCLAIMED_WEEK_DESC,
    config: { view: 'family-grid', familyShowDescription: false },
    expect: async (mod) => { await has('SHARED EVENT')(mod); await expect(mod).not.toContainText('FAMILY DESC E2E'); },
  },
  {
    // Family members become rows even when their calendars are empty
    // this week; the stub's 'src-a' event belongs to Alpha Person.
    type: 'fullscreen-calendar', name: 'family-people-rows', kind: 'networked', stubKey: 'calendar',
    stubBody: TOMORROW_MORNING,
    familyMembers: [
      { id: 'p1', name: 'Alpha Person', color: '#db2777' },
      { id: 'p2', name: 'Quiet Person', color: '#059669' },
    ],
    settings: { calendar: {
      googleCalendarIds: ['primary'], icalSources: [icalStub('src-a'), icalStub('src-none')], daysAhead: 7,
      personSources: { p1: ['src-a'], p2: ['src-none'] },
    } },
    config: { view: 'family-grid' },
    expect: async (mod) => {
      await has('Alpha Person')(mod);
      await has('Quiet Person')(mod);
      await expect(mod.locator('[role="rowheader"]')).toHaveCount(2);
    },
  },

  // ================= UP NEXT =================

  {
    // Rows after the hero come from the hero's own day, capped by the count.
    type: 'fullscreen-calendar', name: 'up-next-later-count', kind: 'networked', stubKey: 'calendar',
    stubBody: TOMORROW_MORNING,
    config: { view: 'up-next', upNextLaterCount: 3 },
    expect: async (mod) => { await has('UPNEXT HERO')(mod); await has('LATER EVENT')(mod); },
  },
  {
    // Tomorrow is off so the later-count effect is isolated: with the hero on
    // tomorrow, the Tomorrow section would otherwise re-list what the count hid.
    type: 'fullscreen-calendar', name: 'up-next-later-count-0', kind: 'networked', stubKey: 'calendar',
    stubBody: TOMORROW_MORNING,
    config: { view: 'up-next', upNextLaterCount: 0, upNextShowTomorrow: false },
    expect: lacks('UPNEXT HERO', 'LATER EVENT'),
  },
  {
    // A running event is listed under Earlier while tomorrow's is the hero.
    type: 'fullscreen-calendar', name: 'up-next-show-earlier', kind: 'networked', stubKey: 'calendar',
    stubBody: RUNNING_PLUS_TOMORROW,
    config: { view: 'up-next', upNextShowEarlier: true },
    expect: async (mod) => { await has('UPNEXT HERO')(mod); await has('RUNNING NOW')(mod); },
  },
  {
    type: 'fullscreen-calendar', name: 'up-next-show-earlier-off', kind: 'networked', stubKey: 'calendar',
    stubBody: RUNNING_PLUS_TOMORROW,
    config: { view: 'up-next', upNextShowEarlier: false },
    expect: lacks('UPNEXT HERO', 'RUNNING NOW'),
  },
  {
    // With today's running event as the hero, tomorrow gets its own section.
    type: 'fullscreen-calendar', name: 'up-next-show-tomorrow', kind: 'networked', stubKey: 'calendar',
    stubBody: RUNNING_PLUS_TOMORROW_ALLDAY,
    config: { view: 'up-next', upNextShowTomorrow: true },
    expect: async (mod) => { await has('RUNNING NOW')(mod); await has('TOMORROW ALLDAY')(mod); },
  },
  {
    type: 'fullscreen-calendar', name: 'up-next-show-tomorrow-off', kind: 'networked', stubKey: 'calendar',
    stubBody: RUNNING_PLUS_TOMORROW_ALLDAY,
    config: { view: 'up-next', upNextShowTomorrow: false },
    expect: lacks('RUNNING NOW', 'TOMORROW ALLDAY'),
  },
  {
    // Hero card and a later-row each draw their sanitized description.
    type: 'fullscreen-calendar', name: 'up-next-show-description', kind: 'networked', stubKey: 'calendar',
    stubBody: TOMORROW_MORNING_DESC,
    config: { view: 'up-next', upNextShowDescription: true, upNextLaterCount: 3 },
    expect: async (mod) => {
      await has('UPNEXT HERO DESC E2E')(mod);
      await has('UPNEXT ROW DESC E2E')(mod);
      await expect(mod).not.toContainText('<p>');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'up-next-show-description-off', kind: 'networked', stubKey: 'calendar',
    stubBody: TOMORROW_MORNING_DESC,
    config: { view: 'up-next', upNextShowDescription: false, upNextLaterCount: 3 },
    expect: async (mod) => { await has('UPNEXT HERO')(mod); await expect(mod).not.toContainText('DESC E2E'); },
  },
  {
    // Descriptions never cost the board its last row: when they would push
    // Tomorrow off the bottom, the rows shed theirs and the last Tomorrow
    // row stays inside the module's box.
    type: 'fullscreen-calendar', name: 'up-next-show-description-overflow', kind: 'networked', stubKey: 'calendar',
    stubBody: TOMORROW_PACKED_DESC,
    config: { view: 'up-next', upNextShowDescription: true, upNextLaterCount: 6, upNextShowEarlier: false, upNextShowTomorrow: true },
    expect: async (mod) => {
      const last = mod.locator('[data-event-id="tp12"]');
      await expect(last).toBeVisible();
      const modBox = (await mod.boundingBox())!;
      const lastBox = (await last.boundingBox())!;
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(modBox.y + modBox.height + 1);
      await expect(mod.locator('[data-event-id="tp12"]')).not.toContainText('UPNEXT OVERFLOW DESC');
    },
  },

  // ================= FREE TIME =================

  {
    // The hour axis follows the configured window: a noon start has no 9 AM label.
    // The negative patterns exclude a preceding digit: the view's own header
    // prints the wall clock, so a bare /9 AM/ also matches "10:09 AM" and the
    // assertion turns into a once-an-hour flake.
    type: 'fullscreen-calendar', name: 'free-time-hours', kind: 'networked', stubKey: 'calendar',
    config: { view: 'free-time', freeTimeHourStart: 12, freeTimeHourEnd: 18 },
    expect: async (mod) => { await matches(/12 PM/)(mod); await notMatches(/(?<!\d)9 AM/)(mod); await notMatches(/(?<!\d)8 PM/)(mod); },
  },
  {
    // Free gaps are hatched spans; the all-day-spanning stub event leaves none.
    type: 'fullscreen-calendar', name: 'free-time-end-hour', kind: 'networked', stubKey: 'calendar',
    config: { view: 'free-time', freeTimeHourStart: 7, freeTimeHourEnd: 12 },
    expect: async (mod) => { await matches(/11 AM/)(mod); await notMatches(/(?<!\d)1 PM/)(mod); },
  },
  {
    type: 'fullscreen-calendar', name: 'free-time-show-tomorrow', kind: 'networked', stubKey: 'calendar',
    config: { view: 'free-time', freeTimeShowTomorrow: true },
    expect: matches(/Tomorrow/),
  },
  {
    type: 'fullscreen-calendar', name: 'free-time-show-tomorrow-off', kind: 'networked', stubKey: 'calendar',
    config: { view: 'free-time', freeTimeShowTomorrow: false },
    expect: async (mod) => { await has('Today')(mod); await notMatches(/Tomorrow/)(mod); },
  },

  // ================= ROLLING WEEKS VIEW =================

  {
    // The rolling view anchors row 1 at today: at 2 weeks a day+13 event
    // renders, a day+15 one does not.
    type: 'fullscreen-calendar', name: 'rolling-view', kind: 'networked', stubKey: 'calendar',
    stubBody: [
      { id: 'frw-1', title: 'FSC ROLLING', start: localIso(0, 9, 0), end: localIso(0, 10, 0), allDay: false },
      { id: 'frw-2', title: 'FSC INWIN', start: localIso(13, 9, 0), end: localIso(13, 10, 0), allDay: false },
      { id: 'frw-3', title: 'FSC OUTWIN', start: localIso(15, 9, 0), end: localIso(15, 10, 0), allDay: false },
    ],
    config: { view: 'rolling', rollingWeeksToShow: 2 },
    expect: async (mod) => {
      await expect(mod).toContainText('FSC ROLLING');
      await expect(mod).toContainText('FSC INWIN');
      await expect(mod).not.toContainText('FSC OUTWIN');
    },
  },
  {
    // rollingWeeksToShow bounds the rows: 1 week drops a day+10 event the
    // 6-week default would show.
    type: 'fullscreen-calendar', name: 'rolling-weeks-to-show', kind: 'networked', stubKey: 'calendar',
    stubBody: [
      { id: 'frwt-1', title: 'FSC NEAR', start: localIso(0, 9, 0), end: localIso(0, 10, 0), allDay: false },
      { id: 'frwt-2', title: 'FSC FARWEEK', start: localIso(10, 9, 0), end: localIso(10, 10, 0), allDay: false },
    ],
    config: { view: 'rolling', rollingWeeksToShow: 1 },
    expect: lacks('FSC NEAR', 'FSC FARWEEK'),
  },

  // ================= MULTI-WEEK GRID VIEW =================

  {
    // Whole weeks from the week today is in: at 2 weeks today and a day+7
    // event (always next week's row) render, a day+14 one (the third week)
    // does not.
    type: 'fullscreen-calendar', name: 'multi-week-view', kind: 'networked', stubKey: 'calendar',
    stubBody: [
      { id: 'fmw-1', title: 'FSC THISWEEK', start: localIso(0, 9, 0), end: localIso(0, 10, 0), allDay: false },
      { id: 'fmw-2', title: 'FSC NEXTWEEK', start: localIso(7, 9, 0), end: localIso(7, 10, 0), allDay: false },
      { id: 'fmw-3', title: 'FSC THIRDWEEK', start: localIso(14, 9, 0), end: localIso(14, 10, 0), allDay: false },
    ],
    config: { view: 'multi-week', weeksToShow: 2 },
    expect: async (mod) => {
      await expect(mod).toContainText('FSC THISWEEK');
      await expect(mod).toContainText('FSC NEXTWEEK');
      await expect(mod).not.toContainText('FSC THIRDWEEK');
      await expect(mod.getByRole('gridcell')).toHaveCount(14);
    },
  },

  // ================= NAME TAGS, COLOR KEY MODES, PEOPLE FILTER (both modules) =================
  // Three people on the roster: Alpha owns src-a, Beta owns src-b, Quiet owns
  // nothing; 'src-shared' belongs to nobody. Kids = Alpha only, so a group
  // filter proves the roster expansion and not just a member id.
  {
    // Two first names that start alike: each tag grows past the shared
    // letters, so the two people never read the same.
    type: 'fullscreen-calendar', name: 'name-tags', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: COLLIDING_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { view: 'agenda', showNameTags: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-event-marker="tag"][data-name-tag="p1"]')).toHaveText('Alp');
      await expect(mod.locator('[data-event-marker="tag"][data-name-tag="p2"]')).toHaveText('Alm');
      await expect(mod.locator('[data-event-id="ps3"] [data-event-marker="tag"]')).toHaveCount(0);
    },
  },
  {
    type: 'fullscreen-calendar', name: 'legend-mode-groups', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { view: 'agenda', showLegend: 'footer', legendMode: 'groups' },
    expect: async (mod) => {
      const key = mod.locator('[role="list"][aria-label="Calendar sources"]');
      await expect(key.locator('[data-legend-kind="group"]')).toContainText('Kids');
      // Alpha's one-letter dot, then the group's name.
      await expect(key.locator('[data-legend-kind="group"]')).toHaveText('AKids');
      await expect(key.locator('[data-legend-kind="person"]')).toContainText('Beta Person');
      await expect(key.locator('[data-legend-kind="everyone"]')).toContainText('Everyone');
      await expect(key).not.toContainText('Alpha Person');
    },
  },
  {
    type: 'fullscreen-calendar', name: 'people-filter-group', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { view: 'agenda', peopleFilter: { memberIds: [], groupIds: ['g-kids'], includeShared: false } },
    expect: async (mod) => {
      await has('ALPHA EVENT')(mod);
      await expect(mod).not.toContainText('BETA EVENT');
      await expect(mod).not.toContainText('SHARED EVENT');
    },
  },
  {
    type: 'calendar', name: 'name-tags', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { viewMode: 'agenda', showNameTags: true },
    expect: async (mod) => {
      // A first letter nobody else on the roster shares is the whole tag.
      await expect(mod.locator('[data-event-marker="tag"][data-name-tag="p1"]')).toHaveText('A');
      await expect(mod.locator('[data-event-id="ps3"] [data-event-marker="tag"]')).toHaveCount(0);
    },
  },
  {
    type: 'calendar', name: 'legend-mode-people', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { viewMode: 'agenda', showLegend: 'footer', legendMode: 'people' },
    expect: async (mod) => {
      const key = mod.locator('[role="list"][aria-label="Calendar sources"]');
      await expect(key.locator('[data-legend-kind="person"]')).toContainText(['Alpha Person', 'Beta Person']);
      await expect(key.locator('[data-legend-kind="everyone"]')).toContainText('Everyone');
    },
  },
  {
    type: 'calendar', name: 'people-filter-shared', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { viewMode: 'agenda', peopleFilter: { memberIds: ['p2'], groupIds: [], includeShared: true } },
    expect: async (mod) => {
      await has('BETA EVENT')(mod);
      await has('SHARED EVENT')(mod);
      await expect(mod).not.toContainText('ALPHA EVENT');
    },
  },
  {
    // The per-person views draw only the chosen people, not the whole roster.
    type: 'fullscreen-calendar', name: 'people-filter-person-views', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { view: 'free-time', peopleFilter: { memberIds: ['p1'], groupIds: [], includeShared: true } },
    expect: async (mod) => {
      await has('Alpha Person')(mod);
      await expect(mod).not.toContainText('Beta Person');
    },
  },
  {
    // Up Next carries the tag on the hero's source line.
    type: 'fullscreen-calendar', name: 'up-next-name-tags', kind: 'networked', stubKey: 'calendar',
    stubBody: PEOPLE_EVENTS, familyMembers: PEOPLE_ROSTER, familyGroups: PEOPLE_GROUPS, settings: PEOPLE_SETTINGS,
    config: { view: 'up-next', showNameTags: true },
    expect: async (mod) => {
      await expect(mod.locator('[data-event-marker="tag"][data-name-tag="p1"]').first()).toBeVisible();
    },
  },
];

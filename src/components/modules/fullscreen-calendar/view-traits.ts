import { addDays, endOfWeek, startOfDay, startOfWeek } from 'date-fns';
import { CalendarClock, CalendarRange, Columns3, Grid3X3, Hourglass, List, ScrollText, Users, Zap, type LucideIcon } from 'lucide-react';
import { formatDateSync, formatDayRange, fullDateHeading } from '@/i18n';
import type { TranslateFn } from '@/i18n';
import { clampAgendaDays, clampRollingWeeks, clampWeeksToShow, weekStartsOnFor } from '@/lib/calendar-utils';
import { weekNumberFor } from '@/lib/week-number';
import { viewDayWindow } from '@/lib/calendar-legend';
import type { FullscreenCalendarConfig, FullscreenCalendarView, WeatherPlacement } from '@/types/config';
import { scheduleColumnCount, scheduleFirstDay } from './view-support';

/**
 * Everything that varies per fullscreen-calendar view, in one exhaustive
 * registry. The header title, icon, empty-state wording, legend window,
 * weather surfaces, and the editor's view-gated settings all read from
 * here, so adding a view (or changing what one draws) is a type error at
 * every site that matters instead of a scattered switch hunt.
 */

export interface ViewTitleCtx {
  today: Date;
  /** The day the view draws from after the look-ahead arrows (see CalendarViewProps); `today` when absent. */
  anchor?: Date;
  t: TranslateFn;
  locale: string;
  config: FullscreenCalendarConfig;
  /** Module pixel width: the schedule view auto-fits its column count from it. */
  scaleWidth: number;
  scaleHeight: number;
}

export interface ViewWindowCtx {
  today: Date;
  /** The day the view draws from after the look-ahead arrows (see CalendarViewProps); `today` when absent. */
  anchor?: Date;
  weekStartsOn: 0 | 1;
  config: FullscreenCalendarConfig;
  scaleWidth: number;
  scaleHeight: number;
}

export interface ViewTraits {
  icon: LucideIcon;
  /** View badge label in the module header. */
  labelKey: string;
  /** EmptyState wording when the feed is genuinely empty (not an outage). */
  emptyKey: string;
  /** Has an hour axis (hour window, now line, overlap settings apply). */
  isTimeGrid: boolean;
  /** Scrolling list shape (countdown / progress / empty-day-text settings apply). */
  isListView: boolean;
  /** People as rows: driven by Settings > Calendar > People. */
  isPersonView: boolean;
  /** Today is the whole board: no today highlight or weekend shade to configure. */
  isSingleDay: boolean;
  /** Which weather surfaces the view can draw (day headers / event rows). */
  weather: { days: boolean; events: boolean };
  /** The module header title: the period the view draws, stepped or not. */
  headerTitle(ctx: ViewTitleCtx): string;
  /** Half-open day range the view draws, scoping the legend and the look-ahead fetch. */
  legendWindow(ctx: ViewWindowCtx): { start: Date; end: Date };
}

/** "March 2 – 8, 2026" for the week containing `today`, in the language's own
 *  order ("2.–8. März 2026"); both month names when the week crosses a month,
 *  both full dates when it crosses a year. */
function weekRangeTitle(today: Date, weekStartsOn: 0 | 1, locale: string): string {
  return formatDayRange(startOfWeek(today, { weekStartsOn }), endOfWeek(today, { weekStartsOn }), locale);
}

/**
 * A week-shaped view's title with its week number in front when the Week
 * numbers switch is on: "Week 25 · June 14 – 20, 2026". `weekStart` is the
 * first day drawn, which is a first day of the week in every caller, so the
 * number is the one the Month grid prints beside that row.
 */
function withWeekNumber(title: string, weekStart: Date, { config, t }: Pick<ViewTitleCtx, 'config' | 't'>): string {
  if (config.showWeekNumbers !== true) return title;
  return `${t('fullscreen-calendar.weekNumber', { number: weekNumberFor(weekStart, config.startDay) })} · ${title}`;
}

/** The views whose title can carry a week number. */
function titleShowsWeekNumber(config: Pick<FullscreenCalendarConfig, 'view' | 'scheduleStartAnchor'>): boolean {
  return config.view === 'week-list' || config.view === 'family-grid'
    || (config.view === 'schedule' && config.scheduleStartAnchor === 'start-of-week');
}

type WeekShapeConfig = Pick<FullscreenCalendarConfig, 'view' | 'scheduleStartAnchor' | 'agendaSeparators'>;

/** Whether a view can print week numbers: down the side of the Month and Multi-week grids, or in a week-shaped title. */
export function viewShowsWeekNumbers(config: WeekShapeConfig): boolean {
  return config.view === 'month-grid' || config.view === 'multi-week' || titleShowsWeekNumber(config);
}

/**
 * Whether a view draws from the week's first day: the week and month views,
 * a Schedule that starts on it, and an Agenda once it separates weeks.
 */
export function viewUsesWeekStart(config: WeekShapeConfig): boolean {
  return viewShowsWeekNumbers(config) || (config.view === 'agenda' && (config.agendaSeparators ?? 'none') !== 'none');
}

/** "September 11 – October 22, 2026" for the rolling window starting at
 *  `today` (`weeks` rows of 7), with the same rules as the week title. Exported so
 *  the view's aria label and the trait share one string. */
export function rollingRangeTitle(today: Date, weeks: number, locale: string): string {
  const start = startOfDay(today);
  return formatDayRange(start, addDays(start, weeks * 7 - 1), locale);
}

/** "December 21, 2026 – January 31, 2027" for the multi-week grid: `weeks`
 *  whole weeks from the first day of the week `today` is in. Exported so the
 *  view's aria label and the trait share one string. */
export function multiWeekRangeTitle(today: Date, weeks: number, weekStartsOn: 0 | 1, locale: string): string {
  const start = startOfWeek(today, { weekStartsOn });
  return formatDayRange(start, addDays(start, weeks * 7 - 1), locale);
}

/** The schedule view's resolved first column and column count: the same
 *  numbers the view itself derives, shared by its title and legend window. */
function scheduleGeometry(today: Date, anchor: Date, config: FullscreenCalendarConfig, scaleWidth: number, scaleHeight: number): { start: Date; count: number } {
  return {
    start: scheduleFirstDay(today, anchor, config),
    count: scheduleColumnCount(config, scaleWidth, scaleHeight),
  };
}

export const VIEW_TRAITS: Record<FullscreenCalendarView, ViewTraits> = {
  schedule: {
    icon: Columns3,
    labelKey: 'fullscreen-calendar.viewLabels.schedule',
    emptyKey: 'fullscreen-calendar.noEventsThisWeek',
    isTimeGrid: true, isListView: false, isPersonView: false, isSingleDay: false,
    weather: { days: true, events: false },
    headerTitle({ today, anchor = today, t, locale, config, scaleWidth, scaleHeight }) {
      // The range starts at the anchor-resolved first column, which is only
      // `today` for the default anchor.
      const { start, count } = scheduleGeometry(today, anchor, config, scaleWidth, scaleHeight);
      const title = formatDayRange(start, addDays(start, count - 1), locale);
      // A board that starts on the week's first day is a week (or the first
      // days of one); one that starts on today or the weekend is not. Stepped
      // by fewer than seven columns it starts mid-week, and has no one number.
      const startsWeek = titleShowsWeekNumber(config) && start.getDay() === weekStartsOnFor(config.startDay);
      return startsWeek ? withWeekNumber(title, start, { config, t }) : title;
    },
    legendWindow({ today, anchor = today, weekStartsOn, config, scaleWidth, scaleHeight }) {
      const { start, count } = scheduleGeometry(today, anchor, config, scaleWidth, scaleHeight);
      return viewDayWindow({ kind: 'days', today, weekStartsOn, start, count });
    },
  },
  'week-list': {
    icon: List,
    labelKey: 'fullscreen-calendar.viewLabels.weekList',
    emptyKey: 'fullscreen-calendar.noEventsThisWeek',
    isTimeGrid: false, isListView: true, isPersonView: false, isSingleDay: false,
    weather: { days: true, events: true },
    headerTitle: ({ today, anchor = today, t, locale, config }) => {
      const weekStartsOn = weekStartsOnFor(config.startDay);
      return withWeekNumber(weekRangeTitle(anchor, weekStartsOn, locale), startOfWeek(anchor, { weekStartsOn }), { config, t });
    },
    legendWindow: ({ today, anchor = today, weekStartsOn }) => viewDayWindow({ kind: 'week', today: anchor, weekStartsOn }),
  },
  'month-grid': {
    icon: Grid3X3,
    labelKey: 'fullscreen-calendar.viewLabels.monthGrid',
    emptyKey: 'fullscreen-calendar.noEventsThisMonth',
    isTimeGrid: false, isListView: false, isPersonView: false, isSingleDay: false,
    weather: { days: false, events: false },
    headerTitle: ({ today, anchor = today, locale }) => formatDateSync(anchor, 'LLLL yyyy', { locale }),
    legendWindow: ({ today, anchor = today, weekStartsOn }) => viewDayWindow({ kind: 'month-grid', today: anchor, weekStartsOn }),
  },
  'day-timeline': {
    icon: CalendarClock,
    labelKey: 'fullscreen-calendar.viewLabels.dayTimeline',
    emptyKey: 'fullscreen-calendar.noEventsToday',
    isTimeGrid: true, isListView: false, isPersonView: false, isSingleDay: true,
    weather: { days: false, events: false },
    headerTitle: ({ today, anchor = today, locale }) => fullDateHeading(anchor, locale),
    legendWindow: ({ today, anchor = today, weekStartsOn }) => viewDayWindow({ kind: 'days', today: anchor, weekStartsOn, count: 1 }),
  },
  agenda: {
    icon: ScrollText,
    labelKey: 'fullscreen-calendar.viewLabels.agenda',
    emptyKey: 'fullscreen-calendar.noUpcomingEvents',
    isTimeGrid: false, isListView: true, isPersonView: false, isSingleDay: false,
    weather: { days: true, events: true },
    // "Upcoming" from today; stepped to other days, the days it lists.
    headerTitle: ({ today, anchor = today, t, locale, config }) => (anchor.getTime() === today.getTime()
      ? t('fullscreen-calendar.headerUpcoming')
      : formatDayRange(anchor, addDays(anchor, clampAgendaDays(config.agendaDaysAhead) - 1), locale)),
    legendWindow: ({ today, anchor = today, weekStartsOn, config }) =>
      viewDayWindow({ kind: 'days', today: anchor, weekStartsOn, count: clampAgendaDays(config.agendaDaysAhead) }),
  },
  'family-grid': {
    icon: Users,
    labelKey: 'fullscreen-calendar.viewLabels.familyGrid',
    emptyKey: 'fullscreen-calendar.noEventsThisWeek',
    isTimeGrid: false, isListView: false, isPersonView: true, isSingleDay: false,
    weather: { days: true, events: false },
    headerTitle: ({ today, anchor = today, t, locale, config }) => {
      const weekStartsOn = weekStartsOnFor(config.startDay);
      return withWeekNumber(weekRangeTitle(anchor, weekStartsOn, locale), startOfWeek(anchor, { weekStartsOn }), { config, t });
    },
    legendWindow: ({ today, anchor = today, weekStartsOn }) => viewDayWindow({ kind: 'week', today: anchor, weekStartsOn }),
  },
  'up-next': {
    icon: Zap,
    labelKey: 'common.upNext',
    emptyKey: 'fullscreen-calendar.noUpcomingEvents',
    isTimeGrid: false, isListView: false, isPersonView: false, isSingleDay: true,
    weather: { days: false, events: true },
    headerTitle: ({ t }) => t('common.upNext'),
    // The up-next hero can sit on any future day (its feed is forward-
    // unbounded), so its legend scopes to everything from today on.
    legendWindow: ({ today }) => ({ start: today, end: addDays(today, 366) }),
  },
  'free-time': {
    icon: Hourglass,
    labelKey: 'fullscreen-calendar.viewLabels.freeTime',
    emptyKey: 'fullscreen-calendar.noEventsToday',
    isTimeGrid: false, isListView: false, isPersonView: true, isSingleDay: true,
    weather: { days: false, events: false },
    headerTitle: ({ t }) => t('fullscreen-calendar.headerFreeTime'),
    legendWindow: ({ today, weekStartsOn, config }) =>
      viewDayWindow({ kind: 'days', today, weekStartsOn, count: config.freeTimeShowTomorrow !== false ? 2 : 1 }),
  },
  rolling: {
    icon: CalendarRange,
    labelKey: 'fullscreen-calendar.viewLabels.rolling',
    emptyKey: 'fullscreen-calendar.noUpcomingEvents',
    isTimeGrid: false, isListView: false, isPersonView: false, isSingleDay: false,
    weather: { days: false, events: false },
    headerTitle: ({ today, anchor = today, locale, config }) =>
      rollingRangeTitle(anchor, clampRollingWeeks(config.rollingWeeksToShow), locale),
    legendWindow: ({ today, anchor = today, weekStartsOn, config }) =>
      viewDayWindow({ kind: 'days', today: anchor, weekStartsOn, count: clampRollingWeeks(config.rollingWeeksToShow) * 7 }),
  },
  'multi-week': {
    icon: CalendarRange,
    labelKey: 'fullscreen-calendar.viewLabels.multiWeek',
    emptyKey: 'fullscreen-calendar.noUpcomingEvents',
    isTimeGrid: false, isListView: false, isPersonView: false, isSingleDay: false,
    weather: { days: false, events: false },
    headerTitle: ({ today, anchor = today, locale, config }) =>
      multiWeekRangeTitle(anchor, clampWeeksToShow(config.weeksToShow), weekStartsOnFor(config.startDay), locale),
    legendWindow: ({ today, anchor = today, weekStartsOn, config }) =>
      viewDayWindow({ kind: 'weeks', today: anchor, weekStartsOn, count: clampWeeksToShow(config.weeksToShow) }),
  },
};

/** Traits for a view, tolerant of junk in a hand-edited config.json. */
export function viewTraits(view: string | undefined): ViewTraits {
  return VIEW_TRAITS[view as FullscreenCalendarView] ?? VIEW_TRAITS.schedule;
}

/**
 * The configured weather placement. Every calendar carries one since schema
 * 17; a hand-edited calendar without it reads the registry default, the
 * header pill. Shared by the module and the editor config section.
 */
export function resolveWeatherPlacement(
  config: Pick<FullscreenCalendarConfig, 'weatherPlacement'>,
): WeatherPlacement {
  return config.weatherPlacement ?? 'header';
}

/**
 * The placement a given view actually renders. Placements carry across view
 * switches (the module keeps one config), so a value the current view has no
 * surface for must degrade to the header pill, never to nothing: "I picked
 * a weather option and weather vanished" is the failure mode this prevents.
 * The stored config is untouched; switching back restores the richer
 * placement.
 */
export function effectiveWeatherPlacement(
  view: FullscreenCalendarView,
  config: Pick<FullscreenCalendarConfig, 'weatherPlacement'>,
): WeatherPlacement {
  const resolved = resolveWeatherPlacement(config);
  if (resolved === 'off' || resolved === 'header') return resolved;
  const { days, events } = viewTraits(view).weather;
  if (resolved === 'days') return days ? 'days' : 'header';
  if (resolved === 'events') return events ? 'events' : 'header';
  // days-and-events: keep whichever surfaces this view has, in either
  // combination. Falling through to the header pill when the view can draw
  // one of the two would make the richer setting show less than the
  // narrower one (up-next draws event weather but no day headers).
  if (days && events) return 'days-and-events';
  if (days) return 'days';
  if (events) return 'events';
  return 'header';
}

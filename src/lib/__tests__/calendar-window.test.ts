import { describe, it, expect } from 'vitest';
import { addDays, addWeeks, endOfMonth, endOfWeek, startOfDay, startOfMonth, startOfWeek } from 'date-fns';
import { borrowedViewReach, getCalendarFetchWindow } from '@/lib/calendar-window';
import { getModuleDefinition } from '@/lib/module-registry';
import { CALENDAR_CARD_VIEW_ORDER, FULLSCREEN_CALENDAR_VIEW_ORDER, wallSwitchedConfig, wallViewChoices } from '@/lib/calendar-wall-switch';
import { buildCalendarUrl, googleCalendarIdList, hasAnyCalendarSource, hasCalendarFeedSources } from '@/lib/calendar-sources';
import type { CalendarConfig, CalendarSettings, FullscreenCalendarConfig, ModuleInstance, ModuleType, Screen } from '@/types/config';

function makeModule(type: ModuleType, config: Record<string, unknown>, enabled?: boolean): ModuleInstance {
  return {
    id: `${type}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    enabled,
    position: { x: 0, y: 0 },
    size: { w: 400, h: 300 },
    zIndex: 0,
    config,
    style: {} as ModuleInstance['style'],
  };
}

function makeScreen(modules: ModuleInstance[]): Screen {
  return { id: 's1', name: 'Screen 1', backgroundImage: '', modules };
}

// Mid-month reference time: Wednesday July 15, 2026, 10:30 local
const NOW = new Date(2026, 6, 15, 10, 30, 0);
const DAYS_AHEAD = 7;

describe('getCalendarFetchWindow', () => {
  /* A calendar stepped away from now (look-ahead arrows) needs the days it may still show. */
  it('reaches as far as a stepped calendar may show, in both directions', () => {
    const week = [makeScreen([makeModule('calendar', { viewMode: 'week' })])];
    const reach = { start: new Date(2026, 4, 17), end: new Date(2026, 8, 13) };
    const win = getCalendarFetchWindow(week, NOW, DAYS_AHEAD, reach)!;
    expect(win.timeMin).toBe(addDays(reach.start, -1).toISOString());
    expect(win.timeMax).toBe(addDays(reach.end, 1).toISOString());
    // On its own, an upcoming-only list still gets a window when it is the one stepping.
    const daily = [makeScreen([makeModule('calendar', { viewMode: 'daily' })])];
    expect(getCalendarFetchWindow(daily, NOW, DAYS_AHEAD)).toBeNull();
    expect(getCalendarFetchWindow(daily, NOW, DAYS_AHEAD, reach)).not.toBeNull();
    // A reach inside the usual window changes nothing.
    const inside = { start: startOfWeek(NOW), end: addDays(startOfWeek(NOW), 7) };
    expect(getCalendarFetchWindow(week, NOW, DAYS_AHEAD, inside)).toEqual(getCalendarFetchWindow(week, NOW, DAYS_AHEAD));
  });

  it('leaves a multi-month that only draws dates out of the fetch', () => {
    const plain = [makeScreen([makeModule('multi-month', { monthCount: 3, startDay: 'sunday' })])];
    expect(getCalendarFetchWindow(plain, NOW, DAYS_AHEAD)).toBeNull();
  });

  it('fetches every day a multi-month marks or opens, through the last grid row of its last month', () => {
    for (const config of [{ showEventMarks: true }, { eventTapDetails: true }]) {
      const screens = [makeScreen([makeModule('multi-month', { monthCount: 3, startDay: 'monday', ...config })])];
      const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD)!;
      // July 2026 starts on a Wednesday: the Monday grid opens on June 29.
      const gridStart = startOfWeek(startOfMonth(NOW), { weekStartsOn: 1 });
      expect(win.timeMin).toBe(addDays(gridStart, -1).toISOString());
      // September's grid opens on Monday August 31 and always draws six rows.
      const lastGridStart = startOfWeek(new Date(2026, 8, 1), { weekStartsOn: 1 });
      expect(win.timeMax).toBe(addDays(lastGridStart, 6 * 7 + 1).toISOString());
    }
  });

  it('returns null when no calendar modules are present', () => {
    const screens = [makeScreen([makeModule('clock', {}), makeModule('weather', {})])];
    expect(getCalendarFetchWindow(screens, NOW, DAYS_AHEAD)).toBeNull();
  });

  it('returns null for upcoming-only calendar views (daily, compact agenda)', () => {
    const screens = [makeScreen([
      makeModule('calendar', { viewMode: 'daily' }),
      makeModule('calendar', { viewMode: 'agenda' }),
    ])];
    expect(getCalendarFetchWindow(screens, NOW, DAYS_AHEAD)).toBeNull();
  });

  it('fetches through the last day the fullscreen agenda draws', () => {
    // The agenda draws 14 days by default; the 7-day server default left
    // days 8 to 14 reading "No events" whatever was on them.
    const today = startOfDay(NOW);
    const byDefault = getCalendarFetchWindow([makeScreen([makeModule('fullscreen-calendar', { view: 'agenda' })])], NOW, DAYS_AHEAD);
    expect(byDefault!.timeMin).toBe(addDays(today, -1).toISOString());
    expect(byDefault!.timeMax).toBe(addDays(today, 14 + 1).toISOString());
    const thirty = getCalendarFetchWindow(
      [makeScreen([makeModule('fullscreen-calendar', { view: 'agenda', agendaDaysAhead: 30 })])], NOW, DAYS_AHEAD,
    );
    expect(thirty!.timeMax).toBe(addDays(today, 30 + 1).toISOString());
  });

  it('keeps tomorrow inside the fetch for free time when daysAhead is 1', () => {
    const win = getCalendarFetchWindow([makeScreen([makeModule('fullscreen-calendar', { view: 'free-time' })])], NOW, 1);
    expect(win!.timeMax).toBe(addDays(startOfDay(NOW), 2 + 1).toISOString());
  });

  it('widens to padded start-of-today for agenda with agendaShowFinishedToday', () => {
    // Same fromStartOfToday window as the fullscreen day-timeline branch.
    const screens = [makeScreen([
      makeModule('calendar', { viewMode: 'agenda', agendaShowFinishedToday: true }),
    ])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    expect(win).not.toBeNull();
    expect(win!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
    expect(win!.timeMax).toBeNull();
  });

  it.each([
    ['dimPastEvents', { viewMode: 'daily', dimPastEvents: true }],
    ['showNowRule', { viewMode: 'daily', showNowRule: true }],
  ])('widens to padded start-of-today for the daily view with %s', (_label, config) => {
    // Both toggles exist to show today's already-ended events (dimmed, above
    // the now rule). Those rows only exist if the fetch starts at midnight;
    // the module's own keepFinishedToday gate can't recover what was never
    // fetched.
    const win = getCalendarFetchWindow([makeScreen([makeModule('calendar', config)])], NOW, DAYS_AHEAD);
    expect(win).not.toBeNull();
    expect(win!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
    expect(win!.timeMax).toBeNull();
  });

  it('leaves the daily view on the server default when neither toggle is on', () => {
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'daily', dimPastEvents: false, showNowRule: false })])];
    expect(getCalendarFetchWindow(screens, NOW, DAYS_AHEAD)).toBeNull();
  });

  it('fetches through the last column of a daily view that outruns the default', () => {
    // 14 columns against a 7-day default left columns 9 to 14 reading
    // "No events" unless a grid elsewhere on the display widened the fetch.
    const today = startOfDay(NOW);
    const long = getCalendarFetchWindow([makeScreen([makeModule('calendar', { viewMode: 'daily', daysToShow: 14 })])], NOW, DAYS_AHEAD);
    expect(long!.timeMin).toBe(addDays(today, -1).toISOString());
    expect(long!.timeMax).toBe(addDays(today, 14 + 1).toISOString());
    // Today plus daysAhead more days is what the default already covers.
    const covered = [makeScreen([makeModule('calendar', { viewMode: 'daily', daysToShow: DAYS_AHEAD + 1 })])];
    expect(getCalendarFetchWindow(covered, NOW, DAYS_AHEAD)).toBeNull();
    const oneOver = [makeScreen([makeModule('calendar', { viewMode: 'daily', daysToShow: DAYS_AHEAD + 2 })])];
    expect(getCalendarFetchWindow(oneOver, NOW, DAYS_AHEAD)!.timeMax).toBe(addDays(today, DAYS_AHEAD + 2 + 1).toISOString());
    // A short default makes even the three-column default outrun it.
    const short = getCalendarFetchWindow([makeScreen([makeModule('calendar', { viewMode: 'daily' })])], NOW, 1);
    expect(short!.timeMax).toBe(addDays(today, 3 + 1).toISOString());
  });

  it('widens to padded start-of-today for a fullscreen agenda with agendaShowFinishedToday', () => {
    const screens = [makeScreen([
      makeModule('fullscreen-calendar', { view: 'agenda', agendaShowFinishedToday: true }),
    ])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    expect(win).not.toBeNull();
    expect(win!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
  });

  it('widens to the padded month grid for a calendar module in month view', () => {
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'month' })])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    expect(win).not.toBeNull();
    const gridStart = startOfWeek(startOfMonth(NOW), { weekStartsOn: 0 });
    // Half-open grid end (midnight after the last cell) + one day of padding.
    const gridEnd = addDays(startOfDay(endOfWeek(endOfMonth(NOW), { weekStartsOn: 0 })), 1);
    expect(win!.timeMin).toBe(addDays(gridStart, -1).toISOString());
    // Grid end (padded) is beyond now + 7 days, so timeMax is sent
    expect(win!.timeMax).toBe(addDays(gridEnd, 1).toISOString());
  });

  it('widens to the padded month grid for fullscreen month-grid view', () => {
    const screens = [makeScreen([makeModule('fullscreen-calendar', { view: 'month-grid' })])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const gridStart = startOfWeek(startOfMonth(NOW), { weekStartsOn: 0 });
    expect(win!.timeMin).toBe(addDays(gridStart, -1).toISOString());
  });

  it('uses a Sunday-start week for the calendar module week view', () => {
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'week' })])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const weekStart = startOfWeek(NOW, { weekStartsOn: 0 });
    expect(win!.timeMin).toBe(addDays(weekStart, -1).toISOString());
    // Week end + padding is within now + 7 days → server default retained
    expect(win!.timeMax).toBeNull();
  });

  it('widens to weeksToShow weeks for the multi-week view, always sending timeMax', () => {
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'multi-week', weeksToShow: 4 })])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const weekStart = startOfWeek(NOW, { weekStartsOn: 0 });
    expect(win!.timeMin).toBe(addDays(weekStart, -1).toISOString());
    // 4 weeks (28 days) always exceeds the 7-day server default, so timeMax is sent
    expect(win!.timeMax).toBe(addDays(addWeeks(weekStart, 4), 1).toISOString());
  });

  it('defaults the multi-week window to 6 weeks when weeksToShow is unset', () => {
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'multi-week' })])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const weekStart = startOfWeek(NOW, { weekStartsOn: 0 });
    expect(win!.timeMax).toBe(addDays(addWeeks(weekStart, 6), 1).toISOString());
  });

  it('uses a Sunday-start week for fullscreen week-list view by default', () => {
    const screens = [makeScreen([makeModule('fullscreen-calendar', { view: 'week-list' })])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const weekStart = startOfWeek(NOW, { weekStartsOn: 0 });
    expect(win!.timeMin).toBe(addDays(weekStart, -1).toISOString());
  });

  it('honors startDay monday for the fullscreen week-list and month-grid views', () => {
    const weekWin = getCalendarFetchWindow(
      [makeScreen([makeModule('fullscreen-calendar', { view: 'week-list', startDay: 'monday' })])], NOW, DAYS_AHEAD,
    );
    const weekStart = startOfWeek(NOW, { weekStartsOn: 1 });
    expect(weekWin!.timeMin).toBe(addDays(weekStart, -1).toISOString());

    const monthWin = getCalendarFetchWindow(
      [makeScreen([makeModule('fullscreen-calendar', { view: 'month-grid', startDay: 'monday' })])], NOW, DAYS_AHEAD,
    );
    const gridStart = startOfWeek(startOfMonth(NOW), { weekStartsOn: 1 });
    // Half-open grid end (midnight after the last cell) + one day of padding.
    const gridEnd = addDays(startOfDay(endOfWeek(endOfMonth(NOW), { weekStartsOn: 1 })), 1);
    expect(monthWin!.timeMin).toBe(addDays(gridStart, -1).toISOString());
    expect(monthWin!.timeMax).toBe(addDays(gridEnd, 1).toISOString());
  });

  it('widens to start of today for schedule and day-timeline', () => {
    for (const view of ['schedule', 'day-timeline']) {
      const screens = [makeScreen([makeModule('fullscreen-calendar', { view })])];
      const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
      expect(win!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
    }
    // Day-timeline draws only today, which the server default always covers.
    const timeline = getCalendarFetchWindow([makeScreen([makeModule('fullscreen-calendar', { view: 'day-timeline' })])], NOW, DAYS_AHEAD);
    expect(timeline!.timeMax).toBeNull();
  });

  it('ignores disabled modules', () => {
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'month' }, false)])];
    expect(getCalendarFetchWindow(screens, NOW, DAYS_AHEAD)).toBeNull();
  });

  it('unions windows across screens and modules', () => {
    const screens = [
      makeScreen([makeModule('fullscreen-calendar', { view: 'schedule' })]),
      makeScreen([makeModule('calendar', { viewMode: 'month' })]),
    ];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const gridStart = startOfWeek(startOfMonth(NOW), { weekStartsOn: 0 });
    // Half-open grid end (midnight after the last cell) + one day of padding.
    const gridEnd = addDays(startOfDay(endOfWeek(endOfMonth(NOW), { weekStartsOn: 0 })), 1);
    expect(win!.timeMin).toBe(addDays(gridStart, -1).toISOString());
    expect(win!.timeMax).toBe(addDays(gridEnd, 1).toISOString());
  });

  it('keeps the server default timeMax when daysAhead already covers the grid', () => {
    // 60 days ahead reaches well past the end of the month grid
    const screens = [makeScreen([makeModule('calendar', { viewMode: 'month' })])];
    const win = getCalendarFetchWindow(screens, NOW, 60);
    expect(win!.timeMax).toBeNull();
  });

  it('clamps out-of-range weeksToShow to the 2-12 bounds', () => {
    const weekStart = startOfWeek(NOW, { weekStartsOn: 0 });
    const hi = getCalendarFetchWindow([makeScreen([makeModule('calendar', { viewMode: 'multi-week', weeksToShow: 99 })])], NOW, DAYS_AHEAD);
    expect(hi!.timeMax).toBe(addDays(addWeeks(weekStart, 12), 1).toISOString());
    expect(hi!.timeMin).toBe(addDays(weekStart, -1).toISOString());
    const lo = getCalendarFetchWindow([makeScreen([makeModule('calendar', { viewMode: 'multi-week', weeksToShow: 1 })])], NOW, DAYS_AHEAD);
    expect(lo!.timeMax).toBe(addDays(addWeeks(weekStart, 2), 1).toISOString());
  });

  it('starts a Monday-start multi-week window at the Monday, not the Sunday', () => {
    // Sunday Aug 16 2026: the Monday-start week containing it begins Aug 10,
    // six days before the Sunday-convention start (Aug 16).
    const sunday = new Date(2026, 7, 16, 10, 30, 0);
    const win = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'multi-week', weeksToShow: 4, startDay: 'monday' })])],
      sunday, DAYS_AHEAD,
    );
    const monday = new Date(2026, 7, 10);
    expect(win!.timeMin).toBe(addDays(monday, -1).toISOString());
    expect(win!.timeMax).toBe(addDays(addWeeks(monday, 4), 1).toISOString());
  });

  it('honors startDay for the week view window too', () => {
    const sunday = new Date(2026, 7, 16, 10, 30, 0);
    const win = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'week', startDay: 'monday' })])],
      sunday, DAYS_AHEAD,
    );
    expect(win!.timeMin).toBe(addDays(new Date(2026, 7, 10), -1).toISOString());
  });

  it('honors startDay for the month view window when the month starts on a Sunday', () => {
    // February 2026 begins on a Sunday: the Monday-start month grid leads
    // with Mon Jan 26, six days before the Sunday-convention start (Feb 1).
    const feb = new Date(2026, 1, 11, 10, 30, 0);
    const win = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'month', startDay: 'monday' })])],
      feb, DAYS_AHEAD,
    );
    expect(win!.timeMin).toBe(addDays(new Date(2026, 0, 26), -1).toISOString());
  });

  it('anchors the rolling window at today, ignoring startDay, for both modules', () => {
    const compact = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'rolling', weeksToShow: 3, startDay: 'monday' })])],
      NOW, DAYS_AHEAD,
    );
    expect(compact!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
    // 3 weeks (21 days) + one day of padding
    expect(compact!.timeMax).toBe(addDays(startOfDay(NOW), 22).toISOString());

    const fullscreen = getCalendarFetchWindow(
      [makeScreen([makeModule('fullscreen-calendar', { view: 'rolling', rollingWeeksToShow: 3, startDay: 'monday' })])],
      NOW, DAYS_AHEAD,
    );
    expect(fullscreen!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
    expect(fullscreen!.timeMax).toBe(addDays(startOfDay(NOW), 22).toISOString());
  });

  it('fetches the same whole weeks for a multi-week grid on both modules', () => {
    const windowFor = (type: 'calendar' | 'fullscreen-calendar', config: Record<string, unknown>) =>
      getCalendarFetchWindow([makeScreen([makeModule(type, config)])], NOW, DAYS_AHEAD)!;
    const compact = windowFor('calendar', { viewMode: 'multi-week', weeksToShow: 12, startDay: 'monday' });
    const fullscreen = windowFor('fullscreen-calendar', { view: 'multi-week', weeksToShow: 12, startDay: 'monday' });
    expect(fullscreen).toEqual(compact);
    // Twelve weeks reach past the default look-ahead, so the grid asked for them.
    expect(new Date(fullscreen.timeMax!).getTime()).toBeGreaterThan(addDays(startOfDay(NOW), 77).getTime());
  });

  it('defaults the rolling window to 6 weeks and clamps to 1-8', () => {
    const def = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'rolling' })])], NOW, DAYS_AHEAD,
    );
    expect(def!.timeMax).toBe(addDays(startOfDay(NOW), 43).toISOString());
    const hi = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'rolling', weeksToShow: 99 })])], NOW, DAYS_AHEAD,
    );
    expect(hi!.timeMax).toBe(addDays(startOfDay(NOW), 57).toISOString());
    const lo = getCalendarFetchWindow(
      [makeScreen([makeModule('calendar', { viewMode: 'rolling', weeksToShow: 1 })])], NOW, DAYS_AHEAD,
    );
    expect(lo!.timeMax).toBe(addDays(startOfDay(NOW), 8).toISOString());
  });
});

/* A family switched the wall to Month and saw a month of empty days: the
 * fetch still covered only the saved view's week. */
describe('a view borrowed from the wall\'s buttons', () => {
  // What the display fetches: the saved screens plus what the module registered while borrowed.
  const fetched = (mod: ModuleInstance, reach: { start: Date; end: Date } | null) =>
    getCalendarFetchWindow([makeScreen([mod])], NOW, DAYS_AHEAD, reach);
  const covers = (win: ReturnType<typeof getCalendarFetchWindow>, saved: ReturnType<typeof getCalendarFetchWindow>) => {
    expect(win).not.toBeNull();
    expect(saved).not.toBeNull();
    expect(new Date(win!.timeMin).getTime()).toBeLessThanOrEqual(new Date(saved!.timeMin).getTime());
    expect(win!.timeMax).not.toBeNull();
    expect(new Date(win!.timeMax!).getTime()).toBeGreaterThanOrEqual(new Date(saved!.timeMax!).getTime());
  };

  it('fetches the whole month for a Full-Screen Calendar with the starting settings switched to Month', () => {
    const saved = getModuleDefinition('fullscreen-calendar')!.defaultConfig as unknown as FullscreenCalendarConfig;
    expect(wallViewChoices(saved.view, saved.wallViews, FULLSCREEN_CALENDAR_VIEW_ORDER)).toContain('month-grid');
    const mod = makeModule('fullscreen-calendar', saved as unknown as Record<string, unknown>);
    const atRest = fetched(mod, null);
    const drawn = wallSwitchedConfig(saved, 'view', 'month-grid', null);
    const borrowed = fetched(mod, borrowedViewReach('fullscreen-calendar', drawn, NOW));
    const asSaved = fetched(makeModule('fullscreen-calendar', { ...saved, view: 'month-grid' }), null);
    // At rest it is the saved view's week and a bit, well short of the month.
    expect(new Date(atRest!.timeMin).getTime()).toBeGreaterThan(new Date(asSaved!.timeMin).getTime());
    covers(borrowed, asSaved);
    // The grid's first drawn day (Sun 28 Jun) and its last (Sat 1 Aug).
    expect(new Date(borrowed!.timeMin).getTime()).toBeLessThanOrEqual(new Date(2026, 5, 28).getTime());
    expect(new Date(borrowed!.timeMax!).getTime()).toBeGreaterThanOrEqual(new Date(2026, 7, 2).getTime());
  });

  it('fetches the whole month for a Calendar card saved as Daily switched to Month', () => {
    const saved: CalendarConfig = { ...(getModuleDefinition('calendar')!.defaultConfig as unknown as CalendarConfig), viewMode: 'daily' };
    expect(wallViewChoices('daily', saved.wallViews, CALENDAR_CARD_VIEW_ORDER)).toContain('month');
    const mod = makeModule('calendar', saved as unknown as Record<string, unknown>);
    // A Daily at rest asks for nothing past the hub's own default.
    expect(fetched(mod, null)).toBeNull();
    const drawn = wallSwitchedConfig(saved, 'viewMode', 'month', null);
    const borrowed = fetched(mod, borrowedViewReach('calendar', drawn, NOW));
    covers(borrowed, fetched(makeModule('calendar', { ...saved, viewMode: 'month' }), null));
  });

  it('asks for exactly what the same view asks for when it is the saved one', () => {
    for (const view of FULLSCREEN_CALENDAR_VIEW_ORDER) {
      const asSaved = fetched(makeModule('fullscreen-calendar', { view }), null);
      // A card that fetches nothing at rest, so only the borrowed view decides.
      const borrowed = fetched(makeModule('calendar', { viewMode: 'daily' }), borrowedViewReach('fullscreen-calendar', { view }, NOW));
      expect(borrowed, view).toEqual(asSaved);
    }
    for (const viewMode of CALENDAR_CARD_VIEW_ORDER) {
      if (viewMode === 'daily') continue;
      const asSaved = fetched(makeModule('calendar', { viewMode }), null);
      const borrowed = fetched(makeModule('calendar', { viewMode: 'daily' }), borrowedViewReach('calendar', { viewMode }, NOW));
      expect(borrowed, viewMode).toEqual(asSaved);
    }
  });

  it('reaches a borrowed Daily\'s last column, and leaves the fetch alone for a view the default covers', () => {
    // Ten columns from today end past the seven days the hub sends by default.
    const wide = fetched(makeModule('calendar', { viewMode: 'agenda' }), borrowedViewReach('calendar', { viewMode: 'daily', daysToShow: 10 }, NOW));
    expect(new Date(wide!.timeMax!).getTime()).toBeGreaterThanOrEqual(startOfDay(addDays(NOW, 10)).getTime());
    // Three columns sit inside the default: no far edge is sent.
    expect(fetched(makeModule('calendar', { viewMode: 'agenda' }), borrowedViewReach('calendar', { viewMode: 'daily', daysToShow: 3 }, NOW))!.timeMax).toBeNull();
    expect(borrowedViewReach('calendar', { viewMode: 'agenda' }, NOW)).toBeNull();
  });
});

describe('buildCalendarUrl', () => {
  const windowWithMax = { timeMin: '2026-06-27T00:00:00.000Z', timeMax: '2026-08-02T00:00:00.000Z' };
  const windowNoMax = { timeMin: '2026-07-13T00:00:00.000Z', timeMax: null };

  it('returns empty string when no calendar source is configured', () => {
    expect(buildCalendarUrl([], false, windowWithMax, 0)).toBe('');
  });

  it('builds a google-only URL with no window (non-grid display)', () => {
    expect(buildCalendarUrl(['cal-a'], false, null, 0))
      .toBe('/api/calendar?calendarIds=cal-a');
  });

  it('emits timeMin but not timeMax when the window has no max', () => {
    const url = buildCalendarUrl(['cal-a'], false, windowNoMax, 0);
    expect(url).toContain(`timeMin=${encodeURIComponent(windowNoMax.timeMin)}`);
    expect(url).not.toContain('timeMax');
  });

  it('emits both bounds when the window has a max (grid extends past default)', () => {
    const url = buildCalendarUrl(['cal-a'], false, windowWithMax, 0);
    expect(url).toContain(`timeMin=${encodeURIComponent(windowWithMax.timeMin)}`);
    expect(url).toContain(`timeMax=${encodeURIComponent(windowWithMax.timeMax)}`);
  });

  it('serves ical/holiday-only displays (no calendarIds param) with a window', () => {
    const url = buildCalendarUrl([], true, windowNoMax, 0);
    expect(url).toBe(`/api/calendar?timeMin=${encodeURIComponent(windowNoMax.timeMin)}`);
    expect(buildCalendarUrl([], true, null, 0)).toBe('/api/calendar');
  });

  it('appends the cache-bust epoch only when > 0, and is otherwise byte-stable', () => {
    const base = buildCalendarUrl(['cal-a'], false, windowWithMax, 0);
    // Same inputs → identical string (URL stability contract).
    expect(buildCalendarUrl(['cal-a'], false, windowWithMax, 0)).toBe(base);
    expect(base).not.toContain('_r=');
    expect(buildCalendarUrl(['cal-a'], false, windowWithMax, 3)).toContain('_r=3');
  });
});

describe('getCalendarFetchWindow · schedule start anchors', () => {
  it('widens back to the week start for a start-of-week schedule', () => {
    const screens = [makeScreen([
      makeModule('fullscreen-calendar', { view: 'schedule', scheduleStartAnchor: 'start-of-week', startDay: 'sunday' }),
    ])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    const weekStart = startOfWeek(startOfDay(NOW), { weekStartsOn: 0 });
    expect(win!.timeMin).toBe(addDays(weekStart, -1).toISOString());
    // Week start + 7 days + padding stays inside now + daysAhead here, so
    // the server default is retained (timeMax omitted).
    expect(win!.timeMax).toBeNull();
  });

  it('never pushes timeMin into the future for a next-weekend schedule', () => {
    // NOW is a Wednesday; the anchor start (Saturday) is 3 days out. A
    // future timeMin would starve every co-present agenda/daily module of
    // today's events: the window must clamp back to today.
    const screens = [makeScreen([
      makeModule('fullscreen-calendar', { view: 'schedule', scheduleStartAnchor: 'next-weekend' }),
      makeModule('calendar', { viewMode: 'agenda' }),
    ])];
    const win = getCalendarFetchWindow(screens, NOW, DAYS_AHEAD);
    expect(win).not.toBeNull();
    expect(new Date(win!.timeMin).getTime()).toBeLessThanOrEqual(NOW.getTime());
    // The weekend window's end (Saturday + 7 days + padding) still widens timeMax.
    const saturday = addDays(startOfDay(NOW), 3);
    expect(win!.timeMax).toBe(addDays(addDays(saturday, 7), 1).toISOString());
  });

  it('covers all seven columns from today for the default anchor, whatever daysAhead is', () => {
    const screens = [makeScreen([makeModule('fullscreen-calendar', { view: 'schedule' })])];
    const win = getCalendarFetchWindow(screens, NOW, 3);
    expect(win!.timeMin).toBe(addDays(startOfDay(NOW), -1).toISOString());
    expect(win!.timeMax).toBe(addDays(startOfDay(NOW), 7 + 1).toISOString());
  });
});

describe('hasCalendarFeedSources', () => {
  const icloud = { id: 'ic1', accountId: 'a', kind: 'calendar' as const, url: 'https://caldav.icloud.com/x', name: 'Home', color: '#fff', enabled: true };
  const ical = { id: 'i1', type: 'ical' as const, name: 'School', url: 'https://example.com/a.ics', color: '#000', enabled: true };

  it('is false with no sources', () => {
    expect(hasCalendarFeedSources({})).toBe(false);
    expect(hasCalendarFeedSources({ icalSources: [], icloudSources: [], holidayCountry: '' })).toBe(false);
  });

  it('ignores disabled sources', () => {
    expect(hasCalendarFeedSources({ icalSources: [{ ...ical, enabled: false }] })).toBe(false);
    expect(hasCalendarFeedSources({ icloudSources: [{ ...icloud, enabled: false }] })).toBe(false);
  });

  it('is true for an iCloud-only setup', () => {
    expect(hasCalendarFeedSources({ icloudSources: [icloud] })).toBe(true);
    expect(hasCalendarFeedSources({ icloudSources: [{ ...icloud, kind: 'birthdays', url: '' }] })).toBe(true);
  });

  it('is true for ical-only and holiday-only setups', () => {
    expect(hasCalendarFeedSources({ icalSources: [ical] })).toBe(true);
    expect(hasCalendarFeedSources({ holidayCountry: 'US' })).toBe(true);
  });
});

describe('googleCalendarIdList', () => {
  it('reads the list, and nothing for a hand-edited settings object without one', () => {
    expect(googleCalendarIdList({ googleCalendarIds: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(googleCalendarIdList({ googleCalendarIds: [] })).toEqual([]);
    expect(googleCalendarIdList({})).toEqual([]);
  });
});

describe('hasAnyCalendarSource', () => {
  const base: CalendarSettings = {
    googleCalendarIds: [],
    icalSources: [],
    daysAhead: 30,
  };

  it('agrees with buildCalendarUrl on whether anything is fetched', () => {
    const cases: Partial<CalendarSettings>[] = [
      {},
      { googleCalendarIds: ['family@example.com'] },
      { holidayCountry: 'US' },
      { icalSources: [{ id: 'i1', type: 'ical', name: 'School', url: 'https://example.com/a.ics', color: '#000', enabled: true }] },
      { icalSources: [{ id: 'i1', type: 'ical', name: 'School', url: 'https://example.com/a.ics', color: '#000', enabled: false }] },
    ];
    for (const over of cases) {
      const calendar = { ...base, ...over };
      const url = buildCalendarUrl(googleCalendarIdList(calendar), hasCalendarFeedSources(calendar), null, 0);
      expect(hasAnyCalendarSource(calendar)).toBe(url !== '');
    }
  });

  it('is false without settings', () => {
    expect(hasAnyCalendarSource(undefined)).toBe(false);
  });
});

import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { putConfig, seedHouseholdChores, seedTimetables, E2E_TIMETABLE_SEED_MEMBER_IDS } from '../helpers/api';
import { baseConfig, choreChartModule, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { stubModuleData } from '../helpers/stubs';
import type { ModuleInstance } from '../../src/types/config';

/**
 * Which day is today, and where an event lands, when no two clocks agree.
 * This project runs the browser in Chicago and the hub in Kiritimati
 * (playwright.config.ts), twenty hours apart. Each test runs twice: with no
 * zone saved, where the household keeps the hub's time, and with Tokyo saved,
 * a zone neither machine is in. Both zones keep one offset all year, so a day
 * and an hour there can be written as an instant without a calendar library.
 *
 * Nothing is frozen: the expected day is worked out from the real clock, so
 * for a few hours a day two of the three zones share a date and that check
 * cannot tell them apart. The hours an event is drawn at always can.
 */
const HOUSEHOLDS = [
  { name: 'no zone saved, so the hub\'s', zone: 'Pacific/Kiritimati', offset: '+14:00', saved: undefined },
  { name: 'Tokyo saved', zone: 'Asia/Tokyo', offset: '+09:00', saved: 'Asia/Tokyo' },
] as const;
type Household = (typeof HOUSEHOLDS)[number];

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` in a zone, `offsetDays` from now. */
function dayIn(zone: string, offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() + offsetDays * DAY_MS));
}

/** A day written out the way the wall writes it: "Sunday, December 13". */
function longDay(isoDay: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })
    .format(new Date(`${isoDay}T12:00:00Z`));
}

/** An hour-long event starting at `HH:00` on a household day, as real instants. */
function eventAt(household: Household, id: string, title: string, isoDay: string, hour: number) {
  const start = new Date(`${isoDay}T${String(hour).padStart(2, '0')}:00:00${household.offset}`);
  return {
    id, title, allDay: false, calendarColor: '#4073ff', sourceId: 'cal-primary', sourceName: 'Personal',
    start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString(),
  };
}

async function showOnWall(page: Page, request: APIRequestContext, household: Household, module: ModuleInstance): Promise<void> {
  const config = baseConfig({ screens: [makeScreen('s1', 'S1', [module])] });
  if (household.saved) config.settings.timezone = household.saved;
  config.settings.calendar.icalSources = [
    { id: 'cal-primary', name: 'Personal', type: 'ical', url: 'https://example.com/personal.ics', color: '#60a5fa', enabled: true },
  ];
  await putConfig(request, config);
  await page.goto('/display');
}

test('the browser is in Chicago and the hub in Kiritimati', async ({ page, request }) => {
  // Without this the whole file could pass on one shared clock and prove nothing.
  const response = await request.get('/api/config');
  expect(response.headers()['x-hub-timezone']).toBe('Pacific/Kiritimati');
  await page.goto('/display');
  expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('America/Chicago');
});

for (const household of HOUSEHOLDS) {
  test.describe(household.name, () => {
    test('the date card and the month card mark the household\'s day', async ({ page, request }) => {
      const today = dayIn(household.zone);
      const dayNumber = String(Number(today.slice(8)));
      const weekday = longDay(today).split(',')[0];

      await showOnWall(page, request, household, buildModuleInstance('date'));
      const date = page.locator('[data-module-type="date"]');
      await expect(date).toContainText(new RegExp(weekday, 'i'));
      await expect(date).toContainText(dayNumber);

      await showOnWall(page, request, household, buildModuleInstance('multi-month'));
      const marked = page.locator('[data-module-type="multi-month"] [data-today="true"]');
      await expect(marked).toHaveCount(1);
      await expect(marked).toHaveText(dayNumber);
    });

    test('an event sits in the box of the household day it happens on', async ({ page, request }) => {
      const today = dayIn(household.zone);
      // One in the first hours of the day and one in the last: whichever way
      // another zone is off, one of the two would fall into a neighbouring box.
      await stubModuleData(page, { overrides: { calendar: [
        eventAt(household, 'early', 'EARLY BIRD', today, 1),
        eventAt(household, 'late', 'NIGHT OWL', today, 22),
      ] } });
      // Tall enough that a day box names its events instead of drawing dots.
      const month = buildModuleInstance('calendar', { viewMode: 'month' });
      month.position = { x: 0, y: 0 };
      month.size = { w: 1080, h: 1800 };
      await showOnWall(page, request, household, month);

      const calendar = page.locator('[data-module-type="calendar"]');
      await expect(calendar.locator('[data-event-id]')).toHaveCount(2);
      const box = calendar.locator(`[data-day-cell="${today}"]`);
      await expect(box.locator('[data-event-id="early"]')).toHaveCount(1);
      await expect(box.locator('[data-event-id="late"]')).toHaveCount(1);
    });

    test('the agenda names the household\'s today and gives events its hours', async ({ page, request }) => {
      const today = dayIn(household.zone);
      const tomorrow = dayIn(household.zone, 1);
      await stubModuleData(page, { overrides: { calendar: [
        eventAt(household, 'early', 'EARLY BIRD', tomorrow, 1),
        eventAt(household, 'late', 'NIGHT OWL', tomorrow, 22),
      ] } });
      await showOnWall(page, request, household, buildModuleInstance('fullscreen-calendar', { view: 'agenda' }));

      const calendar = page.locator('[data-module-type="fullscreen-calendar"]');
      await expect(calendar.locator('[data-event-id="early"]')).toHaveAttribute('aria-label', /^EARLY BIRD, 1:00\sAM to 2:00\sAM$/);
      await expect(calendar.locator('[data-event-id="late"]')).toHaveAttribute('aria-label', /^NIGHT OWL, 10:00\sPM to 11:00\sPM$/);
      await expect(calendar).toContainText(new RegExp(`${longDay(today)}\\s*·\\s*TODAY`, 'i'));
    });

    test('a one-day chore shows on its household day, on the wall and on the kids\' page', async ({ page, request, sandboxDir }) => {
      const chore = (id: string, name: string, specificDate: string) => ({
        id, name, emoji: '', points: 1, frequency: 'once', specificDate, daysOfWeek: [],
        timeOfDay: 'anytime', assigneeIds: ['m1'], rotation: 'fixed',
      });
      const chart = choreChartModule();
      chart.config = { ...chart.config, view: 'today' };
      await showOnWall(page, request, household, chart);
      await seedHouseholdChores(request, sandboxDir, {
        members: [{ id: 'm1', name: 'Avery', color: '#f59e0b' }],
        chores: [
          chore('c-today', 'WATER THE PLANTS', dayIn(household.zone)),
          chore('c-tomorrow', 'PACK THE BAG', dayIn(household.zone, 1)),
        ],
      });

      await page.goto('/display');
      const wall = page.locator('[data-module-type="chore-chart"]');
      await expect(wall).toContainText('WATER THE PLANTS');
      await expect(wall).not.toContainText('PACK THE BAG');

      await page.goto('/chores');
      await expect(page.getByText('WATER THE PLANTS')).toBeVisible();
      await expect(page.getByText('PACK THE BAG')).toHaveCount(0);
    });

    test('the timetable\'s day card counts from the household\'s day', async ({ page, request, sandboxDir }) => {
      const today = dayIn(household.zone);
      const timetable = buildModuleInstance('timetable', { view: 'day', memberIds: E2E_TIMETABLE_SEED_MEMBER_IDS });
      await showOnWall(page, request, household, timetable);
      seedTimetables(sandboxDir);
      await page.goto('/display');

      // The card shows the next school day and says how it got there, so the
      // day it counted from can be read back out of the two together.
      const view = page.getByTestId('timetable-day-view');
      await expect(view).toBeVisible();
      const shown = await view.getAttribute('data-date') as string;
      const kind = await view.getAttribute('data-label-kind');
      const daysAhead = Math.round((Date.parse(`${shown}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
      if (kind === 'today') expect(daysAhead).toBe(0);
      else if (kind === 'tomorrow') expect(daysAhead).toBe(1);
      else expect(daysAhead).toBeGreaterThanOrEqual(2);
      expect(daysAhead).toBeLessThanOrEqual(6);
    });
  });
}

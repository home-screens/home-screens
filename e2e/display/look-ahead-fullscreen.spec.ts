import { test, expect } from '../fixtures';
import type { APIRequestContext, Page, Route } from '@playwright/test';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { putConfig } from '../helpers/api';
import { stubModuleData } from '../helpers/stubs';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';
import { formatDayRange } from '@/i18n/formatters';
import { WALL_SCROLL_IDLE_MS } from '@/lib/wall-scroll';

/**
 * Look-ahead arrows on the full-screen calendar: with taps on, ‹ and › sit
 * on the header's right, where a longer title or the tag never moves them;
 * › steps the view a week (a month on the month grid), the title names the
 * dates, a tag names the step ("Next week"), and Back to this week, just
 * before the arrows, comes straight back. A
 * minute untouched slides back by itself. The first step widens the shared
 * calendar fetch to all the arrows can reach, so a week past the usual
 * window has its events. With taps off the header is as it always was.
 */

/** Wednesday of this week at 9:41, local time: the week (Sunday start) runs from three days back. */
function wednesday(): Date {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 2);
  d.setHours(9, 41, 0, 0);
  return d;
}
const NOW = wednesday();
const DAYS_AHEAD = 14;

function at(offsetDays: number, hour = 0, minute = 0): Date {
  return new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + offsetDays, hour, minute);
}

function localIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

function event(id: string, title: string, offsetDays: number, hour: number) {
  return {
    id, title, start: localIso(at(offsetDays, hour)), end: localIso(at(offsetDays, hour + 1)), allDay: false,
    calendarColor: '#4073ff', sourceId: 'cal-primary', sourceName: 'Family',
  };
}

const EVENTS = [
  event('la-this', 'Piano lesson', 1, 17),
  event('la-next', 'Soccer camp', 5, 9),
  // Thursday of the week three ahead: past the 15 days the hub reads by default.
  event('la-far', 'Science fair', 22, 18),
];

const SUNDAY = at(-3);
const weekTitle = (weeks: number) => formatDayRange(at(-3 + weeks * 7), at(3 + weeks * 7), 'en-US');
const monthTitle = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(d);

/**
 * The calendar feed as the hub answers it: only events inside the window
 * asked for, and without one, today to `DAYS_AHEAD` days on. Every URL asked
 * for is kept, to show the window widened.
 */
async function stubCalendarWindow(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route('**/api/calendar*', (route: Route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    const todayStart = at(0).getTime();
    const from = url.searchParams.get('timeMin') ? Date.parse(url.searchParams.get('timeMin')!) : todayStart;
    const to = url.searchParams.get('timeMax') ? Date.parse(url.searchParams.get('timeMax')!) : todayStart + (DAYS_AHEAD + 1) * 86_400_000;
    const inWindow = EVENTS.filter((ev) => new Date(ev.end).getTime() > from && new Date(ev.start).getTime() < to);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(inWindow) });
  });
  return asked;
}

async function show(page: Page, request: APIRequestContext, config: Record<string, unknown>, extraSettings: Record<string, unknown> = {}) {
  const mod = buildModuleInstance('fullscreen-calendar', config);
  mod.id = 'fsc';
  mod.size = { w: 1080, h: 1920 };
  mod.position = { x: 0, y: 0 };
  const settings = { ...matrixSettings(), ...extraSettings };
  settings.calendar = { ...(settings.calendar as Record<string, unknown>), daysAhead: DAYS_AHEAD };
  await putConfig(request, baseConfig({ screens: [makeScreen('s1', 'S1', [mod])], settings }));
  await page.goto('/display');
  await expect(page.locator('[data-module-id="fsc"] .fsc-header-title')).toBeVisible();
}

async function weekList(page: Page, request: APIRequestContext, config: Record<string, unknown> = {}, time = NOW, settings: Record<string, unknown> = {}) {
  await page.clock.install({ time });
  await stubModuleData(page);
  const asked = await stubCalendarWindow(page);
  await show(page, request, { view: 'week-list', eventTapDetails: true, ...config }, settings);
  return asked;
}

test.describe('Full-screen calendar look-ahead', () => {
  test('the week list rests with ‹ and › on the header\'s right, and they stay put as it steps', async ({ page, request }) => {
    await weekList(page, request);
    const title = page.locator('.fsc-header-title');
    await expect(title).toHaveText(weekTitle(0));
    const bar = page.getByTestId('look-ahead-bar');
    await expect(bar).toHaveAttribute('data-offset', '0');
    const [titleBox, barBox, forwardBox] = await Promise.all([title.boundingBox(), bar.boundingBox(), page.getByTestId('look-ahead-forward').boundingBox()]);
    if (!titleBox || !barBox || !forwardBox) throw new Error('the header has no boxes');
    // On the right half of the header, clear of the title.
    expect(barBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
    expect(barBox.x).toBeGreaterThan(540);
    expect(forwardBox.width).toBeGreaterThanOrEqual(44);
    expect(forwardBox.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId('look-ahead-back')).toBeEnabled();
    await expect(page.getByTestId('look-ahead-words')).toHaveCount(0);
    await expect(page.getByTestId('look-ahead-home')).toHaveCount(0);
    await expect(page.locator('[data-event-id="la-this"]')).toBeVisible();

    // Testers tapped the same spot twice and the arrow had moved under them.
    const forward = page.getByTestId('look-ahead-forward');
    const back = page.getByTestId('look-ahead-back');
    const backBox = await back.boundingBox();
    for (const words of ['Next week', 'In 2 weeks', 'In 3 weeks', 'In 4 weeks']) {
      await page.mouse.click(forwardBox.x + forwardBox.width / 2, forwardBox.y + forwardBox.height / 2);
      await expect(page.getByTestId('look-ahead-words')).toHaveText(words);
      expect(await forward.boundingBox()).toEqual(forwardBox);
      expect(await back.boundingBox()).toEqual(backBox);
    }
  });

  /* Sam stepped back a week with "collapse past days" on and saw seven bare day names. */
  test('a week stepped back to is drawn whole, not collapsed or faded', async ({ page, request }) => {
    await weekList(page, request, { weekCollapsePastDays: true, dimPastEvents: true }, at(8, 9, 41));
    // At rest (a week on), the days before today collapse.
    await page.getByTestId('look-ahead-back').click();
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Last week');
    const piano = page.locator('[data-event-id="la-this"]');
    await expect(piano).toBeVisible();
    // The fade sits on the day's block around the event.
    await expect(piano.locator('..')).toHaveCSS('opacity', '1');
  });

  test('› shows next week: its dates, the Next week tag, This week, and its events; This week comes back', async ({ page, request }) => {
    await weekList(page, request);
    await page.getByTestId('look-ahead-forward').click();

    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(1));
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Next week');
    await expect(page.getByTestId('look-ahead-words')).toHaveCSS('text-transform', 'uppercase');
    await expect(page.getByTestId('look-ahead-home')).toHaveText('Back to this week');
    await expect(page.getByTestId('look-ahead-bar')).toHaveAttribute('data-offset', '1');
    await expect(page.locator('[data-event-id="la-next"]')).toBeVisible();
    await expect(page.locator('[data-event-id="la-this"]')).toHaveCount(0);
    // No Today badge on a week that has no today.
    await expect(page.locator('.fsc-content').getByText('Today', { exact: true })).toHaveCount(0);

    await page.getByTestId('look-ahead-home').click();
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(0));
    await expect(page.getByTestId('look-ahead-words')).toHaveCount(0);
    await expect(page.getByTestId('look-ahead-home')).toHaveCount(0);
    await expect(page.locator('[data-event-id="la-this"]')).toBeVisible();
  });

  test('a week past the usual fetch window has its events: the first step widens the fetch', async ({ page, request }) => {
    const asked = await weekList(page, request);
    await expect(page.locator('[data-event-id="la-this"]')).toBeVisible();
    // At rest the hub is asked for its default window, which stops short of the far event.
    expect(asked.some((q) => new URLSearchParams(q).get('timeMax'))).toBe(false);

    const forward = page.getByTestId('look-ahead-forward');
    await forward.click();
    await forward.click();
    await forward.click();
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(3));
    await expect(page.getByTestId('look-ahead-words')).toHaveText('In 3 weeks');
    await expect(page.locator('[data-event-id="la-far"]')).toBeVisible();
    await expect(page.locator('[data-event-id="la-far"]')).toContainText('Science fair');
    // One wider request reaching eight weeks on, asked for once.
    const widened = asked.map((q) => new URLSearchParams(q)).filter((q) => q.get('timeMax'));
    expect(widened.length).toBeGreaterThan(0);
    expect(Date.parse(widened[0].get('timeMax')!)).toBeGreaterThan(SUNDAY.getTime() + 8 * 7 * 86_400_000);
    expect(Date.parse(widened[0].get('timeMin')!)).toBeLessThan(SUNDAY.getTime() - 8 * 7 * 86_400_000 + 86_400_000);
  });

  test('a minute untouched slides back to this week, and a touch starts the minute again', async ({ page, request }) => {
    await weekList(page, request);
    await page.getByTestId('look-ahead-forward').click();
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Next week');

    await page.clock.fastForward(WALL_SCROLL_IDLE_MS - 20_000);
    // Someone is still reading: a touch on the calendar starts the minute again.
    await page.locator('.fsc-content').dispatchEvent('pointerdown');
    await page.clock.fastForward(30_000);
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(1));
    await expect(page.getByTestId('look-ahead-home')).toBeVisible();

    await page.clock.fastForward(WALL_SCROLL_IDLE_MS);
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(0));
    await expect(page.getByTestId('look-ahead-words')).toHaveCount(0);
    await expect(page.locator('[data-event-id="la-this"]')).toBeVisible();
  });

  test('the month grid steps a month', async ({ page, request }) => {
    await weekList(page, request, { view: 'month-grid' });
    const title = page.locator('.fsc-header-title');
    await expect(title).toHaveText(monthTitle(NOW));
    await page.getByTestId('look-ahead-forward').click();
    const nextMonth = new Date(NOW.getFullYear(), NOW.getMonth() + 1, 1);
    await expect(title).toHaveText(monthTitle(nextMonth));
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Next month');
    await expect(page.getByTestId('look-ahead-home')).toHaveText('Back to this month');
    await expect(page.locator('.fsc-content [role="grid"]')).toHaveAttribute('aria-label', monthTitle(nextMonth));

    await page.getByTestId('look-ahead-back').click();
    await page.getByTestId('look-ahead-back').click();
    const lastMonth = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1);
    await expect(title).toHaveText(monthTitle(lastMonth));
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Last month');
  });

  test('a long stepped title steps down in size so the header stays on the wall', async ({ page, request }) => {
    // Wednesday December 9, 2026: three weeks on is the week that crosses the year.
    // Without the wall's view buttons, so the view's label stays in the header beside the title.
    // At the Medium text size, where the title is 37.8 px.
    await weekList(page, request, { wallViews: [], showOnePerson: false, typographySize: 'medium' }, new Date(2026, 11, 9, 9, 41));
    const title = page.locator('.fsc-header-title');
    await expect(title).toHaveText('December 6 – 12, 2026');
    await expect(title).toHaveCSS('font-size', '37.8px');
    const forward = page.getByTestId('look-ahead-forward');
    await forward.click();
    await forward.click();
    await forward.click();
    await expect(title).toHaveText('December 27, 2026 – January 2, 2027');
    await expect(page.getByTestId('look-ahead-words')).toHaveText('In 3 weeks');
    const [header, badge] = await Promise.all([page.locator('.fsc-header').boundingBox(), page.locator('.fsc-view-badge').boundingBox()]);
    if (!header || !badge) throw new Error('the header has no boxes');
    expect(badge.x + badge.width).toBeLessThanOrEqual(header.x + header.width);
    const size = await title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeLessThan(37.8);
    expect(size).toBeGreaterThan(37.8 * 0.6);

    // Back home the title has its full size again.
    await page.getByTestId('look-ahead-home').click();
    await expect(title).toHaveText('December 6 – 12, 2026');
    await expect(title).toHaveCSS('font-size', '37.8px');
  });

  /* The week that turns the year moved the arrows under the finger on Linux, and in a long language or at a big text size pushed the weather off the wall. */
  for (const { name, config, locale, cut } of [
    { name: 'at the usual text size', config: {}, locale: 'en-US', cut: false },
    { name: 'in Portuguese', config: {}, locale: 'pt-BR', cut: null },
    { name: 'at the biggest text size', config: { typographySize: '3x-large' }, locale: 'en-US', cut: true },
  ]) {
    test(`stepping into the week that turns the year keeps the arrows put and the weather on the wall ${name}`, async ({ page, request }) => {
      // Wednesday December 9, 2026: three weeks on is the week that crosses the year.
      await weekList(page, request, config, new Date(2026, 11, 9, 9, 41), { locale });
      await expect(page.locator('.fsc-weather-pill')).toBeVisible();
      const forward = page.getByTestId('look-ahead-forward');
      const back = page.getByTestId('look-ahead-back');
      const [forwardBox, backBox] = await Promise.all([forward.boundingBox(), back.boundingBox()]);
      if (!forwardBox || !backBox) throw new Error('the arrows have no boxes');
      for (let step = 1; step <= 3; step++) {
        await page.mouse.click(forwardBox.x + forwardBox.width / 2, forwardBox.y + forwardBox.height / 2);
        await expect(page.getByTestId('look-ahead-bar')).toHaveAttribute('data-offset', String(step));
        expect(await forward.boundingBox()).toEqual(forwardBox);
        expect(await back.boundingBox()).toEqual(backBox);
      }
      const [header, weather] = await Promise.all([page.locator('.fsc-header').boundingBox(), page.locator('.fsc-weather-pill').boundingBox()]);
      if (!header || !weather) throw new Error('the header has no boxes');
      expect(weather.x + weather.width).toBeLessThanOrEqual(header.x + header.width);
      // Only a title too wide at its smallest is cut short.
      if (cut !== null) await expect(page.locator('.fsc-header-title')).toHaveCSS('text-overflow', cut ? 'ellipsis' : 'clip');
    });
  }

  for (const locale of ['en-US', 'es-ES']) {
    test(`the biggest text size keeps the arrows and the weather on a portrait wall, at rest and stepped, in ${locale}`, async ({ page, request }) => {
      await weekList(page, request, { typographySize: '4x-large', view: 'multi-week' }, new Date(2026, 11, 9, 9, 41), { locale });
      await expect(page.locator('.fsc-weather-pill')).toBeVisible();
      const inside = async () => {
        const [header, weather] = await Promise.all([page.locator('.fsc-header').boundingBox(), page.locator('.fsc-weather-pill').boundingBox()]);
        if (!header || !weather) throw new Error('the header has no boxes');
        return weather.x + weather.width <= header.x + header.width;
      };
      await expect.poll(inside).toBe(true);
      const rest = await page.getByTestId('look-ahead-forward').boundingBox();
      await page.getByTestId('look-ahead-forward').click();
      await expect(page.getByTestId('look-ahead-home')).toBeVisible();
      await expect.poll(inside).toBe(true);
      expect(await page.getByTestId('look-ahead-forward').boundingBox()).toEqual(rest);
      // The dates can still be read: no line of the title is cut away.
      expect(await page.locator('.fsc-header-title').evaluate((el) => el.scrollHeight - el.clientHeight < parseFloat(getComputedStyle(el).lineHeight) / 2 && el.clientWidth > 200)).toBe(true);
    });
  }

  test('with taps off the header has no arrows and keeps its height', async ({ page, request }) => {
    // At the Medium text size the bar is 54 px with or without the arrows.
    await weekList(page, request, { eventTapDetails: false, typographySize: 'medium' });
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(0));
    await expect(page.locator('[data-event-id="la-this"]')).toBeVisible();
    await expect(page.getByTestId('look-ahead-bar')).toHaveCount(0);
    await expect(page.getByTestId('look-ahead-forward')).toHaveCount(0);
    const header = await page.locator('.fsc-header').boundingBox();
    expect(header?.height).toBeCloseTo(54, 0);
  });

  /* A wall nobody can touch: the family plans ahead from the phone or Home Assistant. */
  test('a command steps a wall with taps off: the tag, the dates and that week\'s events, with no arrows', async ({ page, request }) => {
    const asked = await weekList(page, request, { eventTapDetails: false, typographySize: 'medium' });
    const step = (action: string, extra: Record<string, unknown> = {}) =>
      request.post('/api/display/module-command', { data: { module: 'calendar', action, ...extra } });

    expect((await step('next')).ok()).toBe(true);
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Next week', { timeout: 10_000 });
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(1));
    await expect(page.locator('[data-event-id="la-next"]')).toBeVisible();
    await expect(page.getByTestId('look-ahead-bar')).toHaveCount(0);
    await expect(page.getByTestId('look-ahead-forward')).toHaveCount(0);
    await expect(page.getByTestId('look-ahead-home')).toHaveCount(0);
    const header = await page.locator('.fsc-header').boundingBox();
    expect(header?.height).toBeCloseTo(54, 0);

    // Two sent together are two steps, and the week past the usual window has its events.
    await Promise.all([step('next'), step('next')]);
    await expect(page.getByTestId('look-ahead-words')).toHaveText('In 3 weeks', { timeout: 10_000 });
    await expect(page.locator('[data-event-id="la-far"]')).toBeVisible();
    expect(asked.some((search) => search.includes('timeMax'))).toBe(true);

    // A command naming another calendar is not for this one; its own name and its own id are.
    await step('today', { value: 'another-calendar' });
    await request.post('/api/display/module-command', { data: { module: 'fullscreen-calendar', action: 'prev', value: 'fsc' } });
    await expect(page.getByTestId('look-ahead-words')).toHaveText('In 2 weeks', { timeout: 10_000 });

    await step('today');
    await expect(page.getByTestId('look-ahead-words')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(0));
  });

  test('a wall stepped by a command slides back to this week after a minute', async ({ page, request }) => {
    await weekList(page, request, { eventTapDetails: false });
    await request.post('/api/display/module-command', { data: { module: 'calendar', action: 'next' } });
    await expect(page.getByTestId('look-ahead-words')).toHaveText('Next week', { timeout: 10_000 });
    await page.clock.fastForward(WALL_SCROLL_IDLE_MS + 1_000);
    await expect(page.getByTestId('look-ahead-words')).toHaveCount(0);
    await expect(page.locator('.fsc-header-title')).toHaveText(weekTitle(0));
  });
});

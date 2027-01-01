import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { localDate, weekdayCode } from '../helpers/dates';
import { launchServer, type HsServer } from '../helpers/server';
import { startFakeGoogleCalendar, type FakeGoogleCalendar } from '../helpers/fake-google-calendar';
import type { ScreenConfiguration } from '@/types/config';

/**
 * Adding, changing and removing Google Calendar events from the phone's
 * Calendar tab and from the wall, against the in-process fake Google
 * (helpers/fake-google-calendar.ts) that the hub reaches through
 * HS_GOOGLE_CALENDAR_API_URL. The household is on its own Google app with a
 * web sign-in that may write, so adding is ready from the start.
 */

const FAMILY = 'family@group.calendar.google.com';
const KIDS = 'kids@group.calendar.google.com';
const TEAM = 'team@group.calendar.google.com';
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

// The rolling view starts today, so the days these tests add on are always
// showing; a month grid ends before them in the last days of a month.
function config(adding = true, moduleAdds = true): ScreenConfiguration {
  const cfg = baseConfig({
    screens: [makeScreen('wall', 'Wall', [{ ...buildModuleInstance('fullscreen-calendar'), config: { view: 'rolling', rollingWeeksToShow: 2, eventTapDetails: true, ...(moduleAdds ? {} : { addEvents: false }) } }])],
  });
  cfg.settings.calendar = {
    ...cfg.settings.calendar,
    googleCalendarIds: [FAMILY, KIDS, TEAM],
    eventEntry: { enabled: adding, calendarIds: [FAMILY, KIDS], defaultCalendarId: FAMILY, defaultMinutes: 60 },
  };
  return cfg;
}

const test = base.extend<object, { google: FakeGoogleCalendar; hub: HsServer }>({
  google: [async ({}, use) => {
    const fake = await startFakeGoogleCalendar([
      { id: FAMILY, summary: 'Family', backgroundColor: '#4073ff', accessRole: 'owner', primary: true },
      { id: KIDS, summary: 'Kids activities', backgroundColor: '#16a34a', accessRole: 'writer' },
      { id: TEAM, summary: 'Team schedule', backgroundColor: '#fb4f14', accessRole: 'reader' },
    ]);
    // One-off and repeating events around today, seeded once: the hub keeps
    // its calendar answer for a few minutes, and only its own writes renew it.
    fake.seed(KIDS, { summary: 'Soccer practice', start: { dateTime: `${localDate(-7)}T09:00:00`, timeZone: ZONE }, end: { dateTime: `${localDate(-7)}T10:30:00`, timeZone: ZONE }, recurrence: ['RRULE:FREQ=WEEKLY'] });
    fake.seed(FAMILY, { summary: 'Pizza night', start: { dateTime: `${localDate(0)}T18:00:00`, timeZone: ZONE }, end: { dateTime: `${localDate(0)}T19:00:00`, timeZone: ZONE } });
    fake.seed(TEAM, { summary: 'Team game', start: { dateTime: `${localDate(1)}T14:00:00`, timeZone: ZONE }, end: { dateTime: `${localDate(1)}T16:00:00`, timeZone: ZONE } });
    await use(fake);
    await fake.close();
  }, { scope: 'worker' }],
  hub: [async ({ google }, use) => {
    const server = await launchServer(
      {
        'config.json': config(),
        'secrets.json': {
          google_client_id: 'own-tv-id.apps.googleusercontent.com',
          google_client_secret: 'own-tv-secret',
          google_web_client_id: 'own-web-id.apps.googleusercontent.com',
          google_web_client_secret: 'own-web-secret',
        },
        'google-tokens.json': {
          access_token: 'fake-access', refresh_token: 'fake-refresh', expiry_date: Date.now() + 30 * 86_400_000,
          token_type: 'Bearer', scope: `https://www.googleapis.com/auth/calendar.readonly ${EVENTS_SCOPE}`, client_kind: 'web',
        },
      },
      { HS_GOOGLE_HOSTED: '0', HS_GOOGLE_CALENDAR_API_URL: google.url },
    );
    await use(server);
    await server.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ hub }, use) => {
    await use(hub.baseURL);
  },
});

test.describe.configure({ mode: 'serial' });

const writes = (google: FakeGoogleCalendar, method: string) => google.calls.filter((c) => c.method === method);

async function openCalendarTab(page: Page) {
  await page.goto('/remote?tab=calendar');
  await expect(page.getByTestId('calendar-tab')).toBeVisible();
  await expect(page.locator('[data-testid="calendar-event"]').first()).toBeVisible();
}

test('the phone adds a weekly event to the calendar picked, and marks events it cannot change', async ({ page, google }) => {
  await openCalendarTab(page);
  await expect(page.locator('button[data-testid="calendar-event"]', { hasText: 'Team game' })).toHaveAttribute('data-read-only', '');
  await page.getByTestId('calendar-add-event').nth(2).click();
  await page.getByTestId('event-form-title').fill('Piano lesson');
  await page.getByTestId('event-form-start').fill('16:00');
  await page.getByTestId('event-form-repeat').click();
  await page.locator('[data-frequency="weekly"]').click();
  await page.getByTestId('event-repeat-done').click();
  await page.locator(`[data-calendar="${KIDS}"]`).click();
  await page.getByTestId('event-form-save').click();

  await expect(page.getByTestId('event-form')).toHaveCount(0);
  await expect(page.getByText('Added to Kids activities.')).toBeVisible();
  const posted = writes(google, 'POST').at(-1)!;
  expect(posted.path).toBe(`/calendar/v3/calendars/${KIDS}/events`);
  expect(posted.body).toMatchObject({
    summary: 'Piano lesson',
    start: { dateTime: `${localDate(2)}T16:00:00` },
    end: { dateTime: `${localDate(2)}T17:00:00` },
    // Anchored to the day the choice named ("Every week on <that day>").
    recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${weekdayCode(localDate(2))}`],
    extendedProperties: { private: { homeScreens: '1' } },
  });
  await expect(page.locator('button[data-testid="calendar-event"]', { hasText: 'Piano lesson' }).first()).toBeVisible();
});

test('changing one day of a repeating event asks, and "Just this day" changes only that day', async ({ page, google }) => {
  await openCalendarTab(page);
  await page.locator('button[data-testid="calendar-event"]', { hasText: 'Soccer practice' }).first().click();
  await page.getByTestId('event-form-start').fill('09:30');
  await page.getByTestId('event-form-save').click();
  await page.getByTestId('event-save-choice').locator('[data-choice="instance"]').click();
  await expect(page.getByTestId('event-form')).toHaveCount(0);
  const patched = writes(google, 'PATCH').at(-1)!;
  // One day of the series, not the series itself.
  expect(patched.path).toMatch(new RegExp(`/events/seed\\d+_\\d{8}$`));
  expect(patched.body).toMatchObject({ start: { dateTime: expect.stringMatching(/T09:30:00$/) } });
  expect(patched.body).not.toHaveProperty('recurrence');
});

test('"Every time" from a day moved to the next day moves the whole series, its named day too', async ({ page, google }) => {
  await openCalendarTab(page);
  await page.locator('button[data-testid="calendar-event"]', { hasText: 'Soccer practice' }).first().click();
  const date = page.getByTestId('event-form-date');
  const day = await date.inputValue();
  const next = new Date(`${day}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const nextDay = next.toISOString().slice(0, 10);
  await date.fill(nextDay);
  await page.getByTestId('event-form-save').click();
  await page.getByTestId('event-save-choice').locator('[data-choice="series"]').click();
  await expect(page.getByTestId('event-form')).toHaveCount(0);
  const patched = writes(google, 'PATCH').at(-1)!;
  // The series itself, its first day a day later, and its rule on the new weekday.
  expect(patched.path).toMatch(new RegExp(`/events/seed\\d+$`));
  expect(patched.body).toMatchObject({
    start: { dateTime: `${localDate(-6)}T09:00:00` },
    recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${weekdayCode(nextDay)}`],
  });
});

test('a one-off event can be made to repeat, without asking which days', async ({ page, google }) => {
  await openCalendarTab(page);
  await page.locator('button[data-testid="calendar-event"]', { hasText: 'Pizza night' }).first().click();
  await page.getByTestId('event-form-repeat').click();
  await page.locator('[data-frequency="weekly"]').click();
  await page.getByTestId('event-repeat-done').click();
  await page.getByTestId('event-form-save').click();
  await expect(page.getByTestId('event-save-choice')).toHaveCount(0);
  await expect(page.getByTestId('event-form')).toHaveCount(0);
  const patched = writes(google, 'PATCH').at(-1)!;
  // The event itself, not a day of a series, and its times are left alone.
  expect(patched.path).toMatch(new RegExp(`/calendars/${FAMILY}/events/seed\\d+$`));
  expect(patched.body).toMatchObject({ summary: 'Pizza night', recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${weekdayCode(localDate(0))}`] });
  expect(patched.body).not.toHaveProperty('start');
});

test.describe('on the wall', () => {
  test.use({ viewport: { width: 1080, height: 1920 } });

test('the wall adds an event on an empty day with its own keyboard, then removes it', async ({ page, google }) => {
  const day = localDate(4);
  await page.goto('/display?screen=wall');
  const cell = page.locator(`[data-open-day="${day}"]`).first();
  await expect(cell).toBeVisible({ timeout: 30_000 });
  await cell.click();
  await page.getByTestId('day-sheet-add-event').click();
  await expect(page.getByTestId('wall-event-form')).toBeVisible();
  // The first letter is a capital on its own.
  for (const key of ['S', 'w', 'i', 'm']) await page.locator(`[data-testid="wall-event-form"] [data-key="${key}"]`).click();
  await page.locator('[data-testid="wall-event-form"] [data-key="action"]').click();
  // The team calendar is on the wall but can only be read, and the form says so.
  await expect(page.getByTestId('wall-event-read-only')).toHaveText('Only some calendars can take new events. Some can only be read.');
  // Every hour of the day is on the grid, late evening included.
  await expect(page.locator('[data-testid="wall-event-form"] [data-hour="22"]')).toHaveText('10PM');
  await page.locator('[data-testid="wall-event-form"] [data-hour="22"]').click();
  await page.getByTestId('wall-event-save').click();
  await expect(page.getByTestId('wall-event-form')).toHaveCount(0);
  const posted = writes(google, 'POST').at(-1)!;
  expect(posted.body).toMatchObject({ summary: 'Swim', start: { dateTime: `${day}T22:00:00` }, end: { dateTime: `${day}T23:00:00` } });
  expect(posted.path).toBe(`/calendar/v3/calendars/${FAMILY}/events`);

  const event = page.locator('[data-event-id]', { hasText: 'Swim' }).first();
  await expect(event).toBeVisible({ timeout: 15_000 });
  await event.click();
  await page.getByTestId('event-detail-remove').click();
  await page.getByTestId('event-detail-remove-ask').locator('[data-choice="instance"]').click();
  await expect.poll(() => writes(google, 'DELETE').length).toBeGreaterThan(0);
  expect(writes(google, 'DELETE').at(-1)!.path).toMatch(new RegExp(`^/calendar/v3/calendars/${FAMILY}/events/ev\\d+$`));
});

test('the wall\'s "Type on your phone" code opens the phone form at an address a phone can reach', async ({ page, request }) => {
  const day = localDate(3);
  await page.goto('/display?screen=wall');
  const cell = page.locator(`[data-open-day="${day}"]`).first();
  await expect(cell).toBeVisible({ timeout: 30_000 });
  await cell.click();
  await page.getByTestId('day-sheet-add-event').click();
  await page.getByTestId('wall-event-handoff').click();
  // The test browser is on loopback, like the wall on the hub Pi itself, so the
  // hub's LAN address is used (the page's own origin only on a runner with none).
  const hub = (await (await request.get('/api/system/address')).json()) as { origin: string | null };
  const expected = `${hub.origin ?? new URL(page.url()).origin}/remote?tab=calendar&add=${day}`;
  const escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(page.getByTestId('wall-event-phone-link')).toHaveAttribute('data-url', new RegExp(`^${escaped}(&wall=[^&]+)?&from=[^&]+$`));
  if (hub.origin) expect(expected).not.toMatch(/localhost|127\.0\.0\.1/);
});

test('on the wall, a length picked with Other stays the same when the start moves', async ({ page, google }) => {
  const day = localDate(3);
  await page.goto('/display?screen=wall');
  const cell = page.locator(`[data-open-day="${day}"]`).first();
  await expect(cell).toBeVisible({ timeout: 30_000 });
  await cell.click();
  await page.getByTestId('day-sheet-add-event').click();
  const form = page.getByTestId('wall-event-form');
  for (const key of ['A', 'r', 't']) await form.locator(`[data-key="${key}"]`).click();
  await form.locator('[data-key="action"]').click();
  await form.locator('[data-hour="10"]').click();
  await page.getByTestId('wall-event-length').locator('[data-choice="other"]').click();
  // Ends at 2 PM: four hours, which no length button offers.
  await form.locator('[data-hour="14"]').click();
  await page.getByTestId('wall-event-start-folded').click();
  await form.locator('[data-hour="12"]').click();
  await expect(page.getByTestId('wall-event-end-folded')).toContainText('4:00');
  await page.getByTestId('wall-event-save').click();
  await expect(form).toHaveCount(0);
  const posted = writes(google, 'POST').at(-1)!;
  expect(posted.body).toMatchObject({ summary: 'Art', start: { dateTime: `${day}T12:00:00` }, end: { dateTime: `${day}T16:00:00` } });
});

test('with adding off, the phone says so and neither the phone nor the wall offers it', async ({ page, request }) => {
  await request.put('/api/config', { data: config(false) });
  await openCalendarTab(page);
  await expect(page.getByTestId('calendar-adding-card')).toContainText('Adding events is turned off');
  await expect(page.getByTestId('calendar-add-event')).toHaveCount(0);
  // Every event opens as one that can only be read.
  await expect(page.locator('[data-testid="calendar-event"]:not([data-read-only])')).toHaveCount(0);

  await page.goto('/display?screen=wall');
  const busyDay = page.locator(`[data-open-day="${localDate(0)}"]`).first();
  await expect(busyDay).toBeVisible({ timeout: 30_000 });
  await busyDay.click();
  await expect(page.getByTestId('day-sheet-add-event')).toHaveCount(0);
  // An empty day stays plain text, as it always was.
  await expect(page.locator(`[data-open-day="${localDate(5)}"]`)).toHaveCount(0);
  await request.put('/api/config', { data: config(true) });
});

test('a Multi-Month card adds on an empty day too, and keeps it plain with "Add events from a day" off', async ({ page, request, google }) => {
  const months = (moduleAdds: boolean): ScreenConfiguration => ({
    ...config(),
    screens: [makeScreen('wall', 'Wall', [{ ...buildModuleInstance('multi-month'), config: { monthCount: 2, showEventMarks: true, eventTapDetails: true, ...(moduleAdds ? {} : { addEvents: false }) } }])],
  });
  const day = localDate(6);
  await request.put('/api/config', { data: months(true) });
  await page.goto('/display?screen=wall');
  const cell = page.locator(`[data-open-day="${day}"]`).first();
  await expect(cell).toBeVisible({ timeout: 30_000 });
  await cell.click();
  await page.getByTestId('day-sheet-add-event').click();
  const form = page.getByTestId('wall-event-form');
  for (const key of ['Z', 'o', 'o']) await form.locator(`[data-key="${key}"]`).click();
  await form.locator('[data-key="action"]').click();
  await form.locator('[data-hour="11"]').click();
  await page.getByTestId('wall-event-save').click();
  await expect(form).toHaveCount(0);
  expect(writes(google, 'POST').at(-1)!.body).toMatchObject({ summary: 'Zoo', start: { dateTime: `${day}T11:00:00` } });

  await request.put('/api/config', { data: months(false) });
  await page.goto('/display?screen=wall');
  await expect(page.locator(`[data-open-day="${localDate(0)}"]`).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-open-day="${localDate(5)}"]`)).toHaveCount(0);
  await request.put('/api/config', { data: config(true) });
});

test('a calendar with "Add events from a day" off offers no adding, while the phone still can', async ({ page, request }) => {
  await request.put('/api/config', { data: config(true, false) });
  await page.goto('/display?screen=wall');
  const busyDay = page.locator(`[data-open-day="${localDate(0)}"]`).first();
  await expect(busyDay).toBeVisible({ timeout: 30_000 });
  await busyDay.click();
  await expect(page.locator('[data-day-sheet-style]')).toBeVisible();
  await expect(page.getByTestId('day-sheet-add-event')).toHaveCount(0);
  await expect(page.locator(`[data-open-day="${localDate(5)}"]`)).toHaveCount(0);
  await request.put('/api/config', { data: config(true) });
});
});

/** The wall's calendar showing only `shown`, as a family sets up a screen for one calendar. */
const showing = (shown: string[]): ScreenConfiguration => ({
  ...config(),
  screens: [makeScreen('wall', 'Wall', [{ ...buildModuleInstance('fullscreen-calendar'), id: 'kids-calendar', config: { view: 'rolling', rollingWeeksToShow: 2, eventTapDetails: true, sourceFilter: shown } }])],
});

test('a calendar that shows one calendar adds there from the wall and from its phone code, whatever was used last', async ({ page, request, google }) => {
  await request.put('/api/config', { data: showing([KIDS]) });
  // This wall and this phone both added to Family last time.
  await page.addInitScript((family) => {
    localStorage.setItem('hs.wall.lastCalendar', family);
    localStorage.setItem('hs.calendarTab.lastCalendar', family);
  }, FAMILY);
  const day = localDate(8);
  await page.goto('/display?screen=wall');
  const cell = page.locator(`[data-open-day="${day}"]`).first();
  await expect(cell).toBeVisible({ timeout: 30_000 });
  await cell.click();
  await page.getByTestId('day-sheet-add-event').click();
  const form = page.getByTestId('wall-event-form');
  for (const key of ['G', 'y', 'm']) await form.locator(`[data-key="${key}"]`).click();
  await form.locator('[data-key="action"]').click();
  // One calendar, named, with nothing to pick.
  await expect(page.getByTestId('wall-event-one-calendar')).toHaveText('Kids activities');
  await expect(page.getByTestId('wall-event-calendar')).toHaveCount(0);
  await form.locator('[data-hour="10"]').click();
  await page.getByTestId('wall-event-save').click();
  await expect(form).toHaveCount(0);
  expect(writes(google, 'POST').at(-1)!.path).toBe(`/calendar/v3/calendars/${KIDS}/events`);
  // Nothing to remember from a form with no choice: the family screen still starts on Family.
  expect(await page.evaluate(() => localStorage.getItem('hs.wall.lastCalendar'))).toBe(FAMILY);

  // The code names the module, and the phone's form offers what that module shows.
  await cell.click();
  await page.getByTestId('day-sheet-add-event').click();
  await page.getByTestId('wall-event-handoff').click();
  const url = new URL((await page.getByTestId('wall-event-phone-link').getAttribute('data-url'))!);
  expect(url.searchParams.get('from')).toBe('kids-calendar');
  await page.goto(`/remote${url.search}`);
  await expect(page.getByTestId('event-form-one-calendar')).toHaveText('Kids activities');
  await expect(page.locator('[data-calendar]')).toHaveCount(0);
  // The code is used once: the module is gone from the address with the day.
  await expect.poll(() => new URL(page.url()).search).toBe('?tab=calendar');
  await page.getByTestId('event-form-title').fill('Dentist');
  await page.getByTestId('event-form-save').click();
  await expect(page.getByTestId('event-form')).toHaveCount(0);
  expect(writes(google, 'POST').at(-1)!.path).toBe(`/calendar/v3/calendars/${KIDS}/events`);

  // The phone's own Add event still offers every calendar that takes events.
  await page.getByTestId('calendar-add-event').first().click();
  await expect(page.locator('[data-calendar]')).toHaveCount(2);
  await request.put('/api/config', { data: config(true) });
});

test('a calendar that shows only a calendar that cannot take events offers no adding, and still opens its days', async ({ page, request }) => {
  await request.put('/api/config', { data: showing([TEAM]) });
  await page.goto('/display?screen=wall');
  const gameDay = page.locator(`[data-open-day="${localDate(1)}"]`).first();
  await expect(gameDay).toBeVisible({ timeout: 30_000 });
  await gameDay.click();
  await expect(page.locator('[data-day-sheet-style]')).toBeVisible();
  await expect(page.getByTestId('day-sheet-add-event')).toHaveCount(0);
  // An empty day stays plain, as with adding off.
  await expect(page.locator(`[data-open-day="${localDate(5)}"]`)).toHaveCount(0);

  // The editor says so under the switch, in place of its help. Its canvas needs a computer's width.
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto('/editor');
  await expect(page.getByTestId('editor-canvas')).toBeVisible();
  await page.locator('[data-module-id="kids-calendar"]').click();
  await page.getByRole('button', { name: /^Touch/i }).first().click();
  await expect(page.getByTestId('add-events-none')).toHaveText('None of the calendars shown here can take new events.');
  await request.put('/api/config', { data: config(true) });
});

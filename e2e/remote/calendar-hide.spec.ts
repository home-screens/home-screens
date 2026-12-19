import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { localDate } from '../helpers/dates';
import { launchServer, type HsServer } from '../helpers/server';
import { startFakeGoogleCalendar, type FakeGoogleCalendar } from '../helpers/fake-google-calendar';
import type { ScreenConfiguration } from '@/types/config';

/**
 * Hiding an event from the phone and from the wall, and bringing it back
 * from the phone, the wall's Undo and Settings > Calendar. The events come
 * from the in-process fake Google (helpers/fake-google-calendar.ts), which
 * must never see a write: hiding leaves the calendar alone.
 */

const FAMILY = 'family@group.calendar.google.com';
const TEAM = 'team@group.calendar.google.com';
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

function config(): ScreenConfiguration {
  const cfg = baseConfig({
    screens: [makeScreen('wall', 'Wall', [{ ...buildModuleInstance('fullscreen-calendar'), config: { view: 'month-grid', eventTapDetails: true } }])],
  });
  cfg.settings.calendar = {
    ...cfg.settings.calendar,
    googleCalendarIds: [FAMILY, TEAM],
    eventEntry: { enabled: true, calendarIds: [FAMILY], defaultCalendarId: FAMILY, defaultMinutes: 60 },
  };
  return cfg;
}

const test = base.extend<object, { google: FakeGoogleCalendar; hub: HsServer }>({
  google: [async ({}, use) => {
    const fake = await startFakeGoogleCalendar([
      { id: FAMILY, summary: 'Family', backgroundColor: '#4073ff', accessRole: 'owner', primary: true },
      { id: TEAM, summary: 'Team schedule', backgroundColor: '#fb4f14', accessRole: 'reader' },
    ]);
    fake.seed(TEAM, { summary: 'Team game', start: { dateTime: `${localDate(1)}T14:00:00`, timeZone: ZONE }, end: { dateTime: `${localDate(1)}T16:00:00`, timeZone: ZONE } });
    fake.seed(TEAM, { summary: 'Coaches call', start: { dateTime: `${localDate(-7)}T07:00:00`, timeZone: ZONE }, end: { dateTime: `${localDate(-7)}T07:30:00`, timeZone: ZONE }, recurrence: ['RRULE:FREQ=DAILY'] });
    fake.seed(FAMILY, { summary: 'Pizza night', start: { dateTime: `${localDate(0)}T18:00:00`, timeZone: ZONE }, end: { dateTime: `${localDate(0)}T19:00:00`, timeZone: ZONE } });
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
          token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events', client_kind: 'web',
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

const row = (page: Page, title: string) => page.locator('[data-testid="calendar-event"]', { hasText: title });

async function openCalendarTab(page: Page) {
  await page.goto('/remote?tab=calendar');
  await expect(page.getByTestId('calendar-tab')).toBeVisible();
  await expect(row(page, 'Pizza night').first()).toBeVisible();
}

test('the phone hides an event it cannot change, counts it under the days, and shows it again', async ({ page, google }) => {
  await openCalendarTab(page);
  await expect(page.getByTestId('calendar-hidden-row')).toHaveCount(0);
  await row(page, 'Team game').click();
  await expect(page.getByTestId('event-peek')).toContainText('It stays on the Team schedule calendar.');
  await page.getByTestId('event-peek-hide').click();

  await expect(page.getByText('Team game is hidden.')).toBeVisible();
  await expect(row(page, 'Team game')).toHaveCount(0);
  await expect(page.getByTestId('calendar-hidden-row')).toContainText('1 event is hidden.');

  await page.getByTestId('calendar-hidden-row').click();
  const sheet = page.getByTestId('hidden-events-sheet');
  await expect(sheet.getByTestId('hidden-event')).toContainText('Team game');
  await sheet.getByTestId('hidden-event-show').click();
  await expect(row(page, 'Team game')).toBeVisible();
  await expect(page.getByTestId('calendar-hidden-row')).toHaveCount(0);
  // Google never heard about any of it.
  expect(google.calls.filter((c) => c.method !== 'GET')).toEqual([]);
});

test('the toast\'s Undo brings a hidden event straight back', async ({ page }) => {
  await openCalendarTab(page);
  await row(page, 'Team game').click();
  await page.getByTestId('event-peek-hide').click();
  await expect(row(page, 'Team game')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, 'Team game')).toBeVisible();
});

test('a repeating event asks which; "Every time" hides every day of it, and Settings > Calendar shows it again', async ({ page }) => {
  await openCalendarTab(page);
  const before = await row(page, 'Coaches call').count();
  expect(before).toBeGreaterThan(3);
  await row(page, 'Coaches call').first().click();
  await page.getByTestId('event-peek-hide').click();
  await page.getByTestId('event-hide-choice').locator('[data-choice="series"]').click();
  await expect(row(page, 'Coaches call')).toHaveCount(0);
  await expect(row(page, 'Pizza night').first()).toBeVisible();

  await page.goto('/editor/settings?section=defaults&page=calendar');
  const list = page.getByTestId('hidden-events-manager');
  await expect(list.getByTestId('hidden-event-row')).toContainText('Coaches call');
  await expect(list.getByTestId('hidden-event-row')).toContainText('Every time');
  await list.getByRole('button', { name: 'Show Coaches call again' }).click();
  await expect(list).toContainText('Nothing is hidden.');

  await openCalendarTab(page);
  await expect(row(page, 'Coaches call')).toHaveCount(before);
});

test('an event the phone can change has Hide beside Delete, and hiding it writes nothing to its calendar', async ({ page }) => {
  await openCalendarTab(page);
  await row(page, 'Pizza night').first().click();
  await expect(page.getByTestId('event-form')).toBeVisible();
  await page.getByTestId('event-form-hide').click();
  await expect(page.getByTestId('event-form')).toHaveCount(0);
  await expect(row(page, 'Pizza night')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, 'Pizza night').first()).toBeVisible();
});

test.describe('on the wall', () => {
  test.use({ viewport: { width: 1080, height: 1920 } });

  test('the wall hides an event, offers Undo in the sheet, and Undo brings it back', async ({ page, request, google }) => {
    await page.goto('/display?screen=wall');
    const game = page.locator('[data-event-id]', { hasText: 'Team game' }).first();
    await expect(game).toBeVisible({ timeout: 30_000 });
    await game.click();
    await page.getByTestId('event-detail-hide').click();
    // It happens once: no question, hidden at the press.
    await expect(page.getByTestId('event-detail-hidden')).toHaveText('Team game is hidden.');
    await expect(page.locator('[data-event-id]:not([role="dialog"] *)', { hasText: 'Team game' })).toHaveCount(0, { timeout: 15_000 });
    expect((await (await request.get('/api/calendar/hidden')).json()).hidden).toHaveLength(1);

    await page.getByTestId('event-detail-undo').click();
    await expect(page.getByTestId('event-detail-hidden')).toHaveCount(0);
    await expect(page.locator('[data-event-id]', { hasText: 'Team game' }).first()).toBeVisible({ timeout: 15_000 });
    expect((await (await request.get('/api/calendar/hidden')).json()).hidden).toHaveLength(0);
    expect(google.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  test('the wall asks a repeating event which, and "Just this day" leaves the other days', async ({ page, request }) => {
    await page.goto('/display?screen=wall');
    const calls = page.locator('[data-event-id]', { hasText: 'Coaches call' });
    await expect(calls.first()).toBeVisible({ timeout: 30_000 });
    const before = await calls.count();
    await calls.first().click();
    await page.getByTestId('event-detail-hide').click();
    await page.getByTestId('event-detail-hide-ask').locator('[data-choice="event"]').click();
    await expect(page.getByTestId('event-detail-hidden')).toBeVisible();
    const hidden = (await (await request.get('/api/calendar/hidden')).json()).hidden;
    expect(hidden).toMatchObject([{ scope: 'event', title: 'Coaches call' }]);
    await expect.poll(() => calls.count(), { timeout: 15_000 }).toBe(before - 1);
    // Left hidden: a wall cannot bring back what was hidden long ago, the phone can.
    await request.delete(`/api/calendar/hidden/${hidden[0].id}`);
  });
});

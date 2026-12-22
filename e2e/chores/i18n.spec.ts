import { seedHouseholdChores } from '../helpers/api';
import { test, expect } from '../fixtures';
import { LOCALES } from '@/i18n/manifest';
import { putConfig } from '../helpers/api';
import { baseConfig, choreChartModule, makeScreen } from '../helpers/config-fixtures';

/**
 * /chores (kid view) locale matrix: one translated chrome assertion per
 * manifest locale (remote.json `choresTab.subNav.today`, the sub-nav pill the
 * kid view always shows). Kid-copy matters here: this surface is used by
 * children, so the translated string rendering is part of the contract.
 *
 * Values verified against src/translations/<locale>/remote.json; each differs
 * from the en-US "Today" so a fallback-to-English regression fails.
 */
const LOCALE_TODAY: Record<string, string> = {
  'en-US': 'Today',
  'de-DE': 'Heute',
  'fr-FR': "Aujourd'hui",
  'es-ES': 'Hoy',
  'nl-NL': 'Vandaag',
  'pt-BR': 'Hoje',
  'da-DK': 'I dag',
  'it-IT': 'Oggi',
  'sv-SE': 'I dag',
  'nb-NO': 'I dag',
  'pl-PL': 'Dzisiaj',
};

const CHORE_DATA = {
  members: [{ id: 'm1', name: 'Avery', emoji: '🦊', color: '#f59e0b' }],
  chores: [{
    id: 'c1', name: 'Feed the dog', emoji: '🐶', points: 1, frequency: 'daily',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['m1'], rotation: 'fixed',
  }],
};

for (const locale of Object.keys(LOCALES)) {
  test(`/chores kid view renders translated chrome in ${locale}`, async ({ page, request, sandboxDir }) => {
    const today = LOCALE_TODAY[locale];
    expect(today, `add a LOCALE_TODAY entry for ${locale}`).toBeDefined();

    await putConfig(request, baseConfig({
      screens: [makeScreen('s1', 'S1', [choreChartModule()])],
      settings: { locale },
    }));
    const seeded = await seedHouseholdChores(request, sandboxDir, CHORE_DATA);
    expect(seeded.ok()).toBe(true);

    await page.goto('/chores');
    // The seeded chore renders (page is alive) and the sub-nav pill reads in
    // the target tongue.
    await expect(page.getByText('Feed the dog')).toBeVisible();
    await expect(page.getByText(today, { exact: true }).first()).toBeVisible();
    if (locale !== 'en-US') {
      await expect(page.getByText(LOCALE_TODAY['en-US'], { exact: true })).toHaveCount(0);
    }
  });
}

/**
 * Same check for the kid view, which shares the (remote) layout. This is the
 * surface where a raw key does the most damage: a child reading
 * `choresTab.subNav.today` has no way to know it means "still loading".
 */
test('/chores renders translated chrome with no i18n fetch available', async ({ page, request, sandboxDir }) => {
  await page.route('**/api/i18n/**', (route) => route.abort());

  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [choreChartModule()])],
    settings: { locale: 'de-DE' },
  }));
  const seeded = await seedHouseholdChores(request, sandboxDir, CHORE_DATA);
  expect(seeded.ok()).toBe(true);

  await page.goto('/chores');

  await expect(page.getByText('Feed the dog')).toBeVisible();
  await expect(page.getByText(LOCALE_TODAY['de-DE'], { exact: true }).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('choresTab.');
});

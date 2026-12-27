import { test, expect } from '../fixtures';
import type { APIRequestContext, Page } from '@playwright/test';
import { clearSecrets, getConfig, putConfig, seedDisplaySharedState, seedNotes, seedTimetables, E2E_NOTE_TEXTS } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';
import { autosaved, moduleConfig, openCalendarFold, selectModule } from '../helpers/editor';
import { seedFixturePlugin, FIXTURE_PLUGIN_TYPE } from '../helpers/fixture-plugin';
import { DEFAULT_MODULE_STYLE, type ModuleInstance } from '@/types/config';

/**
 * PropertyPanel config editing. Config-section fields use the Labeled* UI
 * primitives, which nest their control inside a `<label>` (implicit
 * association), so Playwright's getByLabel / getByRole reach them without new
 * test hooks. Each test edits one field, waits out the debounced autosave
 * (PUT /api/config), then asserts both the persisted config and, where the
 * field maps to visible output, the editor preview re-rendered.
 *
 * selectModule / autosaved / moduleConfig live in ../helpers/editor so the
 * settings specs can reuse them.
 */

test('text: editing Content persists and re-renders the preview', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('text', { content: 'ORIGINAL' }));

  await autosaved(page, async () => {
    await page.getByLabel('Content').fill('EDITED VIA PANEL');
  });

  expect((await moduleConfig(request, 'text')).content).toBe('EDITED VIA PANEL');
  await expect(page.locator('[data-module-id="text-1"]').getByText('EDITED VIA PANEL')).toBeVisible();
});

test('greeting: editing Name persists and re-renders the preview', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('greeting', { name: 'ORIGINAL' }));

  await autosaved(page, async () => {
    await page.getByLabel('Name').fill('PANELNAME');
  });

  expect((await moduleConfig(request, 'greeting')).name).toBe('PANELNAME');
  await expect(page.locator('[data-module-id="greeting-1"]')).toContainText('PANELNAME');
});

// ViewSelect renders <label><span>View</span><select/></label>. Its span text
// is exactly "View", which also prefixes "View mode" elsewhere, so match the
// label whose span is exactly "View" and drill to its <select>.
function viewSelect(page: Page) {
  return page
    .locator('label')
    .filter({ has: page.getByText('View', { exact: true }) })
    .locator('select');
}

test('clock: switching View persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock'));

  await autosaved(page, async () => {
    await viewSelect(page).selectOption('digital');
  });

  expect((await moduleConfig(request, 'clock')).view).toBe('digital');
});

test('clock: picking an Hour format persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock'));
  const picker = page.getByRole('combobox', { name: 'Hour format' });
  // A new clock follows the display setting.
  await expect(picker).toHaveValue('inherit');

  await autosaved(page, async () => {
    await picker.selectOption('24h');
  });

  expect((await moduleConfig(request, 'clock')).hourFormat).toBe('24h');
});

test('date: switching View persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('date'));

  await autosaved(page, async () => {
    await viewSelect(page).selectOption('banner');
  });

  expect((await moduleConfig(request, 'date')).view).toBe('banner');
});

test('clock: picking a Timezone persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock'));

  await autosaved(page, async () => {
    const tz = page.getByRole('combobox', { name: 'Time zone' });
    await tz.click();               // opens with the full list
    await tz.fill('kiri');          // filters to the pinned row + Pacific/Kiritimati
    await tz.press('ArrowDown');    // highlight 0: the pinned default row
    await tz.press('ArrowDown');    // highlight 1: Pacific/Kiritimati
    await tz.press('Enter');
  });

  expect((await moduleConfig(request, 'clock')).timezone).toBe('Pacific/Kiritimati');
});

test('clock: resetting to the display setting persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock', { timezone: 'Asia/Tokyo' }));

  await autosaved(page, async () => {
    const tz = page.getByRole('combobox', { name: 'Time zone' });
    await tz.click();
    await tz.press('ArrowDown');    // highlight 0: the pinned default row
    await tz.press('Enter');
  });

  // Module config keeps the explicit empty string; the settings page drops the key entirely (undefined).
  expect((await moduleConfig(request, 'clock')).timezone).toBe('');
});

test('date: picking a Timezone persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('date'));

  await autosaved(page, async () => {
    const tz = page.getByRole('combobox', { name: 'Time zone' });
    await tz.click();
    await tz.fill('kiri');
    await tz.press('ArrowDown');
    await tz.press('ArrowDown');
    await tz.press('Enter');
  });

  expect((await moduleConfig(request, 'date')).timezone).toBe('Pacific/Kiritimati');
});

test('clock: picking a Timezone with the mouse persists and closes the list', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock'));

  await autosaved(page, async () => {
    const tz = page.getByRole('combobox', { name: 'Time zone' });
    await tz.click();
    // Mouse pick, not keyboard: guards against the wrapping-label bug where
    // the trailing click reopens the list right after the pick.
    await page.getByRole('option', { name: /Kiritimati/ }).click();
    await expect(tz).toHaveAttribute('aria-expanded', 'false');
  });

  expect((await moduleConfig(request, 'clock')).timezone).toBe('Pacific/Kiritimati');
});

test('clock: typing an exact zone and pressing Enter persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock'));

  await autosaved(page, async () => {
    const tz = page.getByRole('combobox', { name: 'Time zone' });
    await tz.click();
    await tz.fill('Asia/Kolkata');
    await tz.press('Enter');
  });

  expect((await moduleConfig(request, 'clock')).timezone).toBe('Asia/Kolkata');
});

test('clock: Tab commits an arrow-highlighted timezone before focus moves on', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock'));

  await autosaved(page, async () => {
    const tz = page.getByRole('combobox', { name: 'Time zone' });
    await tz.click();
    await tz.fill('kiri');
    await tz.press('ArrowDown');    // highlight 0: the pinned default row
    await tz.press('ArrowDown');    // highlight 1: Pacific/Kiritimati
    await tz.press('Tab');          // must commit the highlighted row, not discard it
  });

  expect((await moduleConfig(request, 'clock')).timezone).toBe('Pacific/Kiritimati');
});

test('clock: a zero-match timezone query shows the empty state and commits nothing', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock', { timezone: 'Asia/Tokyo' }));

  const tz = page.getByRole('combobox', { name: 'Time zone' });
  await tz.click();
  await tz.fill('tokoy'); // typo: matches nothing, and the pinned row must NOT survive alone
  const list = page.getByRole('listbox', { name: 'Time zone' });
  await expect(list).toContainText('No matches');
  await expect(list.getByRole('option')).toHaveCount(0);
  await tz.press('ArrowDown');
  await tz.press('Enter'); // nothing to pick: must not silently clear the override
  await tz.press('Escape');

  expect((await moduleConfig(request, 'clock')).timezone).toBe('Asia/Tokyo');
});

test('calendar: switching View Mode persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar'));

  await autosaved(page, async () => {
    await page.getByLabel('View mode').selectOption('month');
  });

  expect((await moduleConfig(request, 'calendar')).viewMode).toBe('month');
});

test('calendar: toggling event backgrounds persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar'));
  await openCalendarFold(page, 'Event rows');

  const background = page.getByRole('switch', { name: 'Show event backgrounds' });
  await expect(background).toBeChecked();
  await autosaved(page, async () => {
    await background.click();
  });

  expect((await moduleConfig(request, 'calendar')).showEventBackground).toBe(false);
});

test('calendar: choosing Title only for all-day events persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar'));
  await openCalendarFold(page, 'Event rows');

  const allDay = page.getByLabel('All-day events');
  await expect(allDay).toHaveValue('full');
  await autosaved(page, async () => {
    await allDay.selectOption('title-only');
  });

  expect((await moduleConfig(request, 'calendar')).allDayStyle).toBe('title-only');
});

test('calendar: the week grid offers Show Time for its classic pills, and it persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar', { viewMode: 'week' }));
  await openCalendarFold(page, 'Event rows');

  const showTime = page.getByRole('switch', { name: 'Show time' });
  await expect(showTime).toBeChecked();
  await autosaved(page, async () => {
    await showTime.click();
  });
  expect((await moduleConfig(request, 'calendar')).showTime).toBe(false);

  // The colored look always leads with the time, so the switch goes away there.
  await autosaved(page, async () => {
    await page.getByLabel('Event style').selectOption('colored');
  });
  await expect(page.getByRole('switch', { name: 'Show time' })).toHaveCount(0);
});

test('calendar: switching Event Style persists', async ({ page, request }) => {
  // The Event style select only renders in the grid views, and the month /
  // multi-week grids show it only under the banner theme (the modern themes
  // own their pill styling), so the theme is pinned explicitly.
  await selectModule(page, request, buildModuleInstance('calendar', { viewMode: 'multi-week', gridTheme: 'banner' }));
  await openCalendarFold(page, 'Event rows');

  // gridEventStyle defaults 'classic'; switch to 'colored'.
  await autosaved(page, async () => {
    await page.getByLabel('Event style').selectOption('colored');
  });

  expect((await moduleConfig(request, 'calendar')).gridEventStyle).toBe('colored');
  // The timed-event background toggle only appears in Colored mode; one click flips it on.
  const pill = page.getByRole('switch', { name: 'Background behind timed events' });
  await expect(pill).toBeVisible();
  await autosaved(page, async () => {
    await pill.click();
  });

  expect((await moduleConfig(request, 'calendar')).gridEventPillBackground).toBe(true);
});

test('calendar: rolling Weeks to Show slider persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar', { viewMode: 'rolling', weeksToShow: 2 }));

  // The slider re-bounds to 1-8 for rolling (the multi-week grid runs 2-12);
  // native range inputs carry that as min/max: the source of the implicit
  // aria-value bounds, so pin the attributes before stepping. 2 + one right → 3.
  const slider = page.getByRole('slider', { name: 'Weeks to show' });
  await expect(slider).toHaveAttribute('min', '1');
  await expect(slider).toHaveAttribute('max', '8');

  await autosaved(page, async () => {
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'calendar')).weeksToShow).toBe(3);
});

test('fullscreen-calendar: rolling Weeks to Show slider persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-calendar', { view: 'rolling' }));

  // Bounds are always 1-8 here; pinning them guards a regression that a
  // value-only assertion at default 6 + one right → 7 could not catch.
  const slider = page.getByRole('slider', { name: 'Weeks to show' });
  await expect(slider).toHaveAttribute('min', '1');
  await expect(slider).toHaveAttribute('max', '8');

  await autosaved(page, async () => {
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'fullscreen-calendar')).rollingWeeksToShow).toBe(7);
});

test('fullscreen-calendar: multi-week grid is offered and its Weeks to Show slider persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-calendar', { view: 'week-list' }));

  await autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'View', exact: true }).selectOption({ label: 'Multi-week grid' });
  });
  expect((await moduleConfig(request, 'fullscreen-calendar')).view).toBe('multi-week');

  // Whole weeks run 2-12, where the rolling weeks run 1-8.
  const slider = page.getByRole('slider', { name: 'Weeks to show' });
  await expect(slider).toHaveAttribute('min', '2');
  await expect(slider).toHaveAttribute('max', '12');

  await autosaved(page, async () => {
    await slider.focus();
    await slider.press('ArrowLeft');
  });

  expect((await moduleConfig(request, 'fullscreen-calendar')).weeksToShow).toBe(5);
});

test('fullscreen-calendar: a view the wall switches to has its own settings, and the week settings show for it', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-calendar', { view: 'rolling', eventTapDetails: true, wallViews: ['month-grid'] }));

  // Rolling weeks starts on today and prints no week numbers, yet both
  // settings are here because the Month button's view uses them.
  await expect(page.getByText('Used by Month grid.')).toBeVisible();
  await autosaved(page, async () => {
    await page.getByLabel('Week starts on').selectOption('monday');
  });
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show week numbers' }).click();
  });

  // The own view's block is open; the borrowed view's opens on a click.
  const month = page.locator('[data-view-block="month-grid"]');
  await expect(page.locator('[data-view-block="rolling"]').getByRole('slider', { name: 'Weeks to show' })).toBeVisible();
  await expect(month.getByLabel('Max events per cell (0 = auto)')).toHaveCount(0);
  await month.getByRole('button', { name: /Month grid/ }).click();
  await autosaved(page, async () => {
    await month.getByLabel('Max events per cell (0 = auto)').fill('3');
  });

  const saved = await moduleConfig(request, 'fullscreen-calendar');
  expect(saved.startDay).toBe('monday');
  expect(saved.showWeekNumbers).toBe(true);
  expect(saved.monthMaxEventsPerCell).toBe(3);
  expect(saved.view).toBe('rolling');
});

test('calendar: with no view button that uses weeks, a rolling card has no week settings', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar', { viewMode: 'rolling', eventTapDetails: true, wallViews: ['daily'] }));

  await expect(page.locator('[data-view-block="rolling"]')).toBeVisible();
  await expect(page.locator('[data-view-block="daily"]')).toBeVisible();
  await expect(page.getByLabel('Week starts on')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show week numbers' })).toHaveCount(0);
});

test('calendar: adding a title filter term persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar'));
  await openCalendarFold(page, 'Calendars');

  const termInput = page.getByPlaceholder('Type a word, press Enter');
  await autosaved(page, async () => {
    await termInput.fill('Lunch');
    await termInput.press('Enter');
  });

  expect((await moduleConfig(request, 'calendar')).titleFilter).toEqual({ mode: 'exclude', terms: ['Lunch'] });

  await autosaved(page, async () => {
    await page.getByLabel('Show events').selectOption('include');
  });

  expect((await moduleConfig(request, 'calendar')).titleFilter).toEqual({ mode: 'include', terms: ['Lunch'] });
});

test('calendar: picking a title filter mode before any term survives adding the first term', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar'));
  await openCalendarFold(page, 'Calendars');

  // Picking 'include' with zero terms must not silently revert to the
  // 'exclude' default: it has to stick until (and through) the first term.
  await autosaved(page, async () => {
    await page.getByLabel('Show events').selectOption('include');
  });

  const termInput = page.getByPlaceholder('Type a word, press Enter');
  await autosaved(page, async () => {
    await termInput.fill('Soccer');
    await termInput.press('Enter');
  });

  expect((await moduleConfig(request, 'calendar')).titleFilter).toEqual({ mode: 'include', terms: ['Soccer'] });
});

test('calendar: adding an event rule and a day rule persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar'));

  // The rule lists live behind the collapsed "Advanced looks" group.
  await page.getByRole('button', { name: /Advanced looks/i }).click();

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Add an event rule' }).click();
  });
  const eventCard = page.locator('[data-rules-list="events"] [data-rule-card]').first();
  await autosaved(page, async () => {
    await eventCard.getByLabel('Words').fill('Lunch');
  });
  await autosaved(page, async () => {
    await eventCard.getByLabel('Hide it').click();
  });

  const eventRules = (await moduleConfig(request, 'calendar')).eventRules as Array<Record<string, unknown>>;
  expect(eventRules).toHaveLength(1);
  expect(eventRules[0].match).toEqual({ text: 'Lunch' });
  expect(eventRules[0].hide).toBe(true);

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Add a day rule' }).click();
  });
  const dayCard = page.locator('[data-rules-list="days"] [data-rule-card]').first();
  await autosaved(page, async () => {
    await dayCard.getByLabel('Which days').selectOption('today');
  });
  await autosaved(page, async () => {
    await dayCard.getByLabel('Add a badge').click();
  });

  const dayRules = (await moduleConfig(request, 'calendar')).dayRules as Array<Record<string, unknown>>;
  expect(dayRules).toHaveLength(1);
  expect(dayRules[0].match).toEqual({ when: 'today' });
  expect(dayRules[0].badgeIcon).toBe('⭐');

  // Specific days: pick a yearly pattern (October 31) and check persistence.
  // A label's text includes its <option> texts, so plain 'Month' would also
  // hit the Pattern select ("Day of every month") and exact matching can
  // never equal "Day" + its 31 option digits; all three specific-days
  // locators are start-anchored for that reason.
  await autosaved(page, async () => {
    await dayCard.getByLabel('Which days').selectOption('specific');
  });
  await autosaved(page, async () => {
    await dayCard.getByLabel(/^Pattern/).selectOption('yearly-day');
  });
  await autosaved(page, async () => {
    await dayCard.getByLabel(/^Month/).selectOption('9');
    await dayCard.getByLabel(/^Day/).selectOption('31');
  });
  let saved = (await moduleConfig(request, 'calendar')).dayRules as Array<Record<string, unknown>>;
  expect(saved[0].match).toEqual({ dayOfMonth: 31, months: [9] });

  // Switching back to a plain choice clears the date fields.
  await autosaved(page, async () => {
    await dayCard.getByLabel('Which days').selectOption('today');
  });
  saved = (await moduleConfig(request, 'calendar')).dayRules as Array<Record<string, unknown>>;
  expect(saved[0].match).toEqual({ when: 'today' });

  // Picture background: pick built-in art and check persistence.
  await autosaved(page, async () => {
    await dayCard.getByLabel(/^Background/).selectOption('picture');
  });
  // The rule's picture opens the Image Library on the day art that ships.
  const artPicker = dayCard.locator('[data-day-art-picker]');
  await artPicker.getByTestId('day-art-choose').click();
  const library = page.getByRole('dialog', { name: 'Pictures & videos' });
  await expect(library.getByTestId('picker-tab-builtin')).toHaveAttribute('aria-selected', 'true');
  await library.getByTestId('starter-picture-halloween').click();
  await autosaved(page, async () => {
    await library.getByTestId('picker-confirm').click();
  });
  saved = (await moduleConfig(request, 'calendar')).dayRules as Array<Record<string, unknown>>;
  expect(saved[0].backgroundImage).toBe('/starter-day-art/halloween.svg');
  await expect(artPicker.getByTestId('day-art-name')).toHaveText('Halloween');

  // Remove clears the picture and leaves the rule.
  await autosaved(page, async () => {
    await artPicker.getByTestId('day-art-remove').click();
  });
  saved = (await moduleConfig(request, 'calendar')).dayRules as Array<Record<string, unknown>>;
  expect(saved[0].backgroundImage).toBeUndefined();

  // Removing the only rule clears the list back to undefined, not [].
  await autosaved(page, async () => {
    await dayCard.getByRole('button', { name: 'Remove rule' }).click();
  });
  expect((await moduleConfig(request, 'calendar')).dayRules).toBeUndefined();
});

test('calendar: rule names are optional, unique per list, and rules expand one at a time', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('calendar', {
    eventRules: [{ id: 'e1', match: {}, name: 'Halloween' }],
    dayRules: [
      { id: 'd1', match: {}, name: 'Thanksgiving' },
      { id: 'd2', match: {} },
    ],
  }));

  await page.getByRole('button', { name: /Advanced looks/i }).click();

  const dayRulesOf = async () => (await moduleConfig(request, 'calendar')).dayRules as Array<Record<string, unknown>>;
  const dayCards = page.locator('[data-rules-list="days"] [data-rule-card]');

  // Collapsed by default: names (and the Rule N fallback) show, forms don't.
  await expect(dayCards.nth(0)).toContainText('Thanksgiving');
  await expect(dayCards.nth(1)).toContainText('Rule 2');
  await expect(dayCards.nth(0).getByLabel('Which days')).toHaveCount(0);

  // Expanding one rule leaves the others collapsed; collapsing hides the form.
  await dayCards.nth(0).locator('[data-rule-toggle]').click();
  await expect(dayCards.nth(0).getByLabel('Which days')).toBeVisible();
  await expect(dayCards.nth(1).getByLabel('Which days')).toHaveCount(0);
  await dayCards.nth(0).locator('[data-rule-toggle]').click();
  await expect(dayCards.nth(0).getByLabel('Which days')).toHaveCount(0);

  // The same name in the event list is fine: the two lists are separate.
  const card2 = dayCards.nth(1);
  await card2.getByRole('button', { name: 'Rename rule' }).click();
  await autosaved(page, async () => {
    await card2.getByPlaceholder('Rule name (optional)').fill('Halloween');
    await card2.getByPlaceholder('Rule name (optional)').press('Enter');
  });
  expect((await dayRulesOf())[1].name).toBe('Halloween');
  await expect(card2.locator('[data-rule-name]')).toHaveText('Halloween');

  // A name another day rule already carries (case and spacing aside) is refused.
  await card2.getByRole('button', { name: 'Rename rule' }).click();
  const nameInput = card2.getByPlaceholder('Rule name (optional)');
  await nameInput.fill('  thanksgiving ');
  await nameInput.press('Enter');
  await expect(card2.locator('[data-rule-name-taken]')).toBeVisible();
  expect((await dayRulesOf())[1].name).toBe('Halloween');

  // Escape cancels the edit; an empty name clears back to the Rule N fallback.
  await nameInput.press('Escape');
  await card2.getByRole('button', { name: 'Rename rule' }).click();
  await autosaved(page, async () => {
    await nameInput.fill('');
    await nameInput.press('Enter');
  });
  expect((await dayRulesOf())[1].name).toBeUndefined();
  await expect(card2.locator('[data-rule-name]')).toHaveText('Rule 2');
});

test('fullscreen-calendar: adding an event rule persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-calendar'));

  await page.getByRole('button', { name: /Advanced looks/i }).click();

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Add an event rule' }).click();
  });
  const eventCard = page.locator('[data-rules-list="events"] [data-rule-card]').first();

  // The icon field is a picker, not a text box: emoji and Font Awesome are
  // two tabs over one search box, and each stores a different shape of value.
  await eventCard.getByLabel('Icon', { exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose an icon' });
  await autosaved(page, async () => {
    await picker.getByRole('button', { name: 'soccer ball', exact: true }).click();
  });

  const eventRules = (await moduleConfig(request, 'fullscreen-calendar')).eventRules as Array<Record<string, unknown>>;
  expect(eventRules).toHaveLength(1);
  expect(eventRules[0].icon).toBe('⚽');

  // A Font Awesome pick persists as a token, not a glyph.
  await eventCard.getByLabel('Icon', { exact: true }).click();
  await picker.getByRole('tab', { name: /Font Awesome/ }).click();
  await picker.getByPlaceholder(/Search icons/).fill('futbol');
  await autosaved(page, async () => {
    await picker.getByTitle('futbol', { exact: true }).click();
  });
  expect(((await moduleConfig(request, 'fullscreen-calendar')).eventRules as Array<Record<string, unknown>>)[0].icon)
    .toBe('fa:solid:futbol');

  // Clearing from the field removes the key rather than storing an empty string.
  await autosaved(page, async () => {
    await eventCard.getByRole('button', { name: 'Remove icon' }).click();
  });
  expect(((await moduleConfig(request, 'fullscreen-calendar')).eventRules as Array<Record<string, unknown>>)[0].icon)
    .toBeUndefined();
});

test('weather: toggling Feels Like persists', async ({ page, request }) => {
  // Registry default has showFeelsLike: true. One click flips it off.
  await selectModule(page, request, buildModuleInstance('weather'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Feels like' }).click();
  });

  expect((await moduleConfig(request, 'weather')).showFeelsLike).toBe(false);
});

test('shared: the Show-on-display toggle disables a module and dims the preview', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('text', { content: 'DIM ME' }));

  // The enabled toggle lives in the collapsed Visibility accordion.
  await page.getByRole('button', { name: 'Visibility' }).click();
  const toggle = page.getByLabel('Show on display');
  await expect(toggle).toBeVisible();

  await autosaved(page, async () => {
    await toggle.uncheck();
  });

  const config = await getConfig(request);
  expect(config.screens[0].modules[0].enabled).toBe(false);
  // Disabled modules render dimmed + grayscaled in the editor (DraggableModule).
  await expect(page.locator('[data-module-id="text-1"] .grayscale')).toBeVisible();
});

test('shared: Send to Back reorders overlapping modules and persists zIndex', async ({ page, request }) => {
  // Two overlapping text modules, both at the legacy zIndex 1: the later
  // array entry ("above") paints on top via DOM order.
  const below = { ...buildModuleInstance('text', { content: 'BELOW' }), id: 'text-below' };
  const above = { ...buildModuleInstance('text', { content: 'ABOVE' }), id: 'text-above', position: { x: 40, y: 40 } };
  await putConfig(request, baseConfig({
    screens: [makeScreen('screen-1', 'Screen 1', [below, above])],
    settings: matrixSettings(),
  }));
  await page.goto('/editor');
  await expect(page.getByTestId('editor-canvas')).toBeVisible();
  await page.locator('[data-module-id="text-above"]').click();

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Send to back' }).click();
  });

  // Persisted: renormalized 1..n with the target at the bottom.
  const config = await getConfig(request);
  const zById = Object.fromEntries(config.screens[0].modules.map((m) => [m.id, m.zIndex]));
  expect(zById['text-above']).toBe(1);
  expect(zById['text-below']).toBe(2);

  // The editor canvas applies the new stacking immediately, including for
  // the still-selected module, so Send to Back is visibly instant. Selection
  // chrome renders in a separate overlay and must not lift the module.
  await expect(page.locator('[data-module-id="text-above"]')).toHaveCSS('z-index', '1');
  await expect(page.locator('[data-module-id="text-below"]')).toHaveCSS('z-index', '2');

  // At the back now: Send to Back disables, Bring to Front stays available.
  await expect(page.getByRole('button', { name: 'Send to back' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Bring to front' })).toBeEnabled();
});

test('shared: Alt+click on an overlap cycles selection to buried modules; a plain click never does', async ({ page, request }) => {
  // "above" fully covers "below" where they overlap; a plain DOM click can
  // only ever reach "above", so Alt+click cycles geometrically. A plain
  // repeated click keeps the selection (clicking a selected module used to
  // jump to whatever was behind it).
  const below = { ...buildModuleInstance('text', { content: 'BELOW' }), id: 'text-below' };
  const above = { ...buildModuleInstance('text', { content: 'ABOVE' }), id: 'text-above', position: { x: 40, y: 40 } };
  await putConfig(request, baseConfig({
    screens: [makeScreen('screen-1', 'Screen 1', [below, above])],
    settings: matrixSettings(),
  }));
  await page.goto('/editor');
  await expect(page.getByTestId('editor-canvas')).toBeVisible();

  // Click inside the overlap region (top-left corner of "above" sits inside
  // "below"): first click selects the topmost module.
  const aboveEl = page.locator('[data-module-id="text-above"]');
  const overlay = page.locator('[data-testid="selection-overlay"]');
  await aboveEl.click({ position: { x: 5, y: 5 } });
  await expect(overlay).toHaveAttribute('data-selected-module', 'text-above');

  // Same spot again: still "above".
  await aboveEl.click({ position: { x: 5, y: 5 } });
  await expect(overlay).toHaveAttribute('data-selected-module', 'text-above');

  // Alt+click cycles to the covered module underneath.
  await aboveEl.click({ position: { x: 5, y: 5 }, modifiers: ['Alt'] });
  await expect(overlay).toHaveAttribute('data-selected-module', 'text-below');
});

// ── Task 1: Time & Date + Weather & Environment ────────────────────────────
// Covers countdown, year-progress, multi-month, moon-phase, sunrise-sunset,
// air-quality, rain-map (clock/date/calendar/weather covered above).

test('countdown: toggling Repeat yearly on an event persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('countdown', {
    events: [{ id: 'e1', name: 'E2E LAUNCH', date: '2099-12-31' }],
  }));

  // Repeat-yearly is a per-event toggle that sets ev.recurring='yearly': there
  // is no top-level `repeatYearly` config field (plan snippet was wrong).
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Repeat yearly' }).click();
  });

  const events = (await moduleConfig(request, 'countdown')).events as { recurring?: string }[];
  expect(events[0].recurring).toBe('yearly');
});

test('countdown: Fill the whole screen turns off and on per event', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('countdown', {
    events: [{ id: 'e1', name: 'E2E TRIP', date: '2099-06-01', backgroundImage: '/starter-day-art/birthday.svg' }],
  }));

  // No stored switch is today's behaviour: the picture fills the screen.
  const sw = page.getByRole('switch', { name: 'Fill the whole screen' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  const savedEvents = () => moduleConfig(request, 'countdown').then((c) => c.events as Array<Record<string, unknown>>);
  await autosaved(page, async () => { await sw.click(); });
  expect((await savedEvents())[0].backgroundFullscreen).toBe(false);
  // Once the picture can sit behind the countdown, its sliders appear.
  await expect(page.getByText('Picture dimming')).toBeVisible();

  await autosaved(page, async () => { await sw.click(); });
  expect((await savedEvents())[0].backgroundFullscreen).toBe(true);
});

test('countdown: a first picture on a yearly event starts behind the countdown', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('countdown', {
    events: [{ id: 'e1', name: 'E2E BIRTHDAY', date: '2020-04-18', recurring: 'yearly' }],
  }));

  const picker = page.locator('[data-day-art-picker]');
  await picker.getByTestId('day-art-choose').click();
  const library = page.getByRole('dialog', { name: 'Pictures & videos' });
  // A countdown's picture is as likely a family photo as a drawing, so the
  // window opens on the library and the drawings are one tab away.
  await expect(library.getByTestId('picker-tab-library')).toHaveAttribute('aria-selected', 'true');
  await library.getByTestId('picker-tab-builtin').click();
  await library.getByTestId('starter-picture-birthday').click();
  await autosaved(page, async () => { await library.getByTestId('picker-confirm').click(); });

  const saved = ((await moduleConfig(request, 'countdown')).events as Array<Record<string, unknown>>)[0];
  expect(saved.backgroundImage).toBe('/starter-day-art/birthday.svg');
  expect(saved.backgroundFullscreen).toBe(false);
  await expect(page.getByRole('switch', { name: 'Fill the whole screen' })).toHaveAttribute('aria-checked', 'false');
});

test('year-progress: toggling Show Percentage persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('year-progress'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show percentage' }).click();
  });

  expect((await moduleConfig(request, 'year-progress')).showPercentage).toBe(false);
});

test('multi-month: adjusting Months to Show persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('multi-month'));

  // "Months to show" is a Slider bound to `monthCount` (not a number field
  // named `monthsToShow`). Default 3, one step right → 4.
  await autosaved(page, async () => {
    const slider = page.getByRole('slider', { name: 'Months to show' });
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'multi-month')).monthCount).toBe(4);
});

test('moon-phase: toggling Show Illumination persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('moon-phase'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show illumination %' }).click();
  });

  expect((await moduleConfig(request, 'moon-phase')).showIllumination).toBe(false);
});

test('sunrise-sunset: toggling Show Golden Hour persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('sunrise-sunset'));

  // Registry default showGoldenHour is false → one click flips it ON (plan
  // snippet asserted false, which was wrong for this default).
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show golden hour' }).click();
  });

  expect((await moduleConfig(request, 'sunrise-sunset')).showGoldenHour).toBe(true);
});

test('air-quality: toggling Show AQI persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('air-quality'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show AQI' }).click();
  });

  expect((await moduleConfig(request, 'air-quality')).showAQI).toBe(false);
});

test('rain-map: adjusting Zoom persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('rain-map'));

  // Zoom is a Slider (default 6). One step right → 7.
  await autosaved(page, async () => {
    const slider = page.getByRole('slider', { name: 'Zoom' });
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'rain-map')).zoom).toBe(7);
});

test('system-health: main reading, extras and only-when-attention persist', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('system-health'));

  await autosaved(page, async () => {
    await page.getByLabel('Main reading').selectOption('busy');
  });
  // How busy is now the main reading, so it leaves the Also show list and Temperature joins it.
  await expect(page.getByTestId('system-health-extra-busy')).toHaveCount(0);
  await autosaved(page, async () => {
    await page.getByTestId('system-health-extra-uptime').uncheck();
  });
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Only when something needs a look' }).click();
  });

  const config = await moduleConfig(request, 'system-health');
  expect(config.reading).toBe('busy');
  expect(config.extras).not.toContain('uptime');
  expect(config.onlyWhenAttention).toBe(true);
});

// ── Task 2: News & Finance + Travel ────────────────────────────────────────
// Covers news, stock-ticker, crypto, sports, standings, traffic.

test('news: adjusting Max Items persists', async ({ page, request }) => {
  // "Max items" is a Slider only rendered for non-headline views: seed `list`
  // so it shows (registry default view is `headline`, which hides it).
  await selectModule(page, request, buildModuleInstance('news', { view: 'list' }));

  await autosaved(page, async () => {
    const slider = page.getByRole('slider', { name: 'Max items' });
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'news')).maxItems).toBe(11);
});

test('news: the preset picker moves on after each add', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('news', { view: 'list', feeds: [] }));
  const picker = page.locator('select').filter({ has: page.locator('optgroup') });
  const add = picker.locator('xpath=../../..').getByRole('button', { name: 'Add', exact: true });

  const first = await picker.inputValue();
  await add.click();
  await expect(page.getByText('1 / 12')).toBeVisible();

  // The preset just added is now a disabled option: parking on it would leave
  // Add disabled and force a manual re-pick before every subsequent add.
  expect(await picker.inputValue()).not.toBe(first);
  await expect(add).toBeEnabled();

  await autosaved(page, async () => { await add.click(); });
  expect((await moduleConfig(request, 'news')).feeds).toHaveLength(2);
});

test('news: Check asks for home-network access for a feed that is not saved yet', async ({ page, request }) => {
  const LAN = 'http://192.168.1.50:8080/rss';
  await selectModule(page, request, buildModuleInstance('news', {
    view: 'list', feeds: [{ id: 'lan', url: LAN, label: 'Home reader' }],
  }));

  const checks: string[] = [];
  await page.route('**/api/news*', async (route) => {
    checks.push(route.request().url());
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ feeds: [{ url: LAN, ok: true, title: 'Reader', format: 'rss', items: [], fetchedAt: Date.now() }] }),
    });
  });

  await page.getByRole('button', { name: 'Edit Home reader' }).click();
  await page.getByLabel('Home network').check();
  await page.getByRole('button', { name: 'Check', exact: true }).click();

  // Without the consent riding along, the route would fall back to the
  // external-only guard and answer blocked-url for a perfectly good address.
  await expect.poll(() => checks.some((u) => u.includes(`lan=${encodeURIComponent(LAN)}`))).toBe(true);
  await expect(page.getByText("That link can't be used. Check it and try again.")).toHaveCount(0);
});

test('stock-ticker: editing Symbols persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('stock-ticker'));

  await autosaved(page, async () => {
    await page.getByLabel('Symbols (comma-separated)').fill('AAPL,TSLA');
  });

  expect((await moduleConfig(request, 'stock-ticker')).symbols).toBe('AAPL,TSLA');
});

test('crypto: editing Coin IDs persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('crypto'));

  // Crypto's symbols field is `ids`, not `coinIds` (FinancialConfigSection
  // passes symbolsField="ids").
  await autosaved(page, async () => {
    await page.getByLabel('Coin IDs (comma-separated, CoinGecko)').fill('bitcoin,solana');
  });

  expect((await moduleConfig(request, 'crypto')).ids).toBe('bitcoin,solana');
});

test('sports: adjusting Ticker Speed persists', async ({ page, request }) => {
  // Ticker Speed is a Slider only shown in the `ticker` view (default is
  // `scoreboard`). Seed `ticker` so it renders; default 4 → 5.
  await selectModule(page, request, buildModuleInstance('sports', { view: 'ticker' }));

  await autosaved(page, async () => {
    const slider = page.getByRole('slider', { name: 'Ticker speed (sec/game)' });
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'sports')).tickerSpeed).toBe(5);
});

test('standings: adjusting Teams to Show persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('standings'));

  // "Teams to show (0 = all)" is a Slider bound to `teamsToShow`; default 0 → 1.
  await autosaved(page, async () => {
    const slider = page.getByRole('slider', { name: 'Teams to show (0 = all)' });
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'standings')).teamsToShow).toBe(1);
});

test('traffic: adding a route persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('traffic', { routes: [] }));

  // The list editor fires several debounced autosaves (add + each field). Poll
  // the persisted config until the final state lands rather than racing a
  // single PUT.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByPlaceholder('Origin address').fill('123 Home St');
  await page.getByPlaceholder('Destination address').fill('456 Work Ave');
  await page.getByPlaceholder('Destination address').blur();

  await expect.poll(async () => {
    const routes = (await moduleConfig(request, 'traffic')).routes as { origin: string; destination: string }[];
    return routes[0];
  }).toMatchObject({ origin: '123 Home St', destination: '456 Work Ave' });
});

// ── Task 3: Knowledge & Fun ────────────────────────────────────────────────
// Covers dad-joke, word-of-day, history, quote.

test('dad-joke: toggling Show Dividers persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('dad-joke'));

  // showDividers defaults on (checked = value !== false) → one click flips off.
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show dividers' }).click();
  });

  expect((await moduleConfig(request, 'dad-joke')).showDividers).toBe(false);
});

test('word-of-day: toggling Show Dividers persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('word-of-day'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show dividers' }).click();
  });

  expect((await moduleConfig(request, 'word-of-day')).showDividers).toBe(false);
});

test('history: toggling Show Dividers persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('history'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show dividers' }).click();
  });

  expect((await moduleConfig(request, 'history')).showDividers).toBe(false);
});

test('quote: the refresh slider is in minutes and starts at the hour the hub keeps a quote for', async ({ page, request }) => {
  // A module saved with a five minute refresh, from when the slider went down to 30 seconds.
  await selectModule(page, request, buildModuleInstance('quote', { refreshIntervalMs: 300_000 }));
  const slider = page.getByRole('slider', { name: 'Refresh (minutes)' });
  await expect(slider).toHaveAttribute('min', '60');
  await expect(slider).toHaveAttribute('max', '1440');
  await expect(page.getByRole('slider', { name: 'Refresh (seconds)' })).toHaveCount(0);
});

test('crypto: the chart look and its label persist, with no day or week choice', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('crypto'));
  // The source has one range, seven days, so there is nothing to choose there.
  await expect(page.getByRole('combobox', { name: 'Chart content', exact: true })).toHaveCount(0);

  await autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('shaded');
  });
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Label the chart (7D)' }).click();
  });
  const config = await moduleConfig(request, 'crypto');
  expect(config.sparklineTheme).toBe('shaded');
  expect(config.sparklineLabels).toBe(true);
});

test('clock: Digital, Flip and Dot matrix offer Show AM/PM', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('clock', { view: 'digital' }));
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show AM/PM' }).click();
  });
  expect((await moduleConfig(request, 'clock')).showAmPm).toBe(true);
  for (const view of ['flip', 'dot-matrix']) {
    await autosaved(page, async () => { await viewSelect(page).selectOption(view); });
    await expect(page.getByRole('switch', { name: 'Show AM/PM' })).toBeVisible();
  }
  // Classic always prints it, so it has no switch.
  await autosaved(page, async () => { await viewSelect(page).selectOption('classic'); });
  await expect(page.getByRole('switch', { name: 'Show AM/PM' })).toHaveCount(0);
});

test('quote: picking an accent color preset persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('quote'));

  // The accent picker's swatches are buttons named after their colour, in a
  // group named after the field.
  const swatches = page.getByRole('group', { name: 'Accent color' });
  await autosaved(page, async () => {
    await swatches.getByRole('button', { name: 'Blue', exact: true }).click();
  });
  await expect(swatches.getByRole('button', { name: 'Blue', exact: true })).toHaveAttribute('aria-pressed', 'true');

  expect((await moduleConfig(request, 'quote')).accentColor).toBe('#3b82f6');
});

// ── Task 4: Personal ───────────────────────────────────────────────────────
// Covers todo, sticky-note, todoist, garbage-day, affirmations, meal-planner,
// chore-chart, timetable.

test('todo: editing the heading persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('todo'));

  await autosaved(page, async () => {
    await page.getByLabel('Heading', { exact: true }).fill('MY TODOS');
  });

  expect((await moduleConfig(request, 'todo')).title).toBe('MY TODOS');
});

test('notes: editing the heading persists and re-renders the preview', async ({ page, request, sandboxDir }) => {
  // A board with notes on it: an empty one draws the empty state, which has
  // no heading to rename.
  seedNotes(sandboxDir);
  await selectModule(page, request, buildModuleInstance('notes'));
  await expect(page.locator('[data-module-id="notes-1"]')).toContainText(E2E_NOTE_TEXTS.pinned);

  await autosaved(page, async () => {
    await page.getByLabel('Heading', { exact: true }).fill('FRIDGE DOOR');
  });

  expect((await moduleConfig(request, 'notes')).title).toBe('FRIDGE DOOR');
  await expect(page.locator('[data-module-id="notes-1"]')).toContainText('FRIDGE DOOR');
});

test('notes: switching View persists and shows only the controls that view reads', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('notes'));
  // Board draws a heading and a capped list.
  await expect(page.getByLabel('Heading', { exact: true })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Notes to show' })).toBeVisible();

  await autosaved(page, async () => {
    await viewSelect(page).selectOption('ticker');
  });

  expect((await moduleConfig(request, 'notes')).view).toBe('ticker');
  // The crawl has no heading and walks every note: its speed replaces both.
  await expect(page.getByRole('slider', { name: 'Scroll speed' })).toBeVisible();
  await expect(page.getByLabel('Heading', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Notes to show' })).toHaveCount(0);
});

test('sticky-note: editing Content persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('sticky-note', { content: 'ORIGINAL' }));

  await autosaved(page, async () => {
    await page.getByLabel('Content').fill('EDITED STICKY');
  });

  expect((await moduleConfig(request, 'sticky-note')).content).toBe('EDITED STICKY');
});

test('todoist: switching View Mode persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('todoist'));

  // View modes: list (default) / board / focus. Index 1 is board.
  await autosaved(page, async () => {
    await page.getByLabel('View mode').selectOption({ index: 1 });
  });

  expect((await moduleConfig(request, 'todoist')).viewMode).toBe('board');
});

test('todo: the panel offers only what the chosen view reads', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('todo'));
  const heading = page.getByLabel('Heading', { exact: true });
  const dueDates = page.getByRole('switch', { name: 'Show due dates' });
  const who = page.getByRole('switch', { name: 'Show who' });
  const taps = page.getByRole('switch', { name: 'Tap on the wall' });
  // List draws all of it. Whether the heading shows is the Title picker's
  // choice now, so the section has no second switch for it.
  await expect(heading).toBeVisible();
  await expect(dueDates).toBeVisible();
  await expect(taps).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show title' })).toHaveCount(0);

  // Focus names the next items and nothing else, and takes no taps.
  await autosaved(page, async () => { await viewSelect(page).selectOption('focus'); });
  await expect(heading).toBeVisible();
  await expect(dueDates).toHaveCount(0);
  await expect(who).toHaveCount(0);
  await expect(taps).toHaveCount(0);

  // Compact has no boxes to tick, but a finger scrolls it with taps on.
  await autosaved(page, async () => { await viewSelect(page).selectOption('compact'); });
  await expect(dueDates).toHaveCount(0);
  await expect(taps).toBeVisible();

  // The board is headed by its lists: no heading to name, and the Title
  // picker stops offering one.
  await autosaved(page, async () => { await viewSelect(page).selectOption('board'); });
  await expect(heading).toHaveCount(0);
  await expect(dueDates).toBeVisible();
  await expect(who).toBeVisible();
  await expect(taps).toBeVisible();
  await expect(page.getByLabel('Title', { exact: true }).getByRole('option')).toHaveText(['My own words', 'No title']);
  // Hidden switches keep what they held.
  expect((await moduleConfig(request, 'todo')).showDueDates).not.toBe(false);
});

test('notes: the heading box follows the views that draw a heading', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('notes'));
  const heading = page.getByLabel('Heading', { exact: true });
  const titlePicker = page.getByLabel('Title', { exact: true });
  await expect(page.getByRole('switch', { name: 'Show title' })).toHaveCount(0);

  // Notebook and Neon write a heading on their own surface.
  for (const view of ['notebook', 'neon']) {
    await autosaved(page, async () => { await viewSelect(page).selectOption(view); });
    await expect(heading).toBeVisible();
    await expect(titlePicker.getByRole('option')).toHaveText(["The module's own title", 'My own words', 'No title']);
  }
  // Spotlight, Fridge and Letterboard draw none.
  for (const view of ['spotlight', 'fridge', 'letterboard']) {
    await autosaved(page, async () => { await viewSelect(page).selectOption(view); });
    await expect(heading).toHaveCount(0);
    await expect(titlePicker.getByRole('option')).toHaveText(['My own words', 'No title']);
  }

  // With the picker on "No title" there is no heading to name.
  await autosaved(page, async () => { await viewSelect(page).selectOption('board'); });
  await expect(heading).toBeVisible();
  await autosaved(page, async () => { await titlePicker.selectOption('none'); });
  await expect(heading).toHaveCount(0);
});

test('todoist: the panel offers only what the chosen view reads', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('todoist', { groupBy: 'none' }));
  const groupBy = page.getByLabel('Group by');
  const subtasks = page.getByRole('switch', { name: 'Show subtasks' });
  const maxTasks = page.getByLabel('Max tasks');
  await expect(groupBy).toHaveValue('none');
  await expect(subtasks).toBeVisible();
  await expect(maxTasks).toBeVisible();

  // A board is its groups: no "None", and one saved from the list reads as
  // Project, which is how the wall draws it. It shows a task's name and due
  // date only, so the switches for the rest step aside.
  await autosaved(page, async () => { await page.getByLabel('View mode').selectOption('board'); });
  await expect(groupBy).toHaveValue('project');
  await expect(groupBy.getByRole('option', { name: 'None' })).toHaveCount(0);
  await expect(subtasks).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show description' })).toHaveCount(0);
  await expect(maxTasks).toBeVisible();

  // Focus is everything due, whatever the cap, and has no groups to pick.
  await autosaved(page, async () => { await page.getByLabel('View mode').selectOption('focus'); });
  await expect(groupBy).toHaveCount(0);
  await expect(maxTasks).toHaveCount(0);
  await expect(subtasks).toBeVisible();
  await expect(page.getByLabel('Sort by')).toBeVisible();
  // The hidden choices are untouched.
  expect((await moduleConfig(request, 'todoist')).groupBy).toBe('none');
});

test('icon: an emoji replaces the Font Awesome icon, and picking one again brings its controls back', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('icon'));
  // The module palette has an Icon button too; the field is the last one on the page.
  const field = page.getByRole('button', { name: 'Icon', exact: true }).last();
  const picker = page.getByRole('dialog', { name: 'Choose an icon' });
  await expect(page.getByRole('combobox', { name: 'Style', exact: true })).toBeVisible();

  await field.click();
  await picker.getByRole('tab', { name: /Emoji/ }).click();
  await autosaved(page, async () => {
    await picker.getByRole('button', { name: 'soccer ball', exact: true }).click();
  });
  let config = await moduleConfig(request, 'icon');
  expect(config.icon).toBe('⚽');
  // The Font Awesome icon it replaced is kept for a picture that goes missing.
  expect(config.iconName).toBe('star');
  await expect(page.locator('[data-module-id="icon-1"] [data-testid="icon-own"]')).toHaveText('⚽');
  // An emoji has no style or color to set.
  await expect(page.getByRole('combobox', { name: 'Style', exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Rotation', exact: true })).toBeVisible();

  await field.click();
  await picker.getByRole('tab', { name: /Font Awesome/ }).click();
  await picker.getByPlaceholder(/Search icons/).fill('futbol');
  await autosaved(page, async () => {
    await picker.getByTitle('futbol', { exact: true }).click();
  });
  config = await moduleConfig(request, 'icon');
  expect(config.icon).toBeUndefined();
  expect(config.iconName).toBe('futbol');
  expect(config.style).toBe('solid');
  await expect(page.getByRole('combobox', { name: 'Style', exact: true })).toBeVisible();
});

test('garbage-day: editing Custom Category Name persists', async ({ page, request }) => {
  // The Custom Category Name field only renders once the custom day is enabled
  // (customDay >= 0); seed a real day so it shows. It writes `customLabel`, not
  // `customCategoryName`.
  await selectModule(page, request, buildModuleInstance('garbage-day', { customDay: 3 }));

  await autosaved(page, async () => {
    await page.getByLabel('Custom category name').fill('Compost');
  });

  expect((await moduleConfig(request, 'garbage-day')).customLabel).toBe('Compost');
});

test('affirmations: toggling Weather-Aware Content persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('affirmations'));

  // weatherAware defaults on → one click flips it off (plan asserted true).
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Weather-aware content' }).click();
  });

  expect((await moduleConfig(request, 'affirmations')).weatherAware).toBe(false);
});

test('meal-planner: toggling Show Pictures persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('meal-planner'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show pictures' }).click();
  });

  expect((await moduleConfig(request, 'meal-planner')).showEmoji).toBe(false);
});

test('chore-chart: toggling Show Streaks persists', async ({ page, request }) => {
  // Offered on the two views that draw a streak: Progress and Star chart.
  await selectModule(page, request, buildModuleInstance('chore-chart', { view: 'progress' }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show streaks' }).click();
  });

  expect((await moduleConfig(request, 'chore-chart')).showStreaks).toBe(false);
});

test('chore-chart: moving History Limit persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart', { view: 'reward-history' }));

  await autosaved(page, async () => {
    await page.getByLabel('History limit').fill('12');
  });

  expect((await moduleConfig(request, 'chore-chart')).historyLimit).toBe(12);
});

test('chore-chart: switching Store Layout persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart', { view: 'rewards-store' }));

  await autosaved(page, async () => {
    await page.getByLabel('Store layout').selectOption('price-list');
  });

  expect((await moduleConfig(request, 'chore-chart')).storeLayout).toBe('price-list');
});

test('timetable: switching Layout to Stacked persists', async ({ page, request, sandboxDir }) => {
  // The panel is built around the family roster: with nobody in it every
  // control below the picker is disabled, so the people come first. The
  // window the panel opens is covered in timetable-window.spec.ts.
  seedTimetables(sandboxDir);
  // The window this panel opens looks the household's country up for its
  // holiday row. That lookup is the one thing in this feature that leaves the
  // machine, and the handler runs on the server where `externalHits` cannot
  // see it, so it is answered here instead of being allowed out.
  await page.route('**/api/timetables/holidays*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      country: 'US',
      subdivisions: [],
      regionCategory: [],
      hasSchoolHolidays: false,
      fetchedAt: '2026-01-01T00:00:00.000Z',
    }),
  }));

  await selectModule(page, request, buildModuleInstance('timetable'));

  // Layout is a segmented control, which picks one value out of a few rather
  // than turning one on: radio semantics, not a pressed button.
  await autosaved(page, async () => {
    await page.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Stacked' }).click();
  });

  expect((await moduleConfig(request, 'timetable')).layout).toBe('stacked');
});

test('timetable: switching View to Day persists', async ({ page, request, sandboxDir }) => {
  seedTimetables(sandboxDir);
  await page.route('**/api/timetables/holidays*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      country: 'US',
      subdivisions: [],
      regionCategory: [],
      hasSchoolHolidays: false,
      fetchedAt: '2026-01-01T00:00:00.000Z',
    }),
  }));

  await selectModule(page, request, buildModuleInstance('timetable'));

  await autosaved(page, async () => {
    await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Day' }).click();
  });

  expect((await moduleConfig(request, 'timetable')).view).toBe('day');
  // The week-only switches leave with the week; the switch time arrives.
  await expect(page.getByRole('switch', { name: 'Show next week from Friday' })).toHaveCount(0);
  await expect(page.getByLabel('Show tomorrow after')).toHaveValue('16:00');
});

// ── Task 5: Media & Display ────────────────────────────────────────────────
// Covers image, photo-slideshow, qr-code, iframe, icon, shape, display-control.

test('image: editing Alt Text persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('image', {
    src: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
  }));

  await autosaved(page, async () => {
    await page.getByLabel('Alt text').fill('E2E alt text');
  });

  expect((await moduleConfig(request, 'image')).alt).toBe('E2E alt text');
});

test('image: Frame, Caption and Tilt persist, and going back to plain clears them', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('image', {
    src: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
  }));

  // A caption belongs to a Polaroid's foot, so it is only offered with one.
  await expect(page.getByLabel('Caption')).toHaveCount(0);
  await autosaved(page, async () => {
    await page.getByLabel('Frame').selectOption('polaroid');
  });
  await autosaved(page, async () => {
    await page.getByLabel('Caption').fill('Lake day');
  });
  const tilt = page.getByRole('slider', { name: 'Tilt' });
  await expect(tilt).toHaveValue('0');
  await autosaved(page, async () => {
    await tilt.focus();
    await tilt.press('ArrowRight');
  });
  expect(await moduleConfig(request, 'image')).toMatchObject({ frame: 'polaroid', caption: 'Lake day', tilt: 1 });

  await autosaved(page, async () => {
    await tilt.press('ArrowLeft');
  });
  await autosaved(page, async () => {
    await page.getByLabel('Frame').selectOption('none');
  });
  const plain = await moduleConfig(request, 'image');
  expect(plain.frame).toBeUndefined();
  expect(plain.tilt).toBeUndefined();
});

test('image: the Image Library offers every source as a tab', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('image', {
    src: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
  }));

  await page.getByRole('button', { name: 'Pictures & videos', exact: true }).click();
  await page.getByRole('button', { name: 'Browse your pictures…' }).click();
  const library = page.getByRole('dialog', { name: 'Pictures & videos' });
  // No built-in pictures for an Image module, so the library's own tab leads.
  await expect(library.getByRole('tab')).toHaveText(['Pictures & videos', 'Immich', 'Unsplash', 'NASA', 'Art']);
  await expect(library.getByTestId('picker-tab-library')).toHaveAttribute('aria-selected', 'true');
  await expect(library.getByTestId('picker-confirm')).toBeDisabled();
});

test('video: toggling Play on repeat persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('video'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Play on repeat' }).click();
  });

  expect((await moduleConfig(request, 'video')).loop).toBe(false);
});

test('photo-slideshow: switching Transition persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('photo-slideshow'));

  await autosaved(page, async () => {
    await page.getByLabel('Transition').selectOption('none');
  });

  expect((await moduleConfig(request, 'photo-slideshow')).transition).toBe('none');
});

test('photo-slideshow: Frame and Tilt persist, with no caption to write', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('photo-slideshow'));

  await autosaved(page, async () => {
    await page.getByLabel('Frame').selectOption('border');
  });
  const tilt = page.getByRole('slider', { name: 'Tilt' });
  await autosaved(page, async () => {
    await tilt.focus();
    await tilt.press('ArrowLeft');
  });
  expect(await moduleConfig(request, 'photo-slideshow')).toMatchObject({ frame: 'border', tilt: -1 });

  // The pictures change, so one line of writing would not fit them all.
  await autosaved(page, async () => {
    await page.getByLabel('Frame').selectOption('polaroid');
  });
  await expect(page.getByLabel('Caption')).toHaveCount(0);
});

test('photo-slideshow: the options it shares with Full-Screen Photo persist', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('photo-slideshow'));

  await autosaved(page, async () => {
    await page.getByLabel('Transition').selectOption('zoom');
  });
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Shuffle order' }).click();
  });
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Slow zoom and pan' }).click();
  });

  expect(await moduleConfig(request, 'photo-slideshow')).toMatchObject({ transition: 'zoom', shuffle: true, kenBurns: true });
});

test('photo-slideshow: the Google Photos import offers the sign-in in place', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('photo-slideshow'));

  // The local source carries the Google Photos import. With Home Screens' own
  // Google app (the default) there is nothing to set up, so the panel is open
  // on Google's button; google-hosted-switch.spec.ts covers the switched-off
  // hub, which asks for the household's own client instead.
  await expect(page.getByTestId('google-photos-hosted').getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
});

test('photo-slideshow: OneDrive source offers sign-in and persists the choice', async ({ page, request }) => {
  // The source option only exists once the Application ID secret is set;
  // seed it before the editor loads (selectModule is a full page load, so
  // useSecretStatus starts fresh).
  await request.put('/api/secrets', { data: { key: 'microsoft_client_id', value: 'e2e-client-id' } });
  await selectModule(page, request, buildModuleInstance('photo-slideshow'));

  await autosaved(page, async () => {
    await page.getByLabel('Photo source').selectOption('onedrive');
  });

  expect((await moduleConfig(request, 'photo-slideshow')).photoSource).toEqual({ kind: 'onedrive', folderId: '' });
  // No stored grant in the sandbox, so the panel offers device-code sign-in.
  await expect(page.getByRole('button', { name: 'Sign in with Microsoft' })).toBeVisible();
});

test('photo-slideshow: every source is listed, and one without its key says so', async ({ page, request }) => {
  await clearSecrets(request, ['unsplash_access_key', 'immich_api_key', 'immich_url', 'microsoft_client_id']);
  await selectModule(page, request, buildModuleInstance('photo-slideshow'));

  const source = page.getByLabel('Photo source');
  await expect(source.locator('option')).toHaveText([
    'Pictures & videos',
    'Immich (needs setting up)',
    'iCloud shared album',
    'OneDrive (needs setting up)',
    'Unsplash (needs a free key)',
    'NASA picture of the day',
    'Paintings from museums',
  ]);
  // A library folder plays all of itself, so it has no per-refresh count.
  await expect(page.getByRole('slider', { name: 'Photos per refresh' })).toHaveCount(0);

  await autosaved(page, async () => {
    await source.selectOption('unsplash');
  });
  expect((await moduleConfig(request, 'photo-slideshow')).photoSource).toEqual({ kind: 'unsplash', query: 'nature landscape' });
  await expect(page.getByTestId('photo-source-key-missing')).toBeVisible();
  // Unsplash plays photos only, and one request brings up to 30.
  await expect(page.locator('select:has(option[value="videos"])')).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Photos per refresh' })).toHaveAttribute('max', '30');

  await autosaved(page, async () => {
    await page.getByLabel('Search words').fill('mountains lake');
  });
  expect((await moduleConfig(request, 'photo-slideshow')).photoSource).toEqual({ kind: 'unsplash', query: 'mountains lake' });
});

test('qr-code: switching Mode persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('qr-code', {
    mode: 'custom', data: 'https://example.com/e2e', label: 'E2E QR',
  }));

  await autosaved(page, async () => {
    await page.getByLabel('Mode').selectOption('wifi');
  });

  expect((await moduleConfig(request, 'qr-code')).mode).toBe('wifi');
});

test('iframe: editing URL persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('iframe', { url: '/login', title: 'E2E EMBED' }));

  await autosaved(page, async () => {
    await page.getByLabel('URL').fill('/remote');
  });

  expect((await moduleConfig(request, 'iframe')).url).toBe('/remote');
});

test('icon: switching Rotation persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('icon'));

  // The Style select is filtered to the icon's supported FA styles, so the
  // default `star` may expose only one option. Rotation always has four
  // (0/90/180/270); index 1 is 90.
  await autosaved(page, async () => {
    await page.getByLabel('Rotation').selectOption({ index: 1 });
  });

  expect((await moduleConfig(request, 'icon')).rotation).toBe(90);
});

test('shape: switching Shape persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('shape'));

  // Shape is bound to `view` (default divider); index 1 is double-line.
  await autosaved(page, async () => {
    await page.getByLabel('Shape').selectOption({ index: 1 });
  });

  expect((await moduleConfig(request, 'shape')).view).toBe('double-line');
});

test('display-control: selecting a layout persists (regression: no crash in single-display mode)', async ({ page, request }) => {
  // Regression guard for the DisplayControlConfigSection selector fix: selecting
  // this module in pure single-display mode (config.displays undefined) used to infinite-
  // loop React (#185) via an unstable `?? []` selector. selectModule seeds no
  // displays registry, so reaching the PropertyPanel here exercises that exact
  // path. In single-display mode the target select + "Allow retargeting" toggle are
  // disabled by design, so drive the always-enabled layout buttons (panel → bar).
  await selectModule(page, request, buildModuleInstance('display-control'));

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Bar', exact: true }).click();
  });

  expect((await moduleConfig(request, 'display-control')).layout).toBe('bar');
});

test('quick-timer: adding a length and choosing a timer look persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('quick-timer'));

  // The lengths are a menu of chips rather than free entry, so a preset is
  // always a number that reads from across the room. 30 is off by default.
  await autosaved(page, async () => {
    await page.getByRole('button', { name: '30 min', exact: true }).click();
  });
  expect((await moduleConfig(request, 'quick-timer')).presetMinutes).toEqual([1, 5, 10, 15, 30]);

  await autosaved(page, async () => {
    await page.getByLabel('Timer look').selectOption({ label: 'Glow ring' });
  });
  expect((await moduleConfig(request, 'quick-timer')).timerView).toBe('ring');

  // One wall has nothing to choose between, so "Show it on" stays away until
  // there is a second display.
  await expect(page.getByRole('radiogroup', { name: 'Show it on' })).toHaveCount(0);
});

// ── Task 6: Full Screen ────────────────────────────────────────────────────
// Covers fullscreen-calendar, fullscreen-chore-chart, fullscreen-meal-planner,
// fullscreen-photo. These are fillsCanvas modules (no Position/Style test).

test('fullscreen-calendar: switching Today highlight persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-calendar'));
  await openCalendarFold(page, 'Look');

  // "Today highlight" is a <select> bound to `todayHighlightStyle` (full /
  // subtle / minimal / off), not a switch. Default full → off.
  await autosaved(page, async () => {
    await page.getByLabel('Today highlight').selectOption('off');
  });

  expect((await moduleConfig(request, 'fullscreen-calendar')).todayHighlightStyle).toBe('off');
});

test('fullscreen-calendar: picking a theme tile persists and the caption does not reset it', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-calendar'));
  await openCalendarFold(page, 'Look');

  // The theme picker is a grid of pressable tiles named "<Theme> <group>".
  await autosaved(page, async () => {
    await page.getByRole('button', { name: /^Aurora/ }).click();
  });
  expect((await moduleConfig(request, 'fullscreen-calendar')).theme).toBe('aurora');
  await expect(page.getByRole('button', { name: /^Aurora/ })).toHaveAttribute('aria-pressed', 'true');

  // The grid sits under a plain caption, not a wrapping <label>: clicking the
  // caption must not forward to the first tile and reset the theme.
  await page.locator('label:text-is("Theme")').click();
  await page.waitForTimeout(300);
  expect((await moduleConfig(request, 'fullscreen-calendar')).theme).toBe('aurora');
});

test('fullscreen-chore-chart: toggling Show Rewards Button persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-chore-chart'));

  // Default showRewardsButton is false → one click turns it on (plan asserted
  // false).
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show rewards button' }).click();
  });

  expect((await moduleConfig(request, 'fullscreen-chore-chart')).showRewardsButton).toBe(true);
});

test('fullscreen-chore-chart: picking a celebration size persists and Off hides the sound switch', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-chore-chart'));

  // The celebration is a three-way radio group; Simple is the default.
  await expect(page.getByRole('switch', { name: 'Play a sound' })).toBeVisible();
  await autosaved(page, async () => {
    await page.getByRole('radio', { name: 'Big' }).click();
  });
  expect((await moduleConfig(request, 'fullscreen-chore-chart')).celebration).toBe('big');

  await autosaved(page, async () => {
    await page.getByRole('radio', { name: 'Off' }).click();
  });
  expect((await moduleConfig(request, 'fullscreen-chore-chart')).celebration).toBe('off');
  await expect(page.getByRole('switch', { name: 'Play a sound' })).toHaveCount(0);
});

test('fullscreen-meal-planner: toggling Show Pictures persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-meal-planner'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show pictures' }).click();
  });

  expect((await moduleConfig(request, 'fullscreen-meal-planner')).showEmoji).toBe(false);
});

test('fullscreen-meal-planner: each view offers only the switches it draws, and keeps the ones it hides', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-meal-planner', { view: 'today', showTags: false }));
  const view = (value: string) => autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'View', exact: true }).selectOption(value);
  });
  // Today draws everything.
  await expect(page.getByRole('switch', { name: 'Show tags' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show difficulty' })).toBeVisible();
  await expect(page.getByLabel('Tap meal to open recipe')).toBeVisible();

  // The Recipe book: a tile always shows its picture and minutes, and a tap always opens the card.
  await view('recipes');
  for (const name of ['Show tags', 'Show pictures', 'Show cooking time', 'Show difficulty']) {
    await expect(page.getByRole('switch', { name })).toHaveCount(0);
  }
  await expect(page.getByLabel('Tap meal to open recipe')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show family ratings' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show title' })).toBeVisible();

  // The grocery list draws no dishes at all; taps still tick it.
  await view('grocery');
  for (const name of ['Show tags', 'Show pictures', 'Show cooking time', 'Show family ratings', 'Show difficulty']) {
    await expect(page.getByRole('switch', { name })).toHaveCount(0);
  }
  await expect(page.getByRole('switch', { name: 'Show title' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Tap on the wall' })).toBeVisible();

  // The Menu board and Next meal follow Tap on the Wall too, so the switch is there.
  await view('menu-board');
  await expect(page.getByRole('switch', { name: 'Tap on the wall' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show tags' })).toHaveCount(0);
  await view('next-meal');
  await expect(page.getByRole('switch', { name: 'Tap on the wall' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show title' })).toHaveCount(0);

  // A switch hidden along the way kept its value.
  await view('today');
  await expect(page.getByRole('switch', { name: 'Show tags' })).toHaveAttribute('aria-checked', 'false');
  expect((await moduleConfig(request, 'fullscreen-meal-planner')).showTags).toBe(false);
});

test('meal-planner: each view offers only the switches it draws, and Tap on the Wall in every one', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  const view = (value: string) => autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'View', exact: true }).selectOption(value);
  });
  // The week grid has no room for minutes or tags.
  await expect(page.getByRole('switch', { name: 'Show pictures' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show cooking time' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show tags' })).toHaveCount(0);

  for (const value of ['today', 'next-meal', 'compact', 'list', 'grocery', 'recipes']) {
    await view(value);
    await expect(page.getByRole('switch', { name: 'Tap on the wall' }), value).toBeVisible();
  }
  // Recipes: no heading of its own, so the title picker does not offer one.
  await expect(page.getByRole('combobox', { name: 'Title', exact: true }).locator('option[value="own"]')).toHaveCount(0);

  await view('grocery');
  for (const name of ['Show pictures', 'Show cooking time', 'Show tags', 'Show family ratings']) {
    await expect(page.getByRole('switch', { name })).toHaveCount(0);
  }
  await expect(page.getByLabel('Tap meal to open recipe')).toHaveCount(0);
  // The list's name is its own title.
  await expect(page.getByRole('combobox', { name: 'Title', exact: true }).locator('option[value="own"]')).toHaveCount(1);
});

test('fullscreen-weather: switching Sky persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-weather'));

  // Default skyLayer is 'living'; choosing the plain-theme option persists 'off'.
  await autosaved(page, async () => {
    await page.getByLabel('Sky').selectOption('off');
  });

  expect((await moduleConfig(request, 'fullscreen-weather')).skyLayer).toBe('off');
});

test('fullscreen-weather: the card list persists a switch, a drag and a reset', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-weather', { view: 'conditions' }));
  const list = page.locator('[data-field-id="cards"]');
  await expect(list).toBeVisible();

  // Every card is on and the list is in its default order, so there is
  // nothing to reset and no Off group.
  await expect(list.getByRole('button', { name: 'Reset order' })).toBeDisabled();
  await expect(list.locator('li[data-on="false"]')).toHaveCount(0);

  // Switching a card off drops it below the divider and writes the list
  // without it.
  await autosaved(page, async () => {
    await list.getByRole('switch', { name: 'Moon' }).click();
  });
  let cards = (await moduleConfig(request, 'fullscreen-weather')).cards as string[];
  expect(cards).not.toContain('moon');
  expect(cards).toHaveLength(10);
  await expect(list.locator('li[data-card="moon"]')).toHaveAttribute('data-on', 'false');
  await expect(list.getByRole('button', { name: 'Reset order' })).toBeEnabled();

  // Dragging the first row below the second swaps them: same choreography
  // as profiles-settings.spec.ts (dnd-kit's PointerSensor wants >5px of
  // travel, closestCenter needs to pass the second row's midpoint).
  const first = list.locator('li[data-on="true"]').nth(0);
  const second = list.locator('li[data-on="true"]').nth(1);
  const firstCard = await first.getAttribute('data-card');
  const secondCard = await second.getAttribute('data-card');
  const handleBox = (await first.getByRole('button', { name: /Drag to move/ }).boundingBox())!;
  const secondBox = (await second.boundingBox())!;
  await autosaved(page, async () => {
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2 + 12, { steps: 5 });
    await page.mouse.move(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 2 + 8, { steps: 10 });
    await page.mouse.move(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height, { steps: 5 });
    await page.mouse.up();
  });
  cards = (await moduleConfig(request, 'fullscreen-weather')).cards as string[];
  expect(cards.slice(0, 2)).toEqual([secondCard, firstCard]);
  await expect(list.locator('li[data-on="true"]').nth(0)).toHaveAttribute('data-card', secondCard!);

  // Switching the card back on appends it to the end of the list.
  await autosaved(page, async () => {
    await list.getByRole('switch', { name: 'Moon' }).click();
  });
  cards = (await moduleConfig(request, 'fullscreen-weather')).cards as string[];
  expect(cards.at(-1)).toBe('moon');

  // Reset puts the default order back, every card on.
  await autosaved(page, async () => {
    await list.getByRole('button', { name: 'Reset order' }).click();
  });
  cards = (await moduleConfig(request, 'fullscreen-weather')).cards as string[];
  expect(cards).toEqual(['wind', 'sun', 'airQuality', 'moon', 'uv', 'feelsLike', 'precipitation', 'visibility', 'humidity', 'pressure', 'nowcast']);
  await expect(list.getByRole('button', { name: 'Reset order' })).toBeDisabled();
});

test('fullscreen-photo: switching Mode persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-photo'));

  // There is no `mode` config field: the Mode select toggles slideshow vs
  // single by (un)setting `file`. Selecting Single Photo persists file: ''.
  await autosaved(page, async () => {
    await page.getByLabel('Mode').selectOption('single');
  });

  expect((await moduleConfig(request, 'fullscreen-photo')).file).toBe('');
});

test('fullscreen-photo: Collage mode swaps the slideshow settings for its own, and they persist', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-photo'));

  await autosaved(page, async () => {
    await page.getByLabel('Mode').selectOption('collage');
  });
  expect((await moduleConfig(request, 'fullscreen-photo')).collage).toBe(true);

  // A collage is stills dealt on the clock: nothing about slides is offered.
  await expect(page.getByLabel('Transition')).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Slide interval (seconds)' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Shuffle order' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Slow zoom and pan' })).toHaveCount(0);
  // The source and the clock stay.
  await expect(page.getByLabel('Photo source')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show clock overlay' })).toBeVisible();

  // Each control starts on what the wall draws when nothing is set.
  await expect(page.getByRole('slider', { name: 'Pictures at once' })).toHaveValue('12');
  await expect(page.getByLabel('Frame')).toHaveValue('polaroid');
  await expect(page.getByLabel('Spacing')).toHaveValue('piled');
  await expect(page.getByLabel('New pictures')).toHaveValue('900000');

  await autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'Background', exact: true }).selectOption('cork');
  });
  // A board is there to be seen: the pictures spread out unless told otherwise.
  await expect(page.getByLabel('Spacing')).toHaveValue('spread');
  await autosaved(page, async () => {
    await page.getByLabel('New pictures').selectOption('3600000');
  });
  await autosaved(page, async () => {
    await page.getByLabel('What changes').selectOption('one');
  });
  await autosaved(page, async () => {
    await page.getByLabel('Frame').selectOption('border');
  });
  expect(await moduleConfig(request, 'fullscreen-photo')).toMatchObject({
    collage: true, collageBackground: 'cork', collageEveryMs: 3_600_000, collageChange: 'one', collageFrame: 'border',
  });

  // Arranged by you: the places start from a scatter and are saved, and the
  // scatter's own spacing and tilt give way to a size for all of them.
  await autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'Layout', exact: true }).selectOption('arranged');
  });
  const arranged = await moduleConfig(request, 'fullscreen-photo');
  expect(arranged.collageLayout).toBe('arranged');
  expect(arranged.collageSpots).toHaveLength(12);
  await expect(page.getByLabel('Spacing')).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Size of all pictures' })).toHaveValue('100');
  await autosaved(page, async () => {
    await page.getByRole('slider', { name: 'Size of all pictures' }).fill('130');
  });
  expect((await moduleConfig(request, 'fullscreen-photo')).collageScale).toBe(130);

  // Arranging: the bar says so, Done and Escape both end it, and the module stays selected.
  await page.getByRole('button', { name: 'Arrange pictures' }).click();
  await expect(page.getByTestId('collage-arrange-bar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('collage-arrange-bar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Arrange pictures' })).toBeVisible();

  // Back to a scatter: the places are kept for next time.
  await autosaved(page, async () => {
    await page.getByRole('combobox', { name: 'Layout', exact: true }).selectOption('scattered');
  });
  const scattered = await moduleConfig(request, 'fullscreen-photo');
  expect(scattered.collageLayout).toBeUndefined();
  expect(scattered.collageSpots).toHaveLength(12);
  await expect(page.getByLabel('Spacing')).toBeVisible();

  // Back to the slideshow: the mode key goes, the collage's choices are kept for next time.
  await autosaved(page, async () => {
    await page.getByLabel('Mode').selectOption('slideshow');
  });
  const slideshow = await moduleConfig(request, 'fullscreen-photo');
  expect(slideshow.collage).toBeUndefined();
  expect(slideshow.collageBackground).toBe('cork');
  await expect(page.getByLabel('Transition')).toBeVisible();
});

test('fullscreen-photo: a single picture is offered whatever the slideshow source', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-photo', {
    photoSource: { kind: 'icloud', albumUrl: 'https://www.icloud.com/sharedalbum/#B125e2eFixture' },
  }));

  await autosaved(page, async () => {
    await page.getByLabel('Mode').selectOption('single');
  });
  expect((await moduleConfig(request, 'fullscreen-photo')).file).toBe('');
  // One picture, chosen in the Image Library; the source fields step aside.
  await expect(page.getByLabel('Photo source')).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose…' }).click();
  await expect(page.getByRole('dialog', { name: 'Pictures & videos' }).getByTestId('picker-tab-library')).toBeVisible();
});

test('fullscreen-photo: Clock Background starts at the theme\'s own and persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-photo', { theme: 'linen' }));

  // Unset draws the theme's own backdrop, which on a light theme is 72%, so
  // the slider starts there; one step right stores 73.
  const slider = page.getByRole('slider', { name: 'Clock background' });
  await expect(slider).toHaveValue('72');

  await autosaved(page, async () => {
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'fullscreen-photo')).clockBackdrop).toBe(73);
});

test('fullscreen-photo: a picked Clock Background color persists and an unset strength follows it', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-photo', { theme: 'linen' }));

  // The picker under the Clock Background slider is labelled plain "Color".
  // Unpicked, linen's backdrop is white at 72%. A dark pick carries light
  // text and the dark backdrop's own strength, so the slider follows to 55.
  const color = colorText(page, 'Color');
  const slider = page.getByRole('slider', { name: 'Clock background' });
  await expect(color).toHaveValue('#ffffff');
  await expect(slider).toHaveValue('72');

  await autosaved(page, async () => {
    await color.fill('#1e3a8a');
    await color.blur();
  });

  expect((await moduleConfig(request, 'fullscreen-photo')).clockBackdropColor).toBe('#1e3a8a');
  await expect(slider).toHaveValue('55');
});

test('fullscreen-news: switching View persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-news'));

  // getByLabel matches substrings, and this module renders real headlines:
  // any story with "view" in it makes `getByLabel('View')` ambiguous. Target
  // the select by an option only it carries, as the standings tests do.
  const viewSelect = page
    .locator('select')
    .filter({ has: page.getByRole('option', { name: 'Front page', exact: true }) });
  await autosaved(page, async () => {
    await viewSelect.selectOption('front-page');
  });

  expect((await moduleConfig(request, 'fullscreen-news')).view).toBe('front-page');
});

test('fullscreen-news: the front page takes a title, and the Just in switch persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('fullscreen-news', { view: 'front-page' }));

  await autosaved(page, async () => {
    await page.getByLabel('Header text').fill('The Family Times');
  });
  expect((await moduleConfig(request, 'fullscreen-news')).title).toBe('The Family Times');

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Highlight stories that just came in' }).click();
  });
  expect((await moduleConfig(request, 'fullscreen-news')).highlightBreaking).toBe(false);
});

test('news: the page-turn time and Max Items are offered where the view uses them', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('news', { view: 'cards' }));
  await expect(page.getByRole('slider', { name: /^Next page every \(seconds\)/ })).toBeVisible();
  await expect(page.getByText('Accent color', { exact: true })).toBeVisible();

  await selectModule(page, request, buildModuleInstance('news', { view: 'headline' }));
  await expect(page.getByRole('slider', { name: /^Rotate headlines \(seconds\)/ })).toBeVisible();
  await expect(page.getByRole('slider', { name: /^Max items/ })).toBeVisible();

  await selectModule(page, request, buildModuleInstance('news', { view: 'ticker' }));
  await expect(page.getByText('Show the source', { exact: true })).toBeVisible();
  await expect(page.getByText('Show how long ago', { exact: true })).toHaveCount(0);
});

// ── Task 13: Deep per-module config, high-complexity modules ───────────────
// The ratchet baseline above covers one field per module. These add breadth on
// the six highest-surface-area modules (weather, text, chore-chart,
// meal-planner, standings, sports), prioritizing branchy controls: enums,
// toggles, multi-part gradient fields, and per-league selection.

// ColorPicker nests a color input AND a text input inside one <label>, so
// getByLabel is ambiguous. The text input commits on blur; drill to it by the
// label whose span text is exactly `label`.
function colorText(page: Page, label: string) {
  return page
    .locator('label')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('input[type="text"]');
}

// ---- weather ----

test('weather: swapping the weather source persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('weather'));

  // The weather source select only renders once /api/secrets resolves (it always
  // lists the no-key providers: noaa, open-meteo, yr, smhi, envcanada).
  await autosaved(page, async () => {
    await page.getByLabel('Weather source').selectOption('noaa');
  });

  expect((await moduleConfig(request, 'weather')).provider).toBe('noaa');
});

test('weather: switching the Icon Style persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('weather'));

  // iconSet defaults to 'color'; switch to 'outline'.
  await autosaved(page, async () => {
    await page.getByLabel('Icon style').selectOption('outline');
  });

  expect((await moduleConfig(request, 'weather')).iconSet).toBe('outline');
});

test('weather: toggling Humidity on persists', async ({ page, request }) => {
  // showHumidity defaults off → one click flips it on.
  await selectModule(page, request, buildModuleInstance('weather'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Humidity' }).click();
  });

  expect((await moduleConfig(request, 'weather')).showHumidity).toBe(true);
});

test('weather: toggling Wind Speed on persists', async ({ page, request }) => {
  // showWind defaults off → one click flips it on.
  await selectModule(page, request, buildModuleInstance('weather'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Wind speed' }).click();
  });

  expect((await moduleConfig(request, 'weather')).showWind).toBe(true);
});

test('weather: editing Days to Show (daily view) persists', async ({ page, request }) => {
  // "Days to show" only renders for day-bearing views; seed `daily`.
  await selectModule(page, request, buildModuleInstance('weather', { view: 'daily' }));

  await autosaved(page, async () => {
    await page.getByLabel('Days to show').fill('7');
  });

  expect((await moduleConfig(request, 'weather')).daysToShow).toBe(7);
});

test('weather: toggling daily forecast presentation persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('weather', { view: 'daily' }));

  for (const name of ['Show large first day', 'Use Today and Tmrw labels']) {
    const toggle = page.getByRole('switch', { name });
    await expect(toggle).toBeChecked();
    await autosaved(page, async () => {
      await toggle.click();
    });
  }

  expect(await moduleConfig(request, 'weather')).toMatchObject({
    showFeaturedDay: false,
    showRelativeDayLabels: false,
  });
});

test('weather: toggling Hide When No Alerts on the alerts view persists', async ({ page, request }) => {
  // The alerts view + its "Hide when no alerts" toggle only appear when the
  // effective provider advertises alert support. noaa does (and needs no key),
  // so seed provider+view to reach that branch.
  await selectModule(page, request, buildModuleInstance('weather', { provider: 'noaa', view: 'alerts' }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Hide when no alerts' }).click();
  });

  expect((await moduleConfig(request, 'weather')).hideWhenNoAlerts).toBe(true);
});

// ---- text ----

test('text: editing the gradient From color persists', async ({ page, request }) => {
  // Gradient From/To/Angle only render once gradientEnabled is on.
  await selectModule(page, request, buildModuleInstance('text', { content: 'GRAD', gradientEnabled: true }));

  await autosaved(page, async () => {
    await colorText(page, 'From').fill('#123456');
    await colorText(page, 'From').blur();
  });

  expect((await moduleConfig(request, 'text')).gradientFrom).toBe('#123456');
});

test('text: adjusting the gradient Angle persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('text', { content: 'GRAD', gradientEnabled: true }));

  // Angle is a Slider (default 90, step 15). One step right → 105.
  await autosaved(page, async () => {
    const slider = page.getByRole('slider', { name: 'Angle' });
    await slider.focus();
    await slider.press('ArrowRight');
  });

  expect((await moduleConfig(request, 'text')).gradientAngle).toBe(105);
});

test('text: enabling the scrolling marquee persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('text', { content: 'SCROLL ME' }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Scrolling marquee' }).click();
  });

  expect((await moduleConfig(request, 'text')).marquee).toBe(true);
});

test('text: choosing a text Effect persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('text', { content: 'GLOWY' }));

  await autosaved(page, async () => {
    await page.getByLabel('Effect').selectOption('glow');
  });

  expect((await moduleConfig(request, 'text')).effect).toBe('glow');
});

test('text: switching Text Transform persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('text', { content: 'shout' }));

  await autosaved(page, async () => {
    await page.getByLabel('Text transform').selectOption('uppercase');
  });

  expect((await moduleConfig(request, 'text')).textTransform).toBe('uppercase');
});

test('text: a {state} token with no producer warns and persists the content', async ({ page, request }) => {
  // The token helper renders when the content references any {key}; an unknown
  // key (nothing on this display publishes it) surfaces the warning copy.
  await selectModule(page, request, buildModuleInstance('text', { content: 'start' }));

  await autosaved(page, async () => {
    await page.getByLabel('Content').fill('{plugin:foo:bar}');
  });

  expect((await moduleConfig(request, 'text')).content).toBe('{plugin:foo:bar}');
  await expect(page.getByText('Nothing on this display publishes')).toBeVisible();
});

test('text: the token live preview resolves values (with filters) from the display snapshot', async ({ page, request }) => {
  // The preview runs the display's reported bus snapshot through the same
  // resolver as the Text module: round applies to the live value, default
  // fills unpublished keys. The filter hint appears once tokens exist.
  // Seeds a per-purpose display slot: the hub's in-memory shared-state slots
  // have no reset seam, so seeding the default slot would leak into
  // later specs on this worker's shared server.
  const DISPLAY = 'ce-token-preview';
  const mod = buildModuleInstance('text', {
    content: '{plugin:foo:temp|round:1} · {plugin:foo:gone|default:n/a}',
  });
  const config = baseConfig({ screens: [] });
  config.displays = [{ id: DISPLAY, name: 'Preview', screens: [makeScreen('s1', 'S1', [mod])] }];
  await putConfig(request, config);
  await seedDisplaySharedState(request, { 'plugin:foo:temp': '72.53333' }, DISPLAY);

  await page.goto(`/editor?display=${DISPLAY}`);
  await expect(page.getByTestId('editor-canvas')).toBeVisible();
  await page.locator(`[data-module-id="${mod.id}"]`).click();

  await expect(page.getByText('Add |round:1 to round numbers')).toBeVisible();
  await expect(page.getByTestId('text-token-preview')).toContainText('72.5 · n/a', { timeout: 10_000 });
});

test('text: adding a look through the panel persists its conditions and colors', async ({ page, request }) => {
  // The look reads a key the display has reported, so its card carries a
  // live verdict pill and the status chip names it.
  const DISPLAY = 'ce-text-looks';
  const mod = buildModuleInstance('text', { content: '{plugin:foo:temp}' });
  const config = baseConfig({ screens: [] });
  config.displays = [{ id: DISPLAY, name: 'Looks', screens: [makeScreen('s1', 'S1', [mod])] }];
  await putConfig(request, config);
  await seedDisplaySharedState(request, { 'plugin:foo:temp': '25' }, DISPLAY);

  await page.goto(`/editor?display=${DISPLAY}`);
  await expect(page.getByTestId('editor-canvas')).toBeVisible();
  await page.locator(`[data-module-id="${mod.id}"]`).click();

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Add a look' }).click();
  });
  const card = page.locator('[data-text-looks] [data-rule-card]').first();
  await expect(card.locator('[data-look-sets-nothing]')).toBeVisible();
  await expect(card.locator('[data-look-verdict="always"]')).toBeVisible();

  await autosaved(page, async () => {
    await card.getByRole('switch', { name: 'Border color' }).click();
  });
  await expect(card.locator('[data-look-sets-nothing]')).toHaveCount(0);

  await autosaved(page, async () => {
    await card.getByRole('button', { name: 'Add condition' }).click();
  });
  await autosaved(page, async () => {
    await card.getByLabel('Condition type').selectOption('numeric');
  });
  // The key is kept in the field until it loses focus, so typing alone saves nothing.
  await autosaved(page, async () => {
    // By role: once the field has focus its list of suggestions carries the same label.
    const key = card.getByRole('combobox', { name: 'What to check' });
    await key.fill('plugin:foo:temp');
    await key.blur();
  });
  await autosaved(page, async () => {
    await card.getByLabel('Above').fill('24');
    await card.getByLabel('Above').blur();
  });

  await expect(card.locator('[data-look-verdict="showing"]')).toBeVisible({ timeout: 10_000 });
  await expect(card.locator('[data-rule-summary]')).toContainText('above 24');

  const screens = (await getConfig(request)).displays![0].screens;
  const looks = (screens[0].modules[0].config as { looks: Array<Record<string, unknown>> }).looks;
  expect(looks).toHaveLength(1);
  expect(looks[0].borderColor).toBe('#3b82f6');
  expect(looks[0].when).toEqual([{ kind: 'numeric', sourceKey: 'plugin:foo:temp', above: 24 }]);
});

// ---- chore-chart ----

test('chore-chart: switching Week Starts On persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart'));

  // weekStartDay defaults 'monday'; switch to 'sunday'.
  await autosaved(page, async () => {
    await page.getByLabel('Week starts on').selectOption('sunday');
  });

  expect((await moduleConfig(request, 'chore-chart')).weekStartDay).toBe('sunday');
});

test('chore-chart: toggling Show Tickets off persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart'));

  // showPoints defaults on (?? true) → one click flips it off.
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show tickets' }).click();
  });

  expect((await moduleConfig(request, 'chore-chart')).showPoints).toBe(false);
});

test('chore-chart: toggling Show Time of Day off persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart'));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show time of day' }).click();
  });

  expect((await moduleConfig(request, 'chore-chart')).showTimeOfDay).toBe(false);
});

test('chore-chart: toggling Tap to Complete off persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart'));

  // allowDisplayComplete defaults on (?? true) → one click flips it off.
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Tap on the wall' }).click();
  });

  expect((await moduleConfig(request, 'chore-chart')).allowDisplayComplete).toBe(false);
});

test('chore-chart: editing the Accent Color persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('chore-chart'));

  await autosaved(page, async () => {
    await colorText(page, 'Accent color').fill('#ff8800');
    await colorText(page, 'Accent color').blur();
  });

  expect((await moduleConfig(request, 'chore-chart')).accentColor).toBe('#ff8800');
});

// ---- meal-planner ----

test('meal-planner: switching the View persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('meal-planner'));

  // View defaults 'week'; switch to 'today' via the ViewSelect.
  await autosaved(page, async () => {
    await viewSelect(page).selectOption('today');
  });

  expect((await moduleConfig(request, 'meal-planner')).view).toBe('today');
});

test('meal-planner: toggling Show Cooking Time off persists', async ({ page, request }) => {
  // The List view: the week grid has no room for minutes, so its panel does not offer the switch.
  await selectModule(page, request, buildModuleInstance('meal-planner', { view: 'list' }));

  // showPrepTime defaults on (?? true) → one click flips it off.
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show cooking time' }).click();
  });

  expect((await moduleConfig(request, 'meal-planner')).showPrepTime).toBe(false);
});

test('meal-planner: toggling Show Tags off persists', async ({ page, request }) => {
  // The List view, for the same reason.
  await selectModule(page, request, buildModuleInstance('meal-planner', { view: 'list' }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Show tags' }).click();
  });

  expect((await moduleConfig(request, 'meal-planner')).showTags).toBe(false);
});

test('meal-planner: switching the tap-to-open recipe action persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('meal-planner'));

  // A new module opens the recipe card; switch to 'qr'.
  await autosaved(page, async () => {
    await page.getByLabel('Tap meal to open recipe').selectOption('qr');
  });

  expect((await moduleConfig(request, 'meal-planner')).tapRecipeAction).toBe('qr');
});

test('meal-planner: the Recipes view hides Show Tags, Show Cooking Time and the tap action, which it does not use', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('meal-planner', { view: 'list' }));
  await expect(page.getByRole('switch', { name: 'Show tags' })).toBeVisible();
  await expect(page.getByLabel('Tap meal to open recipe')).toBeVisible();

  await autosaved(page, async () => {
    await viewSelect(page).selectOption('recipes');
  });
  await expect(page.getByRole('switch', { name: 'Show tags' })).toHaveCount(0);
  await expect(page.getByLabel('Tap meal to open recipe')).toHaveCount(0);
  // A row always says how long the recipe takes; its picture and stars are the choices left.
  await expect(page.getByRole('switch', { name: 'Show cooking time' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show pictures' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show family ratings' })).toBeVisible();

  await autosaved(page, async () => {
    await viewSelect(page).selectOption('list');
  });
  await expect(page.getByRole('switch', { name: 'Show tags' })).toBeVisible();
  await expect(page.getByLabel('Tap meal to open recipe')).toBeVisible();
});

// ---- standings ----

// The League and Grouping controls are bare <select>s (span label sibling, not
// a wrapping <label>), so getByLabel can't reach them. Target each by an option
// unique to it.
function standingsSelectByOption(page: Page, optionName: string) {
  return page.locator('select').filter({ has: page.getByRole('option', { name: optionName, exact: true }) });
}

for (const { name, value } of [
  { name: 'Premier League', value: 'epl' },
  { name: 'MLB', value: 'mlb' },
  { name: 'Bundesliga', value: 'bundesliga' },
  { name: 'Liga MX', value: 'liga_mx' },
]) {
  test(`standings: selecting the ${name} league persists`, async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('standings'));

    await autosaved(page, async () => {
      await standingsSelectByOption(page, 'Premier League').selectOption(value);
    });

    expect((await moduleConfig(request, 'standings')).league).toBe(value);
  });
}

test('standings: switching the Grouping persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('standings'));

  // grouping defaults 'conference'; switch to 'league' (option "Full league").
  await autosaved(page, async () => {
    await standingsSelectByOption(page, 'Full league').selectOption('league');
  });

  expect((await moduleConfig(request, 'standings')).grouping).toBe('league');
});

/** The editor asks the hub for the league's divisions; answer with two of them. */
async function stubDivisions(page: Page): Promise<void> {
  const team = (abbr: string) => ({
    rank: 1, team: abbr, teamAbbr: abbr, teamShort: abbr, teamLogo: '', teamColor: '888888',
    wins: 5, losses: 1, winPct: 0.833, streak: 'W1', pointsFor: 200, pointsAgainst: 150, differential: 50,
  });
  await page.route('**/api/standings*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ groups: [
      { name: 'NFC North', league: 'NFL', entries: [team('MIN')] },
      { name: 'AFC East', league: 'NFL', entries: [team('BUF')] },
    ] }),
  }));
}

test('standings: ticking a division under Show only persists and narrows the preview', async ({ page, request }) => {
  await stubDivisions(page);
  await selectModule(page, request, buildModuleInstance('standings', { league: 'nfl', grouping: 'division' }));

  const showOnly = page.getByRole('group', { name: 'Show only' });
  await expect(showOnly.getByRole('checkbox')).toHaveCount(2);
  await expect(page.getByText('Tick none to show every division, one after another.')).toBeVisible();

  await autosaved(page, async () => {
    await showOnly.getByLabel('AFC East').check();
  });
  expect((await moduleConfig(request, 'standings')).onlyGroups).toEqual(['AFC East']);
  await expect(page.locator('[data-module-id="standings-1"]')).toContainText('BUF');

  // A second tick is saved in the league's order, whichever was ticked first.
  await autosaved(page, async () => {
    await showOnly.getByLabel('NFC North').check();
  });
  expect((await moduleConfig(request, 'standings')).onlyGroups).toEqual(['NFC North', 'AFC East']);
});

test('standings: changing the Grouping clears the ticked divisions', async ({ page, request }) => {
  await stubDivisions(page);
  await selectModule(page, request, buildModuleInstance('standings', { league: 'nfl', grouping: 'division', onlyGroups: ['AFC East'] }));
  await expect(page.getByRole('group', { name: 'Show only' }).getByLabel('AFC East')).toBeChecked();

  await autosaved(page, async () => {
    await standingsSelectByOption(page, 'Full league').selectOption('league');
  });

  expect((await moduleConfig(request, 'standings')).onlyGroups).toEqual([]);
  // One table for the whole league leaves nothing to pick from.
  await expect(page.getByRole('group', { name: 'Show only' })).toHaveCount(0);
});

test('standings: toggling the Playoff Cutoff Line off persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('standings'));

  // showPlayoffLine defaults on (!== false) → one click flips it off.
  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'Playoff cutoff line' }).click();
  });

  expect((await moduleConfig(request, 'standings')).showPlayoffLine).toBe(false);
});

// ---- sports ----

test('sports: enabling an additional league persists', async ({ page, request }) => {
  // leagues defaults ['nba','nfl']; seed it explicitly for a deterministic base.
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nba', 'nfl'] }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'MLB' }).click();
  });

  expect((await moduleConfig(request, 'sports')).leagues).toEqual(['nba', 'nfl', 'mlb']);
});

test('sports: disabling a default league persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nba', 'nfl'] }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'NBA', exact: true }).click();
  });

  expect((await moduleConfig(request, 'sports')).leagues).toEqual(['nfl']);
});

test('sports: a league that was hidden before (WNBA) can be enabled', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nfl'] }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: 'WNBA' }).click();
  });

  expect((await moduleConfig(request, 'sports')).leagues).toEqual(['nfl', 'wnba']);
});

/** The team picker asks the hub for rosters; answer from the fixture so no request reaches ESPN. */
async function stubRosters(page: Page): Promise<void> {
  await page.route('**/api/sports/teams*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ teams: [
      { league: 'nfl', abbr: 'GB', name: 'Green Bay Packers', shortName: 'Packers', logo: '', color: '203731' },
      { league: 'nfl', abbr: 'MIN', name: 'Minnesota Vikings', shortName: 'Vikings', logo: '', color: '4f2683' },
      { league: 'nba', abbr: 'MIN', name: 'Minnesota Timberwolves', shortName: 'Timberwolves', logo: '', color: '266092' },
    ] }),
  }));
}

test('sports: picking a team from the search adds it to My teams', async ({ page, request }) => {
  await stubRosters(page);
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nfl'], favoriteTeams: [] }));

  const search = page.getByRole('combobox', { name: 'My teams' });
  await search.fill('vik');
  await autosaved(page, async () => {
    await page.getByRole('option', { name: /Minnesota Vikings/ }).click();
  });

  expect((await moduleConfig(request, 'sports')).favoriteTeams).toEqual(['nfl:MIN']);
  await expect(page.getByRole('button', { name: 'Remove Minnesota Vikings' })).toBeVisible();
  // The only-my-teams toggle appears once a team is picked.
  await expect(page.getByRole('switch', { name: "Only show my teams' games" })).toBeVisible();
});

test('sports: removing a team and turning on Only my teams persist', async ({ page, request }) => {
  await stubRosters(page);
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nfl'], favoriteTeams: ['nfl:MIN', 'nfl:GB'] }));

  await autosaved(page, async () => {
    await page.getByRole('switch', { name: "Only show my teams' games" }).click();
  });
  expect((await moduleConfig(request, 'sports')).favoritesOnly).toBe(true);

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Remove Green Bay Packers' }).click();
  });
  expect((await moduleConfig(request, 'sports')).favoriteTeams).toEqual(['nfl:MIN']);
});

test('sports: a picked team whose league is off stays listed and says so', async ({ page, request }) => {
  await stubRosters(page);
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nfl'], favoriteTeams: ['nba:MIN'] }));

  await expect(page.getByText('Minnesota Timberwolves')).toBeVisible();
  await expect(page.getByText('league is off')).toBeVisible();
});

test('sports: at eight teams the search box gives way to a limit note', async ({ page, request }) => {
  await stubRosters(page);
  const eight = ['nfl:MIN', 'nfl:GB', 'nfl:CHI', 'nfl:DET', 'nfl:DAL', 'nfl:PHI', 'nfl:NYG', 'nfl:WSH'];
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nfl'], favoriteTeams: eight }));

  await expect(page.getByText('That is the most teams this module can follow (8).')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'My teams' })).toHaveCount(0);

  await autosaved(page, async () => {
    await page.getByRole('button', { name: 'Remove WSH' }).click();
  });
  await expect(page.getByRole('combobox', { name: 'My teams' })).toBeVisible();
});

test('sports: dragging a team to the top makes it the first favorite', async ({ page, request }) => {
  await stubRosters(page);
  await selectModule(page, request, buildModuleInstance('sports', { leagues: ['nfl'], favoriteTeams: ['nfl:MIN', 'nfl:GB'] }));

  const list = page.getByRole('list', { name: 'My teams' });
  const handle = list.getByRole('button', { name: 'Drag to move Green Bay Packers' });
  const first = list.getByRole('listitem').first();
  // The list sits below the fold of the property panel; page.mouse does not scroll.
  await handle.scrollIntoViewIfNeeded();
  const handleBox = (await handle.boundingBox())!;
  const firstBox = (await first.boundingBox())!;

  // PointerSensor activates after 5px of travel; move past the first row's
  // midpoint so closestCenter picks it and the vertical strategy swaps.
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2 - 12, { steps: 5 });
  await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + 2, { steps: 10 });
  await page.mouse.up();

  await expect.poll(async () => (await moduleConfig(request, 'sports')).favoriteTeams).toEqual(['nfl:GB', 'nfl:MIN']);
});

test('standings: picking a team highlights it and persists', async ({ page, request }) => {
  await stubRosters(page);
  await selectModule(page, request, buildModuleInstance('standings', { league: 'nba', favoriteTeams: [] }));

  await page.getByRole('combobox', { name: 'My teams' }).fill('timber');
  await autosaved(page, async () => {
    await page.getByRole('option', { name: /Minnesota Timberwolves/ }).click();
  });

  expect((await moduleConfig(request, 'standings')).favoriteTeams).toEqual(['nba:MIN']);
  await expect(page.getByText('These teams stand out in the table.')).toBeVisible();
});

test('sports: the Team view hides the Only my teams toggle', async ({ page, request }) => {
  await stubRosters(page);
  await selectModule(page, request, buildModuleInstance('sports', { view: 'team', leagues: ['nfl'], favoriteTeams: ['nfl:MIN'] }));

  await expect(page.getByText('The first team shows first; more than one takes turns.')).toBeVisible();
  await expect(page.getByRole('switch', { name: "Only show my teams' games" })).toHaveCount(0);
});

test('sports: switching the View persists', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('sports'));

  // view defaults 'scoreboard'; switch to 'list' via the ViewSelect.
  await autosaved(page, async () => {
    await viewSelect(page).selectOption('list');
  });

  expect((await moduleConfig(request, 'sports')).view).toBe('list');
});

// ── Task 14: Position & Size, Style, and Defaults › Display ─────────────────
// These target the PropertyPanel's structural sections (PositionSection,
// StyleSection) rather than per-module config, plus one real field edit at the
// Defaults level. Position/size/style live directly on the ModuleInstance
// (mod.position / mod.size / mod.style), NOT in mod.config, so we read the whole
// instance rather than via moduleConfig().

/** Read back the full persisted first-screen module instance (position/size/style). */
async function moduleInstance(request: APIRequestContext) {
  const config = await getConfig(request);
  // ModuleStyle has no index signature, so it doesn't structurally overlap
  // Record<string, unknown>; route through unknown to read style fields freely.
  return config.screens[0].modules[0] as unknown as {
    position: { x: number; y: number };
    size: { w: number; h: number };
    style: Record<string, unknown>;
    config: Record<string, unknown>;
  };
}

test.describe('PropertyPanel Position & Size', () => {
  // PositionSection lives in a collapsed "Position & size" accordion; open it
  // before driving the X/Y/W/H number inputs. Each input is a <label> wrapping
  // <span>X</span><input type=number>, so getByLabel reaches it by the span text.
  // These four fields set exact values with no grid snapping (moveModule /
  // resizeModule store the number as typed, stopped only at the canvas
  // edge), complementing the mouse-drag/resize coverage in interactions.spec.ts.

  test('typing exact X/Y moves the module on canvas and persists', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('text', { content: 'MOVE ME' }));
    const canvasModule = page.locator('[data-module-id="text-1"]');
    const startBox = (await canvasModule.boundingBox())!;

    await page.getByRole('button', { name: 'Position & size', exact: true }).click();

    await autosaved(page, async () => {
      await page.getByLabel('X', { exact: true }).fill('300');
    });
    await autosaved(page, async () => {
      await page.getByLabel('Y', { exact: true }).fill('200');
    });

    // Persisted exactly, and the canvas wrapper (positioned at x*scale / y*scale)
    // has visibly moved down-right from its origin.
    await expect.poll(async () => (await moduleInstance(request)).position).toEqual({ x: 300, y: 200 });
    await expect.poll(async () => (await canvasModule.boundingBox())!.x).toBeGreaterThan(startBox.x);
    await expect.poll(async () => (await canvasModule.boundingBox())!.y).toBeGreaterThan(startBox.y);
  });

  test('typing exact W/H resizes the module on canvas and persists', async ({ page, request }) => {
    // Seed a known small footprint so the typed 480×360 is unambiguously larger.
    const mod = buildModuleInstance('text', { content: 'SIZE ME' });
    mod.size = { w: 200, h: 160 };
    await selectModule(page, request, mod);
    const canvasModule = page.locator('[data-module-id="text-1"]');
    const startBox = (await canvasModule.boundingBox())!;

    await page.getByRole('button', { name: 'Position & size', exact: true }).click();

    await autosaved(page, async () => {
      await page.getByLabel('W', { exact: true }).fill('480');
    });
    await autosaved(page, async () => {
      await page.getByLabel('H', { exact: true }).fill('360');
    });

    await expect.poll(async () => (await moduleInstance(request)).size).toEqual({ w: 480, h: 360 });
    await expect.poll(async () => (await canvasModule.boundingBox())!.width).toBeGreaterThan(startBox.width);
    await expect.poll(async () => (await canvasModule.boundingBox())!.height).toBeGreaterThan(startBox.height);
  });

  test('a typed W/H past the canvas edge stops at the edge', async ({ page, request }) => {
    // The resize handle sits at the module's far corner and the canvas clips
    // at its border: a size past the edge is a module the editor loses.
    const mod = buildModuleInstance('text', { content: 'TOO BIG' });
    mod.position = { x: 100, y: 200 };
    mod.size = { w: 200, h: 160 };
    await selectModule(page, request, mod);

    await page.getByRole('button', { name: 'Position & size', exact: true }).click();

    await autosaved(page, async () => {
      await page.getByLabel('W', { exact: true }).fill('5000');
    });
    await autosaved(page, async () => {
      await page.getByLabel('H', { exact: true }).fill('5000');
    });

    // 1080 - 100 by 1920 - 200 on the portrait canvas.
    await expect.poll(async () => (await moduleInstance(request)).size).toEqual({ w: 980, h: 1720 });
    await expect(page.getByLabel('W', { exact: true })).toHaveValue('980');
  });
});

test.describe('PropertyPanel Style', () => {
  // StyleSection lives in a collapsed "Style" accordion. We seed backdropBlur: 0
  // so opacity renders as a plain CSS `opacity` (ModuleWrapper bakes opacity into
  // the background alpha whenever backdropBlur > 0, which is the default). The
  // inner ModuleWrapper is the only descendant carrying a `background-color`
  // inline style, and it applies border-radius / font-size / opacity UNSCALED
  // (the outer DraggableModule wrapper multiplies by the canvas scale + is inside
  // a `zoom`, so its computed lengths are unreliable), so we assert the inner
  // wrapper's inline `style` attribute, which is the exact pre-zoom source.

  /** Seed a greeting whose opacity is renderable (backdropBlur off) and open the Style accordion. */
  async function selectStyledGreeting(page: Page, request: APIRequestContext) {
    const mod = buildModuleInstance('greeting', { name: 'STYLE' });
    mod.style = { ...mod.style, backdropBlur: 0 };
    await selectModule(page, request, mod);
    await page.getByRole('button', { name: 'Style', exact: true }).click();
  }

  /**
   * The title lives in Module settings behind a three-way picker (the module's
   * own title / my own words / none), so every title test starts by asking for
   * its own words.
   */
  async function selectTitledGreeting(page: Page, request: APIRequestContext) {
    const mod = buildModuleInstance('greeting', { name: 'STYLE' });
    mod.style = { ...mod.style, backdropBlur: 0 };
    await selectModule(page, request, mod);
    // Module settings is open by default; the picker is its first field.
    await page.getByLabel('Title', { exact: true }).selectOption('custom');
  }

  /** The inner ModuleWrapper div: the sole descendant with an inline background-color. */
  function styledWrapper(page: Page) {
    return page.locator('[data-module-id="greeting-1"] div[style*="background-color"]').first();
  }

  test('border radius slider persists and enlarges the preview corner radius', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    // Slider default 12; End jumps to max (50) deterministically.
    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Corner rounding' });
      await slider.focus();
      await slider.press('End');
    });

    expect((await moduleInstance(request)).style.borderRadius).toBe(50);
    await expect(styledWrapper(page)).toHaveAttribute('style', /border-radius:\s*50px/);
  });

  test('opacity slider persists and dims the preview', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    // Slider default 1 (max). Home → 0, then 10 steps of 0.05 → 0.5.
    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Solid' });
      await slider.focus();
      await slider.press('Home');
      for (let i = 0; i < 10; i++) await slider.press('ArrowRight');
    });

    expect((await moduleInstance(request)).style.opacity).toBe(0.5);
    await expect(styledWrapper(page)).toHaveAttribute('style', /opacity:\s*0\.5/);
  });

  test('text size slider persists and enlarges the preview text', async ({ page, request }) => {
    await selectStyledGreeting(page, request);
    // The greeting fits its text to its box: Text size scales the fit, and the
    // size it paints is on the inner element, not the wrapper.
    const inner = page.locator('[data-module-id="greeting-1"] div[style*="background-color"] div[style*="font-size"]').first();
    const readPx = () => inner.evaluate((el) => parseFloat((el as HTMLElement).style.fontSize));
    const before = await readPx();
    expect(before).toBeGreaterThan(0);

    await autosaved(page, async () => {
      await page.getByRole('slider', { name: 'Text size' }).fill('200');
    });

    expect((await moduleInstance(request)).style.textScale).toBe(200);
    await expect.poll(readPx).toBeCloseTo(before * 2, 0);
  });

  test('background color picker persists and recolors the preview', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    // ColorPicker's text input commits on blur (see the colorText helper above).
    await autosaved(page, async () => {
      await colorText(page, 'Background').fill('#123456');
      await colorText(page, 'Background').blur();
    });

    expect((await moduleInstance(request)).style.backgroundColor).toBe('#123456');
    // The browser serializes the inline style color to rgb().
    await expect(styledWrapper(page)).toHaveAttribute('style', /background-color:\s*rgb\(18, 52, 86\)/);
  });

  test('font family picker persists and restyles the preview', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    // FontFamilyPicker is a <select> (label "Font family") of registry font ids;
    // the stored value is the id, and the wrapper renders its resolved CSS stack.
    await autosaved(page, async () => {
      await page.getByLabel('Font family').selectOption('poppins');
    });

    expect((await moduleInstance(request)).style.fontFamily).toBe('poppins');
    await expect(styledWrapper(page)).toHaveAttribute('style', /font-family:[^;]*Poppins/i);
  });

  // Font weight works via a class + CSS variable + !important rule in
  // globals.css (not an inline style like its siblings), because modules
  // hard-code their designed weights. So these assert the class attribute
  // and the COMPUTED weight of module text, not the wrapper's style attribute.

  test('font weight slider persists and forces hard-coded module weights', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    // Default position is 400 (Default); End jumps to max (900).
    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Text thickness' });
      await slider.focus();
      await slider.press('End');
    });

    expect((await moduleInstance(request)).style.fontWeight).toBe(900);
    await expect(styledWrapper(page)).toHaveClass(/module-weight-override/);
    // The greeting text is font-light (300) by design; the override must beat it.
    await expect(page.locator('[data-module-id="greeting-1"] p').first()).toHaveCSS('font-weight', '900');
  });

  test('font weight unset applies no override class and keeps designed weights', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    // Blast-radius guard: if this class ever appears without an explicit
    // weight, every module on the display flattens to one weight.
    await expect(styledWrapper(page)).not.toHaveClass(/module-weight-override/);
    expect((await moduleInstance(request)).style.fontWeight).toBeUndefined();
    await expect(page.locator('[data-module-id="greeting-1"] p').first()).toHaveCSS('font-weight', '300');
  });

  test('font weight reset removes the key and restores designed weights', async ({ page, request }) => {
    await selectStyledGreeting(page, request);

    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Text thickness' });
      await slider.focus();
      await slider.press('End');
    });
    await expect(styledWrapper(page)).toHaveClass(/module-weight-override/);

    await autosaved(page, async () => {
      await page.getByRole('button', { name: 'Reset to default' }).click();
    });

    expect((await moduleInstance(request)).style.fontWeight).toBeUndefined();
    await expect(styledWrapper(page)).not.toHaveClass(/module-weight-override/);
    await expect(page.locator('[data-module-id="greeting-1"] p').first()).toHaveCSS('font-weight', '300');
  });

  test('style font weight owns text module weight; markdown bold survives', async ({ page, request }) => {
    // TextConfig.fontWeight was removed in favor of ModuleStyle.fontWeight:
    // this pins the single-owner behavior on the module most likely to be
    // hand-styled, and pins the strong/b exclusion for user-typed emphasis.
    const mod = buildModuleInstance('text', { content: 'plain **bold** end', markdown: true });
    mod.style = { ...mod.style, fontWeight: 400 };
    await selectModule(page, request, mod);

    const textMod = page.locator('[data-module-id="text-1"]');
    await expect(textMod.locator('span', { hasText: 'plain' }).first()).toHaveCSS('font-weight', '400');
    // strong is excluded from the forced rule, so the UA's `font-weight: bolder`
    // applies RELATIVE to the forced weight: bolder(400) = 700. (At forced 300
    // it would compute 400: emphasis scales with the chosen weight by design.)
    await expect(textMod.locator('strong', { hasText: 'bold' })).toHaveCSS('font-weight', '700');
  });

  // ── Title strip (Module settings › Title) ────────────────────────────────────────────
  // The strip renders inside ModuleWrapper (data-module-title), so these assert
  // the inner wrapper's inline style attribute for sizes (the exact pre-zoom
  // source, per the suite note above) and computed CSS for non-length props.

  test('title input persists and renders a centered strip on the card', async ({ page, request }) => {
    await selectTitledGreeting(page, request);

    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Kitchen');
    });

    const inst = await moduleInstance(request);
    expect(inst.style.title).toBe('Kitchen');

    const strip = page.locator('[data-module-id="greeting-1"] [data-module-title]');
    await expect(strip).toHaveText('Kitchen');
    await expect(strip).toHaveCSS('text-align', 'center');
    // Single line with ellipsis, never a widening or wrapping strip.
    await expect(strip).toHaveCSS('white-space', 'nowrap');
    await expect(strip).toHaveCSS('text-overflow', 'ellipsis');

    // No explicit title size: the strip falls back to the module's font size
    // (DEFAULT_MODULE_STYLE 16 for a greeting with no registry defaultStyle).
    expect(inst.style.fontSize).toBe(16);
    await expect(strip).toHaveAttribute('style', /font-size:\s*16px/);
  });

  test('title size slider overrides the strip size and persists', async ({ page, request }) => {
    await selectTitledGreeting(page, request);
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Kitchen');
    });

    // End jumps the slider to its max (72) deterministically.
    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Title size' });
      await slider.focus();
      await slider.press('End');
    });

    expect((await moduleInstance(request)).style.titleFontSize).toBe(72);
    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]'))
      .toHaveAttribute('style', /font-size:\s*72px/);
  });

  test('a long title stays on one line without changing the module footprint', async ({ page, request }) => {
    await selectTitledGreeting(page, request);
    const before = (await page.locator('[data-module-id="greeting-1"]').boundingBox())!;

    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('The Extremely Long Kitchen Information Title');
    });

    const strip = page.locator('[data-module-id="greeting-1"] [data-module-title]');
    await expect(strip).toHaveText('The Extremely Long Kitchen Information Title');
    await expect(strip).toHaveCSS('white-space', 'nowrap');
    // Reserved geometry is constant: the module box never grows for text.
    const after = (await page.locator('[data-module-id="greeting-1"]').boundingBox())!;
    expect(after.width).toBe(before.width);
    expect(after.height).toBe(before.height);
  });

  test('forced module weight does not reach the title strip', async ({ page, request }) => {
    // Real-CSS companion to the ModuleWrapper unit test: the override rule in
    // globals.css spares [data-module-title] (and the inline 400 beats
    // inheritance from the wrapper element itself), so a module forced to 900
    // keeps a normal-weight title while its body text goes bold.
    const mod = buildModuleInstance('greeting', { name: 'STYLE' });
    mod.style = { ...mod.style, title: 'Kitchen', fontWeight: 900, backdropBlur: 0 };
    await selectModule(page, request, mod);

    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]')).toHaveText('Kitchen');
    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]')).toHaveCSS('font-weight', '400');
    await expect(page.locator('[data-module-id="greeting-1"] p').first()).toHaveCSS('font-weight', '900');
  });

  test('clearing the title removes the strip, the stored key, and the stored size', async ({ page, request }) => {
    await selectTitledGreeting(page, request);
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Kitchen');
    });
    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]')).toHaveText('Kitchen');
    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Title size' });
      await slider.focus();
      await slider.press('End');
    });
    expect((await moduleInstance(request)).style.titleFontSize).toBe(72);

    // Empty input omits the key entirely so configs stay clean, and takes
    // titleFontSize with it, so a title added later starts at the default.
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('');
    });
    const style = (await moduleInstance(request)).style;
    expect(style.title).toBeUndefined();
    expect(style.titleFontSize).toBeUndefined();
    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]')).toHaveCount(0);
  });

  test('titles persist trimmed on every keystroke; whitespace-only never persists', async ({ page, request }) => {
    // The trim happens in onChange (not onBlur), so a tab closed mid-edit can
    // never leave padding or a whitespace-only title behind in the config.
    await selectTitledGreeting(page, request);
    const input = page.getByLabel('Title words', { exact: true });

    await autosaved(page, async () => {
      await input.fill('Kitchen   ');
    });
    // The input keeps the raw draft (so mid-word spaces aren't eaten)...
    await expect(input).toHaveValue('Kitchen   ');
    // ...while the stored value is already trimmed, without any blur.
    expect((await moduleInstance(request)).style.title).toBe('Kitchen');

    await autosaved(page, async () => {
      await input.fill('   ');
    });
    expect((await moduleInstance(request)).style.title).toBeUndefined();
  });

  test('the Title size slider appears only with a title and resets to the fallback', async ({ page, request }) => {
    await selectStyledGreeting(page, request);
    // Picker on "No title": no words field and no size slider, so
    // titleFontSize can never be written before a title exists.
    await expect(page.getByRole('slider', { name: 'Title size' })).toHaveCount(0);
    await expect(page.getByLabel('Title words', { exact: true })).toHaveCount(0);

    await page.getByLabel('Title', { exact: true }).selectOption('custom');
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Kitchen');
    });
    await autosaved(page, async () => {
      const slider = page.getByRole('slider', { name: 'Title size' });
      await slider.focus();
      await slider.press('End');
    });
    expect((await moduleInstance(request)).style.titleFontSize).toBe(72);

    // Reset to default drops the key: the strip returns to the module size.
    await autosaved(page, async () => {
      await page.getByRole('button', { name: 'Reset to default' }).last().click();
    });
    expect((await moduleInstance(request)).style.titleFontSize).toBeUndefined();
    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]'))
      .toHaveAttribute('style', /font-size:\s*16px/);
  });

  test('title controls are hidden for display-control (renders without a card)', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('display-control'));

    // This used to open the Style section and assert that only the title
    // control was missing, on the reasoning that the strip needs
    // ModuleWrapper. The same reasoning covers the rest of the section:
    // display-control never mounts the wrapper AND never reads `style`, so
    // every control in there was inert, not just the title. The section is now
    // hidden outright (see the 'PropertyPanel Style section' describe), which
    // is why there is no longer a Style button to click here.
    await expect(page.getByTestId('module-title-control')).toHaveCount(0);
    await expect(page.getByLabel('Title words', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('slider', { name: 'Text size' })).toHaveCount(0);
  });

  test('only modules with a title of their own offer that option in the picker', async ({ page, request }) => {
    // The picker is what makes two stacked titles unreachable: a module that
    // has its own heading offers it as the default choice, one that doesn't
    // can only be given words or left bare.
    await selectModule(page, request, buildModuleInstance('todo'));
    const todoPicker = page.getByLabel('Title', { exact: true });
    await expect(todoPicker).toHaveValue('own');
    await expect(todoPicker.getByRole('option')).toHaveText([
      "The module's own title",
      'My own words',
      'No title',
    ]);

    await selectStyledGreeting(page, request);
    const greetingPicker = page.getByLabel('Title', { exact: true });
    await expect(greetingPicker.getByRole('option')).toHaveText(['My own words', 'No title']);
  });

  test('picking the module\'s own title clears the card title and turns its heading back on', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('todo'));
    const picker = page.getByLabel('Title', { exact: true });

    await autosaved(page, async () => {
      await picker.selectOption('custom');
    });
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Jobs');
    });
    let inst = await moduleInstance(request);
    expect(inst.style.title).toBe('Jobs');
    expect(inst.config.showTitle).toBe(false);

    await autosaved(page, async () => {
      await picker.selectOption('own');
    });
    inst = await moduleInstance(request);
    expect(inst.style.title).toBeUndefined();
    expect(inst.config.showTitle).toBeUndefined();

    await autosaved(page, async () => {
      await picker.selectOption('none');
    });
    inst = await moduleInstance(request);
    expect(inst.style.title).toBeUndefined();
    expect(inst.config.showTitle).toBe(false);
  });

  test('the strip carries its own inset on padding-0 media modules', async ({ page, request }) => {
    // Image forces the card padding to 0 so the picture runs edge to edge;
    // the strip must not sit flush against the rounded corners.
    const mod = buildModuleInstance('image', {
      src: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
      alt: 'e2e',
    });
    await selectModule(page, request, mod);
    await page.getByLabel('Title', { exact: true }).selectOption('custom');
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Photo Frame');
    });

    const strip = page.locator('[data-module-id="image-1"] [data-module-title]');
    await expect(strip).toHaveText('Photo Frame');
    await expect(strip).toHaveAttribute('style', /padding:\s*16px 16px 8px/);

    // A padded card contributes its own gap, so its strip only pads below.
    await selectTitledGreeting(page, request);
    await autosaved(page, async () => {
      await page.getByLabel('Title words', { exact: true }).fill('Padded');
    });
    await expect(page.locator('[data-module-id="greeting-1"] [data-module-title]'))
      .toHaveAttribute('style', /padding:\s*0(px)? 0(px)? 8px/);
  });
});

test('Defaults › Display: changing the transition effect persists to the shared config', async ({ page, request }) => {
  // Complements settings.spec.ts, which only asserts the backlink banner on this
  // page (via a per-display override). Here we edit the default itself. The
  // transition <select> isn't label-associated, so target it by an option only
  // it carries ("Crossfade (overlap)"), mirroring standingsSelectByOption above.
  await putConfig(request, baseConfig()); // settings.transitionEffect defaults to 'fade'
  await page.goto('/editor/settings?section=defaults&page=screen');

  const transitionSelect = page
    .locator('select')
    .filter({ has: page.getByRole('option', { name: 'Crossfade (overlap)', exact: true }) });
  await expect(transitionSelect).toBeVisible();
  await transitionSelect.selectOption('crossfade');

  // The settings page autosaves on a 500ms debounce; poll the persisted config.
  await expect
    .poll(async () => (await getConfig(request)).settings.transitionEffect)
    .toBe('crossfade');
});

// ── Task 15: module-level Schedule + backgroundProvider toggle ──────────────
// These target two PropertyPanel structural sections that live on the
// ModuleInstance itself (mod.schedule / mod.backgroundProvider), not in
// mod.config. The screen-level schedule is covered in modals.spec.ts; this is
// the MODULE-level schedule accordion. The backgroundProvider toggle only
// renders for state-producing module types: no built-in declares
// providesState, so it is driven on the fixture plugin.

test.describe('PropertyPanel Schedule (module level)', () => {
  // Schedule lives at mod.schedule, so read the raw first-screen instance.
  async function moduleSchedule(request: APIRequestContext) {
    const config = await getConfig(request);
    return config.screens[0].modules[0].schedule as
      | { daysOfWeek?: number[]; startTime?: string; endTime?: string; invert?: boolean }
      | undefined;
  }

  test('enabling the schedule, toggling a day, and setting a time window persists to mod.schedule', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('text', { content: 'SCHEDULED' }));

    // The module Schedule lives in its own collapsed accordion.
    await page.getByRole('button', { name: 'Schedule', exact: true }).click();

    // Enabling seeds every day, all day: a no-op the user then narrows,
    // rather than a silent Mon-Fri that hides weekend content.
    await autosaved(page, async () => {
      await page.getByRole('switch', { name: 'Only show at certain times' }).click();
    });
    await expect.poll(async () => (await moduleSchedule(request))?.daysOfWeek).toEqual([0, 1, 2, 3, 4, 5, 6]);

    // Each day's chip now lives in the gutter of its row in the week strip,
    // and is a switch named for the day in full. Clicking an active one
    // removes it; the editor keeps the list sorted.
    await autosaved(page, async () => {
      await page.getByRole('switch', { name: 'Sunday', exact: true }).click();
    });
    await expect.poll(async () => (await moduleSchedule(request))?.daysOfWeek).toEqual([1, 2, 3, 4, 5, 6]);

    // The From/Until <input type="time"> fields commit on change (not blur).
    await autosaved(page, async () => {
      await page.getByLabel('From', { exact: true }).fill('06:30');
    });
    await autosaved(page, async () => {
      await page.getByLabel('Until', { exact: true }).fill('09:15');
    });

    expect(await moduleSchedule(request)).toMatchObject({
      daysOfWeek: [1, 2, 3, 4, 5, 6],
      startTime: '06:30',
      endTime: '09:15',
    });
  });
});

test.describe('PropertyPanel background provider', () => {
  // "Run hidden in the background" only renders for state-producing module
  // types (isStateProducerType). The fixture plugin's manifest advertises a
  // state key, so its registered definition makes the toggle appear; built-ins
  // declare none. This complements shared-state.spec.ts, which seeds the flag
  // via config: here we exercise the editor UI path that sets it.
  function fixturePluginModule(): ModuleInstance {
    return {
      id: 'e2e-plugin-1',
      type: FIXTURE_PLUGIN_TYPE,
      position: { x: 0, y: 0 },
      size: { w: 320, h: 200 },
      zIndex: 1,
      style: { ...DEFAULT_MODULE_STYLE },
      config: { label: 'E2E PLUGIN' },
    } as ModuleInstance;
  }

  test('toggling Run hidden in the background persists backgroundProvider on the instance', async ({ page, request, sandboxDir }) => {
    seedFixturePlugin(sandboxDir);
    await putConfig(request, baseConfig({
      screens: [makeScreen('screen-1', 'Screen 1', [fixturePluginModule()])],
    }));
    await page.goto('/editor');
    await expect(page.getByTestId('editor-canvas')).toBeVisible();
    // The toggle reads the registered plugin definition, which only exists once
    // the bundle loads; its on-canvas marker proves registration completed.
    await expect(page.locator('[data-plugin-marker="e2e"]')).toBeVisible();

    await page.locator('[data-module-id="e2e-plugin-1"]').click();
    await page.getByRole('button', { name: 'Visibility' }).click();

    const toggle = page.getByLabel('Run hidden in the background');
    await expect(toggle).toBeVisible();
    expect(await toggle.isChecked()).toBe(false);

    await autosaved(page, async () => {
      await toggle.check();
    });

    const config = await getConfig(request);
    expect(config.screens[0].modules[0].backgroundProvider).toBe(true);
  });
});

/**
 * The Style section is offered only where style can actually reach the module.
 *
 * Style arrives one of two ways: ModuleWrapper's card, or the module applying
 * `style` itself. A `fillsCanvas` module has neither. Neither does a `cardless`
 * one: display-control does not even accept the prop, so all ten controls in
 * the section were inert for it, and a user who set a background colour there
 * got nothing and no explanation.
 *
 * The plugin case is the guard, and it is the reason this is a test rather than
 * a one-line gate: plugins also render bare, but they re-implement the card
 * from `style` themselves (every shipped plugin carries a ModuleStyle-to-CSS
 * function), so hiding the section for them would take away controls that work.
 */
test.describe('PropertyPanel Style section', () => {
  const styleSection = (page: Page) => page.getByRole('button', { name: 'Style', exact: true });

  test('a card module offers it', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('text'));
    await expect(styleSection(page)).toBeVisible();
  });

  test('a cardless module does not: display-control ignores style entirely', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('display-control'));
    // Panel is open on the right module, so an absent Style section is the
    // gate working rather than a mis-selected module.
    await expect(page.getByRole('button', { name: 'Module settings' })).toBeVisible();
    await expect(styleSection(page)).toHaveCount(0);
  });

  test('a fillsCanvas module does not', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('fullscreen-weather'));
    await expect(styleSection(page)).toHaveCount(0);
  });

  // One Text size control, in percent of the module's normal size, on every
  // module. A module that still carries only the old pixel value reads it as
  // a percent of its base, so the slider says what the wall shows, and the
  // first edit writes the percent and resets the pixel field to the base.
  test('Text size reads an old pixel value as a percent and converts it on the first edit', async ({ page, request }) => {
    const mod = buildModuleInstance('text', { content: 'SIZED' });
    mod.style = { ...mod.style, fontSize: 32 };
    await selectModule(page, request, mod);
    await styleSection(page).click();
    const slider = page.getByRole('slider', { name: 'Text size' });
    await expect(slider).toHaveValue('200');
    await expect(page.getByRole('slider', { name: 'Font Size' })).toHaveCount(0);
    // Untouched, the file still holds only the pixel value.
    expect((await getConfig(request)).screens[0].modules[0].style.textScale).toBeUndefined();

    await autosaved(page, async () => {
      await slider.fill('150');
    });
    const style = (await getConfig(request)).screens[0].modules[0].style;
    expect(style.textScale).toBe(150);
    expect(style.fontSize).toBe(16);
    // And the preview renders base times percent: 16 * 1.5.
    await expect(page.locator('[data-module-id="text-1"] div[style*="background-color"]').first()).toHaveAttribute('style', /font-size:\s*24px/);
  });

  test('a module that fits its text is 100% at the fit and can go below it', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('clock'));
    await styleSection(page).click();
    const slider = page.getByRole('slider', { name: 'Text size' });
    await expect(slider).toHaveValue('100');
    const inner = page.locator('[data-module-id="clock-1"] [data-fitted-px]');
    const fitted = parseFloat((await inner.getAttribute('data-fitted-px')) ?? '0');
    expect(fitted).toBeGreaterThan(16);
    await autosaved(page, async () => {
      await slider.fill('50');
    });
    const style = (await getConfig(request)).screens[0].modules[0].style;
    expect(style.textScale).toBe(50);
    expect(style.fontSize).toBe(16);
    // The clock hands its size to its view, so read the largest type actually
    // painted inside the card rather than any one element's inline style.
    const largest = () => page.locator('[data-module-id="clock-1"]').evaluate((root) => {
      let max = 0;
      for (const el of Array.from(root.querySelectorAll('*'))) {
        const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
        if (!own) continue;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (Number.isFinite(fs) && fs > max) max = fs;
      }
      return max;
    });
    await expect.poll(largest).toBeLessThan(fitted * 3 * 0.55);
    await expect.poll(largest).toBeGreaterThan(fitted * 3 * 0.45);
  });

  test('an old pixel floor above the fit reads as a percent of the fit and keeps its size', async ({ page, request }) => {
    // 60px stored on a greeting from before Text size existed, in a card that
    // fits smaller: the floor was what showed, so that is what 60 converts to.
    const mod = buildModuleInstance('greeting', { name: 'FLOOR' });
    mod.style = { ...mod.style, fontSize: 60 };
    await selectModule(page, request, mod);
    await styleSection(page).click();
    const inner = page.locator('[data-module-id="greeting-1"] [data-fitted-px]');
    const fitted = parseFloat((await inner.getAttribute('data-fitted-px')) ?? '0');
    expect(fitted).toBeGreaterThan(0);
    expect(fitted).toBeLessThan(60);
    // 100% is the greater of the base and the fit (displayTextPercent): the
    // registry box fits below the 16px base, so 60 reads against 16 and the
    // percent renders back to exactly 60px. Reading against the fit alone
    // would render 16 times that percent, larger than the floor ever was.
    const expected = Math.round((60 / Math.max(16, fitted)) * 100);
    await expect(page.getByRole('slider', { name: 'Text size' })).toHaveValue(String(expected));
    await expect(inner).toHaveAttribute('style', /font-size:\s*60px/);
  });

  test('a fitting module with its fit switched off reads Text size against its base, not the fit', async ({ page, request }) => {
    // A multi-month calendar from before `fitToBox` existed (the key is
    // absent) renders its literal 52px. Its 100% is the 26px base, so the
    // slider reads 200%, and the first nudge lands next to 52px rather than
    // shrinking it to 26 * 1.31 against a fit the calendar never uses.
    const mod = buildModuleInstance('multi-month', { fitToBox: undefined });
    mod.style = { ...mod.style, fontSize: 52 };
    await selectModule(page, request, mod);
    await styleSection(page).click();
    const slider = page.getByRole('slider', { name: 'Text size' });
    await expect(slider).toHaveValue('200');
    // What the grid paints (the fit may shrink 52px to the card; it never grows it).
    const grid = page.locator('[data-module-id="multi-month-1"] [data-fitted-px]');
    const painted = () => grid.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const before = await painted();
    expect(before).toBeGreaterThan(0);

    await autosaved(page, async () => {
      await slider.fill('201');
    });
    const style = (await getConfig(request)).screens[0].modules[0].style;
    expect(style.textScale).toBe(201);
    expect(style.fontSize).toBe(26);
    // 26 * 2.01 is the same picture as 52: the nudge did not shrink the calendar.
    await expect.poll(painted).toBeGreaterThanOrEqual(before * 0.98);
  });

  // A module that paints a field from its own settings (registry
  // `ownsStyleFields`) loses that control rather than being offered it inert:
  // the sticky note's paper is its Note colour setting and its ink is fixed
  // dark for that paper.
  test('a module that owns a colour is not offered the Style control for it', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('sticky-note'));
    await styleSection(page).click();
    await expect(page.getByText('Border color', { exact: true })).toBeVisible();
    await expect(page.getByText('Text color', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Background', { exact: true })).toHaveCount(0);

    await selectModule(page, request, buildModuleInstance('text'));
    await styleSection(page).click();
    await expect(page.getByText('Text color', { exact: true })).toBeVisible();
    await expect(page.getByText('Background', { exact: true })).toBeVisible();
  });

  // The notes board owns its card per instance: its layouts take the card's
  // style, its materials (chalkboard, receipt, neon...) bring their own
  // surface and lettering, so the controls come and go with the view.
  test('a notes board in a material look gives up its card controls and gets them back as a layout', async ({ page, request }) => {
    await selectModule(page, request, buildModuleInstance('notes'));
    const picker = viewSelect(page);
    const help = page.getByText('This look brings its own colors and lettering');
    // What a material owns: the card's colours, border, glass and face.
    const owned = [
      page.getByText('Background', { exact: true }),
      page.getByText('Text color', { exact: true }),
      page.getByText('Border color', { exact: true }),
      page.getByRole('slider', { name: 'Border width' }),
      page.getByRole('slider', { name: 'Frosted glass' }),
      page.getByRole('combobox', { name: 'Font family', exact: true }),
    ];
    // The looks come in two groups, the fourteen layouts first.
    await expect(picker.locator('optgroup')).toHaveCount(2);
    await expect(picker.locator('optgroup').nth(0)).toHaveAttribute('label', 'Layouts');
    await expect(picker.locator('optgroup').nth(1)).toHaveAttribute('label', 'Materials');
    await expect(picker.locator('optgroup[label="Layouts"] option')).toHaveCount(14);
    await expect(picker.locator('optgroup[label="Materials"] option')).toHaveCount(8);
    await expect(picker.locator('optgroup[label="Materials"] option', { hasText: 'Chalkboard' })).toHaveAttribute('value', 'chalkboard');
    await expect(help).toHaveCount(0);
    await styleSection(page).click();
    for (const control of owned) await expect(control).toBeVisible();

    await autosaved(page, async () => {
      await picker.selectOption('chalkboard');
    });
    expect((await moduleConfig(request, 'notes')).view).toBe('chalkboard');
    await expect(help).toBeVisible();
    for (const control of owned) await expect(control).toHaveCount(0);
    // What it does not own stays: the text size still reaches the lettering.
    await expect(page.getByRole('slider', { name: 'Text size' })).toBeVisible();

    await autosaved(page, async () => {
      await picker.selectOption('board');
    });
    expect((await moduleConfig(request, 'notes')).view).toBe('board');
    await expect(help).toHaveCount(0);
    for (const control of owned) await expect(control).toBeVisible();
  });

  test('a plugin keeps it: plugins paint their own card from style', async ({ page, request, sandboxDir }) => {
    seedFixturePlugin(sandboxDir);
    await putConfig(request, baseConfig({
      screens: [makeScreen('screen-1', 'Screen 1', [{
        id: 'e2e-plugin-style', type: FIXTURE_PLUGIN_TYPE,
        position: { x: 0, y: 0 }, size: { w: 320, h: 200 }, zIndex: 1,
        style: { ...DEFAULT_MODULE_STYLE }, config: { label: 'E2E PLUGIN' },
      } as ModuleInstance])],
      settings: matrixSettings(),
    }));
    await page.goto('/editor');
    await expect(page.getByTestId('editor-canvas')).toBeVisible();
    await expect(page.locator('[data-plugin-marker="e2e"]')).toBeVisible();
    await page.locator('[data-module-id="e2e-plugin-style"]').click();
    await expect(styleSection(page)).toBeVisible();
  });
});

test('rain-map: the "only when rain is likely" shortcut adds the condition and opens Conditions', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('rain-map'));

  const card = page.getByTestId('rain-likely-shortcut');
  await expect(card).toBeVisible();
  await autosaved(page, async () => {
    await card.getByRole('button', { name: 'Only show when rain is likely' }).click();
  });

  // The condition is ordinary module visibility, saved like any other edit.
  const config = await getConfig(request);
  const rainMap = config.screens[0].modules.find((m) => m.type === 'rain-map')!;
  expect(rainMap.visibility).toEqual({
    conditions: [{ kind: 'numeric', sourceKey: 'weather.precip_chance_today', above: 30, aboveInclusive: true }],
  });

  // The Conditions section opened on it, and the card now says it is in place.
  const conditions = page.locator('[data-panel-section="conditions"]');
  await expect(conditions.getByRole('combobox', { name: 'What to check' })).toHaveValue('weather.precip_chance_today');
  await expect(conditions.getByRole('spinbutton', { name: 'Above' })).toHaveValue('30');
  await expect(card).toContainText('This map only shows when rain is likely today.');

  // A second visit is a shortcut to the section, not a second condition.
  await card.getByRole('button', { name: 'Change this in Conditions' }).click();
  await expect(conditions.getByRole('combobox', { name: 'What to check' })).toHaveCount(1);
});

test('countdown: the days box can be emptied and retyped', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('countdown', {
    events: [{ id: 'e1', name: 'E2E TRIP', date: '2099-06-01', backgroundImage: '/starter-day-art/birthday.svg', backgroundFullscreenFromDays: 14 }],
  }));

  const box = page.getByLabel('Days before');
  await expect(box).toHaveValue('14');
  await box.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(box).toHaveValue('');
  await page.keyboard.type('7');
  await expect(box).toHaveValue('7');
  // The number is stored once the box is left, so the 1 on the way is never the window.
  await autosaved(page, async () => { await page.keyboard.press('Tab'); });
  await expect(box).toHaveValue('7');
  const saved = ((await moduleConfig(request, 'countdown')).events as Array<Record<string, unknown>>)[0];
  expect(saved.backgroundFullscreenFromDays).toBe(7);
});

test('countdown: Repeat yearly on and off leaves a picture where someone put it', async ({ page, request }) => {
  await selectModule(page, request, buildModuleInstance('countdown', {
    events: [{ id: 'e1', name: 'E2E TRIP', date: '2099-06-01', backgroundImage: '/starter-day-art/birthday.svg', backgroundFullscreen: false }],
  }));

  const fill = page.getByRole('switch', { name: 'Fill the whole screen' });
  const yearly = page.getByRole('switch', { name: 'Repeat yearly' });
  await expect(fill).toHaveAttribute('aria-checked', 'false');
  await autosaved(page, async () => { await yearly.click(); });
  await autosaved(page, async () => { await yearly.click(); });
  await expect(fill).toHaveAttribute('aria-checked', 'false');
  const saved = ((await moduleConfig(request, 'countdown')).events as Array<Record<string, unknown>>)[0];
  expect(saved.backgroundFullscreen).toBe(false);
  expect(saved.recurring).toBeUndefined();
});

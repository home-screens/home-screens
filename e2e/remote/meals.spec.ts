import { test, expect } from '../fixtures';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { putConfig, seedMeals, seedTodos } from '../helpers/api';
import { localDate } from '../helpers/dates';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';

// The Meals tab only appears when a meal-planner module exists in the config.
test.beforeEach(async ({ request }) => {
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [buildModuleInstance('meal-planner')])],
  }));
  await seedMeals(request); // one saved meal: "Spaghetti Night"
});

test('the Meals tab library lists a seeded meal', async ({ page }) => {
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await page.getByRole('tab', { name: 'Library' }).click();

  await expect(page.getByText('Spaghetti Night')).toBeVisible();
});

test('favoriting a meal round-trips to meals.json', async ({ page, request }) => {
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await page.getByRole('tab', { name: 'Library' }).click();
  await expect(page.getByText('Spaghetti Night')).toBeVisible();

  // exact: the outer meal-card button's accessible name also contains this text.
  await page.getByRole('button', { name: 'Add to favorites', exact: true }).click();

  await expect
    .poll(async () => {
      const res = await request.get('/api/meals/data');
      const meal = (await res.json()).savedMeals.find((m: { id: string }) => m.id === 'meal-1');
      return meal?.isFavorite;
    })
    .toBe(true);
});

// ── MealsSettingsSheet (the Meals tab's own settings sub-sheet) ──

/** Open the Meals tab and its settings sheet, waiting for the sheet header. */
async function openMealsSettings(page: import('@playwright/test').Page) {
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await page.getByRole('button', { name: 'Open meal settings' }).click();
  await expect(page.getByRole('heading', { name: 'Meal settings' })).toBeVisible();
}

test('switching the meal time format persists to meals.json and drives the UI on reload', async ({ page, request }) => {
  await openMealsSettings(page);

  // Seed defaults are 12-hour; switch to 24-hour. The button's accessible name
  // is "24-hour 18:30" (label + sample), so match on the label substring.
  await page.getByRole('button', { name: '24-hour' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // A successful settings-only PUT round-trips to disk...
  await expect
    .poll(async () => {
      const res = await request.get('/api/meals/data');
      return (await res.json()).settings.timeFormat;
    })
    .toBe('24h');

  // ...and closes the sheet.
  await expect(page.getByRole('heading', { name: 'Meal settings' })).toBeHidden();

  // Reload so settings come fresh from disk, then reopen: the 24-hour option is
  // now the selected one, proving the persisted value drives the UI.
  await page.reload();
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await page.getByRole('button', { name: 'Open meal settings' }).click();
  await expect(page.getByRole('button', { name: '24-hour' })).toHaveAttribute('aria-pressed', 'true');
});

test('time format follows the global setting until overridden', async ({ page, request }) => {
  // Household global = 24h. Clear any override a prior test stored in this
  // worker's meals.json (a settings-only PUT normalizes to defaults, dropping
  // the timeFormat key), then assert the follow-global contract end to end.
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [buildModuleInstance('meal-planner')])],
    settings: { timeFormat: '24h' },
  }));
  const reset = await request.put('/api/meals/data', { data: { settings: {} } });
  expect(reset.ok()).toBe(true);

  // Absent meal override: the API reports the global and no stored override.
  const data = await (await request.get('/api/meals/data')).json();
  expect(data.globalTimeFormat).toBe('24h');
  expect(data.settings.timeFormat).toBeUndefined();

  // The "same as the clock" option is the selected one.
  await openMealsSettings(page);
  await expect(page.getByRole('button', { name: /Same as the clock/ })).toHaveAttribute('aria-pressed', 'true');

  // Picking 12-hour stores an explicit override that wins over the global.
  await page.getByRole('button', { name: '12-hour' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () =>
    (await (await request.get('/api/meals/data')).json()).settings.timeFormat,
  ).toBe('12h');
});

test('toggling a meal slot on persists to meals.json', async ({ page, request }) => {
  await openMealsSettings(page);

  // Seed defaults enable breakfast/lunch/dinner; snack starts off.
  const snackToggle = page.getByRole('button', { name: 'Snack, disabled' });
  await expect(snackToggle).toBeVisible();
  await snackToggle.click();
  // The toggle flips to the enabled label immediately (optimistic draft state).
  await expect(page.getByRole('button', { name: 'Snack, enabled' })).toBeVisible();

  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(async () => {
      const res = await request.get('/api/meals/data');
      return (await res.json()).settings.enabledSlots as string[];
    })
    .toContain('snack');
});

// ── The meal form (the Library's add and edit) ──

test("the meal form marks an emoji from outside its grid, shows each row's aisle as the list files it, and puts the cursor in a new row", async ({ page, request }) => {
  await seedMeals(request, {
    savedMeals: [{
      id: 'meal-pie',
      name: 'Pot Pie',
      // Picked in the editor's emoji search: not one of the phone's grid.
      emoji: '🥟',
      ingredients: [{ name: 'Eggs', amount: '2' }, { name: 'Chicken', amount: '1 lb', category: 'other' }, { name: 'Candles' }],
    }],
    plan: [],
  });
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  await page.getByTestId('library-card').filter({ hasText: 'Pot Pie' }).getByText('Pot Pie').click();
  await expect(page.getByText('Edit meal')).toBeVisible();

  // The chooser row names the emoji; opened, its grid leads with it, marked,
  // and nothing else in the grid is.
  const chooser = page.getByRole('button', { name: 'Icon: 🥟', exact: true });
  await chooser.click();
  const picker = chooser.locator('..');
  await expect(picker.getByRole('button', { name: '🥟', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(1);
  await chooser.click();

  // The aisle each row lands in on the grocery list, not "Other" for every row.
  const aisles = page.locator('select').filter({ has: page.getByRole('option', { name: 'Produce', exact: true }) });
  await expect(aisles).toHaveCount(3);
  await expect(aisles.nth(0)).toHaveValue('dairy');
  await expect(aisles.nth(1)).toHaveValue('meat');
  await expect(aisles.nth(2)).toHaveValue('other');

  await page.getByRole('button', { name: 'Add ingredient' }).click();
  await expect(page.getByPlaceholder('Name', { exact: true }).nth(3)).toBeFocused();
  await page.keyboard.type('Limes');
  await expect(aisles.nth(3)).toHaveValue('produce');
});

// ── The grocery list, finished from the phone ──

async function openGrocery(page: import('@playwright/test').Page) {
  await page.goto('/remote');
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await page.getByRole('tab', { name: 'Grocery', exact: true }).click();
}

test('a meal that adds nothing to the grocery list is fixed from the list: ingredients for a saved meal, and a typed meal saved', async ({ page, request }) => {
  await seedMeals(request, {
    savedMeals: [{ id: 'meal-1', name: 'Spaghetti Night', emoji: '🍝' }],
    plan: [
      { slot: 'dinner', mealId: 'meal-1', date: localDate(0) },
      { slot: 'lunch', customText: 'Fish sticks', date: localDate(0) },
    ],
  });
  await openGrocery(page);
  const needs = page.locator('[data-grocery-needs]');
  const need = (name: string) => needs.locator('[data-grocery-need]').filter({ hasText: name });
  // Nothing on the list at all yet, so the card says that in place of a count.
  await expect(needs).toContainText('Your planned meals add nothing yet');
  const mealsNow = async () => (await (await request.get('/api/meals/data')).json()) as {
    savedMeals: { id: string; name: string; ingredients?: { name: string }[] }[];
    plan: { slot: string; mealId?: string; customText?: string }[];
  };

  // The saved meal's form opens with the cursor in a new ingredient row.
  await need('Spaghetti Night').click();
  await expect(page.getByPlaceholder('Name', { exact: true }).last()).toBeFocused();
  await page.keyboard.type('Noodles');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Noodles', { exact: true })).toBeVisible();
  await expect(needs).toContainText('1 meal adds nothing to the list yet');
  expect((await mealsNow()).savedMeals[0].ingredients?.map((i) => i.name)).toEqual(['Noodles']);

  // The typed meal becomes a saved one and takes its own place on the plan.
  await need('Fish sticks').click();
  await expect(page.getByTestId('meal-form-note')).toContainText('Fish sticks');
  await expect(page.getByPlaceholder('Name', { exact: true }).last()).toBeFocused();
  await page.keyboard.type('Frozen fish sticks');
  await page.getByRole('button', { name: 'Add meal', exact: true }).click();
  await expect(needs).toHaveCount(0);
  await expect(page.getByText('Frozen fish sticks', { exact: true })).toBeVisible();
  const after = await mealsNow();
  const saved = after.savedMeals.find((m) => m.name === 'Fish sticks')!;
  const lunch = after.plan.find((p) => p.slot === 'lunch')!;
  expect(lunch.mealId).toBe(saved.id);
  expect(lunch.customText).toBeUndefined();
});

test('a grocery list with nothing planned offers the plan', async ({ page, request }) => {
  await seedMeals(request, { savedMeals: [{ id: 'meal-1', name: 'Spaghetti Night', emoji: '🍝' }], plan: [] });
  await openGrocery(page);
  await expect(page.getByText('Nothing to buy yet')).toBeVisible();
  await page.getByRole('button', { name: 'Plan this week' }).click();
  await expect(page.getByRole('tab', { name: 'Plan', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('the grocery list picks a list for other things to buy and adds to it', async ({ page, request, sandboxDir }) => {
  seedTodos(sandboxDir, { lists: [{ id: 'list-shopping', name: 'Shopping', color: '#22c55e', items: [{ id: 'milk', text: 'Milk' }] }] });
  await seedMeals(request, {
    savedMeals: [{ id: 'meal-1', name: 'Spaghetti Night', emoji: '🍝', ingredients: [{ name: 'Noodles', amount: '1 lb' }] }],
    plan: [{ slot: 'dinner', mealId: 'meal-1', date: localDate(0) }],
  });
  await openGrocery(page);

  await page.locator('[data-grocery-pick-list]').click();
  const sheet = page.getByRole('dialog', { name: 'Meal settings' });
  await expect(sheet.getByText('Other things to buy')).toBeInViewport();
  await sheet.getByRole('radio', { name: /Shopping/ }).click();
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(async () => (await (await request.get('/api/meals/data')).json()).settings.groceryExtrasListId)
    .toBe('list-shopping');

  const extras = page.locator('[data-grocery-extras]');
  await expect(extras).toContainText('Milk');
  await expect(page.locator('[data-grocery-pick-list]')).toHaveCount(0);
  await extras.getByPlaceholder('Add to Shopping').fill('Bananas');
  await page.keyboard.press('Enter');
  await expect(extras).toContainText('Bananas');
  const onShopping = () => (JSON.parse(readFileSync(path.join(sandboxDir, 'data', 'todos.json'), 'utf8')) as {
    lists: { id: string; items: { text: string }[] }[];
  }).lists.find((l) => l.id === 'list-shopping')!.items.map((i) => i.text);
  await expect.poll(onShopping).toContain('Bananas');

});

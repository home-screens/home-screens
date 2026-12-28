import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import {
  connectFakeMealie,
  defaultFakeEntries,
  disconnectFakeMealie,
  FAKE_COSTCO_ID,
  FAKE_GROCERIES_ID,
  FAKE_MEALIE_TOKEN,
  FAKE_WEEK_NOTE,
  fakeEntriesWithWeekMeals,
  startFakeMealie,
  type FakeMealie,
} from '../helpers/fake-mealie';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { selectModule } from '../helpers/editor';
import { clearTypedMeals } from '../helpers/meals';

/**
 * Connecting Mealie on Settings > API keys: the card saves the address and the
 * token, and its Test says which household the plan will come from, or what
 * is wrong in a plain sentence. Mealie is the in-process fake in
 * helpers/fake-mealie.ts.
 */

const API_KEYS = '/editor/settings?section=defaults&page=integrations';
let mealie: FakeMealie | null = null;

test.afterEach(async ({ request }) => {
  await disconnectFakeMealie(request);
  await mealie?.close();
  mealie = null;
});

async function fillCard(page: Page, url: string, token: string) {
  await page.goto(API_KEYS);
  const card = page.locator('[data-field-id="integrations.mealie"]');
  await card.locator('button[aria-expanded]').first().click();
  for (const [placeholder, value] of [['e.g. http://192.168.1.50:9925', url], ['Paste your Mealie API token', token]]) {
    const field = card.getByPlaceholder(placeholder);
    await field.fill(value);
    const saved = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/secrets' && r.request().method() === 'PUT');
    await field.locator('xpath=following-sibling::button').click();
    expect((await saved).ok()).toBe(true);
  }
  await card.getByRole('button', { name: 'Test' }).click();
  return card;
}

test('the Mealie card connects and names the household', async ({ page }) => {
  mealie = await startFakeMealie();
  const card = await fillCard(page, mealie.url, FAKE_MEALIE_TOKEN);
  await expect(card.getByTestId('mealie-test-result')).toContainText('Connected to the Family household, Mealie 3.29.0');
});

test('a token Mealie refuses is said plainly', async ({ page }) => {
  mealie = await startFakeMealie();
  const card = await fillCard(page, mealie.url, 'not-the-token');
  await expect(card.getByTestId('mealie-test-result')).not.toContainText('Connected');
  await expect(card.getByTestId('mealie-test-result')).toContainText(/token/i);
  // The pill says so too, and still does when the page is opened again.
  await page.reload();
  await expect(page.locator('[data-field-id="integrations.mealie"] button[aria-expanded]').first()).toContainText('Token not accepted');
});

test('a passing Test shows the saved address and asks to plan in Mealie, which moves the plan there', async ({ page, request }) => {
  mealie = await startFakeMealie();
  const card = await fillCard(page, mealie.url, FAKE_MEALIE_TOKEN);
  await expect(card.getByPlaceholder('e.g. http://192.168.1.50:9925')).toHaveValue(mealie.url);
  const question = card.getByTestId('mealie-plan-question');
  await expect(question).toContainText('Use Mealie for your meal plan?');
  await question.getByRole('button', { name: 'Use Mealie' }).click();
  await expect(question).toContainText('Your meal plan now comes from Mealie.');
  const meals = await (await request.get('/api/meals/data')).json();
  expect(meals.settings.planSource).toBe('mealie');

  await question.getByRole('link', { name: /Meals settings/ }).click();
  await expect(page).toHaveURL(/page=meals/);
  const choice = page.locator('[data-field-id="meals.planSource"]');
  await expect(choice.getByRole('button', { name: /^Mealie/ })).toHaveAttribute('aria-pressed', 'true');
});

test('an address for phones, folded away until asked for, is where links to Mealie go', async ({ page, request }) => {
  mealie = await startFakeMealie(fakeEntriesWithWeekMeals());
  await connectFakeMealie(request, mealie);
  await page.goto(API_KEYS);
  const card = page.locator('[data-field-id="integrations.mealie"]');
  await card.locator('button[aria-expanded]').first().click();
  const box = card.getByPlaceholder('e.g. https://recipes.example.com');
  await expect(box).toHaveCount(0);
  await card.getByTestId('mealie-link-toggle').click();
  await box.fill('https://recipes.home.example/');
  await box.locator('xpath=..').getByRole('button', { name: 'Save' }).click();
  // Shown back the way the hub will use it.
  await expect(box).toHaveValue('https://recipes.home.example');

  // Still open, with the address, when the page is opened again.
  await page.reload();
  await expect(async () => {
    if (!(await box.isVisible())) await card.locator('button[aria-expanded]').first().click();
    await expect(box).toHaveValue('https://recipes.home.example', { timeout: 2_000 });
  }).toPass();

  const plan = await (await request.get('/api/meals/data')).json();
  expect(plan.mealie.meals.length).toBeGreaterThan(0);
  for (const meal of plan.mealie.meals) expect(meal.recipeUrl).toMatch(/^https:\/\/recipes\.home\.example\/g\//);
  const shopping = await (await request.get('/api/mealie/shopping')).json();
  expect(shopping.baseUrl).toBe('https://recipes.home.example');
});

test('Suggest in the planner window fills only the empty dinners in Mealie, and Undo takes them back', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  await page.getByRole('button', { name: 'Edit meal plan' }).click();
  // The window's own week, not the canvas behind it, which shows the plan first.
  await expect(page.locator('[data-meal-cell]').getByText('Harvest Chili')).toBeVisible();

  const before = mealie.entries.map((e) => e.id);
  const plannedDinners = new Set(defaultFakeEntries().filter((e) => e.entryType === 'dinner').map((e) => e.date));
  await page.getByRole('button', { name: 'Suggest', exact: true }).click();
  await expect(page.getByText(/Planned (a dinner|dinners) for /)).toBeVisible();

  const added = mealie.entries.filter((e) => !before.includes(e.id));
  expect(added.length).toBeGreaterThan(0);
  expect(added.every((e) => e.entryType === 'dinner' && !plannedDinners.has(e.date))).toBe(true);

  // The toast's Undo, not the editor toolbar's (an icon with the same name).
  await page.getByRole('button', { name: 'Undo', exact: true }).filter({ hasText: 'Undo' }).click();
  await expect.poll(() => mealie!.entries.map((e) => e.id).sort()).toEqual([...before].sort());
});

test('the planner window lists the meals Mealie holds for the week with no day chosen', async ({ page, request }) => {
  mealie = await startFakeMealie(fakeEntriesWithWeekMeals());
  await connectFakeMealie(request, mealie);
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  await page.getByRole('button', { name: 'Edit meal plan' }).click();
  await expect(page.locator('[data-meal-cell]').getByText('Harvest Chili')).toBeVisible();

  const band = page.getByTestId('planner-week-meals');
  await expect(band).toContainText('Any day this week');
  await expect(band).toContainText('Pick the day in Mealie.');
  const meals = band.getByTestId('planner-week-meal');
  await expect(meals).toHaveCount(2);
  await expect(meals.nth(0)).toContainText(FAKE_WEEK_NOTE);
  await expect(meals.nth(1).getByRole('link')).toHaveAttribute('href', /\/r\/mac-and-cheese$/);
  // Never one of the week's own cells, so no save from here can reach it.
  await expect(page.locator('[data-meal-cell]').getByText(FAKE_WEEK_NOTE)).toHaveCount(0);
});

test("the planner window's picker narrows to a Mealie cookbook", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  await page.getByRole('button', { name: 'Edit meal plan' }).click();
  await expect(page.locator('[data-meal-cell]').getByText('Harvest Chili')).toBeVisible();

  await page.getByRole('button', { name: /^Plan Lunch for / }).first().click();
  const picker = page.getByRole('dialog', { name: 'Choose a meal' });
  await expect(picker.getByRole('textbox', { name: 'Search recipes in Mealie' })).toBeVisible();
  await picker.getByRole('button', { name: 'Weeknight dinners' }).click();
  await expect(picker.getByText('2 recipes in Weeknight dinners')).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Weeknight dinners' })).toHaveAttribute('aria-pressed', 'true');
  await expect(picker.getByRole('button', { name: /Favorites/ })).toHaveAttribute('aria-pressed', 'false');
});

test('removing the token asks first while the meal plan lives in Mealie', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto(API_KEYS);
  const card = page.locator('[data-field-id="integrations.mealie"]');
  await card.locator('button[aria-expanded]').first().click();
  const tokenRow = card.getByPlaceholder('Paste your Mealie API token').locator('xpath=../..');
  const status = async () => (await (await request.get('/api/secrets')).json()) as Record<string, boolean>;

  await tokenRow.getByRole('button', { name: 'Remove' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Stop showing the meal plan?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await status()).mealie_api_key).toBe(true);

  await tokenRow.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').filter({ hasText: 'Stop showing the meal plan?' }).getByRole('button', { name: 'Remove' }).click();
  await expect.poll(async () => (await status()).mealie_api_key).toBeFalsy();
});

test("the planner window's Grocery tab ticks and adds to the Mealie list, and its list menu picks for everyone", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  await page.getByRole('button', { name: 'Edit meal plan' }).click();
  await page.getByRole('button', { name: 'Grocery', exact: true }).click();

  const grocery = page.getByTestId('mealie-grocery');
  const item = (text: string) => grocery.getByTestId('mealie-grocery-item').filter({ hasText: text });
  await expect(item('1 cup milk')).toBeVisible();
  await expect(grocery.getByText('Dairy', { exact: true })).toBeVisible();

  await item('1 cup milk').click();
  const milk = () => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!.items.find((i) => i.food === 'milk')!;
  await expect.poll(() => milk().checked).toBe(true);
  expect(milk()).toMatchObject({ unit: 'cup', label: { name: 'Dairy' } });

  await grocery.getByRole('textbox', { name: 'Add to Groceries' }).fill('Birthday candles');
  await grocery.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(item('Birthday candles')).toBeVisible();
  expect(mealie.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!.items.some((i) => i.note === 'Birthday candles')).toBe(true);

  await expect(grocery.getByText('Birthday candles is on Groceries')).toBeVisible();

  await grocery.getByTestId('mealie-grocery-lists').selectOption(FAKE_COSTCO_ID);
  await expect(item('Toilet paper')).toBeVisible();
  await expect(grocery.getByTestId('mealie-grocery-notice')).toContainText('Everyone sees Costco run now.');
  // The phone opens on the same list.
  expect((await (await request.get('/api/mealie/shopping')).json()).list.id).toBe(FAKE_COSTCO_ID);
});

test("the planner window's Detail tab hearts a Mealie recipe in Mealie", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  await page.getByRole('button', { name: 'Edit meal plan' }).click();
  await expect(page.locator('[data-meal-cell]').getByText('Harvest Chili')).toBeVisible();

  // The Library opens on Favorites; a search finds the rest.
  await page.getByRole('textbox', { name: 'Search recipes in Mealie' }).first().fill('cornbread');
  await page.getByRole('button', { name: /Skillet Cornbread/ }).first().click();
  const favorite = page.getByTestId('mealie-detail-favorite');
  await expect(favorite).toHaveAttribute('aria-pressed', 'false');
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => mealie!.recipes.find((r) => r.slug === 'skillet-cornbread')?.favorite).toBe(true);
});

test("the planner window's picker offers meals without a recipe, saved to Mealie as a note", async ({ page, request, sandboxDir }) => {
  mealie = await startFakeMealie([]);
  await connectFakeMealie(request, mealie);
  clearTypedMeals(sandboxDir);
  await selectModule(page, request, buildModuleInstance('meal-planner'));
  await page.getByRole('button', { name: 'Edit meal plan' }).click();
  await page.getByRole('button', { name: /^Plan Lunch for / }).first().click();
  const row = page.getByRole('dialog', { name: 'Choose a meal' }).getByTestId('typed-meal-chips');
  await expect(row.getByRole('button')).toHaveText(['Leftovers', 'Eating out', 'Takeout']);
  await row.getByRole('button', { name: 'Eating out' }).click();
  await expect.poll(() => mealie!.entries.map((e) => e.title)).toEqual(['Eating out']);
});

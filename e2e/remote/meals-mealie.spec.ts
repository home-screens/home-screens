import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { putConfig, seedMeals } from '../helpers/api';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { localDate } from '../helpers/dates';
import { SETTLE_MS } from '../helpers/timing';
import { DOUBLE_TAP_MS } from '@/lib/sheet-tap-guard';
import { openTab } from '../helpers/remote';
import {
  connectFakeMealie,
  defaultFakeEntries,
  disconnectFakeMealie,
  FAKE_COSTCO_ID,
  FAKE_GROCERIES_ID,
  FAKE_RECIPES,
  FAKE_WEEK_NOTE,
  fakeEntriesWithWeekMeals,
  startFakeMealie,
  type FakeMealie,
} from '../helpers/fake-mealie';

/**
 * Planning on the phone with sides, desserts and drinks: against the plan in
 * Mealie (every change lands in Mealie, the in-process fake in
 * helpers/fake-mealie.ts), and against the family's own plan.
 */

let mealie: FakeMealie | null = null;

async function openMeals(page: Page) {
  await openTab(page, 'Meals');
}

test.beforeEach(async ({ request }) => {
  // A meal-planner module in config is what surfaces the Meals tab on /remote.
  await putConfig(request, baseConfig({ screens: [makeScreen('s1', 'S1', [buildModuleInstance('meal-planner')])] }));
});

test.afterEach(async ({ request }) => {
  await disconnectFakeMealie(request);
  await mealie?.close();
  mealie = null;
});

test('the week from Mealie shows its courses, and a typed dessert lands in Mealie as a note', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);

  // A plain label, not a link to Mealie (a child would land on its sign-in).
  await expect(page.getByTestId('meals-source-pill')).toHaveText('From Mealie');
  await expect(page.getByTestId('meals-source-pill').getByRole('link')).toHaveCount(0);
  await expect(page.getByText('Harvest Chili').first()).toBeVisible();
  await expect(page.getByText('Skillet Cornbread').first()).toBeVisible();

  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: /Change Harvest Chili/ }).first().click();
  await page.getByRole('button', { name: 'Add a dessert' }).click();
  await page.getByRole('searchbox', { name: "Search Mealie's recipes" }).or(page.getByRole('textbox', { name: "Search Mealie's recipes" })).fill('Ice cream sundae');
  await page.getByRole('button', { name: /Type .Ice cream sundae. instead/ }).click();

  await expect
    .poll(() => mealie!.entries.filter((e) => e.date === localDate(0) && e.entryType === 'dessert').map((e) => e.title))
    .toContain('Ice cream sundae');
});

test("meals Mealie holds for the week with no day chosen sit beside today, open their recipe, and are never changed", async ({ page, request }) => {
  mealie = await startFakeMealie(fakeEntriesWithWeekMeals());
  await connectFakeMealie(request, mealie);
  // Today is never the week's first day here, so the page opens part-way down.
  if (new Date().getDay() === 0) {
    await request.put('/api/meals/data', { data: { settings: { enabledSlots: ['breakfast', 'lunch', 'dinner'], weekStartDay: 'monday', defaultSlotTimes: { dinner: '18:00' }, planSource: 'mealie' } } });
  }
  await page.goto('/remote?tab=control');
  await openMeals(page);

  const card = page.getByTestId('meals-week-meals');
  await expect(card).toContainText('Any day this week');
  await expect(card).toContainText('Pick the day in Mealie.');
  const rows = card.getByTestId('meals-week-meal');
  // The day's order: the typed lunch, then the dinner.
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(FAKE_WEEK_NOTE);
  await expect(rows.nth(1)).toContainText('Mac and Cheese');
  await expect(rows.nth(1)).toHaveAttribute('href', /\/r\/mac-and-cheese$/);
  // On screen as the page opens on today: below the days gone by, above today.
  await expect(card).toBeInViewport();
  const top = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!.y;
  const cardTop = await top(card);
  expect(await top(page.getByText('Today', { exact: true }).first())).toBeGreaterThan(cardTop);
  const firstDay = new Date().getDay() === 0 ? 'Monday' : 'Sunday';
  expect(await top(page.getByText(firstDay, { exact: true }).first())).toBeLessThan(cardTop);

  // Plan lists them too, above the days; nothing the phone saves touches them.
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await expect(page.getByTestId('meals-week-meals').getByTestId('meals-week-meal')).toHaveCount(2);
  await page.getByRole('button', { name: /Change Harvest Chili/ }).first().click();
  await page.getByRole('button', { name: 'Add a dessert' }).click();
  await page.getByRole('searchbox', { name: "Search Mealie's recipes" }).or(page.getByRole('textbox', { name: "Search Mealie's recipes" })).fill('Ice cream sundae');
  await page.getByRole('button', { name: /Type .Ice cream sundae. instead/ }).click();
  await expect.poll(() => mealie!.entries.some((e) => e.title === 'Ice cream sundae')).toBe(true);
  expect(mealie.entries.filter((e) => e.endDate).map((e) => e.id)).toEqual([31, 32]);
});

async function openGrocery(page: Page) {
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Grocery', exact: true }).click();
}

/** The ids the Groceries list starts with, in order. */
const defaultFakeShoppingListsIds = () => ['dddd0001-0000-4000-8000-000000000001', 'dddd0001-0000-4000-8000-000000000002', 'dddd0001-0000-4000-8000-000000000003', 'dddd0001-0000-4000-8000-000000000004'];

const groceryItem = (page: Page, text: string) => page.getByTestId('mealie-grocery-item').filter({ hasText: text });

test("the Grocery tab is Mealie's list: a tick lands in Mealie with the item whole, and ticked items fold away", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await openGrocery(page);

  // Typed items read as typed (not "1 Paper towels"); a recipe's item says what it is for.
  await expect(groceryItem(page, 'Paper towels')).toHaveText(/^Paper towels$/);
  await expect(groceryItem(page, '2 onions')).toContainText('for Harvest Chili');
  // What is left to get, like the list chips.
  await expect(page.getByTestId('mealie-grocery-count')).toHaveText('3 things to get');
  // Bread was ticked in Mealie already: folded away until asked for.
  await expect(groceryItem(page, 'Bread')).toHaveCount(0);
  await page.getByTestId('mealie-grocery-cart').click();
  await expect(groceryItem(page, 'Bread')).toHaveAttribute('data-checked', 'true');

  await groceryItem(page, 'Paper towels').click();
  const towels = () => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!.items.find((i) => i.position === 2)!;
  await expect.poll(() => towels().checked).toBe(true);
  // Mealie replaces the whole item on an update: the name must survive the tick.
  expect(towels().note).toBe('Paper towels');
  // Still in place, ticked, so a wrong tap is one tap to undo.
  await expect(groceryItem(page, 'Paper towels')).toHaveAttribute('data-checked', 'true');
  await expect(page.getByTestId('mealie-grocery-count')).toHaveText('2 things to get');
  // A moment later, so it is a change of mind and not the second half of a double tap.
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await groceryItem(page, 'Paper towels').click();
  await expect.poll(() => towels().checked).toBe(false);
});

test('adding to the list, and picking another list for everyone, voice included', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await openGrocery(page);

  const box = page.getByRole('textbox', { name: 'Add to Groceries' });
  await box.fill('Lemons');
  await box.press('Enter');
  await expect(page.getByText('Lemons is on Groceries')).toBeVisible();
  await expect(box).toHaveValue('');
  const groceries = () => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!.items;
  // The way Mealie's own box adds it: the words as the note, quantity 0.
  expect(groceries().find((i) => i.note === 'Lemons')).toMatchObject({ quantity: 0, checked: false });
  await expect(groceryItem(page, 'Lemons')).toBeVisible();

  await page.getByTestId('mealie-grocery-lists').getByRole('button', { name: /^Costco run/ }).click();
  await expect(groceryItem(page, 'Coffee beans')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Add to Costco run' })).toBeVisible();
  // One list for the whole family, and the tab says so.
  await expect(page.getByTestId('mealie-grocery-notice')).toContainText('Everyone sees Costco run now.');

  // The voice answer follows the pick, and "check off coffee beans" ticks it in Mealie.
  await expect.poll(async () => (await (await request.get('/api/meals/grocery/list')).json()).list?.id).toBe(FAKE_COSTCO_ID);
  const res = await request.post('/api/meals/grocery', { data: { item: 'coffee beans', direction: 'check' } });
  expect(await res.json()).toEqual({ changed: true, matched: 1, source: 'mealie' });
  expect(mealie.shoppingLists.find((l) => l.id === FAKE_COSTCO_ID)!.items[0]).toMatchObject({ note: 'Coffee beans', checked: true });
});

test("this week's meals go on the list from one review, and Undo takes them back off and leaves the rest", async ({ page, request }) => {
  // Today only, so the week holds the same meals whichever day the run falls on.
  const today = defaultFakeEntries().filter((e) => e.date === localDate(0));
  mealie = await startFakeMealie(today);
  await connectFakeMealie(request, mealie);
  await openGrocery(page);
  const groceries = () => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!;
  const id = (slug: string) => FAKE_RECIPES.find((r) => r.slug === slug)!.id;

  // The chili's onions are on the list already; pancakes, cornbread and crumble are not.
  const row = page.getByTestId('mealie-grocery-week');
  await expect(row).toContainText('3 planned recipes are not on this list yet');
  await row.click();
  const sheet = page.getByTestId('week-shop-sheet');
  const recipe = (name: string) => sheet.getByTestId('week-shop-recipe').filter({ hasText: name });
  await expect(sheet.getByTestId('week-shop-recipe')).toHaveCount(4);
  await expect(recipe('Blueberry Pancakes').getByRole('checkbox')).toBeChecked();
  await expect(recipe('Harvest Chili').getByRole('checkbox')).not.toBeChecked();
  // A typed meal has no recipe, and the sheet says so by name.
  await expect(sheet.getByTestId('week-shop-typed')).toContainText('School lunch');

  // Two batches of pancakes, and no crumble this week.
  await recipe('Blueberry Pancakes').getByRole('button', { name: 'One more of Blueberry Pancakes' }).click();
  await recipe('Apple Crumble').getByRole('checkbox').click();
  await sheet.getByRole('button', { name: 'Add 2 meals to Groceries' }).click();

  await expect.poll(() => groceries().recipeBatches).toEqual({ [id('blueberry-pancakes')]: 2, [id('skillet-cornbread')]: 1 });
  const notice = page.getByTestId('mealie-grocery-notice');
  await expect(notice).toContainText('2 meals are on Groceries.');
  await expect(groceryItem(page, '2 cans kidney beans').first()).toContainText(/for (Blueberry Pancakes|Skillet Cornbread)/);
  await expect(row).toContainText('1 planned recipe is not on this list yet');

  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => groceries().recipeBatches).toEqual({});
  await expect(notice).toContainText('Taken back off Groceries.');
  // What was there before is still there: the chili's onions and the typed towels.
  expect(groceries().items.map((i) => i.id)).toEqual(defaultFakeShoppingListsIds());
  await expect(groceryItem(page, 'Paper towels')).toBeVisible();
  await expect(row).toContainText('3 planned recipes are not on this list yet');
});

test("a meal's sheet puts its ingredients on the list, with Undo, and says when they are already there", async ({ page, request }) => {
  mealie = await startFakeMealie(defaultFakeEntries().filter((e) => e.date === localDate(0)));
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  const groceries = () => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!;
  const pancakes = FAKE_RECIPES.find((r) => r.slug === 'blueberry-pancakes')!.id;

  await page.getByText('Blueberry Pancakes').first().click();
  await page.getByTestId('meal-shop-add').click();
  await expect(page.getByTestId('meal-shop-added')).toContainText('The ingredients are on Groceries.');
  expect(groceries().recipeBatches).toEqual({ [pancakes]: 1 });

  await page.getByTestId('meal-shop-added').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => groceries().recipeBatches).toEqual({});
  await expect(page.getByTestId('meal-shop-add')).toBeVisible();

  // Added again and left: the next time the sheet opens it says so and offers one more batch.
  await page.getByTestId('meal-shop-add').click();
  await expect(page.getByTestId('meal-shop-added')).toBeVisible();
  await page.reload();
  await openMeals(page);
  await page.getByText('Blueberry Pancakes').first().click();
  await expect(page.getByTestId('meal-shop-on-list')).toContainText('Its ingredients are on Groceries.');
  await page.getByTestId('meal-shop-on-list').getByRole('button', { name: 'Add again' }).click();
  await expect.poll(() => groceries().recipeBatches).toEqual({ [pancakes]: 2 });
});

test("a tick Mealie doesn't take springs back and says why", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await openGrocery(page);
  await expect(groceryItem(page, 'Paper towels')).toBeVisible();

  await page.route('**/api/mealie/shopping/items/**', (route) => route.fulfill({
    status: 502, contentType: 'application/json', body: JSON.stringify({ error: "We couldn't reach Mealie.", failure: 'unreachable' }),
  }));
  await groceryItem(page, 'Paper towels').click();
  const error = page.locator('[data-testid="remote-toast"][data-tone="error"]').filter({ hasText: "Mealie isn't answering" });
  await expect(error).toBeVisible();
  await expect(groceryItem(page, 'Paper towels')).toHaveAttribute('data-checked', 'false');

  // Mealie answers again: the next tick saves, and the old "wasn't saved" goes.
  await page.unroute('**/api/mealie/shopping/items/**');
  await page.waitForTimeout(DOUBLE_TAP_MS + 50);
  await groceryItem(page, 'Paper towels').click();
  await expect(groceryItem(page, 'Paper towels')).toHaveAttribute('data-checked', 'true');
  await expect(error).toHaveCount(0);
});

test('a quick double tap on an item ticks it once', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await openGrocery(page);
  const towels = groceryItem(page, 'Paper towels');
  await expect(towels).toHaveAttribute('role', 'checkbox');
  await towels.dblclick();
  await expect(towels).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!.items.find((i) => i.note === 'Paper towels')!.checked).toBe(true);
  await page.waitForTimeout(SETTLE_MS);
  await expect(towels).toHaveAttribute('aria-checked', 'true');
});

test('words typed while an add is on its way are kept, and Undo takes an add back off the list', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await openGrocery(page);
  await page.route('**/api/mealie/shopping/items', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });

  const box = page.getByRole('textbox', { name: 'Add to Groceries' });
  await box.fill('pears');
  await box.press('Enter');
  // The box empties at once, so the next thing goes in clean.
  await expect(box).toHaveValue('');
  await box.pressSequentially('string cheese');
  await expect(page.getByText('pears is on Groceries')).toBeVisible();
  await expect(box).toHaveValue('string cheese');

  const groceries = () => mealie!.shoppingLists.find((l) => l.id === FAKE_GROCERIES_ID)!.items.map((i) => i.note);
  expect(groceries()).toContain('pears');
  await page.getByTestId('mealie-grocery-added').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(groceries).not.toContain('pears');
  await expect(groceryItem(page, 'pears')).toHaveCount(0);
});

test('something put back on the list elsewhere comes out of the fold, and a pick can be undone', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await openGrocery(page);
  await expect(page.getByTestId('mealie-grocery-cart')).toHaveText(/\(1\)/);

  // Somebody says "we still need bread"; the tab reads again when it comes back into view.
  await request.post('/api/meals/grocery', { data: { item: 'bread', direction: 'uncheck' } });
  // The phone is put away and picked up again: hidden, then visible.
  await page.evaluate(() => {
    let state: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(groceryItem(page, 'Bread')).toHaveAttribute('data-checked', 'false');
  await expect(page.getByTestId('mealie-grocery-cart')).toHaveCount(0);

  await page.getByTestId('mealie-grocery-lists').getByRole('button', { name: /^Costco run/ }).click();
  const notice = page.getByTestId('mealie-grocery-notice');
  await expect(notice).toContainText('Everyone sees Costco run now.');
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('textbox', { name: 'Add to Groceries' })).toBeVisible();
  expect((await (await request.get('/api/mealie/shopping')).json()).list.id).toBe(FAKE_GROCERIES_ID);
});

test('the dishes in the meal sheet stay put when the grocery line arrives late', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  // A real Mealie names its list a moment after the sheet has opened.
  await page.route('**/api/mealie/shopping**', async (route) => {
    await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await page.goto('/remote?tab=control');
  await openTab(page, 'Meals');
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: /Change Harvest Chili/ }).first().click();

  const remove = page.getByRole('button', { name: 'Remove Apple Crumble' });
  await expect(page.getByTestId('meal-shop-waiting')).toBeVisible();
  const before = (await remove.boundingBox())!.y;
  await expect(page.getByTestId('meal-shop-on-list')).toBeVisible();
  expect((await remove.boundingBox())!.y).toBe(before);
});

test.describe('on a touch phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const delay of [0, 300]) {
    test(`a double tap on a dish's remove button takes off only that dish (Mealie answers in ${delay} ms)`, async ({ page, request }) => {
      mealie = await startFakeMealie();
      await connectFakeMealie(request, mealie);
      // A real Mealie takes a moment to answer, and the list moves only then.
      await page.route('**/api/mealie/plan**', async (route) => {
        if (route.request().method() !== 'GET') await new Promise((done) => setTimeout(done, delay));
        await route.continue();
      });
      await page.goto('/remote?tab=control');
      await openTab(page, 'Meals');
      await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
      await page.getByRole('button', { name: /Change Harvest Chili/ }).first().tap();

      // The middle dish, as a child would: the one under it slides up into the finger's way.
      const box = (await page.getByRole('button', { name: 'Remove Apple Crumble' }).boundingBox())!;
      const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.touchscreen.tap(spot.x, spot.y);
      await page.waitForTimeout(170);
      await page.touchscreen.tap(spot.x, spot.y);

      const today = () => mealie!.entries.filter((e) => e.date === localDate(0)).map((e) => e.entryType).sort();
      await expect.poll(today).toEqual(['breakfast', 'dinner', 'drink', 'lunch', 'side']);
      await page.waitForTimeout(1500);
      expect(today()).toEqual(['breakfast', 'dinner', 'drink', 'lunch', 'side']);
    });
  }
});

test('Suggest asks first, fills only the empty dinners in Mealie, and Undo takes them back', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await expect(page.getByText('Harvest Chili').first()).toBeVisible();

  const before = mealie.entries.map((e) => e.id);
  const plannedDinners = new Set(defaultFakeEntries().filter((e) => e.entryType === 'dinner').map((e) => e.date));
  await page.getByRole('button', { name: 'Fill the empty dinners with recipes from Mealie' }).click();
  await expect(page.getByText('Fill the empty dinners?')).toBeVisible();
  // Nothing goes to Mealie before the answer.
  expect(mealie.entries.map((e) => e.id)).toEqual(before);
  await page.getByRole('button', { name: 'Fill dinners' }).click();
  await expect(page.getByText(/Planned (a dinner|dinners) for /)).toBeVisible();

  const added = mealie.entries.filter((e) => !before.includes(e.id));
  expect(added.length).toBeGreaterThan(0);
  expect(added.every((e) => e.entryType === 'dinner' && !plannedDinners.has(e.date))).toBe(true);
  // Picked from the household's Dinner category: never the Apple Crumble dessert.
  const dinners = FAKE_RECIPES.filter((r) => r.categories?.includes('dinner')).map((r) => r.id);
  expect(added.every((e) => e.recipeId !== null && dinners.includes(e.recipeId))).toBe(true);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => mealie!.entries.map((e) => e.id).sort()).toEqual([...before].sort());
});

test('Undo after Suggest leaves alone a dinner that took over the number of one it added', async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await expect(page.getByText('Harvest Chili').first()).toBeVisible();

  const before = mealie.entries.map((e) => e.id);
  await page.getByRole('button', { name: 'Fill the empty dinners with recipes from Mealie' }).click();
  await page.getByRole('button', { name: 'Fill dinners' }).click();
  await expect(page.getByText(/Planned (a dinner|dinners) for /)).toBeVisible();

  // Meanwhile, on another hub: the newest suggestion is deleted and a family
  // dinner is planned that day, and Mealie gives it the same number.
  const newest = mealie.entries.reduce((a, b) => (b.id > a.id ? b : a));
  mealie.entries.splice(mealie.entries.indexOf(newest), 1);
  mealie.entries.push({ id: newest.id, date: newest.date, entryType: 'dinner', title: 'Samlar Kari', text: '', recipeId: null });

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  // Every other suggestion is taken back; the family's dinner stays.
  await expect.poll(() => mealie!.entries.map((e) => e.id).sort()).toEqual([...before, newest.id].sort());
  expect(mealie.entries.find((e) => e.id === newest.id)?.title).toBe('Samlar Kari');
});

test('a family without Mealie adds a side from its own meals', async ({ page, request }) => {
  await seedMeals(request, {
    savedMeals: [
      { id: 'tacos', name: 'Tacos', emoji: '🌮', category: 'main' },
      { id: 'rice', name: 'Mexican Rice', emoji: '🍚', category: 'side' },
    ],
    plan: [{ date: localDate(0), slot: 'dinner', mealId: 'tacos' }],
  });
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: /Change Tacos/ }).first().click();
  await page.getByRole('button', { name: 'Add a side' }).click();
  await page.getByRole('button', { name: /Mexican Rice/ }).first().click();

  await expect
    .poll(async () => {
      const res = await request.get('/api/meals/data');
      const data = await res.json();
      return data.plan.find((p: { slot: string }) => p.slot === 'dinner')?.courses;
    })
    .toEqual([{ kind: 'side', mealId: 'rice' }]);
});

test("the Library's cookbook chips show only that cookbook's recipes", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Library', exact: true }).click();

  const library = page.getByTestId('mealie-library');
  await library.getByRole('button', { name: 'Weeknight dinners' }).click();
  const cards = library.getByTestId('mealie-library-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'Harvest Chili' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'Mac and Cheese' })).toHaveCount(1);
  await expect(library.getByRole('button', { name: 'Weeknight dinners' })).toHaveAttribute('aria-pressed', 'true');

  // All takes the cookbook off again.
  await library.getByRole('button', { name: 'All', exact: true }).click();
  await expect(cards).toHaveCount(FAKE_RECIPES.length);
});

test('the Library gets its cookbook and category chips and its count back once Mealie answers again', async ({ page, request }) => {
  const down = await startFakeMealie();
  await connectFakeMealie(request, down);
  await down.close();
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  const library = page.getByTestId('mealie-library');
  const retry = library.getByRole('button', { name: 'Try again' });
  const box = library.getByRole('searchbox', { name: "Search Mealie's recipes" });
  await expect(retry).toBeVisible();
  await expect(library.getByRole('button', { name: 'Weeknight dinners' })).toHaveCount(0);
  await expect(box).toHaveAttribute('placeholder', 'Search recipes…');

  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await retry.click();
  await expect(library.getByTestId('mealie-library-card')).toHaveCount(2);
  await expect(library.getByRole('button', { name: 'Weeknight dinners' })).toBeVisible();
  await expect(library.getByRole('button', { name: 'Dinner', exact: true })).toBeVisible();
  await expect(box).toHaveAttribute('placeholder', 'Search 6 recipes…');
});

test("the picker's cookbook chips narrow the recipes to pick from", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: /Change Harvest Chili/ }).first().click();
  await page.getByRole('button', { name: 'Add a side' }).click();

  const picker = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Kids like it' }) });
  await picker.getByRole('button', { name: 'Kids like it' }).click();
  await expect(picker.getByText('2 recipes in Kids like it')).toBeVisible();
  await expect(picker.getByRole('button', { name: /^Mac and Cheese/ })).toBeVisible();
  await expect(picker.getByRole('button', { name: /^Blueberry Pancakes/ })).toBeVisible();
  await expect(picker.getByRole('button', { name: /^Cheese Board/ })).toHaveCount(0);
});

test("the Library's hearts save to Mealie's favorites, and one taken off on Favorites waits for the list to load again", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  const library = page.getByTestId('mealie-library');
  const cards = library.getByTestId('mealie-library-card');
  const heart = (name: string) => cards.filter({ hasText: name }).getByTestId('mealie-library-heart');
  const favorite = (slug: string) => mealie!.recipes.find((r) => r.slug === slug)?.favorite ?? false;

  // Opens on Favorites, every one hearted.
  await expect(cards).toHaveCount(2);
  await expect(heart('Harvest Chili')).toHaveAttribute('aria-pressed', 'true');

  await library.getByRole('button', { name: 'All', exact: true }).click();
  await expect(cards).toHaveCount(FAKE_RECIPES.length);
  await expect(heart('Skillet Cornbread')).toHaveAttribute('aria-pressed', 'false');
  await heart('Skillet Cornbread').click();
  await expect(heart('Skillet Cornbread')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => favorite('skillet-cornbread')).toBe(true);
  // The heart is its own button: the recipe did not open in Mealie.
  expect(page.context().pages()).toHaveLength(1);

  await library.getByRole('button', { name: /Favorites/ }).click();
  await expect(cards).toHaveCount(3);
  await heart('Harvest Chili').click();
  await expect.poll(() => favorite('harvest-chili')).toBe(false);
  // Still there with an empty heart, so a slip is one tap to undo.
  await expect(cards).toHaveCount(3);
  await expect(heart('Harvest Chili')).toHaveAttribute('aria-pressed', 'false');

  await library.getByRole('button', { name: 'All', exact: true }).click();
  await library.getByRole('button', { name: /Favorites/ }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'Harvest Chili' })).toHaveCount(0);
});

test("a heart Mealie does not take goes back, and the tab says why", async ({ page, request }) => {
  mealie = await startFakeMealie();
  await connectFakeMealie(request, mealie);
  await page.goto('/remote?tab=control');
  await openMeals(page);
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  const heart = page.getByTestId('mealie-library-card').filter({ hasText: 'Harvest Chili' }).getByTestId('mealie-library-heart');
  await expect(heart).toHaveAttribute('aria-pressed', 'true');

  await mealie.close();
  await heart.click();
  await expect(page.getByText("Mealie isn't answering, so that wasn't saved. Try again in a moment.")).toBeVisible();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
});

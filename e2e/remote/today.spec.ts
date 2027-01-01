import { test, expect } from '../fixtures';
import { mealData, putConfig, seedHouseholdChores, seedMeals, seedTodos, E2E_TODO_LIST_ID } from '../helpers/api';
import { baseConfig } from '../helpers/config-fixtures';
import { localDate } from '../helpers/dates';

/**
 * /remote opens on Today: the whole day in one look, read from the same
 * stores the other tabs write. What each part says is unit-tested in
 * src/lib/__tests__/day-overview.test.ts; these prove the page reaches the
 * real stores, that a tick here lands on the list, and that the five-tab bar
 * and More lead everywhere.
 */

test.beforeEach(async ({ request, sandboxDir }) => {
  await putConfig(request, baseConfig());
  await seedHouseholdChores(request, sandboxDir);
  await seedMeals(request);
  seedTodos(sandboxDir, {
    lists: [{
      id: E2E_TODO_LIST_ID,
      name: 'School',
      items: [
        { id: 'books', text: 'Library books', dueDate: localDate(0) },
        { id: 'slip', text: 'Permission slip', dueDate: localDate(-2) },
        { id: 'show', text: 'Show and tell', dueDate: localDate(1) },
        { id: 'someday', text: 'Paint the fence' },
      ],
    }],
  });
});

test('Today shows dinner, chores left and what is due, and each part opens its tab', async ({ page }) => {
  await page.goto('/remote');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  // No calendars on this hub, so the page leaves that part out.
  await expect(page.getByTestId('today-calendar')).toHaveCount(0);

  await expect(page.getByTestId('today-dinner')).toContainText(mealData().savedMeals[0].name);
  await expect(page.getByTestId('today-chores')).toContainText('Avery');
  await expect(page.getByTestId('today-chores')).toContainText('1 left');
  // The late one first, and the one with no day not at all.
  await expect(page.getByTestId('today-due-item')).toHaveText(['Permission slip', 'Library books']);
  await expect(page.getByTestId('today-due')).toContainText('School · Since');
  await expect(page.getByTestId('today-due')).not.toContainText('Paint the fence');

  await page.getByRole('button', { name: 'Open chores' }).click();
  await expect(page).toHaveURL(/tab=chores/);
  await expect(page.getByRole('button', { name: 'Chores', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('today-tab')).toHaveCount(0);
});

test('a due to-do ticked on Today is done on its list', async ({ page, request }) => {
  await page.goto('/remote');
  const books = page.getByRole('checkbox', { name: 'Library books' });
  await books.click();
  await expect(books).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => {
    const { lists } = await (await request.get('/api/todo/lists')).json() as { lists: { items: { id: string; completed: boolean }[] }[] };
    return lists[0].items.find((item) => item.id === 'books')?.completed;
  }).toBe(true);
});

test('Tomorrow shows its own to-dos and leaves chores out', async ({ page }) => {
  await page.goto('/remote');
  await page.getByRole('tab', { name: 'Tomorrow' }).click();
  await expect(page.getByRole('heading', { name: 'Tomorrow', exact: true })).toBeVisible();
  await expect(page.getByTestId('today-due-item')).toHaveText(['Show and tell']);
  await expect(page.getByTestId('today-chores')).toHaveCount(0);
});

test('the address an evening summary opens shows Today on Tomorrow', async ({ page }) => {
  await page.goto('/remote?tab=tomorrow');
  await expect(page.getByTestId('today-tab')).toBeVisible();
  await expect(page.getByTestId('today-due-item')).toHaveText(/Show and tell/);
  await expect(page.getByTestId('today-due-item')).toHaveCount(1);
  // Today is the bare address, whichever of its days is showing.
  await expect(page).toHaveURL(/\/remote$/);
});

test('More holds the other tabs and Settings and says what is going on in them, and Control is on the bar', async ({ page }) => {
  await page.goto('/remote');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const sheet = page.getByTestId('more-sheet');
  await expect(sheet.getByRole('button')).toContainText(['Meals', 'Notes', 'Timers', 'Photos', 'Settings']);
  await expect(page.getByTestId('more-meals')).toContainText(`Tonight: ${mealData().savedMeals[0].name}`);
  await expect(page.getByTestId('more-timers')).toContainText('None running');

  // Back closes the sheet and stays on the remote.
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await expect(page).toHaveURL(/tab=control/);
  await expect(page.getByRole('button', { name: 'Put the wall to sleep' })).toBeVisible();

  // Settings is on Control: its tile opens Control with the sheet up, from any tab.
  await page.getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByTestId('more-settings').click();
  await expect(page).toHaveURL(/tab=control/);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});

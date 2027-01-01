import type { Locator, Page } from '@playwright/test';

/**
 * The two /remote overlays whose buttons deliberately share their trigger's
 * wording: `FormOverlay`'s save reads "Add Member" / "Add chore" like the
 * button that opened it, and `ConfirmSheet`'s confirm reads "Delete" or
 * "Redeem …", sharing a word with the control that raised it.
 *
 * Addressing those by label alone (`getByRole('button', …).last()`) is a race,
 * not a selector: for the render between the trigger's click and React's
 * commit only ONE button matches, so `.last()` resolves to the trigger and
 * clicks it again, the sheet never confirms, and the spec fails much later on
 * a store read that never changed. Scoping through these locators makes
 * Playwright wait for the overlay instead of guessing.
 */
export function confirmSheet(page: Page): Locator {
  return page.getByTestId('confirm-sheet');
}

export function formOverlay(page: Page): Locator {
  return page.getByTestId('form-overlay');
}

/**
 * Open one of the remote's tabs by its English name, the way a person does at
 * this width. A phone's bar holds Today, Control, Calendar, Chores and Lists;
 * Meals, Notes, Timers and Photos are tiles behind More. A wide window lists
 * every tab down its left side.
 */
export async function openTab(page: Page, name: string): Promise<void> {
  const side = page.getByTestId('remote-side-tabs');
  if (await side.isVisible()) {
    await side.getByRole('button', { name, exact: true }).click();
    return;
  }
  const onBar = page.getByRole('button', { name, exact: true });
  if (['Today', 'Control', 'Calendar', 'Chores', 'Lists'].includes(name)) {
    await onBar.click();
    return;
  }
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByTestId(`more-${name.toLowerCase()}`).click();
}

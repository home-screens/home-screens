import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { postDisplayStatus } from '../helpers/display';

/**
 * Coverage for the /remote DisplayHero panel (DisplayHero.tsx): it renders the
 * live screen index ("Screen X of Y") and a state badge (Active / Dimmed /
 * Asleep) driven purely by the display's last-posted status heartbeat.
 *
 * Each test targets its own named display so its heartbeat lands in that
 * display's statusMap slot. A lingering asleep/dimmed status in the default
 * `__default__` slot would poison other specs sharing the worker, so, like the
 * wake test in remote.spec.ts, these never post non-active states to it.
 */

/** A single-entry display registry; the remote polls displays[0] under the default 'all' target. */
function oneDisplay(id: string, name: string) {
  return baseConfig({
    displays: [
      { id, name, screens: [
        makeScreen('s1', 'S1', [textModule('ONE')]),
        makeScreen('s2', 'S2', [textModule('TWO')]),
      ] },
    ],
  });
}

test('the hero shows the live screen index and Active state from a heartbeat', async ({ page, request }) => {
  await putConfig(request, oneDisplay('heroactive', 'Hero Active'));
  await postDisplayStatus(request, 'heroactive', { displayState: 'active', screenCount: 2, currentIndex: 0 });
  await page.goto('/remote?tab=control');

  // currentIndex 0 of screenCount 2 renders as "Screen 1 of 2" (one-based).
  await expect(page.getByText('Screen 1 of 2')).toBeVisible({ timeout: 10000 });
  // State badge reads the active label.
  await expect(page.getByText('Active', { exact: true })).toBeVisible();
});

test('a screen that shows only when opened is named with no place in the rotation', async ({ page, request }) => {
  await putConfig(request, oneDisplay('heroopened', 'Hero Opened'));
  await postDisplayStatus(request, 'heroopened', { screenCount: 2, currentIndex: -1, name: 'Recipe Book' });
  await page.goto('/remote?tab=control');

  await expect(page.getByText('Recipe Book', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(/Screen \d+ of 2/)).toHaveCount(0);
});

test('the hero renders the Asleep state for an asleep heartbeat', async ({ page, request }) => {
  await putConfig(request, oneDisplay('heroasleep', 'Hero Asleep'));
  await postDisplayStatus(request, 'heroasleep', { displayState: 'asleep' });
  await page.goto('/remote?tab=control');

  await expect(page.getByText('Asleep', { exact: true })).toBeVisible({ timeout: 10000 });
});

test('the hero renders the Dimmed state for a dimmed heartbeat', async ({ page, request }) => {
  await putConfig(request, oneDisplay('herodimmed', 'Hero Dimmed'));
  await postDisplayStatus(request, 'herodimmed', { displayState: 'dimmed' });
  await page.goto('/remote?tab=control');

  await expect(page.getByText('Dimmed', { exact: true })).toBeVisible({ timeout: 10000 });
});

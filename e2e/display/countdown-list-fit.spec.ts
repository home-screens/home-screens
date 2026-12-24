import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';

/**
 * A countdown list too long for its card shrinks to its smallest size, drops
 * the events that still do not fit and says "+N more". What is left then grows
 * into the room that made: at the smallest size it would leave the card half
 * empty and its labels hard to read.
 */
for (const { format, size, count, atLeast } of [
  { format: 'flip', size: { w: 380, h: 360 }, count: 5, atLeast: 28 },
  { format: 'flip', size: { w: 340, h: 225 }, count: 3, atLeast: 34 },
  { format: 'words', size: { w: 340, h: 225 }, count: 4, atLeast: 26 },
]) {
  test(`a crowded ${format} list fills its ${size.w}x${size.h} card`, async ({ page, request }) => {
    const events = Array.from({ length: count }, (_, i) => ({
      id: `e${i}`, name: `Event ${i + 1}`, date: new Date(Date.now() + (i * 6 + 1.5) * 86_400_000).toISOString(),
    }));
    const mod = buildModuleInstance('countdown', { view: 'all', format, events });
    await putConfig(request, baseConfig({ screens: [makeScreen('s', 'S', [{ ...mod, size }])] }));
    await page.goto('/display');
    const card = page.locator('[data-module-type="countdown"]');
    await expect(card.getByText(/^\+\d+ more$/)).toBeVisible();
    const largest = () => card.evaluate((el) => Math.max(...[...el.querySelectorAll('[data-countdown-event] *')].map((n) => parseFloat(getComputedStyle(n).fontSize))));
    await expect.poll(largest).toBeGreaterThan(atLeast);
    const { bottom, edge } = await card.evaluate((el) => ({
      bottom: Math.max(...[...el.querySelectorAll('p')].map((p) => p.getBoundingClientRect().bottom)),
      edge: el.getBoundingClientRect().bottom,
    }));
    expect(bottom).toBeLessThanOrEqual(edge);
  });
}

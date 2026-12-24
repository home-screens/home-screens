import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';
import { stubModuleData } from '../helpers/stubs';

/**
 * Some weather sources send no chance of rain for some places (Yr outside the
 * Nordic countries). A condition counts it as 0% there, so the editor must say
 * so and not let the 0 pass for a dry forecast.
 */
const LINE = "Your weather source doesn't send a chance of rain for your area, so it counts as 0%.";
const RAIN_LIKELY = { conditions: [{ kind: 'numeric' as const, sourceKey: 'weather.precip_chance_today', above: 30, aboveInclusive: true }] };

const weather = (precipProbability?: number) => ({
  hourly: [{ time: new Date().toISOString(), temp: 61, feelsLike: 61, humidity: 88, icon: 'cloud-rain', description: 'Heavy rain', conditionKey: 'heavyRain', windSpeed: 20, precipProbability }],
  forecast: [],
});

for (const [name, chance] of [['none', undefined], ['a chance', 10]] as const) {
  test(`module, screen and rain map, from a source that sends ${name}`, async ({ page, request }) => {
    await stubModuleData(page, { overrides: { weather: weather(chance) } });
    const screen = makeScreen('s1', 'S1', [
      { ...buildModuleInstance('rain-map'), id: 'plain' },
      { ...buildModuleInstance('rain-map'), id: 'gated', position: { x: 0, y: 900 }, visibility: RAIN_LIKELY },
    ]);
    await putConfig(request, baseConfig({
      screens: [{ ...screen, visibility: RAIN_LIKELY }],
      settings: { ...matrixSettings(), weather: { provider: 'yr', units: 'metric' } },
    }));
    await page.goto('/editor');
    await expect(page.getByTestId('editor-canvas')).toBeVisible();
    const missing = chance === undefined;
    const outcome = page.locator('[data-visibility-outcome]');
    const verdict = page.locator('[data-condition-verdict]').first();
    const card = page.getByTestId('rain-likely-shortcut');

    const note = page.getByText(LINE);
    // The verdict is the same either way: the wall reads 0 and says no.
    const expectConditions = async () => {
      await expect(outcome).toHaveText(/the conditions don't match/);
      await expect(verdict).toHaveText('Not met');
    };

    // Nothing is selected yet, so the panel shows the screen's own settings.
    await expectConditions();
    await expect(note).toHaveCount(missing ? 1 : 0);

    await page.locator('[data-module-id="plain"]').click();
    const button = card.getByRole('button', { name: 'Only show when rain is likely' });
    if (missing) {
      await expect(card).toContainText(LINE);
      await expect(button).toHaveCount(0);
    } else {
      await expect(button).toBeVisible();
    }

    await page.locator('[data-module-id="gated"]').click();
    await expect(card).toContainText(missing ? LINE : 'This map only shows when rain is likely today.');
    await card.getByRole('button', { name: 'Change this in Conditions' }).click();
    await expectConditions();
    // On the rain map's own card and beside the condition.
    await expect(note).toHaveCount(missing ? 2 : 0);
  });
}

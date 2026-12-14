import { expect, type Locator, type Page } from '@playwright/test';
import type { ConfigVariant } from './types';
import { has } from './shared';

/**
 * Config-variant rows for the SYSTEM HEALTH module.
 *
 * The stub (`system-health`) serves one answer whatever the query asks for,
 * so a row about which computer the card reads checks two things: the
 * request the card made, and the words it draws for a computer that does not
 * share readings (which name the computer). The fixture's hub is at 55.2 °C
 * (131 °F in the matrix household, which is imperial), 7% busy, 32% of its
 * memory used and 41 GB free.
 */

const METRIC = { weather: { provider: 'weatherapi', units: 'metric' } };

/** A computer that answers with nothing: the card says whose readings are missing. */
const silent = (id: string, name: string | null, isHub: boolean) => ({
  computer: { id, name, isHub, freshness: 'none', reportedAt: null, readings: null },
});

/** The fixture's hub, running too hot. */
const HOT = {
  computer: {
    id: 'hub', name: null, isHub: true, freshness: 'live', reportedAt: '2026-01-01T23:55:00.000Z',
    readings: {
      tempC: 82.4, busy: 64, memoryUsed: 1395864371, memoryTotal: 4294967296, storageFree: 44023414784,
      storageTotal: 62277025792, powerWeak: false, slowedForHeat: false, uptimeSeconds: 1209600, model: 'Raspberry Pi 5',
    },
  },
  history: [],
};

/** The health requests the card itself made (the wall's own state fetch asks with no history). */
async function cardRequests(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('/api/display/health') && n.includes('history=')),
  );
}

/** The card asked for `params` (all of them, in one request). */
function asked(...params: string[]) {
  return async (_mod: Locator, page: Page) => {
    await expect.poll(async () => (await cardRequests(page)).some((url) => params.every((p) => url.includes(p)))).toBe(true);
  };
}

/** The gauge's number and word. */
function gauge(value: string, word: string) {
  return async (mod: Locator) => {
    await expect(mod.getByTestId('system-health-value')).toHaveText(value);
    await expect(mod.getByTestId('system-health-word')).toHaveText(word);
  };
}

export const SYSTEM_HEALTH_VARIANTS: ConfigVariant[] = [
  // -- which computer --
  {
    type: 'system-health', name: 'computer-display', kind: 'networked', stubKey: 'system-health',
    stubBody: silent('hallway', 'Hallway', false),
    config: { computer: 'display', displayId: 'hallway' },
    expect: async (mod, page) => {
      await has("Hallway doesn't share its readings.")(mod);
      await asked('computer=display', 'id=hallway')(mod, page);
    },
  },
  {
    type: 'system-health', name: 'computer-hub', kind: 'networked', stubKey: 'system-health',
    stubBody: silent('hub', null, true),
    config: { computer: 'hub' },
    expect: async (mod, page) => {
      await has("Home Screens doesn't share its readings.")(mod);
      await asked('computer=hub')(mod, page);
    },
  },
  {
    // `self` on a wall with no displays set up: the wall's own message, and no computer in the request.
    type: 'system-health', name: 'computer-self-silent', kind: 'networked', stubKey: 'system-health',
    stubBody: silent('hub', null, true),
    config: { computer: 'self' },
    expect: async (mod, page) => {
      await has("This wall can't share its readings, but Home Screens can.")(mod);
      await expect.poll(async () => (await cardRequests(page)).length).toBeGreaterThan(0);
      expect((await cardRequests(page)).some((url) => url.includes('computer='))).toBe(false);
    },
  },

  // -- main reading --
  {
    type: 'system-health', name: 'reading-busy', kind: 'networked', stubKey: 'system-health',
    config: { reading: 'busy' }, expect: gauge('7', 'Resting'),
  },
  {
    type: 'system-health', name: 'reading-memory', kind: 'networked', stubKey: 'system-health',
    config: { reading: 'memory' }, expect: gauge('32', 'Plenty free'),
  },
  {
    type: 'system-health', name: 'reading-storage', kind: 'networked', stubKey: 'system-health',
    config: { reading: 'storage' }, expect: gauge('41', 'Plenty of room'),
  },

  // -- extras --
  {
    type: 'system-health', name: 'extras-power-only', kind: 'networked', stubKey: 'system-health',
    config: { view: 'list', extras: ['power'] },
    expect: async (mod) => {
      await expect(mod.getByTestId('system-health-row-temperature')).toBeVisible();
      await expect(mod.getByTestId('system-health-row-power')).toBeVisible();
      for (const gone of ['busy', 'memory', 'storage', 'uptime']) {
        await expect(mod.getByTestId(`system-health-row-${gone}`)).toHaveCount(0);
      }
    },
  },
  {
    type: 'system-health', name: 'extras-all', kind: 'networked', stubKey: 'system-health',
    size: { w: 440, h: 520 },
    config: { view: 'list', extras: ['temperature', 'busy', 'memory', 'storage', 'power', 'uptime'] },
    expect: async (mod) => {
      for (const row of ['temperature', 'busy', 'memory', 'storage', 'power', 'uptime']) {
        await expect(mod.getByTestId(`system-health-row-${row}`)).toBeVisible();
      }
      await expect(mod.getByTestId('system-health-row-temperature')).toHaveCount(1);
    },
  },

  // -- temperature unit --
  {
    type: 'system-health', name: 'temperature-celsius', kind: 'networked', stubKey: 'system-health',
    config: { temperatureUnit: 'celsius' }, expect: gauge('55', 'Normal'),
  },
  {
    type: 'system-health', name: 'temperature-fahrenheit-metric-household', kind: 'networked', stubKey: 'system-health',
    settings: METRIC,
    config: { temperatureUnit: 'fahrenheit' }, expect: gauge('131', 'Normal'),
  },
  {
    // Unset follows Settings > Weather.
    type: 'system-health', name: 'temperature-follows-weather', kind: 'networked', stubKey: 'system-health',
    settings: METRIC,
    config: { temperatureUnit: undefined }, expect: gauge('55', 'Normal'),
  },

  // -- trend --
  {
    type: 'system-health', name: 'trend-off', kind: 'networked', stubKey: 'system-health',
    config: { trend: 'off' },
    expect: async (mod, page) => {
      await gauge('131', 'Normal')(mod);
      await expect(mod.getByTestId('system-health-trend')).toHaveCount(0);
      expect(await cardRequests(page)).toEqual([]);
    },
  },
  {
    type: 'system-health', name: 'trend-24h', kind: 'networked', stubKey: 'system-health',
    config: { trend: '24h' },
    expect: async (mod, page) => {
      await expect(mod.getByTestId('system-health-trend')).toBeVisible();
      await has('Last 24 hours')(mod);
      await asked('history=24')(mod, page);
    },
  },

  // -- only when something needs a look --
  {
    type: 'system-health', name: 'only-when-attention-hot', kind: 'networked', stubKey: 'system-health',
    stubBody: HOT,
    config: { onlyWhenAttention: true },
    expect: async (mod) => {
      await gauge('180', 'Too hot')(mod);
      await has('Running too hot.')(mod);
    },
  },
  {
    type: 'system-health', name: 'only-when-attention-fine', kind: 'networked', stubKey: 'system-health',
    config: { onlyWhenAttention: true },
    expect: async (mod, page) => {
      // Wait for the card's own answer, then for it to leave: nothing on the wall while all is well.
      await asked('history=6')(mod, page);
      await expect(mod.getByText('Checking on Home Screens')).toHaveCount(0);
      await expect(mod.getByTestId('system-health')).toHaveCount(0);
    },
  },
];

import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { launchServer, type HsServer } from '../helpers/server';

// First-time setup, from a hub with no data at all to one that is set up.
// Each group starts its own hub: the worker's shared one is seeded with a
// config, which is exactly what a brand-new hub does not have.

interface SavedConfig {
  setupPending?: true;
  settings: { displayWidth: number; displayHeight: number; latitude?: number; locationName?: string; timezone?: string; timeFormat?: string; weather: { units: string } };
  screens: Array<{ name: string; modules: Array<{ type: string; position: { x: number; y: number }; size: { w: number; h: number } }> }>;
}

const place = { latitude: 44.7133, longitude: -93.4227, displayName: 'Prior Lake, Minnesota, US', countryCode: 'US', timezone: 'America/Chicago' };

async function freshHub(browser: import('@playwright/test').Browser, viewport = { width: 1280, height: 800 }) {
  const server = await launchServer();
  const context = await browser.newContext({ baseURL: server.baseURL, viewport, locale: 'en-US' });
  await context.route('**/api/geocode**', (route) => route.fulfill({ json: place }));
  return { server, context };
}

const config = async (page: Page) => await (await page.request.get('/api/config')).json() as SavedConfig;
const next = (page: Page) => page.getByTestId('setup-next').click();

test.describe('a brand-new hub', () => {
  test.describe.configure({ mode: 'serial' });
  let server: HsServer;
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    ({ server, context } = await freshHub(browser));
    page = await context.newPage();
  });
  test.afterAll(async () => {
    await context?.close();
    await server?.stop();
  });

  test('opens on setup from the front door and from the editor', async () => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole('heading', { name: 'Welcome to Home Screens' })).toBeVisible();
    await page.goto('/editor');
    await expect(page).toHaveURL(/\/setup$/);
  });

  test('the wall asks for setup instead of saying it is empty', async () => {
    const wall = await context.newPage();
    await wall.goto('/display');
    await expect(wall.getByTestId('empty-display-headline')).toHaveText("Let's set up your display");
    await wall.close();
  });

  test('every answer is saved as it is given', async () => {
    await page.goto('/setup');
    await page.getByTestId('setup-start').click();
    await expect(page).toHaveURL(/step=screen/);

    await page.getByTestId('setup-orientation-landscape').click();
    await expect.poll(async () => (await config(page)).settings.displayWidth).toBe(1920);
    await next(page);

    await expect(page).toHaveURL(/step=place/);
    await page.locator('#setup-town').fill('55372');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('setup-place-found')).toContainText('Prior Lake');
    await next(page);

    await expect(page).toHaveURL(/step=people/);
    for (const name of ['Taylor', 'Jordan', 'Sam', 'Riley', 'Avery', 'Morgan', 'Casey']) {
      await page.getByPlaceholder('Name').fill(name);
      await page.keyboard.press('Enter');
    }
    await expect(page.getByText('7 people')).toBeVisible();
    await next(page);

    await expect(page).toHaveURL(/step=look/);
    // Each layout is drawn, not only named.
    await expect(page.getByTestId('template-sketch').first()).toBeVisible();
    await next(page);

    await expect(page).toHaveURL(/step=lock/);
    await page.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/step=done/);
    await expect(page.getByRole('heading', { name: 'Your display is ready' })).toBeVisible();

    const saved = await config(page);
    expect(saved.setupPending).toBeUndefined();
    expect(saved.settings).toMatchObject({ displayWidth: 1920, displayHeight: 1080, latitude: place.latitude, locationName: place.displayName, timezone: place.timezone });
    expect(saved.settings.weather.units).toBe('imperial');
    expect(saved.screens[0].modules.length).toBeGreaterThan(0);
    const family = await (await page.request.get('/api/family')).json() as { members: Array<{ name: string }> };
    expect(family.members.map((m) => m.name)).toEqual(['Taylor', 'Jordan', 'Sam', 'Riley', 'Avery', 'Morgan', 'Casey']);
  });

  test('the last page says what was left for later and where it is', async () => {
    await expect(page.getByText('Not set yet')).toBeVisible();
    // The phone address beside the code can be copied.
    await expect(page.getByTestId('setup-copy-address')).toBeVisible();
    await expect(page.getByRole('link', { name: /Settings > Security/ })).toBeVisible();
  });

  test('a hub that is set up opens the editor, and setup is gone', async () => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/editor/);
    await page.goto('/setup');
    await expect(page).not.toHaveURL(/\/setup/);
    const wall = await context.newPage();
    await wall.goto('/display');
    await expect(wall.getByTestId('empty-display-hint')).toBeHidden();
    await wall.close();
  });

  test('a save from the editor never brings setup back', async () => {
    const current = await page.request.get('/api/config');
    const body = await current.json() as SavedConfig;
    const saved = await page.request.put('/api/config', {
      headers: { origin: server.baseURL, 'X-Config-Revision': current.headers()['x-config-revision'] ?? '' },
      data: { ...body, setupPending: true },
    });
    expect(saved.ok()).toBe(true);
    expect((await config(page)).setupPending).toBeUndefined();
  });
});

test.describe('skipping and locking', () => {
  test('Skip setup goes straight to the editor and is not asked again', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/setup');
      await page.getByRole('button', { name: 'Skip setup' }).click();
      await expect(page).toHaveURL(/\/editor/);
      expect((await config(page)).setupPending).toBeUndefined();
      await page.goto('/');
      await expect(page).toHaveURL(/\/editor/);
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('a password set during setup locks the hub and keeps this browser signed in', async ({ browser }) => {
    const { server, context } = await freshHub(browser, { width: 390, height: 844 });
    try {
      const page = await context.newPage();
      await page.goto('/setup?step=lock');
      await page.locator('#setup-password').fill('bluehouse42');
      await page.locator('#setup-password-again').fill('bluehouse4');
      await next(page);
      await expect(page.getByText("The two passwords don't match.")).toBeVisible();
      await page.locator('#setup-password-again').fill('bluehouse42');
      await next(page);
      await expect(page).toHaveURL(/step=done/);
      // This browser stays in; one that never signed in is sent to the sign-in page.
      expect((await page.request.get('/api/config')).ok()).toBe(true);
      const stranger = await browser.newContext({ baseURL: server.baseURL });
      const visit = await stranger.newPage();
      await visit.goto('/editor');
      await expect(visit).toHaveURL(/\/login/);
      await stranger.close();
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('setup follows the browser language until one is picked', async ({ browser }) => {
    const server = await launchServer();
    const context = await browser.newContext({ baseURL: server.baseURL, locale: 'de-DE' });
    try {
      const page = await context.newPage();
      await page.goto('/setup');
      await expect(page.locator('html')).toHaveAttribute('lang', /^de/);
      await expect(page.getByRole('combobox')).toHaveValue('de-DE');
    } finally {
      await context.close();
      await server.stop();
    }
  });
});

test.describe('finishing', () => {
  test('Skip setup keeps the language the pages opened in', async ({ browser }) => {
    const server = await launchServer();
    const context = await browser.newContext({ baseURL: server.baseURL, viewport: { width: 1280, height: 800 }, locale: 'de-DE' });
    try {
      const page = await context.newPage();
      await page.goto('/setup');
      await expect(page.getByRole('heading', { name: 'Willkommen bei Home Screens' })).toBeVisible();
      await page.getByRole('button', { name: 'Einrichtung überspringen' }).click();
      await expect(page).toHaveURL(/\/editor/);
      const saved = await config(page) as SavedConfig & { settings: { locale?: string } };
      expect(saved.setupPending).toBeUndefined();
      expect(saved.settings.locale).toBe('de-DE');
      expect(saved.screens[0].name).toBe('Bildschirm 1');
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('the buttons stay waiting from the last answer until the next page is there', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/setup?step=lock');
      // Hold the save that finishes setup, as a slow hub would.
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      await page.route('**/api/config', async (route) => {
        if (route.request().method() === 'PUT') await held;
        await route.continue();
      });
      await page.fill('#setup-password', 'bluehouse42');
      await page.fill('#setup-password-again', 'bluehouse42');
      await next(page);
      // The password is set and the last save is on its way: nothing can be pressed twice.
      await expect.poll(async () => (await page.request.get('/api/auth/status')).ok()).toBe(true);
      await page.waitForTimeout(600);
      await expect(page.getByTestId('setup-next')).toBeDisabled();
      release();
      await expect(page).toHaveURL(/step=done/);
      await expect(page.getByRole('heading', { name: 'Your display is ready' })).toBeVisible();
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('a hub that cannot say its own address offers no code for a phone', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/setup');
      await page.getByRole('button', { name: 'Skip setup' }).click();
      await expect(page).toHaveURL(/\/editor/);
      // As a container nobody told its address answers.
      await page.route('**/api/system/address', (route) => route.fulfill({ json: { origin: null, unknown: true, home: [] } }));
      await page.goto('/setup?step=done');
      await expect(page.getByRole('heading', { name: 'Your display is ready' })).toBeVisible();
      await expect(page.getByTestId('setup-open-editor')).toBeVisible();
      await expect(page.getByTestId('setup-phone-card')).toHaveCount(0);
      await expect(page.getByText('localhost')).toHaveCount(0);
    } finally {
      await context.close();
      await server.stop();
    }
  });
});

test.describe('going back and forth', () => {
  test("the browser's Back shows what was answered, not the page as it was first drawn", async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/setup');
      await page.getByTestId('setup-start').click();
      await expect(page).toHaveURL(/step=screen/);
      await page.getByTestId('setup-orientation-landscape').click();
      await expect.poll(async () => (await config(page)).settings.displayWidth).toBe(1920);
      await next(page);
      await expect(page).toHaveURL(/step=place/);
      await page.goBack();
      await expect(page).toHaveURL(/step=screen/);
      await expect(page.getByTestId('setup-orientation-landscape')).toHaveAttribute('aria-checked', 'true');
      await next(page);
      await expect(page).toHaveURL(/step=place/);
      expect((await config(page)).settings.displayWidth).toBe(1920);
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('a look picked in one language is still the one picked after the language is changed', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/setup');
      await page.getByTestId('setup-start').click();
      await page.goto('/setup?step=look');
      await page.getByTestId('setup-look-weather-station').click();
      await next(page);
      await expect(page).toHaveURL(/step=lock/);
      const types = (await config(page)).screens[0].modules.map((m) => m.type);
      expect(types).toContain('weather');

      await page.goto('/setup');
      await page.locator('#setup-language').selectOption('de-DE');
      await expect(page.getByRole('heading', { name: 'Willkommen bei Home Screens' })).toBeVisible();
      await page.goto('/setup?step=look');
      await expect(page.getByTestId('setup-look-weather-station')).toHaveAttribute('aria-checked', 'true');
      await next(page);
      await expect(page).toHaveURL(/step=lock/);
      expect((await config(page)).screens[0].modules.map((m) => m.type)).toEqual(types);
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('turning the screen after a look is picked puts the look on again for the new shape', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/setup?step=look');
      await page.getByTestId('setup-look-family-dashboard').click();
      await next(page);
      await expect(page).toHaveURL(/step=lock/);
      const tall = await config(page);
      expect(tall.settings.displayHeight).toBeGreaterThan(tall.settings.displayWidth);

      await page.goto('/setup?step=screen');
      await page.getByTestId('setup-orientation-landscape').click();
      await expect.poll(async () => (await config(page)).settings.displayWidth).toBe(1920);
      await page.goto('/setup?step=look');
      await expect(page.getByTestId('setup-look-family-dashboard')).toHaveAttribute('aria-checked', 'true');
      await next(page);
      await expect(page).toHaveURL(/step=lock/);
      const wide = await config(page);
      for (const m of wide.screens[0].modules) {
        expect(m.position.x + m.size.w, m.type).toBeLessThanOrEqual(1920);
        expect(m.position.y + m.size.h, m.type).toBeLessThanOrEqual(1080);
      }
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('two devices adding people both keep theirs', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const laptop = await context.newPage();
      const phone = await context.newPage();
      await laptop.goto('/setup?step=people');
      await phone.goto('/setup?step=people');
      await laptop.getByPlaceholder('Name').fill('Anna');
      await next(laptop);
      await expect(laptop).toHaveURL(/step=look/);

      await phone.getByPlaceholder('Name').fill('Ben');
      await phone.keyboard.press('Enter');
      await next(phone);
      // The family changed meanwhile: the list comes back with both, and the answer is given again.
      await expect(phone.getByTestId('setup-people')).toContainText('Anna');
      await expect(phone.getByTestId('setup-people')).toContainText('Ben');
      await next(phone);
      await expect(phone).toHaveURL(/step=look/);
      const family = await (await phone.request.get('/api/family')).json() as { members: Array<{ name: string }> };
      expect(family.members.map((m) => m.name).sort()).toEqual(['Anna', 'Ben']);
    } finally {
      await context.close();
      await server.stop();
    }
  });

  test('the Home Screens Plus link keeps its word through setup', async ({ browser }) => {
    const { server, context } = await freshHub(browser);
    try {
      const page = await context.newPage();
      await page.goto('/editor?plus=on');
      await expect(page).toHaveURL(/\/setup\?plus=on$/);
      await page.getByRole('button', { name: 'Skip setup' }).click();
      await expect(page).toHaveURL(/\/editor/);
      await expect(page.getByText('Turn on Home Screens Plus on this hub?')).toBeVisible();
    } finally {
      await context.close();
      await server.stop();
    }
  });
});

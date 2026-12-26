import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig } from '../helpers/config-fixtures';

/**
 * Defaults › On your phone, "Add the app": the code and the address a phone
 * joins this Home Screens at, which is where the phone apps send people
 * ("open Settings, then On your phone. The code and the address are there.").
 *
 * The browser is told that `kitchen.local` is this computer, so the page is
 * really open at a home address, and nothing about addresses is stubbed
 * there. A hub in a container answers "I cannot tell" at
 * `/api/system/address`; that one answer is stubbed for the localhost case,
 * because these servers are not in one.
 */
test.use({ launchOptions: { args: ['--host-resolver-rules=MAP kitchen.local 127.0.0.1'] } });

const PAGE = '/editor/settings?section=defaults&page=phone';

test('On your phone: at a home address the app gets a code and that address in words', async ({ page, request, baseURL }) => {
  await putConfig(request, baseConfig());
  const port = new URL(baseURL).port;
  await page.goto(`http://kitchen.local:${port}${PAGE}`);

  // The words the phone apps send people by.
  await expect(page.getByRole('heading', { name: 'On your phone', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add the app', level: 2 })).toBeVisible();
  await expect(page.getByRole('heading', { name: "Or use the phone's browser", level: 2 })).toBeVisible();

  const app = page.getByTestId('phone-app');
  // As the app shows its own example: no "http://" in front.
  const addresses = app.getByTestId('phone-app-address');
  await expect(addresses.filter({ hasText: `kitchen.local:${port}` })).toHaveCount(1);
  for (const words of await addresses.allTextContents()) {
    expect(words).toMatch(/^(\d{1,3}(\.\d{1,3}){3}|[a-z0-9-]+\.local):\d+$/);
  }

  // The code holds the first address shown and nothing else.
  const first = await addresses.first().textContent();
  await expect(app.getByTestId('phone-app-code')).toHaveAttribute('data-link', `homescreens://join?at=http://${first}`);
  await expect(app.getByRole('img', { name: 'Code to scan with the Home Screens app' })).toBeVisible();

  // These servers have no password, so the phone is told there is none to type.
  const steps = app.getByTestId('phone-app-steps').getByRole('listitem');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(1)).toContainText('Use it at home');
  await expect(steps.nth(3)).toHaveText(/Tap Add it\. There is no password to type\./);
  await expect(page.getByTestId('phone-password')).toContainText('Off. A phone on your Wi-Fi joins the app with a tap');

  await expect(page.getByTestId('hub-address-unknown')).toHaveCount(0);
  await expect(page.getByTestId('phone-from-browser')).toHaveCount(0);
});

test('On your phone: at localhost on a hub that cannot tell its address, the notice stands in for the code', async ({ page, request }) => {
  await putConfig(request, baseConfig());
  await page.route('**/api/system/address', (route) => route.fulfill({ json: { origin: null, unknown: true, home: [] } }));
  await page.goto(PAGE);

  await expect(page.getByTestId('hub-address-unknown')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add the app', level: 2 })).toBeVisible();

  const app = page.getByTestId('phone-app');
  await expect(app.getByTestId('phone-app-no-address')).toBeVisible();
  // Nothing made from "localhost": no code, no address, and no steps that would point at them.
  await expect(app.getByTestId('phone-app-code')).toHaveCount(0);
  await expect(app.getByTestId('phone-app-address')).toHaveCount(0);
  await expect(app.getByTestId('phone-app-steps')).toHaveCount(0);
  await expect(page.getByText('homescreens://')).toHaveCount(0);
});

test('On your phone: a sidebar search for the app lands on its section', async ({ page, request }) => {
  await putConfig(request, baseConfig());
  await page.goto('/editor/settings?section=defaults&page=security');
  await page.getByPlaceholder('Search settings…').fill('add the app');
  await page.getByRole('button', { name: 'Add the app On your phone' }).click();
  await expect(page.getByRole('heading', { name: 'On your phone', level: 1 })).toBeVisible();
  await expect(page.locator('[data-field-id="onYourPhone.app"]')).toBeVisible();
});

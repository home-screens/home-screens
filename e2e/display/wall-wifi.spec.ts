import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';

// Wi-Fi setup on the wall's own touchscreen. The hub under test is on a
// network and has no Wi-Fi tool, so what it would answer with neither is
// stood in at the browser: the hub's address (none yet) and its Wi-Fi route.

const networks = [
  { ssid: 'Maple Street', bars: 4, secured: true, security: 'WPA2' },
  { ssid: 'Nguyen Family', bars: 3, secured: true, security: 'WPA2' },
  { ssid: 'HP-Print-3A', bars: 2, secured: false, security: 'Open' },
];

interface Hub { online: boolean; joins: Array<Record<string, unknown>>; refuseFirst: boolean }

async function offNetworkHub(page: Page, hub: Hub) {
  await page.route('**/api/system/address', (route) => route.fulfill({
    json: hub.online ? { origin: 'http://192.168.1.50:3000', home: [] } : { origin: null, home: [] },
  }));
  await page.route('**/api/display/wifi', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { networks } });
    hub.joins.push(route.request().postDataJSON() as Record<string, unknown>);
    if (hub.refuseFirst && hub.joins.length === 1) return route.fulfill({ status: 502, json: { error: 'refused', code: 'wifi.wrongPassword' } });
    hub.online = true;
    return route.fulfill({ json: { ok: true } });
  });
}

const key = (page: Page, name: string) => page.locator(`[data-testid="wall-keyboard"] [data-key="${name}"]`);
async function type(page: Page, text: string) {
  for (const char of text) await key(page, char).click();
}

test.beforeEach(async ({ request }) => {
  const current = await request.get('/api/config');
  const config = await current.json() as { screens: unknown[] };
  const saved = await request.put('/api/config', { headers: { 'X-Config-Revision': current.headers()['x-config-revision'] ?? '' }, data: { ...config, screens: [] } });
  expect(saved.ok()).toBe(true);
});

test('a hub with no network offers Wi-Fi setup on its own screen and keeps the wifi.txt way', async ({ page }) => {
  await offNetworkHub(page, { online: false, joins: [], refuseFirst: false });
  await page.goto('/display');
  await expect(page.getByTestId('empty-display-headline')).toHaveText('Not on your home network yet');
  await expect(page.getByTestId('empty-display-wifi')).toHaveText('Set up Wi-Fi');
  await expect(page.getByTestId('empty-display-hint')).toContainText('wifi.txt');
  await expect(page.getByTestId('empty-display-help')).toHaveText('homescreens.dev/docs/troubleshooting');
});

test('a wrong password comes back with what was typed, and the right one joins', async ({ page }) => {
  const hub: Hub = { online: false, joins: [], refuseFirst: true };
  await offNetworkHub(page, hub);
  await page.goto('/display');
  await page.getByTestId('empty-display-wifi').click();
  await expect(page.getByTestId('wall-wifi-network')).toHaveCount(3);
  await page.getByTestId('wall-wifi-network').first().click();
  await expect(page.getByTestId('wall-wifi-title')).toHaveText('Password for Maple Street');

  // Join does nothing until the password is long enough to be one.
  await expect(key(page, 'action')).toHaveAttribute('aria-disabled', 'true');
  await key(page, 'shift').click();
  await type(page, 'Blue');
  // Shift was for one letter.
  await expect(page.getByTestId('wall-wifi-password-words')).toHaveText('Blue');
  await key(page, 'numbers').click();
  await type(page, '#42{}');
  await expect(page.getByTestId('wall-wifi-password-words')).toHaveText('Blue#42{}');
  await expect(key(page, 'action')).not.toHaveAttribute('aria-disabled', 'true');
  await key(page, 'action').click();

  await expect(page.getByTestId('wall-wifi-error')).toContainText("wasn't accepted");
  await expect(page.getByTestId('wall-wifi-password-words')).toHaveText('Blue#42{}');
  await page.getByTestId('wall-wifi-hide').click();
  await expect(page.getByTestId('wall-wifi-password-words')).not.toContainText('Blue');
  await key(page, 'action').click();

  await expect(page.getByTestId('wall-wifi')).toBeHidden();
  await expect(page.getByTestId('empty-display-joined')).toHaveText('On Maple Street');
  await expect(page.getByTestId('empty-display-origin')).toHaveText('http://192.168.1.50:3000');
  expect(hub.joins).toHaveLength(2);
  expect(hub.joins[1]).toMatchObject({ ssid: 'Maple Street', password: 'Blue#42{}', hidden: false });
});

test('a network with no password joins at a tap, and one that is not listed is typed by name', async ({ page }) => {
  const hub: Hub = { online: false, joins: [], refuseFirst: false };
  await offNetworkHub(page, hub);
  await page.goto('/display');
  await page.getByTestId('empty-display-wifi').click();
  await page.getByTestId('wall-wifi-other').click();
  await expect(page.getByTestId('wall-wifi-title')).toHaveText('What is your Wi-Fi called?');
  await type(page, 'attic');
  await key(page, 'action').click();
  await expect(page.getByTestId('wall-wifi-title')).toHaveText('Password for attic');
  await page.getByTestId('wall-wifi-back').click();
  await page.getByTestId('wall-wifi-back').click();
  await page.getByTestId('wall-wifi-network').nth(2).click();
  await expect(page.getByTestId('wall-wifi')).toBeHidden();
  expect(hub.joins).toEqual([{ ssid: 'HP-Print-3A', security: 'Open', hidden: false }]);
});

test('a network typed by name can be one with no password, and its security is left to the hub', async ({ page }) => {
  const hub: Hub = { online: false, joins: [], refuseFirst: false };
  await offNetworkHub(page, hub);
  await page.goto('/display');
  await page.getByTestId('empty-display-wifi').click();
  await page.getByTestId('wall-wifi-other').click();
  await type(page, 'guest');
  await key(page, 'action').click();
  await expect(page.getByTestId('wall-wifi-title')).toHaveText('Password for guest');
  await page.getByTestId('wall-wifi-open').click();
  await expect(page.getByTestId('wall-wifi')).toBeHidden();
  // No security is sent for a typed name: the hub looks it up.
  expect(hub.joins).toEqual([{ ssid: 'guest', hidden: true }]);
});

test('a hub that is on the network refuses Wi-Fi setup from its own screen', async ({ request }) => {
  // The rule that keeps this route shut to everybody at home and outside:
  // it answers only while the hub has no network at all.
  const look = await request.get('/api/display/wifi');
  expect([403, 409]).toContain(look.status());
  expect((await look.json() as { code: string }).code).toMatch(/^wifi\./);
  const join = await request.post('/api/display/wifi', { data: { ssid: 'Anything', password: 'password123' } });
  expect([403, 409]).toContain(join.status());
});

test('a wall with something on it offers Wi-Fi only after two minutes with no network', async ({ page, request }) => {
  const current = await request.get('/api/config');
  const config = await current.json() as { screens: unknown[] };
  await request.put('/api/config', {
    headers: { 'X-Config-Revision': current.headers()['x-config-revision'] ?? '' },
    data: { ...config, screens: [{ id: 's1', name: 'Home', backgroundImage: '', backgroundRotation: { enabled: false, query: '', intervalMinutes: 60 }, modules: [{ id: 'clock-1', type: 'clock', position: { x: 90, y: 200 }, size: { w: 900, h: 400 }, zIndex: 1, config: {}, style: {} }] }] },
  });
  const hub: Hub = { online: true, joins: [], refuseFirst: false };
  await offNetworkHub(page, hub);
  await page.clock.install();
  await page.goto('/display');
  await page.clock.runFor(5_000);
  await expect(page.getByTestId('lost-wifi-chip')).toHaveCount(0);
  hub.online = false;
  await page.clock.runFor(95_000);
  await expect(page.getByTestId('lost-wifi-chip')).toHaveCount(0);
  await page.clock.runFor(90_000);
  await expect(page.getByTestId('lost-wifi-chip')).toContainText('No Wi-Fi');
  await page.getByTestId('lost-wifi-chip').click();
  await page.clock.runFor(1_000);
  await page.getByTestId('wall-wifi-network').nth(2).click();
  await page.clock.runFor(2_000);
  await expect(page.getByTestId('wall-wifi')).toHaveCount(0);
  await expect(page.getByTestId('lost-wifi-chip')).toHaveCount(0);
});

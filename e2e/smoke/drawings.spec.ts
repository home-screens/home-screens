import { test, expect } from '../fixtures';

const SCRIPTED = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/>'
  + '<script>document.documentElement.setAttribute("data-ran", "yes")</script></svg>';

test('a drawing somebody uploaded runs no script when it is opened by itself', async ({ page, request }) => {
  const sent = await request.post('/api/backgrounds', {
    multipart: { file: { name: 'scripted.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SCRIPTED) } },
  });
  expect(sent.status()).toBe(201);
  await page.goto('/api/backgrounds/serve?file=scripted.svg');
  await expect(page.locator('rect')).toHaveCount(1);
  expect(await page.locator('svg').getAttribute('data-ran')).toBeNull();
});

/** The library is in `public`, so what is there when the hub starts has a second address. */
test('the second address of a drawing lets nothing run either', async ({ request }) => {
  const plain = await request.get('/backgrounds/default.svg');
  expect(plain.status()).toBe(200);
  expect(plain.headers()['content-security-policy']).toMatch(/^default-src 'none';.*sandbox$/);
});

import { test, expect } from '../fixtures';

// The phone app's web view cannot hold a page to its own Home Screens by
// itself, so the pages it shows say it themselves. next.config.mjs lists the
// rule for every page first and the one for these after it, and counts on the
// last one that matches being the one that is sent. This asks a built hub.

const PHONE_PAGES = ['/remote', '/remote?tab=calendar', '/chores', '/login', '/login?from=%2Fremote&needs=password'];
const OTHER_PAGES = ['/', '/display', '/editor'];

const policyOf = (header: string) => new Map(header.split(';').map((part) => part.trim().split(' ')).map(([name, ...sources]) => [name, sources]));

for (const url of PHONE_PAGES) {
  test(`${url} is sent one policy, which keeps what it asks for to this hub`, async ({ request }) => {
    const res = await request.get(url, { headers: { accept: 'text/html' } });
    expect(res.status()).toBe(200);
    // One header and one policy in it: two would both be held to, and a second one from the rule for every page would not show here.
    const sent = res.headersArray().filter(({ name }) => name.toLowerCase() === 'content-security-policy').map(({ value }) => value);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain(',');
    const policy = policyOf(sent[0]);
    expect(policy.get('default-src')).toEqual(["'self'"]);
    expect(policy.get('connect-src')).toEqual(["'self'"]);
    for (const name of ['manifest-src', 'worker-src', 'base-uri', 'form-action']) expect(policy.get(name), name).toEqual(["'self'"]);
    for (const name of ['frame-src', 'object-src']) expect(policy.get(name), name).toEqual(["'none'"]);
    expect(policy.get('media-src')).toEqual(["'self'", 'blob:']);
    expect(policy.get('font-src')).toEqual(["'self'", 'data:']);
    // The one picture from elsewhere is the painting on a wall, over https from the two addresses it comes from.
    expect(policy.get('img-src')).toEqual(["'self'", 'blob:', 'data:', 'https://commons.wikimedia.org', 'https://upload.wikimedia.org']);
    const elsewhere = [...policy].flatMap(([name, sources]) => sources.filter((source) => /^(?:https?|wss?):/.test(source)).map((source) => `${name} ${source}`));
    expect(elsewhere).toEqual(['img-src https://commons.wikimedia.org', 'img-src https://upload.wikimedia.org']);
  });
}

test('the wall and the editor keep the policy they had', async ({ request }) => {
  for (const url of OTHER_PAGES) {
    const res = await request.get(url, { headers: { accept: 'text/html' } });
    const policy = policyOf(res.headers()['content-security-policy']);
    expect(policy.get('img-src'), url).toContain('https:');
    expect(policy.get('connect-src'), url).toContain('https:');
    expect(policy.has('form-action'), url).toBe(false);
  }
});

test('the phone\'s pages load in a browser with nothing refused by their policy', async ({ page }) => {
  const refused: string[] = [];
  page.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) refused.push(message.text()); });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (event) => console.error(`Content Security Policy: ${event.violatedDirective} ${event.blockedURI}`)));
  for (const url of ['/remote', '/chores', '/login']) {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    // This hub has no password, so its sign-in page goes on to the editor, by a whole page load.
    expect(new URL(page.url()).pathname, url).toBe(url === '/login' ? '/editor' : url);
  }
  expect(refused).toEqual([]);
});

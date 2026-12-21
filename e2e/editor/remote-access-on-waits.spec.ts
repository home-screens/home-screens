import { test, expect } from '../fixtures';
import { startFakeRemoteService } from '../helpers/fake-remote-service';
import { getFreePort } from '../helpers/server';
import { doorIsOpen, helpersRunning, launchOnHub, linkedAndReady, readStatus } from '../helpers/remote-access-on';

/**
 * The two steps of turning remote access on that fail only by waiting: a
 * helper that starts and never connects (a minute and a half), and an
 * address that never answers from outside (three minutes). Two hubs wait
 * side by side so the file takes the longer wait, not both.
 */

test.use({ isolateFamily: false });

test('a helper that never connects, and an address that never answers, each give up with their own words and leave nothing running', async ({ browser }) => {
  test.setTimeout(330_000);
  const [neverConnects, neverAnswers] = await Promise.all([startFakeRemoteService(), startFakeRemoteService()]);
  const [first, second] = await Promise.all([launchOnHub(neverConnects, 1), launchOnHub(neverAnswers, 2)]);
  const contexts = await Promise.all([first, second].map((hub) => browser.newContext({ baseURL: hub.server.baseURL })));
  try {
    const [one, two] = await Promise.all(contexts.map((context) => context.newPage()));
    await linkedAndReady(one.request, first, neverConnects);
    await linkedAndReady(two.request, second, neverAnswers);
    neverConnects.helper = 'never';
    // An address nothing answers at: the helper connects, and the hub's own try never comes back.
    neverAnswers.standing = { subscribed: true, address: `http://127.0.0.1:${await getFreePort()}`, next: 'setUp' };
    await expect.poll(async () => (await readStatus(two.request)).linked?.step, { timeout: 30_000 }).toBe('ready');

    expect((await one.request.post('/api/remote-access/on')).status()).toBe(200);
    expect((await two.request.post('/api/remote-access/on')).status()).toBe(200);
    await one.goto('/editor/settings?section=defaults&page=remoteAccess');
    await two.goto('/editor/settings?section=defaults&page=remoteAccess');

    // While they wait, each page shows the step it is on.
    await expect(one.getByTestId('remote-access-step-start')).toHaveAttribute('data-step-state', 'doing', { timeout: 15_000 });
    await expect(two.getByTestId('remote-access-step-try')).toHaveAttribute('data-step-state', 'doing', { timeout: 15_000 });
    await expect(two.getByText('A new address can take a minute or two to start working.')).toBeVisible();
    expect(helpersRunning(second)).toHaveLength(1);

    await expect(one.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'failed', { timeout: 120_000 });
    await expect(one.getByTestId('remote-access-notice-failed-notConnected')).toContainText('The remote access helper couldn\'t connect');
    await expect(one.getByTestId('remote-access-step-start')).toHaveAttribute('data-step-state', 'failed');
    expect(helpersRunning(first)).toEqual([]);
    expect(await doorIsOpen(first)).toBe(false);

    await expect(two.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'failed', { timeout: 220_000 });
    await expect(two.getByTestId('remote-access-notice-failed-notAnswering')).toContainText('Your address isn\'t answering from outside yet');
    await expect(two.getByTestId('remote-access-step-try')).toHaveAttribute('data-step-state', 'failed');
    expect(helpersRunning(second)).toEqual([]);
    expect(await doorIsOpen(second)).toBe(false);

    // Cancelling a wait under way is the other way out, tried on the first hub.
    neverConnects.helper = 'never';
    await one.getByTestId('remote-access-try-again').click();
    await expect(one.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'settingUp', { timeout: 15_000 });
    await one.getByTestId('remote-access-cancel-turn-on').click();
    await expect(one.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'ready', { timeout: 15_000 });
    await expect.poll(() => helpersRunning(first).length).toBe(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await Promise.all([first.server.stop(), second.server.stop()]);
    await Promise.all([neverConnects.close(), neverAnswers.close()]);
  }
});

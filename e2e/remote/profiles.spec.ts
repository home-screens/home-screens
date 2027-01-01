import { test, expect } from '../fixtures';
import { getConfig, postHeartbeat, putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import type { ScreenConfiguration } from '@/types/config';

/** Single-display config with two profiles, each scoped to one screen. */
function profileConfig(activeProfile?: string): ScreenConfiguration {
  const cfg = baseConfig({
    screens: [
      makeScreen('s1', 'Screen One', [textModule('SCREEN ONE')]),
      makeScreen('s2', 'Screen Two', [textModule('SCREEN TWO')]),
    ],
    settings: activeProfile ? { activeProfile } : {},
  }) as ScreenConfiguration & { profiles?: unknown };
  cfg.profiles = [
    { id: 'p1', name: 'Morning', screenIds: ['s1'] },
    { id: 'p2', name: 'Evening', screenIds: ['s2'] },
  ];
  return cfg;
}

test('the profile switcher activates a profile and persists it to config', async ({ page, request }) => {
  await putConfig(request, profileConfig());
  await page.goto('/remote?tab=control');

  await expect(page.getByRole('button', { name: 'Morning' })).toBeVisible();
  await page.getByRole('button', { name: 'Evening' }).click();

  await expect
    .poll(async () => (await getConfig(request)).settings.activeProfile)
    .toBe('p2');
});

test('the switcher offers All screens, never toggles off silently, and says what it did', async ({ page, request }) => {
  await putConfig(request, profileConfig('p1'));
  // The display's own heartbeat beats the page-load profile, and the hub keeps
  // the last one in memory across tests in this worker. Another spec's
  // heartbeat (activeProfile null by default) would press All screens here.
  await postHeartbeat(request, { activeProfile: 'p1' });
  await page.goto('/remote?tab=control');

  // Scoped to the switcher: the confirmation toast is a button too, and its
  // text names the profile.
  const chips = page.getByTestId('profile-switcher');
  const morning = chips.getByRole('button', { name: /Morning/ });
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
  // Tapping the active chip is a no-op: no request, no silent "none".
  await morning.click();
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
  expect((await getConfig(request)).settings.activeProfile).toBe('p1');

  await chips.getByRole('button', { name: 'Evening' }).click();
  await expect(page.getByTestId('remote-toast')).toHaveText('The wall switched to Evening');
  await expect(chips.getByRole('button', { name: /Evening/ })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await getConfig(request)).settings.activeProfile).toBe('p2');

  // "All screens" is the explicit way to run with no profile.
  await chips.getByRole('button', { name: 'All screens' }).click();
  await expect(page.getByTestId('remote-toast')).toHaveText('The wall is showing all screens');
  await expect.poll(async () => (await getConfig(request)).settings.activeProfile).toBeUndefined();
});

test('a heartbeat reporting no profile beats the page-load profile', async ({ page, request }) => {
  // Morning was active when the page loaded, then the display reports it is
  // running with no profile. That null is a real answer, not missing data:
  // the switcher must show All screens and let Morning be picked again.
  await putConfig(request, profileConfig('p1'));
  await postHeartbeat(request, { activeProfile: 'p1' });
  await page.goto('/remote?tab=control');
  const chips = page.getByTestId('profile-switcher');
  await expect(chips.getByRole('button', { name: /Morning/ })).toHaveAttribute('aria-pressed', 'true');

  await postHeartbeat(request, { activeProfile: null });
  await expect(chips.getByRole('button', { name: /All screens/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(chips.getByRole('button', { name: 'Morning' })).toHaveAttribute('aria-pressed', 'false');

  await chips.getByRole('button', { name: 'Morning' }).click();
  await expect(page.getByTestId('remote-toast')).toHaveText('The wall switched to Morning');
  await expect(chips.getByRole('button', { name: /Morning/ })).toHaveAttribute('aria-pressed', 'true');
});

test('a scheduled profile is shown as running, and a pick waits for it', async ({ page, request }) => {
  // Evening is the saved pick, but the wall reports Morning on its schedule.
  // The phone used to tick Evening, and a tap claimed a switch that the
  // schedule overrode.
  await putConfig(request, profileConfig('p2'));
  await postHeartbeat(request, { activeProfile: 'p1', profileScheduled: true });
  await page.goto('/remote?tab=control');
  const chips = page.getByTestId('profile-switcher');
  await expect(chips.getByRole('button', { name: /Morning/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('profile-scheduled-note'))
    .toHaveText('Morning is on a schedule right now. What you pick here starts when it ends.');

  await chips.getByRole('button', { name: 'All screens' }).click();
  await expect(page.getByTestId('remote-toast')).toHaveText('The wall will show all screens when Morning ends');
  await expect.poll(async () => (await getConfig(request)).settings.activeProfile).toBeUndefined();
  await expect(chips.getByRole('button', { name: /Morning/ })).toHaveAttribute('aria-pressed', 'true');
});

test('the display resolves the active profile screens', async ({ page, request }) => {
  // p2 (Evening) is scoped to s2 only, so the display must show s2 and hide s1.
  await putConfig(request, profileConfig('p2'));
  // Drain any command left in the default queue (__default__) by an earlier
  // same-worker test (e.g. a broadcast sleep). A real kiosk polling here would
  // otherwise consume it, go asleep/reload, and poison downstream tests.
  await request.get('/api/display/commands');
  await page.goto('/display');

  await expect(page.getByText('SCREEN TWO')).toBeVisible();
  await expect(page.getByText('SCREEN ONE')).toBeHidden();
});

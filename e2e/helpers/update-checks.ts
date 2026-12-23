import type { Page } from '@playwright/test';

/** What GET /api/system/version answers on a hub that runs the newest release. */
export const NO_UPDATE = {
  current: '1.2.3',
  currentCommit: 'abc1234',
  currentChannel: 'stable',
  updateChannel: 'stable',
  latest: '1.2.3',
  latestCommit: 'abc1234',
  updateAvailable: false,
  isDowngrade: false,
  requiredStepFor: null,
  missingStep: null,
  blockedDowngrade: null,
  installedVia: 'git',
  branch: 'main',
  tags: [{ tag: 'v1.2.3', version: '1.2.3', commit: 'abc1234' }],
  upgradeRunning: false,
  lastFailedUpdate: null,
  localSchema: 13,
  autoUpdate: { enabled: false, lastRun: null, nextRun: null, today: '2026-09-22' },
};

/** Answer both of the editor's update checks with nothing new. */
export async function stubUpdateChecks(page: Page): Promise<void> {
  await page.route('**/api/system/version**', (route) => route.fulfill({ json: NO_UPDATE }));
  await page.route('**/api/plugins/registry', (route) =>
    route.fulfill({ json: { schemaVersion: 1, lastUpdated: '2026-01-01', plugins: [] } }),
  );
}

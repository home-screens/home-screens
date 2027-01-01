import { openBackupRows } from '../helpers/editor';
import { test, expect } from '../fixtures';
import type { Page, Route } from '@playwright/test';
import { getConfig, putConfig } from '../helpers/api';
import { baseConfig } from '../helpers/config-fixtures';

/**
 * UI smoke tests for the Network and System settings pages
 * (`?section=defaults&page=network` / `&page=system`).
 *
 * These pages talk exclusively to the api/system routes, which on a real Pi
 * shell out to nmcli, systemctl, reboot, the upgrade pipeline, etc. The
 * CI/dev box has no such hardware and MUST NEVER run a power/upgrade/wifi
 * command, so every one of these tests installs a blanket catch-all
 * interceptor (`setupSystemStubs`) that fulfills every api/system request at
 * the browser boundary. Because Playwright matches route handlers
 * last-registered-first, the catch-all is registered FIRST and each specific
 * stub registered AFTER it wins for its own path: the catch-all only ever
 * fires for a route a test forgot to stub, and it records that fact so
 * `assertNoRealSystemCall` can flag it. Net effect: the real Next server never
 * receives a single system call.
 *
 * The low-level command logic (nmcli parsing, power/upgrade guards) already has
 * Vitest coverage; this suite covers only the rendered UI layer.
 */

/* ─── Stub response fixtures ───────────────────────────────────────────── */

const NETWORK_OVERVIEW = {
  available: true,
  hostname: 'home-screens',
  interfaces: [
    {
      device: 'wlan0',
      type: 'wifi',
      state: 'connected',
      connection: 'HomeNet',
      connectionUuid: 'uuid-wlan0',
      hwAddress: 'aa:bb:cc:dd:ee:ff',
      ipv4: { address: '192.168.1.50', prefix: 24, gateway: '192.168.1.1', dns: ['1.1.1.1'], method: 'auto' },
      wifi: { ssid: 'HomeNet', signal: 72, frequency: 2437, security: 'WPA2' },
      driver: 'brcmfmac',
      isManagementInterface: false,
    },
  ],
};

const SCAN_RESULTS = [
  { ssid: 'HomeNet', bssid: 'aa:bb:cc:dd:ee:01', signal: 80, frequency: 2437, security: 'WPA2', inUse: true, saved: true },
  { ssid: 'Neighbor Wi-Fi', bssid: 'aa:bb:cc:dd:ee:02', signal: 45, frequency: 5180, security: 'WPA2', inUse: false, saved: false },
  { ssid: 'OpenCafe', bssid: 'aa:bb:cc:dd:ee:03', signal: 30, frequency: 2412, security: '', inUse: false, saved: false },
];

const SAVED_NETWORKS = [
  { id: 'uuid-wlan0', name: 'HomeNet', ssid: 'HomeNet', autoconnect: true, lastUsed: 'never' },
  { id: 'uuid-cafe', name: 'Cafe', ssid: 'Cafe', autoconnect: false, lastUsed: 'never' },
];

const DIAGNOSTICS = {
  available: true,
  gateway: { ip: '192.168.1.1', reachable: true, latencyMs: 2 },
  internet: { ip: '1.1.1.1', reachable: true, latencyMs: 15 },
  watchdog: { active: true, lastRun: null },
};

const VERSION_UP_TO_DATE = {
  current: '1.2.3',
  currentCommit: 'abc1234',
  currentChannel: 'stable',
  updateChannel: 'stable',
  // A current install resolves its own release as the newest.
  latest: '1.2.3',
  latestCommit: 'abc1234',
  updateAvailable: false,
  isDowngrade: false,
  requiredStepFor: null,
  missingStep: null,
  blockedDowngrade: null,
  installedVia: 'git',
  branch: 'main',
  tags: [
    { tag: 'v1.2.3', version: '1.2.3', commit: 'abc1234' },
    { tag: 'v1.2.2', version: '1.2.2', commit: 'def5678' },
  ],
  upgradeRunning: false,
  lastFailedUpdate: null,
  localSchema: 13,
  autoUpdate: { enabled: false, lastRun: null, nextRun: null, today: '2026-09-22' },
};

/** The newest release declares a floor this device has not reached, so the
 * floor is what is offered and the newest waits behind it. */
const VERSION_STEP_REQUIRED = {
  ...VERSION_UP_TO_DATE,
  latest: '1.2.5',
  latestCommit: 'eee1111',
  updateAvailable: true,
  requiredStepFor: '2.0.0',
  tags: [
    { tag: 'v2.0.0', version: '2.0.0', commit: '', requires: ['1.2.5'], schema: 13 },
    { tag: 'v1.2.5', version: '1.2.5', commit: 'eee1111', schema: 13 },
    { tag: 'v1.2.3', version: '1.2.3', commit: 'abc1234' },
    // An older release that declares it reads a schema below this device's.
    { tag: 'v1.1.0', version: '1.1.0', commit: 'bbb2222', schema: 9 },
  ],
};

/** The floor the newest release needs has no release of its own. */
const VERSION_STEP_MISSING = {
  ...VERSION_UP_TO_DATE,
  latest: null,
  latestCommit: null,
  requiredStepFor: '2.0.0',
  missingStep: '1.2.5',
  tags: [{ tag: 'v2.0.0', version: '2.0.0', commit: '', requires: ['1.2.5'] }],
};

/** A step back was withheld because that release cannot read the saved settings. */
const VERSION_DOWNGRADE_BLOCKED = {
  ...VERSION_UP_TO_DATE,
  latest: null,
  latestCommit: null,
  current: '2.0.0',
  blockedDowngrade: '1.2.3',
  localSchema: 20,
  tags: [{ tag: 'v1.2.3', version: '1.2.3', commit: 'abc1234', schema: 13 }],
};

/** The release lookup got no answer (GitHub unreachable), so nothing resolved. */
const VERSION_CHECK_FAILED = {
  ...VERSION_UP_TO_DATE,
  latest: null,
  latestCommit: null,
  tags: [],
};

/** An update this boot installed changed what the wall only picks up at a restart. */
const VERSION_RESTART_NEEDED = {
  ...VERSION_UP_TO_DATE,
  restartNeeded: { reasons: ['session-packages', 'launcher'], tag: 'v1.2.3', at: '2026-09-27T12:00:00Z' },
};

/** finalize-deploy put the previous tree back after a release never started. */
const VERSION_AFTER_FAILED_UPDATE = {
  ...VERSION_UP_TO_DATE,
  lastFailedUpdate: { tag: 'v2.0.0', reason: 'did-not-start', wentBackTo: '1.2.3', at: '2026-09-18T10:00:00Z' },
};

const VERSION_UPDATE_AVAILABLE = {
  ...VERSION_UP_TO_DATE,
  latest: '1.3.0',
  latestCommit: 'aaa9999',
  updateAvailable: true,
};

const CHANGELOG = {
  releases: [
    {
      tag: 'v1.2.3',
      name: 'v1.2.3',
      body: '## New\n\n- A long feature line that would be clipped by the old three-line preview.\n- A second feature, with `code` and a [link](https://example.com/docs).\n\n## Fixed\n\n- A bug fix.',
      published: '2026-07-02T12:00:00Z',
      url: 'https://github.com/home-screens/home-screens/releases/tag/v1.2.3',
    },
    {
      tag: 'v1.2.2',
      name: 'v1.2.2',
      body: '## Fixed\n\n- An earlier fix.',
      published: '2026-06-01T12:00:00Z',
      url: 'https://github.com/home-screens/home-screens/releases/tag/v1.2.2',
    },
  ],
};

const BACKUPS = {
  backups: [
    // Named the way upgrade.sh names them: the running version, then a UTC stamp.
    { name: 'config-v1.2.2-20260701-120000.json', size: 4096, modified: '2026-07-01T12:00:00Z' },
    // The copy upgrade.sh pins before the first early-access or test build.
    { name: 'last-stable-config.json', size: 4096, modified: '2026-06-30T12:00:00Z' },
  ],
};

/** A nightly build whose owner picked the normal channel again: the
 * channel's newest is below what is running, so the offer is a step back. */
const VERSION_DOWNGRADE = {
  ...VERSION_UP_TO_DATE,
  current: '1.3.0-dev.20260908',
  currentChannel: 'nightly',
  latest: '1.2.3',
  latestCommit: 'abc1234',
  updateAvailable: true,
  isDowngrade: true,
};

const VERSION_BETA_AVAILABLE = {
  ...VERSION_UP_TO_DATE,
  updateChannel: 'beta',
  latest: '1.3.0-beta.1',
  latestCommit: 'ccc7777',
  updateAvailable: true,
};

const VERSION_NIGHTLY_AVAILABLE = {
  ...VERSION_UP_TO_DATE,
  updateChannel: 'nightly',
  latest: '1.2.4-dev.20260908',
  latestCommit: 'bbb8888',
  updateAvailable: true,
};

/* ─── Stub harness ─────────────────────────────────────────────────────── */

interface SystemStubHandle {
  /** Requests that fell through to the catch-all (i.e. a test forgot to stub them). */
  unstubbed: string[];
  /** POST bodies captured per path, so a test can assert what the UI sent. */
  posted: Record<string, unknown[]>;
  /**
   * Count of GET /api/system/network/confirm calls. The RollbackOverlay is
   * dismissed by its parent the instant it resolves (its confirmed/reverted
   * screens never stay mounted long enough to assert on), so a test proves the
   * overlay ran by observing that it polled this endpoint.
   */
  confirmPolls: number;
}

type Overrides = {
  network?: unknown;
  version?: unknown;
  /** Response body for PUT /api/system/network/ip: a test returns a rollbackId here to drive the RollbackOverlay. */
  ip?: unknown;
  /** GET /api/system/network/confirm `pending` flag; `false` reports no pending rollback, driving the auto-revert branch. */
  confirmPending?: boolean;
  /** Response body for GET /api/system/changelog. Defaults to no releases. */
  changelog?: unknown;
};

/**
 * Install the blanket system interceptor plus every specific stub the two
 * pages touch. Returns a handle a test can inspect to prove no real command
 * ran and to check what the UI POSTed.
 */
async function setupSystemStubs(page: Page, overrides: Overrides = {}): Promise<SystemStubHandle> {
  const handle: SystemStubHandle = { unstubbed: [], posted: {}, confirmPolls: 0 };

  const record = (route: Route) => {
    const req = route.request();
    if (req.method() === 'POST' || req.method() === 'DELETE' || req.method() === 'PUT') {
      const path = new URL(req.url()).pathname;
      let body: unknown = null;
      try {
        body = req.postDataJSON();
      } catch {
        body = req.postData();
      }
      (handle.posted[path] ??= []).push(body);
    }
  };

  // Catch-all safety net: registered FIRST so every specific stub below wins
  // for its own path. Anything landing here is a route a test failed to stub;
  // we still fulfill it so the real server is never hit, and record it.
  await page.route('**/api/system/**', (route) => {
    handle.unstubbed.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: {} });
  });

  // Network overview (polled on mount + every 10s)
  await page.route('**/api/system/network', (route) =>
    route.fulfill({ json: overrides.network ?? NETWORK_OVERVIEW }),
  );

  // Wi-Fi scan (has ?iface= query)
  await page.route('**/api/system/network/wifi/scan**', (route) =>
    route.fulfill({ json: SCAN_RESULTS }),
  );

  // Saved networks: GET lists, DELETE forgets
  await page.route('**/api/system/network/wifi/saved**', (route) => {
    record(route);
    if (route.request().method() === 'DELETE') return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: SAVED_NETWORKS });
  });

  // Connect / disconnect
  await page.route('**/api/system/network/wifi/connect', (route) => {
    record(route);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/system/network/wifi/disconnect', (route) => {
    record(route);
    return route.fulfill({ json: { ok: true } });
  });

  // Diagnostics
  await page.route('**/api/system/network/diagnostics', (route) =>
    route.fulfill({ json: DIAGNOSTICS }),
  );

  // Device name change (PUT)
  await page.route('**/api/system/network/hostname', (route) => {
    record(route);
    return route.fulfill({ json: { ok: true } });
  });

  // Static-IP apply (PUT). The response is test-configurable so a test can
  // return a rollbackId and drive the RollbackOverlay confirm/revert flow.
  await page.route('**/api/system/network/ip', (route) => {
    record(route);
    return route.fulfill({ json: overrides.ip ?? { ok: true } });
  });

  // Rollback verification endpoint: GET reports the pending state the overlay
  // polls, POST confirms the change. `confirmPending: false` makes the GET
  // report no pending rollback, which is exactly how the real server signals
  // that connectivity was lost and the change was auto-reverted, so the revert
  // branch is driven deterministically through the same mechanism, no fake
  // timers required.
  await page.route('**/api/system/network/confirm', (route) => {
    record(route);
    if (route.request().method() === 'POST') {
      return route.fulfill({ json: { ok: true } });
    }
    handle.confirmPolls += 1;
    if (overrides.confirmPending === false) {
      return route.fulfill({ json: { pending: false } });
    }
    return route.fulfill({ json: { pending: true, rollbackId: 'rb-e2e', remainingMs: 45_000 } });
  });

  // System page routes
  await page.route('**/api/system/version**', (route) =>
    route.fulfill({ json: overrides.version ?? VERSION_UP_TO_DATE }),
  );
  // Asked on every editor load, beside the version.
  await page.route('**/api/system/update-notification', (route) =>
    route.fulfill({ json: { lastDismissedVersion: null } }),
  );
  // Not a Raspberry Pi: its own updates have raspberry-pi-updates.spec.ts.
  await page.route('**/api/system/system-update**', (route) => route.fulfill({ json: { supported: false } }));
  await page.route('**/api/system/backups', (route) => {
    record(route);
    if (route.request().method() === 'POST') return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: BACKUPS });
  });
  await page.route('**/api/system/changelog**', (route) =>
    route.fulfill({ json: overrides.changelog ?? { releases: [] } }),
  );
  // Power: stubbed as a hard safety net. Tests only exercise restart-service.
  await page.route('**/api/system/power', (route) => {
    record(route);
    return route.fulfill({ json: { ok: true, message: 'Service restart scheduled' } });
  });

  // Version rollback trigger (POST): the UpgradeModal fires this after the
  // Version History confirm dialog. A real trigger would checkout an old tag
  // and restart; the stub records the tag and returns ok.
  await page.route('**/api/system/rollback', (route) => {
    record(route);
    return route.fulfill({ json: { ok: true } });
  });
  // SSE progress stream the UpgradeModal opens via EventSource. Fulfilled
  // locally (never the real server) with an inert idle event. The modal
  // renders its header synchronously, which is all the rollback test asserts,
  // so we don't need to script a full progress sequence.
  await page.route('**/api/system/status', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: progress\ndata: {"step":"idle","progress":0,"message":""}\n\n',
    }),
  );

  return handle;
}

/** No `/api/system/**` request should have fallen through to the catch-all. */
function assertNoRealSystemCall(handle: SystemStubHandle) {
  expect(handle.unstubbed, `unstubbed system routes hit the catch-all: ${handle.unstubbed.join(', ')}`).toEqual([]);
}

/* ─── Network page ─────────────────────────────────────────────────────── */

test.describe('Defaults › Network', () => {
  test('renders interfaces, hostname, and diagnostics from the stubbed overview', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    // Interface card from the overview stub. ('wlan0' also appears in the
    // WifiScan "Scanning wlan0" hint, so match the interface span exactly.)
    await expect(page.getByText('wlan0', { exact: true })).toBeVisible();
    await expect(page.getByText('Connected to "HomeNet" (192.168.1.50)')).toBeVisible();
    await expect(page.getByRole('button', { name: 'IP settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();

    // Device name section pre-filled from overview.
    await expect(page.getByRole('heading', { name: 'Device name' })).toBeVisible();

    // Diagnostics section renders its Test Connection button without error.
    await expect(page.getByRole('button', { name: 'Test connection' })).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('WifiScanSection lists stubbed networks after a scan', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    await expect(page.getByText('Click Scan to search for nearby Wi-Fi networks.')).toBeVisible();
    await page.getByRole('button', { name: 'Scan', exact: true }).click();

    // All three stubbed SSIDs render as rows, with the connected/saved badges.
    await expect(page.getByRole('button', { name: /Neighbor Wi-Fi/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /OpenCafe/ })).toBeVisible();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('clicking a scanned network opens the WifiConnectModal', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');
    await page.getByRole('button', { name: 'Scan', exact: true }).click();

    // A secured network opens the modal with a password field.
    await page.getByRole('button', { name: /Neighbor Wi-Fi/ }).click();
    await expect(page.getByRole('heading', { name: 'Connect to "Neighbor Wi-Fi"' })).toBeVisible();
    // The password input has no htmlFor association (label is a sibling), so
    // target it by placeholder.
    await expect(page.getByPlaceholder('Enter password')).toBeVisible();

    // Cancel closes it without any connect call.
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { name: 'Connect to "Neighbor Wi-Fi"' })).toBeHidden();

    assertNoRealSystemCall(stubs);
    expect(stubs.posted['/api/system/network/wifi/connect']).toBeUndefined();
  });

  test('connecting to an open network POSTs and closes the modal', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');
    await page.getByRole('button', { name: 'Scan', exact: true }).click();

    // OpenCafe has empty security → the modal shows no password field and
    // Connect is immediately enabled.
    await page.getByRole('button', { name: /OpenCafe/ }).click();
    await expect(page.getByRole('heading', { name: 'Connect to "OpenCafe"' })).toBeVisible();
    await expect(page.getByPlaceholder('Enter password')).toBeHidden();

    await page.getByRole('button', { name: 'Connect', exact: true }).click();

    // Stub returns { ok: true } → modal closes.
    await expect(page.getByRole('heading', { name: 'Connect to "OpenCafe"' })).toBeHidden();

    assertNoRealSystemCall(stubs);
    const posted = stubs.posted['/api/system/network/wifi/connect'] as Array<{ ssid: string }>;
    expect(posted?.[0]?.ssid).toBe('OpenCafe');
  });

  test('SavedNetworksSection lists saved networks with a Forget action', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    await expect(page.getByRole('heading', { name: 'Saved networks' })).toBeVisible();
    // 'Cafe' is unique to the saved list (HomeNet also appears in interfaces/scan).
    await expect(page.getByText('Cafe', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Forget' }).first()).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('DiagnosticsSection renders gateway/internet results after Test Connection', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    await page.getByRole('button', { name: 'Test connection' }).click();

    await expect(page.getByText('Gateway')).toBeVisible();
    await expect(page.getByText('Internet')).toBeVisible();
    await expect(page.getByText('Wi-Fi watchdog:')).toBeVisible();
    // Both hosts reachable (with latency) from the stub.
    await expect(page.getByText(/Reachable \(2ms\)/)).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('shows the unavailable state when the device has no NetworkManager', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, {
      network: { available: false, reason: 'nmcli not found' },
    });

    await page.goto('/editor/settings?section=defaults&page=network');

    await expect(
      page.getByText("Home Screens can't change the network on this computer.", { exact: false }),
    ).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('saving a new hostname PUTs the value and shows the success message', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    // Scope to the Device name section: the field's placeholder ("home-screens")
    // matches its own value, so target the input by its section instead.
    const hostnameSection = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Device name' }),
    });
    await hostnameSection.getByRole('textbox').fill('living-room-pi');
    await hostnameSection.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('Device name updated')).toBeVisible({ timeout: 15_000 });

    assertNoRealSystemCall(stubs);
    const posted = stubs.posted['/api/system/network/hostname'] as Array<{ hostname: string }>;
    expect(posted?.[0]?.hostname).toBe('living-room-pi');
  });

  test('Disconnect posts the active connection id', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    await page.getByRole('button', { name: 'Disconnect' }).click();

    await expect
      .poll(() => stubs.posted['/api/system/network/wifi/disconnect']?.length ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(0);

    assertNoRealSystemCall(stubs);
    const posted = stubs.posted['/api/system/network/wifi/disconnect'] as Array<{ connectionId: string }>;
    expect(posted?.[0]?.connectionId).toBe('uuid-wlan0');
  });

  test('applying a static IP confirms connectivity through the rollback overlay', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    // The apply returns a rollbackId → the overlay mounts and verifies.
    const stubs = await setupSystemStubs(page, { ip: { ok: true, rollbackId: 'rb-e2e' } });

    await page.goto('/editor/settings?section=defaults&page=network');

    // Open the IP panel for wlan0, switch to a static address, and apply.
    await page.getByRole('button', { name: 'IP settings' }).click();
    await expect(page.getByRole('heading', { name: 'IP settings (wlan0)' })).toBeVisible();
    await page.getByRole('radio', { name: 'Static (manual)' }).check();
    await page.getByPlaceholder('192.168.1.50').fill('192.168.1.99');
    await page.getByTestId('ip-settings-save').click();

    // The apply returned a rollbackId → the overlay mounts, polls confirm
    // (pending), then POSTs to confirm and cancel the auto-revert. The parent
    // dismisses the overlay the instant it resolves, so we assert on the calls
    // it made rather than its transient "confirmed" screen.
    const confirmPosts = () => (stubs.posted['/api/system/network/confirm'] as Array<{ rollbackId: string }>) ?? [];
    await expect.poll(() => confirmPosts().length, { timeout: 15_000 }).toBeGreaterThan(0);

    assertNoRealSystemCall(stubs);
    expect(stubs.confirmPolls).toBeGreaterThan(0);
    const ipPost = stubs.posted['/api/system/network/ip'] as Array<{ method: string; address: string }>;
    expect(ipPost?.[0]?.method).toBe('manual');
    expect(ipPost?.[0]?.address).toBe('192.168.1.99');
    expect(confirmPosts()[0]?.rollbackId).toBe('rb-e2e');
  });

  test('a static IP that loses connectivity reverts through the rollback overlay', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    // confirmPending:false → the GET reports no pending rollback, exactly how the
    // server signals it already auto-reverted after connectivity was lost.
    const stubs = await setupSystemStubs(page, {
      ip: { ok: true, rollbackId: 'rb-e2e' },
      confirmPending: false,
    });

    await page.goto('/editor/settings?section=defaults&page=network');

    await page.getByRole('button', { name: 'IP settings' }).click();
    await expect(page.getByRole('heading', { name: 'IP settings (wlan0)' })).toBeVisible();
    await page.getByRole('radio', { name: 'Static (manual)' }).check();
    await page.getByPlaceholder('192.168.1.50').fill('192.168.1.99');
    await page.getByTestId('ip-settings-save').click();

    // The overlay's first poll sees pending:false (the server's signal that
    // the change already auto-reverted), so it takes the revert path and never
    // POSTs a confirm. Wait for the overlay to have polled, then assert it did
    // not confirm.
    await expect.poll(() => stubs.confirmPolls, { timeout: 15_000 }).toBeGreaterThan(0);
    // Give any (erroneous) confirm POST a beat to have fired before asserting absence.
    await expect
      .poll(() => (stubs.posted['/api/system/network/ip'] as unknown[])?.length ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(0);

    assertNoRealSystemCall(stubs);
    const ipPost = stubs.posted['/api/system/network/ip'] as Array<{ method: string }>;
    expect(ipPost?.[0]?.method).toBe('manual');
    // The revert path must NOT have confirmed the change.
    expect(stubs.posted['/api/system/network/confirm']).toBeUndefined();
  });

  test('Forget removes a saved network after confirming', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=network');

    await expect(page.getByText('Cafe', { exact: true })).toBeVisible();
    // SAVED_NETWORKS lists HomeNet then Cafe → Cafe owns the second Forget button.
    await page.getByRole('button', { name: 'Forget' }).nth(1).click();
    // Inline confirmation ("Forget?" with Forget / Keep), in Cafe's row.
    await page.getByText('Forget?').locator('..').getByRole('button', { name: 'Forget', exact: true }).click();

    // The DELETE resolved ok → Cafe drops out of the list.
    await expect(page.getByText('Cafe', { exact: true })).toBeHidden({ timeout: 15_000 });

    assertNoRealSystemCall(stubs);
    const posted = stubs.posted['/api/system/network/wifi/saved'] as Array<{ connectionId: string }>;
    expect(posted?.[0]?.connectionId).toBe('uuid-cafe');
  });
});

/* ─── System page ──────────────────────────────────────────────────────── */

test.describe('Defaults › System', () => {
  test('renders version and system-action buttons', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=system');

    // Version section from the stub. The commit hash and the branch/channel
    // line are build details and only render under "Show advanced options",
    // so the plain view states the version in words.
    await expect(page.getByText("You're on version 1.2.3")).toBeVisible();
    await expect(page.getByText("You're on the latest version")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check for Updates' })).toBeVisible();
    await expect(page.getByText('abc1234')).toHaveCount(0);

    // System Actions render but are NOT clicked here.
    await expect(page.getByRole('button', { name: 'Restart Home Screens' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restart the whole device' })).toBeVisible();
    // Nothing owes a restart, so the page does not ask for one.
    await expect(page.getByTestId('system-restart-needed')).toHaveCount(0);

    assertNoRealSystemCall(stubs);
  });

  test('a lookup that got no answer says so instead of claiming the latest version', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_CHECK_FAILED });

    await page.goto('/editor/settings?section=defaults&page=system');
    await expect(page.getByText("You're on version 1.2.3")).toBeVisible();
    await expect(page.getByTestId('system-check-failed')).toHaveText("Couldn't check for updates right now");
    await expect(page.getByText("You're on the latest version")).toHaveCount(0);

    assertNoRealSystemCall(stubs);
  });

  test('a restart an update still needs is offered through the page\'s own restart confirm', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_RESTART_NEEDED });

    await page.goto('/editor/settings?section=defaults&page=system');
    const notice = page.getByTestId('system-restart-needed');
    await expect(notice.getByText('Restart to finish the update')).toBeVisible();
    await expect(notice.getByText('Part of the last update only starts working after the device restarts.', { exact: false })).toBeVisible();

    // The button asks with the same dialog as "Restart the whole device".
    // Never confirmed: a reboot that slipped past the stub would restart the
    // machine running the suite.
    await notice.getByRole('button', { name: 'Restart now' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Restart the whole device?')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Restart the device', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Still owed, still offered, and nothing was sent.
    await expect(notice.getByRole('button', { name: 'Restart now' })).toBeEnabled();
    expect(stubs.posted['/api/system/power']).toBeUndefined();
    assertNoRealSystemCall(stubs);
  });

  test('Backups & data lists the config backups with Restore/Download actions', async ({ page, request }) => {
    // The Config Backups section moved from the System page to Backups & data
    // in the settings reorganization; the data source (/api/system/backups)
    // is unchanged, so the same stubs cover it.
    await putConfig(request, baseConfig({ settings: { timezone: 'America/Chicago' } }));
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=data');

    await openBackupRows(page);

    await expect(page.getByRole('heading', { name: 'Undo an update' })).toBeVisible();
    // Each row leads with what the snapshot is and when it was taken at home;
    // the UTC-stamped file name only rides along underneath.
    const rows = page.getByTestId('config-backup-row');
    await expect(rows.nth(0)).toContainText('Before updating from 1.2.2');
    await expect(rows.nth(0)).toContainText('Wednesday, Jul 1, 2026, 7:00 AM');
    await expect(rows.nth(0)).toContainText('4.0 kB');
    await expect(page.getByText('config-v1.2.2-20260701-120000.json')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download' }).first()).toBeVisible();
    // exact: the Full Backup section's "Restore Backup" button lives on the
    // same page now, and role-name matching is substring by default.
    await expect(page.getByTestId('config-backup-row').first().getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
    // The pinned pre-prerelease copy says what it is, and that it is kept.
    await expect(page.getByText('last-stable-config.json')).toBeVisible();
    await expect(rows.nth(1)).toContainText('Last settings before trying early versions');
    await expect(rows.nth(1)).toContainText('Kept');

    assertNoRealSystemCall(stubs);
  });

  test('opens a release in the changelog dialog with its full notes and a GitHub link', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { changelog: CHANGELOG });

    await page.goto('/editor/settings?section=defaults&page=system');

    await page.getByRole('button', { name: 'View Changelog' }).click();

    // The list is one row per release, no clipped body preview.
    const row = page.getByRole('button', { name: /v1\.2\.3/ }).last();
    await expect(row).toBeVisible();
    await row.click();

    const dialog = page.getByRole('dialog', { name: 'Release notes for v1.2.3' });
    await expect(dialog).toBeVisible();
    // Full body: both headings and the whole of a long bullet, not a 3-line clamp.
    await expect(dialog.getByText('New', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Fixed', { exact: true })).toBeVisible();
    await expect(
      dialog.getByText('A long feature line that would be clipped by the old three-line preview.'),
    ).toBeVisible();
    // Inline markdown renders as elements, not literal syntax.
    await expect(dialog.getByRole('link', { name: 'link' })).toHaveAttribute(
      'href',
      'https://example.com/docs',
    );
    await expect(dialog.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/home-screens/home-screens/releases/tag/v1.2.3',
    );

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    assertNoRealSystemCall(stubs);
  });

  test('shows an Update Now button when an update is available', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_UPDATE_AVAILABLE });

    await page.goto('/editor/settings?section=defaults&page=system');

    await expect(page.getByText('Update available: v1.3.0')).toBeVisible();
    // Present but deliberately NOT clicked: clicking would mount the upgrade
    // pipeline. Rendering is the smoke assertion.
    await expect(page.getByRole('button', { name: 'Update now' })).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('the update choice offers Normal, Early access and Beta to everyone, Test builds behind advanced options', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=system');

    // Not behind "Show advanced options": candidates and betas exist to get
    // ordinary homes onto them early. Test builds are a developer control.
    const group = page.getByRole('radiogroup', { name: 'Which updates to get' });
    await expect(group).toBeVisible();
    await expect(group.getByRole('radio', { name: /Normal/ })).toBeChecked();
    await expect(group.getByRole('radio', { name: /Early access/ })).not.toBeChecked();
    await expect(group.getByRole('radio', { name: /^Beta/ })).not.toBeChecked();
    await expect(group.getByRole('radio', { name: /Test builds/ })).toHaveCount(0);

    // Early access saves and re-runs the version check scoped to that channel.
    const recheckRc = page.waitForRequest((req) =>
      req.url().includes('/api/system/version') && req.url().includes('channel=rc'),
    );
    await group.getByRole('radio', { name: /Early access/ }).check();
    await recheckRc;
    await expect.poll(async () => (await getConfig(request)).settings.updateChannel).toBe('rc');

    // Beta is its own tier above release candidates, saved under its own id.
    const recheckBeta = page.waitForRequest((req) =>
      req.url().includes('/api/system/version') && req.url().includes('channel=beta'),
    );
    await group.getByRole('radio', { name: /^Beta/ }).check();
    await recheckBeta;
    await expect.poll(async () => (await getConfig(request)).settings.updateChannel).toBe('beta');

    // Advanced mode reveals Test builds; picking it warns in plain words.
    await page.locator('[data-field-id="system.advancedMode"]').getByRole('switch').click();
    const testBuilds = group.getByRole('radio', { name: /Test builds/ });
    await expect(testBuilds).toBeVisible();
    await expect(page.getByText(/Test builds can change your saved settings/)).toHaveCount(0);
    const recheckNightly = page.waitForRequest((req) =>
      req.url().includes('/api/system/version') && req.url().includes('channel=nightly'),
    );
    await testBuilds.check();
    await recheckNightly;
    await expect(page.getByText(/Test builds can change your saved settings/)).toBeVisible();
    await expect.poll(async () => (await getConfig(request)).settings.updateChannel).toBe('nightly');

    // Turning advanced mode back off must not strand the device on a channel
    // it can no longer see: the option stays while it is the one in use.
    await page.locator('[data-field-id="system.advancedMode"]').getByRole('switch').click();
    await expect(page.locator('[data-field-id="system.advancedMode"]').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await expect(testBuilds).toBeChecked();

    // Stepping back to Normal clears the warning, saves, and the option goes.
    await group.getByRole('radio', { name: /Normal/ }).check();
    await expect(page.getByText(/Test builds can change your saved settings/)).toHaveCount(0);
    await expect.poll(async () => (await getConfig(request)).settings.updateChannel).toBe('stable');
    await expect(group.getByRole('radio', { name: /Test builds/ })).toHaveCount(0);

    assertNoRealSystemCall(stubs);
  });

  test('a beta offered on the beta channel is labelled as one', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_BETA_AVAILABLE });

    await page.goto('/editor/settings?section=defaults&page=system');

    await expect(page.getByText('Beta available: v1.3.0-beta.1')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Install' })).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('a test build offered on the test-builds channel is labelled as one', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_NIGHTLY_AVAILABLE });

    await page.goto('/editor/settings?section=defaults&page=system');

    await expect(page.getByText('Test build available: v1.2.4-dev.20260908')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Install' })).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('a required step is offered in place of the newest release, and history lists only older versions', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_STEP_REQUIRED });

    await page.goto('/editor/settings?section=defaults&page=system');

    // The banner offers the step and says what waits behind it.
    const banner = page.getByTestId('system-update-banner');
    await expect(banner.getByText('Update available: v1.2.5')).toBeVisible();
    await expect(banner.getByText('v2.0.0 needs v1.2.5 installed first. Update again after this one finishes.')).toBeVisible();

    // Pressing the button confirms the step's tag, not the newest.
    await banner.getByRole('button', { name: 'Update now' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Update to v1.2.5?')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // The history list goes back only: the step and the newest release are
    // the banner's to offer, and the old release cannot read the current
    // settings.
    const rows = page.locator('[data-field-id="system.rollback"] .font-mono');
    await expect(rows).toHaveText(['v1.2.3', 'v1.1.0']);
    const rowFor = (tag: string) => page.locator('[data-field-id="system.rollback"] > div > div', { hasText: tag });
    await expect(rowFor('v1.1.0').getByText("Can't read your current settings")).toBeVisible();
    await expect(rowFor('v1.1.0').getByRole('button')).toHaveCount(0);
    await expect(page.locator('[data-field-id="system.rollback"]').getByRole('button', { name: 'Go back to this' })).toHaveCount(0);

    assertNoRealSystemCall(stubs);
  });

  test('a missing step and a withheld step back explain instead of offering a button', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_STEP_MISSING });

    await page.goto('/editor/settings?section=defaults&page=system');
    const withheld = page.getByTestId('system-update-withheld');
    await expect(withheld.getByText('v2.0.0 needs another update first')).toBeVisible();
    await expect(withheld.getByText(/v2.0.0 needs v1.2.5 installed first, and that version could not be found/)).toBeVisible();
    await expect(page.getByTestId('system-update-banner')).toHaveCount(0);
    await expect(page.getByText("You're on the latest version")).toHaveCount(0);

    await page.route('**/api/system/version**', (route) => route.fulfill({ json: VERSION_DOWNGRADE_BLOCKED }));
    await page.reload();
    await expect(page.getByTestId('system-update-withheld').getByText("Can't switch to v1.2.3")).toBeVisible();
    await expect(page.getByText("Going back to v1.2.3 would leave settings that version can't read.")).toBeVisible();

    assertNoRealSystemCall(stubs);
  });

  test('an update that was undone is explained once and dismissed', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_AFTER_FAILED_UPDATE });
    await page.route('**/api/system/update-notification', (route) => {
      if (route.request().method() === 'POST') {
        (stubs.posted['/api/system/update-notification'] ??= []).push(route.request().postDataJSON());
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { lastDismissedVersion: null } });
    });

    await page.goto('/editor/settings?section=defaults&page=system');
    const line = page.getByTestId('system-failed-update');
    await expect(line.getByText('The update to v2.0.0 did not start, so this display went back to v1.2.3.')).toBeVisible();
    await line.getByRole('button', { name: 'Got it' }).click();
    await expect(line).toHaveCount(0);
    expect(stubs.posted['/api/system/update-notification']).toEqual([{ action: 'clearFailedUpdate' }]);

    assertNoRealSystemCall(stubs);
  });

  test('automatic updates sit behind advanced options, save their switch and time, and say when they last ran', async ({ page, request }) => {
    await putConfig(request, baseConfig({ settings: { timezone: 'UTC', timeFormat: '12h' } }));
    const stubs = await setupSystemStubs(page);
    // Registered after the harness, so it wins: the page re-reads the route
    // after each save, and the answer follows what was saved.
    await page.route('**/api/system/version**', async (route) => {
      const saved = (await getConfig(request)).settings.autoUpdate;
      await route.fulfill({
        json: {
          ...VERSION_NIGHTLY_AVAILABLE,
          autoUpdate: {
            enabled: saved?.enabled ?? false,
            lastRun: { runDate: '2026-09-22', at: '2026-09-22T04:07:00Z', result: 'installed', tag: 'v1.2.4-dev.20260922' },
            nextRun: saved?.enabled ? { date: '2026-09-23', time: saved.time ?? '04:00' } : null,
            today: '2026-09-22',
          },
        },
      });
    });

    await page.goto('/editor/settings?section=defaults&page=system');
    await expect(page.getByTestId('system-update-banner')).toBeVisible();
    const section = page.locator('[data-field-id="system.autoUpdate"]');
    await expect(section).toHaveCount(0);

    await page.locator('[data-field-id="system.advancedMode"]').getByRole('switch').click();
    await expect(section.getByText('Automatic updates')).toBeVisible();
    const toggle = section.getByRole('switch');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    // Off shows only the description and the switch.
    await expect(section.locator('input[type="time"]')).toHaveCount(0);
    await expect(page.getByTestId('system-auto-update-status')).toHaveCount(0);

    await toggle.click();
    await expect.poll(async () => (await getConfig(request)).settings.autoUpdate).toEqual({ enabled: true });
    const time = section.locator('input[type="time"]');
    await expect(time).toHaveValue('04:00');
    const status = page.getByTestId('system-auto-update-status');
    await expect(status).toContainText('Last check: today at 4:07 AM. Installed v1.2.4-dev.20260922.');
    await expect(status).toContainText('Next check: tomorrow around 4:00 AM');
    await expect(page.getByText('Automatic updates keep running while these are hidden.')).toBeVisible();

    await time.fill('05:30');
    await expect.poll(async () => (await getConfig(request)).settings.autoUpdate).toEqual({ enabled: true, time: '05:30' });
    await expect(status).toContainText('Next check: tomorrow around 5:30 AM');

    await page.reload();
    await expect(section.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(section.locator('input[type="time"]')).toHaveValue('05:30');

    // Hiding the advanced options hides the section; it does not switch
    // automatic updates off.
    await page.locator('[data-field-id="system.advancedMode"]').getByRole('switch').click();
    await expect(section).toHaveCount(0);
    await expect.poll(async () => (await getConfig(request)).settings.advancedMode).toBe(false);
    expect((await getConfig(request)).settings.autoUpdate).toEqual({ enabled: true, time: '05:30' });

    assertNoRealSystemCall(stubs);
  });

  test('a nightly build on the normal channel is offered the stable as a switch, not an update', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page, { version: VERSION_DOWNGRADE });

    await page.goto('/editor/settings?section=defaults&page=system');

    // The running build says what it is next to its number.
    await expect(page.getByText("You're on version 1.3.0-dev.20260908")).toBeVisible();
    await expect(page.getByTestId('system-build-badge')).toHaveText('Test build');

    // The offer is the channel's newest, which is a lower number, and the
    // copy says so rather than calling it an update.
    const banner = page.getByTestId('system-update-banner');
    await expect(banner.getByText('Switch to v1.2.3')).toBeVisible();
    await expect(banner.getByText(/which is newer than your update choice offers/)).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Switch' })).toBeVisible();
    await expect(page.getByText("You're on the latest version")).toHaveCount(0);

    // And the confirmation behind it is asked in the same terms: going back,
    // with what that costs, not three more uses of the word upgrade.
    await banner.getByRole('button', { name: 'Switch' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Go back to v1.2.3?')).toBeVisible();
    await expect(dialog.getByText(/Settings you changed since then may not work in v1\.2\.3/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    assertNoRealSystemCall(stubs);
  });

  test('restoring a config backup confirms, POSTs to the stub, and reports success', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    // Config backup restore lives on the Backups & data page post-reorg.
    await page.goto('/editor/settings?section=defaults&page=data');
    await openBackupRows(page);

    // The row's own button: a kept automatic backup on the page has a
    // Restore button too, and so does the Full Backup section.
    await page.getByTestId('config-backup-row').first().getByRole('button', { name: 'Restore', exact: true }).click();

    // Confirm dialog (ConfirmModal, mounted in the editor layout), in the
    // row's own words rather than the raw file name.
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Restore these settings?')).toBeVisible();
    await expect(dialog.getByText(/^Before updating from 1\.2\.2, saved /)).toBeVisible();
    await expect(dialog.getByText(/config-v1\.2\.2/)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Restore' }).click();

    // Stub returns { ok: true } → success message.
    await expect(page.getByText('Restored! Reload the editor to see changes.')).toBeVisible();

    assertNoRealSystemCall(stubs);
    // The UI POSTed the backup name to the (stubbed) restore route.
    const posted = stubs.posted['/api/system/backups'] as Array<{ name: string }>;
    expect(posted?.[0]?.name).toBe('config-v1.2.2-20260701-120000.json');
  });

  test('restart-service confirms, hits the stubbed power route, and shows scheduled status', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=system');

    await page.getByRole('button', { name: 'Restart Home Screens' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // The confirm button label is "Restart".
    await dialog.getByRole('button', { name: 'Restart', exact: true }).click();

    await expect(
      page.getByText('Home Screens is restarting. This page reloads in a moment…'),
    ).toBeVisible();

    // Prove the real systemctl never ran: the request was intercepted by our
    // specific stub, and its body carried the restart-service action.
    assertNoRealSystemCall(stubs);
    const posted = stubs.posted['/api/system/power'] as Array<{ action: string }>;
    expect(posted?.[0]?.action).toBe('restart-service');
  });

  test('rolling back to an older version confirms and fires the rollback trigger', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);

    await page.goto('/editor/settings?section=defaults&page=system');

    // The version list names what going back is for, and the action names
    // the version it targets.
    await expect(page.getByRole('heading', { name: 'If an update caused trouble' })).toBeVisible();
    await page.getByRole('button', { name: 'Go back to this' }).click();

    // Confirm dialog (ConfirmModal). It states the cost before the button.
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/may not work in v1\.2\.2/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Go back to v1.2.2' }).click();

    // The UpgradeModal replaces the settings page and renders its header.
    await expect(page.getByRole('heading', { name: 'Going back to v1.2.2' })).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(() => stubs.posted['/api/system/rollback']?.length ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(0);

    // The real checkout+restart never ran: the trigger was intercepted, and its
    // body carried the target tag.
    assertNoRealSystemCall(stubs);
    const posted = stubs.posted['/api/system/rollback'] as Array<{ tag: string }>;
    expect(posted?.[0]?.tag).toBe('v1.2.2');
  });

  test('a finished step back says so, and still asks for the restart when the connection dropped first', async ({ page, request }) => {
    await putConfig(request, baseConfig());
    const stubs = await setupSystemStubs(page);
    // The usual ending: the restart step is the last thing the window hears,
    // then the service restarts and the stream ends without a finished event.
    const events = [
      { step: 'preflight', progress: 5, message: 'Checking...' },
      { step: 'restart', progress: 90, message: 'Restarting service...', restartNeeded: true },
    ];
    await page.route('**/api/system/status', (route) =>
      route.fulfill({
        contentType: 'text/event-stream',
        body: events.map((e) => `event: progress\ndata: ${JSON.stringify(e)}\n\n`).join(''),
      }),
    );

    await page.goto('/editor/settings?section=defaults&page=system');
    const goBack = page.getByRole('button', { name: 'Go back to this' });
    await expect(goBack).toBeEnabled();
    // From here the hub says an update is running, which keeps the window
    // from reloading the page under the test. Not before the page has read
    // the version: a page that knows one is running offers no going back.
    await page.route('**/api/system/version**', (route) =>
      route.fulfill({ json: { ...VERSION_UP_TO_DATE, upgradeRunning: true } }),
    );
    await goBack.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Go back to v1.2.2' }).click();

    await expect(page.getByRole('heading', { name: 'Going back to v1.2.2' })).toBeVisible({ timeout: 15_000 });
    // Going back is not called an upgrade. The finished line sits in the
    // progress header and, until the reload countdown replaces it, in the
    // footer too, so take the first match rather than a strict one.
    await expect(page.getByText("You're back on v1.2.2.").first()).toBeVisible();
    await expect(page.getByText('The update is done.')).toHaveCount(0);
    await expect(page.getByTestId('upgrade-restart-needed')).toHaveText(
      'One more step: restart the device to finish the update. You can do it here once the page reloads.',
    );

    assertNoRealSystemCall(stubs);
  });
});

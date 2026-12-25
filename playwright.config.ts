import os from 'os';
import { defineConfig } from '@playwright/test';

/**
 * E2E suite. Each worker boots its own production `next start` server from a
 * sandboxed cwd (see e2e/fixtures.ts), so there is no global webServer here.
 * Requires `npm run build` first — the server helper fails fast if .next/ is
 * missing.
 */
export default defineConfig({
  testDir: './e2e',
  // Tests spread across workers individually, not per file. Each worker boots
  // its own sandboxed server (e2e/fixtures.ts), so tests in one file share
  // nothing across workers; files that do depend on order declare
  // `test.describe.configure({ mode: 'serial' })`, which this respects. Per
  // file scheduling left module-style.spec.ts (38 tests at ~15s each) running
  // alone on one worker for the last five minutes of every full run.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // CI only. The local retry was a stopgap while the flakes were unknown; they
  // turned out to be two product races, two tests with no slack in their
  // budget, and a laptop that was sleeping through its own test runs (the
  // sleeps cost 22-28 tests a run, in bursts). So a local failure is a real
  // failure again, with one caveat worth knowing before you debug one: if the
  // failures arrive in a burst at one point in the run and pass in isolation,
  // check `pmset -g log` for a 'Clamshell Sleep' first. A 27s nap kills whatever
  // every worker had in flight, and no test can defend against that.
  retries: process.env.CI ? 1 : 0,
  // Local: scale to the machine (each worker is a full next-server + browser,
  // so a hardcoded count either wastes cores on a big box or thrashes a small
  // one), leave a couple cores free for the OS/editor. Measured on a 14-core
  // Mac with the machine kept awake: 12 workers 3.3 min, 6 workers 8.0 min.
  // CI runners stay fixed since the shard count already tunes total
  // parallelism there.
  workers: process.env.CI ? 2 : Math.max(2, os.cpus().length - 2),
  timeout: 30_000,
  expect: { timeout: 10_000 }, // display live-update assertions ride a 3s config poll
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Pure assertions (no browser/server) — the coverage ratchet lives here.
    { name: 'meta',    testDir: './e2e/meta',    use: { viewport: { width: 1280, height: 800 } } },
    { name: 'smoke',   testDir: './e2e/smoke',   use: { viewport: { width: 1280, height: 800 } } },
    { name: 'editor',  testDir: './e2e/editor',  use: { viewport: { width: 1440, height: 900 } } },
    { name: 'display', testDir: './e2e/display', use: { viewport: { width: 1080, height: 1920 } } },
    { name: 'remote',  testDir: './e2e/remote',  use: { viewport: { width: 390, height: 844 } } },
    { name: 'chores',  testDir: './e2e/chores',  use: { viewport: { width: 390, height: 844 } } },
    { name: 'auth',    testDir: './e2e/auth',    use: { viewport: { width: 1280, height: 800 } } },
    // The hub as someone outside the home reaches it: through the remote
    // door. The spec starts its own server, since the door needs a port of
    // its own that no other worker holds.
    { name: 'remote-door', testDir: './e2e/remote-door', use: { viewport: { width: 1280, height: 800 } } },
    // The browser in Chicago and the hub in Kiritimati, twenty hours apart,
    // so the two disagree about the date for most of every day. A day drawn
    // from the wrong machine's clock is a box in the wrong place, which no
    // unit test sees.
    {
      name: 'timezones',
      testDir: './e2e/timezones',
      metadata: { serverEnv: { TZ: 'Pacific/Kiritimati' } },
      use: { viewport: { width: 1080, height: 1920 }, timezoneId: 'America/Chicago' },
    },
    // The wall in a smart TV's own browser. `npm run test:e2e:old-browser`
    // fetches a Chromium 85 build (a 2022 Samsung TV, the oldest the wall is
    // built for) and sets HS_OLD_BROWSER to it. Every view of every module
    // must draw there without a script error, the floor probes must pass, and
    // the timetable and the timer must say whole words.
    // Today's Playwright drives the old build; the calls these specs make
    // are ones it answers.
    ...(process.env.HS_OLD_BROWSER ? [{
      name: 'old-browser',
      testDir: './e2e/display',
      testMatch: ['module-views.spec.ts', 'old-browser-floor.spec.ts', 'whole-words.spec.ts'],
      // An Intel build under Rosetta on a Mac is several times slower.
      timeout: 90_000,
      expect: { timeout: 30_000 },
      use: {
        viewport: { width: 1080, height: 1920 },
        launchOptions: { executablePath: process.env.HS_OLD_BROWSER },
      },
    }] : []),
    // The wall in Safari's engine, at the size of an iPad standing upright,
    // with touch. `npm run test:e2e:webkit` sets HS_WEBKIT. Local only: a
    // plain `playwright test` and CI never run it. It finds what does not
    // draw or run in WebKit; it is not an iPad, so staying awake, the Home
    // Screen icon and how touch feels still need a real one.
    ...(process.env.HS_WEBKIT ? [{
      name: 'webkit-wall',
      testDir: './e2e/display',
      testMatch: ['module-views.spec.ts', 'whole-words.spec.ts'],
      timeout: 60_000,
      expect: { timeout: 20_000 },
      use: {
        browserName: 'webkit' as const,
        hasTouch: true,
        viewport: { width: 1024, height: 1366 },
      },
    }] : []),
    // Pixel gallery — local only, never CI. It proves a settings-pipeline
    // change did not repaint an existing wall (see .claude/plans/51); CI runs
    // `playwright test` with no project filter, and pixel snapshots in CI are
    // what 66e4d7cf removed on purpose, so it is gated on an env var rather
    // than on `process.env.CI` being falsy.
    //
    //   capture baseline:  HS_GALLERY=1 npx playwright test --project=gallery --update-snapshots
    //   compare:           HS_GALLERY=1 npx playwright test --project=gallery
    //
    // Snapshots land under .claude/mockups/, which is gitignored: they are a
    // working artifact of one machine on one day, not a committed baseline.
    ...(process.env.HS_GALLERY ? [{
      name: 'gallery',
      testDir: './e2e/gallery',
      // The pixel threshold stays at zero; this absorbs load-dependent noise
      // instead. Measured over three full runs (630 shots): one shot differed,
      // by 18 pixels, on a row highlight, and passed 3/3 when re-run alone.
      //
      // The protocol that makes this safe: a shot that passes on retry is
      // noise, a shot that fails twice is a real change. Never widen
      // `threshold` or `maxDiffPixels` to make a diff go away - that is where a
      // real repaint would hide.
      retries: 1,
      // Screenshots retry until two consecutive captures match, and a
      // fullscreen module is a 1080x1920 paint; 30s is not enough headroom.
      timeout: 120_000,
      snapshotPathTemplate: '.claude/mockups/gallery/{arg}{ext}',
      use: { viewport: { width: 1080, height: 1920 } },
    }] : []),
  ],
});

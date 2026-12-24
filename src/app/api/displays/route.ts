import { NextResponse } from 'next/server';
import { readConfigCached } from '@/lib/config-cache';
import { findMainDisplay, isMainDisplay } from '@/lib/display-filter';
import {
  getAllDisplayStatuses,
  getUnadoptedDisplays,
  getViewportReports,
  reserveDisplayPlaces,
} from '@/lib/display-commands';
import { withDisplayAuth } from '@/lib/api-utils';
import { getPackageVersion } from '@/lib/version';
import type { DisplaysApiResponse } from '@/lib/displays-api-types';

export const dynamic = 'force-dynamic';

/**
 * Read-only endpoint exposing the multi-display registry alongside the
 * runtime heartbeat data the hub has collected from polling displays.
 *
 * Two modes:
 *
 * - **`GET /api/displays?id=<id>`**: used by `DisplayNotFound` on the
 *   display-only Pis. Returns `{adopted}`. The display polls this every
 *   few seconds while waiting to be adopted; the moment `adopted: true`
 *   it reloads the page and the per-display route mounts the rotator.
 *
 * - **`GET /api/displays`**: used by the editor's Displays tab. Returns
 *   the registered displays from `config.json`, plus the unadopted IDs
 *   that have polled the hub but are not yet in the registry, plus per-
 *   display heartbeat (`lastSeen`) and last-known status.
 *
 * This route is read-only: all writes go through `/api/config` (via the
 * editor store) so undo/redo and validation stay consistent.
 */
export const GET = withDisplayAuth(async (request) => {
  const id = request.nextUrl.searchParams.get('id');

  // Adoption-check shortcut: only the registered display IDs are needed,
  // and we read those from the cached config to avoid hammering the disk
  // when many Pis poll for adoption simultaneously. The editor Displays
  // tab and every unadopted Pi hit this route every 5 s; the shared cache
  // (`config-cache.ts`) parses the file once per change, not once per poll.
  if (id) {
    const config = await readConfigCached();
    // With no list of displays, `main` is the home's only wall and its page
    // shows the screens, so a wall still waiting there has to load again.
    const adopted = findMainDisplay(config.displays)
      ? config.displays!.some((d) => d.id === id)
      : isMainDisplay(id);
    return NextResponse.json({ adopted, displayId: id });
  }

  const config = await readConfigCached();
  const registered = config.displays ?? [];
  const statuses = getAllDisplayStatuses();
  const registeredIds = registered.map((d) => d.id);
  // First, so a display that just left the config is known to have left it.
  reserveDisplayPlaces(registeredIds);
  const unadopted = getUnadoptedDisplays(registeredIds);

  // Typed against the shared wire contract so the payload the clients
  // declare (displays-api-types.ts) can't drift from what this route emits.
  const payload: DisplaysApiResponse = {
    displays: registered.map((d) => {
      const status = statuses.get(d.id);
      const viewportReports = getViewportReports(d.id);
      // Return a precomputed screen count rather than the full `screens`
      // array. The editor's Displays tab only renders the count, and the
      // full `screens` array would include every module's config
      // (potentially ~100KB per poll, every 5s, and potentially containing
      // plugin-configured secrets).
      const screenCount = d.screens.length;
      return {
        id: d.id,
        name: d.name,
        screenCount,
        activeProfile: d.activeProfile,
        settings: d.settings,
        displayWidth: d.displayWidth,
        displayHeight: d.displayHeight,
        displayTransform: d.displayTransform,
        lastSeen: status?.lastSeen ?? null,
        // Every browser showing this display, most recent first, so the
        // editor can point out two that disagree on size.
        viewportReports,
        status: status
          ? {
              currentScreen: status.currentScreen,
              displayState: status.displayState,
              activeProfile: status.activeProfile,
              screenCount: status.screenCount,
              brightness: status.brightness,
              timerSessionId: status.timerSessionId,
              activeAlerts: status.activeAlerts,
              panelPower: status.panelPower,
            }
          : null,
        // Two fields lifted out of hwStats rather than the whole snapshot:
        // this payload is polled every 5s and hwStats is ~15 fields wide.
        displaySoftware: status?.hwStats
          ? { updater: status.hwStats.kioskUpdater, version: status.hwStats.kioskVersion }
          : undefined,
      };
    }),
    unadopted: unadopted.map((unadoptedId) => {
      const status = statuses.get(unadoptedId);
      const viewportReports = getViewportReports(unadoptedId);
      return {
        id: unadoptedId,
        lastSeen: status?.lastSeen ?? null,
        // The size the adoption form starts from: the most recent report, or
        // the heartbeat's own size while no report list exists yet.
        reportedViewport: viewportReports[0]
          ? { width: viewportReports[0].width, height: viewportReports[0].height }
          : status?.reportedViewport,
        viewportReports,
      };
    }),
    // Degrade rather than fail: this field only decides whether the editor
    // renders "up to date" or "update waiting" next to a display. An
    // unreadable package.json must not take down heartbeats, adoption and
    // viewport reporting along with it.
    hubVersion: await getPackageVersion().catch(() => ''),
  };
  return NextResponse.json(payload);
}, 'Failed to read displays');

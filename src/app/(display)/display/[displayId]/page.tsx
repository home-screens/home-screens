import { readConfig } from '@/lib/config';
import { wallPageAccess } from '@/lib/wall-page-access';
import WallGate from '@/components/display/WallGate';
import KeepAsWallLine from '@/components/display/KeepAsWallLine';
import { displayDescriptors, filterConfigForDisplay, findMainDisplay, isMainDisplay } from '@/lib/display-filter';
import ScreenRotator from '@/components/display/ScreenRotator';
import { needsSetup } from '@/lib/setup-wizard';
import { hubTimezone } from '@/lib/household-day';
import { offeredConfig, settingsForWall, wallConfigEtag } from '@/lib/wall-config';
import { moduleManifest } from '@/lib/module-manifest-file';
import DisplayNotFound from '@/components/display/DisplayNotFound';
import { parseDisplaySearchParams, type DisplaySearchParams } from '@/lib/display-search-params';
import { wallPageMetadata } from '@/lib/page-title';
import OnlyWallPage from '../page';

export const dynamic = 'force-dynamic';

// A tablet added to its home screen from this page opens this display again,
// not the main one: the manifest it reads names the display.
export async function generateMetadata({ params }: { params: Promise<{ displayId: string }> }) {
  return wallPageMetadata((await params).displayId);
}

/**
 * Per-display dynamic route. URL: /display/<id>
 *
 * Filters the shared config to the screens, profiles, and settings that
 * belong to one named display, then mounts the standard `ScreenRotator`.
 * From the rotator's perspective the work is unchanged: it still receives
 * a flat screens array and merged settings, so all the existing
 * rotation, sleep, alert, and plugin code paths Just Work.
 *
 * If the display ID does not exist in the config, we render `DisplayNotFound`,
 * which polls the hub for adoption and navigates to this same URL once the
 * editor adds the display to `displays`. The display ID still gets registered
 * in `knownDisplays` via the command poll, so it shows up in the editor's
 * "Unadopted Displays" section automatically.
 *
 * A home with one display keeps no list of them, and `main` is then the name
 * of its only wall: a wall set up at `/display/main` keeps working after the
 * home goes back to one display. It gets the very page `/display` gives, sign
 * in and all, and not a redirect, which opens a second window in Chromium's
 * `--app` mode (see that page).
 *
 * On a hub with a password, a browser that has not been let in sees neither:
 * it gets `WallGate` (see `wall-page-access.ts`).
 */
export default async function DisplayPage({
  params,
  searchParams,
}: {
  params: Promise<{ displayId: string }>;
  searchParams: Promise<DisplaySearchParams>;
}) {
  const { displayId } = await params;
  const [config, access, preview] = await Promise.all([readConfig(), wallPageAccess(), searchParams.then(parseDisplaySearchParams)]);
  // What the wall draws: the saved layout without the modules this hub does not offer.
  const offered = offeredConfig(config);

  if (isMainDisplay(displayId) && !findMainDisplay(config.displays)) return OnlyWallPage({ searchParams });

  const filtered = filterConfigForDisplay(offered, displayId);
  // Before anything about the layout is rendered: a browser that has not
  // been let in gets the gate, which asks the hub and never sees the wall.
  // For a display the hub does not know yet, asking is also what puts it on
  // the editor's "waiting to be added" list.
  if (!access.show) return <WallGate displayId={displayId} known={Boolean(filtered)} />;
  if (!filtered) {
    return <DisplayNotFound displayId={displayId} />;
  }

  const availableDisplays = displayDescriptors(config.displays);

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', backgroundColor: '#000' }}>
      <ScreenRotator
        screens={filtered.screens}
        settings={settingsForWall(filtered.settings)}
        profiles={filtered.profiles}
        rules={filtered.rules}
        hubTimezone={hubTimezone()}
        configEtag={wallConfigEtag(config)}
          moduleOffer={moduleManifest()}
        displayId={displayId}
        setupPending={needsSetup(config)}
        initialDisplays={availableDisplays}
        {...preview}
      />
      {access.offerKeep && !preview.preview && <KeepAsWallLine displayId={displayId} />}
    </div>
  );
}

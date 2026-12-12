import { syncKioskConf, applyDisplaySettings, applyLabwcRc, applySplashOrientation, resolveHubPanel } from '@/lib/kiosk';
import { logger } from '@/lib/logger';
import type { ScreenConfiguration } from '@/types/config';

const log = logger('kiosk');

/**
 * Put a changed rotation or resolution on the hub's own screen now, with no
 * reboot, after `before` was replaced by `after` (a save in the editor, or
 * going back to an earlier save). Detached: the caller answers at once.
 *
 * Compared as the hub's resolved screen, not the raw globals: in a
 * multi-display config the rotation is edited on the main display's node.
 *
 * In order: kiosk.conf first, because applying the screen settings reads it
 * (and the launcher reads it at the next boot); then the screen; then, when
 * the file changed, labwc's touch matrix to match the new rotation. The
 * screen follows the file as well as the config: rotate-display.sh changes
 * the file and the screen without the config knowing, and a save that put the
 * file back while leaving the screen alone turned touch one way and the
 * picture the other.
 */
export function putHubPanelOnScreen(before: ScreenConfiguration | null, after: ScreenConfiguration): void {
  const was = before ? resolveHubPanel(before) : null;
  const now = resolveHubPanel(after);
  const displayChanged = !was
    || was.transform !== now.transform
    || was.width !== now.width
    || was.height !== now.height;
  syncKioskConf(after)
    .then(async (wrote) => {
      if (wrote || displayChanged) await applyDisplaySettings();
      if (wrote) await applyLabwcRc();
      if (wrote) await applySplashOrientation();
    })
    .catch((e) => log.error('kiosk.conf sync failed:', e));
}

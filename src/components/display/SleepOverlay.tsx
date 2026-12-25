'use client';

import type { DisplayState } from '@/hooks/useSleepManager';
import type { ScreensaverSettings, TimeFormat } from '@/types/config';
import { DISPLAY_LAYERS } from '@/lib/display-layers';
import { pageDimOpacity, type WallLight } from '@/lib/wall-app';
import { useWallAppBridge } from '@/hooks/useWallAppBridge';
import Screensaver from './Screensaver';

interface SleepOverlayProps {
  displayState: DisplayState;
  dimOpacity: number;
  /**
   * A standing remote/Display Control brightness (see useSleepManager). A
   * brightness choice dims the content and draws nothing over it; only the
   * idle and scheduled dim paths get the screensaver.
   */
  brightnessOverride?: number | null;
  screensaver?: ScreensaverSettings;
  timezone?: string;
  /** Household 12/24 choice for the screensaver clock. */
  timeFormat?: TimeFormat;
}

/**
 * Full-screen overlay that dims or blacks out the display. Renders above all
 * content, click-through.
 *
 * What each path shows:
 *   - brightness slider / remote brightness: content dimmed to the chosen
 *     level, no overlay content
 *   - idle dim: content dimmed, the clock screensaver unless it is set to blank
 *   - scheduled dim window: content dimmed, the clock screensaver unless it is set to blank
 *     (a screen picked as the screensaver is drawn by ScreenRotator, under
 *     this dim, and nothing is drawn over it here)
 *   - sleep: black
 *
 * Inside the Home Screens app on a tablet (`wall-app.ts`), a dim with nothing
 * drawn over it is left to the tablet's own brightness once the app has been
 * told, so it is not dimmed twice. Sleep is black there too, and a dim under
 * the clock is still drawn here. A wall anywhere else draws as above.
 */
export default function SleepOverlay({
  displayState,
  dimOpacity,
  brightnessOverride = null,
  screensaver,
  timezone,
  timeFormat,
}: SleepOverlayProps) {
  const screensaverMode = screensaver?.mode ?? 'clock';
  const showScreensaver = displayState === 'dimmed' && brightnessOverride === null && screensaverMode === 'clock';

  // Inside the Home Screens app on a tablet, the app is told the wall's light
  // and sets the tablet's own brightness. Here and not in the rotator because
  // this is the light as it is drawn, a takeover that holds off sleep included.
  const light: WallLight = { displayState, dimOpacity, clockOverContent: showScreensaver };
  const appTookIt = useWallAppBridge(light);

  if (displayState === 'active') return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: DISPLAY_LAYERS.sleep,
        pointerEvents: 'none',
        viewTransitionName: 'sleep-overlay',
      } as React.CSSProperties}
    >
      <div
        style={{
          position: 'absolute',
          top: 0, right: 0, bottom: 0, left: 0,
          backgroundColor: '#000',
          opacity: pageDimOpacity(light, appTookIt),
          transition: 'opacity 1s ease-in-out',
        }}
      />

      {showScreensaver && (
        <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1 }}>
          <Screensaver mode={screensaverMode} timezone={timezone} timeFormat={timeFormat} />
        </div>
      )}
    </div>
  );
}

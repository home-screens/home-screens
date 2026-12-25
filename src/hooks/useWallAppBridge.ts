'use client';

import { useEffect, useState } from 'react';
import { isWallApp, postToWallApp, wallAppMessage, type WallLight } from '@/lib/wall-app';

/**
 * Tells the Home Screens app what brightness and sleep state the wall is in,
 * when the wall is running inside the app's display web view, so the app can
 * set the tablet's own screen brightness. Anywhere else it does nothing.
 *
 * One message when the wall opens, one each time the brightness or the state
 * changes, and one more each time the page comes back into view, since the
 * app may have put the tablet's brightness back while the wall was away.
 *
 * Answers whether the app took the last message, which is what lets the
 * sleep overlay leave a dim to the backlight (`pageDimOpacity`). A page with
 * no bridge, or one whose bridge threw, answers false and draws as any other
 * wall does. Nothing is listened for: the app never answers into the page.
 */
export function useWallAppBridge(light: WallLight): boolean {
  const { brightness, state } = wallAppMessage(light);
  const [taken, setTaken] = useState(false);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !isWallApp(navigator.userAgent)) return;

    const send = () => setTaken(postToWallApp(window, { brightness, state }));
    const sendWhenBack = () => {
      if (document.visibilityState === 'visible') send();
    };

    send();
    document.addEventListener('visibilitychange', sendWhenBack);
    return () => document.removeEventListener('visibilitychange', sendWhenBack);
  }, [brightness, state]);

  return taken;
}

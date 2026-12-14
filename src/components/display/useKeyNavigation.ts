'use client';

import { useEffect, useRef } from 'react';
import { wallKeyAction, type WallKeyAction } from '@/lib/wall-keys';
import { wallLayerIsOpen } from '@/components/modules/shared/wallLayers';

interface UseKeyNavigationOptions {
  /** False in an editor preview window, which no keyboard should steer. */
  enabled: boolean;
  /**
   * Live gate, asked at each keydown: the content is live (not dimmed by
   * idle or schedule, not asleep), no wake just happened, and no overlay
   * holds the display. While it says no, a key is only what it already was:
   * a wake, or a letter for whatever is open.
   */
  mayAct: () => boolean;
  onAction: (action: WallKeyAction) => void;
}

/**
 * Keys for a wall with no touchscreen: arrows and Page Up / Page Down change
 * screens, up and down change the brightness, S sleeps, Escape and Back go
 * back from an opened screen. The table and its rules are
 * `src/lib/wall-keys.ts`. While a sheet or the full-screen timer is open over
 * the wall, every key is that layer's (`wallLayers`), and none acts here.
 *
 * Capture phase, so the gate is asked before the sleep manager's own keydown
 * listener (bubble phase on the same window) wakes the display: the key that
 * wakes a sleeping wall then only wakes it, the same as the first touch.
 *
 * The browser's Back key is always swallowed, even while the gate says no:
 * a remote's back button must never take a kiosk off its page.
 */
export function useKeyNavigation({ enabled, mayAct, onAction }: UseKeyNavigationOptions): void {
  const mayActRef = useRef(mayAct);
  const onActionRef = useRef(onAction);
  useEffect(() => {
    mayActRef.current = mayAct;
    onActionRef.current = onAction;
  });

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const action = wallKeyAction(e);
      if (action === null) {
        // A held Back key repeats; the repeats must not get through either.
        if (e.key === 'BrowserBack') e.preventDefault();
        return;
      }
      if (action === 'back') e.preventDefault();
      if (!mayActRef.current() || wallLayerIsOpen()) return;
      // Arrows and Page keys would otherwise also scroll a list under them.
      e.preventDefault();
      // The sleep manager counts every keydown as someone at the wall and
      // wakes for it; the key that asks for sleep must not reach it.
      if (action === 'sleep') e.stopPropagation();
      onActionRef.current(action);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [enabled]);
}

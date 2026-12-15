'use client';

import { useEffect, useRef } from 'react';
import type { Screen } from '@/types/config';
import { loadScreenCode } from '@/lib/module-components';

/**
 * How long a screen has been drawn before the code of the screens near it is
 * asked for: the screen's own first draw, and on a Pi the page's first load,
 * go first.
 */
const WARM_AFTER_MS = 1_000;

/**
 * Loads the module code of the screens one move away from the one drawn
 * (`screensNearby`: the next and previous in the rotation and what its open
 * buttons open), and of the drawn screen itself, a moment after it appears.
 * A move whose screen's code is here starts at once; otherwise it waits for
 * it with the old screen still live (useScreenTransition), which on a slow
 * hub is a noticeable pause before the effect.
 *
 * Each module's code is fetched once per page load (the module's lazy
 * component keeps it), so going round the rotation asks for nothing new after
 * the first pass. Off in an editor preview window, which shows one screen.
 */
export function useWarmScreenCode(shown: Screen | null, nearby: Screen[], enabled: boolean): void {
  const screensRef = useRef<Screen[]>([]);
  useEffect(() => {
    screensRef.current = shown ? [shown, ...nearby] : nearby;
  });

  const shownId = shown?.id ?? null;
  const nearbyKey = nearby.map((s) => s.id).join(',');
  useEffect(() => {
    if (!enabled || shownId === null) return;
    const timer = setTimeout(() => {
      for (const screen of screensRef.current) void loadScreenCode(screen);
    }, WARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [enabled, shownId, nearbyKey]);
}

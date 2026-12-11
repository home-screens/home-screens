'use client';

import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { WAKE_TAP_GUARD_MS } from '@/hooks/useSleepManager';
import { setWallTouchGate } from '@/lib/wall-touch-gate';

/**
 * How long after a tap changes the screen a second tap is swallowed: long
 * enough for a quick double tap (a child's), short enough that a deliberate
 * tap on the new screen always lands.
 */
export const SCREEN_CHANGE_TAP_GUARD_MS = 450;

/**
 * Start the screen-change guard: a tap that changes the screen must not land
 * again on the screen it brought up. A quick double tap on an open button
 * would otherwise open whatever recipe now sits under the finger.
 */
export function startScreenChangeGuard(guardUntilRef: MutableRefObject<number>): void {
  guardUntilRef.current = Date.now() + SCREEN_CHANGE_TAP_GUARD_MS;
}

interface WallTapGuardsOptions {
  /** Whether the wall is showing live content a finger may act on. */
  contentIsLive: boolean;
  displayState: string;
  clearPause: () => void;
  /**
   * When the screen-change guard runs out (epoch ms). Owned by the rotator,
   * whose screen changes stamp it with `startScreenChangeGuard` from callbacks
   * that exist before the display state this hook needs.
   */
  screenChangeGuardUntilRef: MutableRefObject<number>;
}

/**
 * The taps the wall swallows, and the pause a wake clears.
 *
 * A tap on a sleeping display, or one dimmed by idle or by schedule, should
 * only wake it, and the same touch must not activate whatever tappable module
 * content (event blocks, chores, todos, recipes) happens to be under the
 * finger. Swipe navigation already has this gate via its `enabled` flag;
 * this is the click-side equivalent, applied at capture so it runs before
 * any module handler. The tap that changed the screen is swallowed the same
 * way for a moment (see `startScreenChangeGuard`).
 *
 * Returns `liveAndAwake`, asked at the moment of a key press: the content is
 * live and no wake just happened.
 */
export function useWallTapGuards({ contentIsLive, displayState, clearPause, screenChangeGuardUntilRef }: WallTapGuardsOptions) {
  // The one pause-clear that cannot live in usePauseRotation: it needs
  // displayState, which comes from useDisplayControl, which consumes the
  // clearPause that hook returns. Waking must never restore a pause set before
  // the display slept.
  const prevDisplayStateRef = useRef(displayState);
  const prevContentIsLiveRef = useRef(contentIsLive);
  const wakeGuardUntilRef = useRef(0);
  useEffect(() => {
    const prev = prevDisplayStateRef.current;
    prevDisplayStateRef.current = displayState;
    if (prev === 'asleep' && displayState !== 'asleep') clearPause();
    // Stamp wake transitions for the tap guard below. The sleep manager wakes
    // on a passive touchstart, so by the time the same finger's `click` fires
    // the state often already reads 'active'; the timestamp covers that gap.
    // Keyed on the content becoming live rather than on the state reaching
    // 'active', so raising a standing brightness back to 100 (which was never
    // a wake: the content was live and tappable the whole time) does not eat
    // the next 700ms of taps.
    const wasLive = prevContentIsLiveRef.current;
    prevContentIsLiveRef.current = contentIsLive;
    if (!wasLive && contentIsLive) {
      wakeGuardUntilRef.current = Date.now() + WAKE_TAP_GUARD_MS;
    }
  }, [displayState, contentIsLive, clearPause]);

  const contentIsLiveRef = useRef(contentIsLive);
  contentIsLiveRef.current = contentIsLive;
  useEffect(() => {
    function onClickCapture(e: MouseEvent) {
      // Alert controls are never module content: an urgent alert wakes the
      // display itself, and the tap on its Dismiss button seconds later must
      // land, not be eaten as the "wake tap".
      if (e.target instanceof Element && e.target.closest('[data-alert-control]')) return;
      if (!contentIsLiveRef.current || Date.now() < wakeGuardUntilRef.current || Date.now() < screenChangeGuardUntilRef.current) {
        e.stopPropagation();
        e.preventDefault();
      }
    }
    window.addEventListener('click', onClickCapture, { capture: true });
    // The same answer for the pieces that act on the finger itself, not on a click.
    setWallTouchGate(() => contentIsLiveRef.current && Date.now() >= wakeGuardUntilRef.current && Date.now() >= screenChangeGuardUntilRef.current);
    return () => {
      window.removeEventListener('click', onClickCapture, { capture: true });
      setWallTouchGate(null);
    };
    // The guard ref is one object for the rotator's whole life, so this still runs once.
  }, [screenChangeGuardUntilRef]);

  const liveAndAwake = useCallback(() => contentIsLiveRef.current && Date.now() >= wakeGuardUntilRef.current, []);
  return { liveAndAwake };
}

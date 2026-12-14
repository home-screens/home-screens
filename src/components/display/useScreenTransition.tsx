'use client';

import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { GlobalSettings, TransitionEffect } from '@/types/config';
import { getTransitionConfig, getViewTransitionKeyframes, transitionMovesScreen, type TransitionDirection } from '@/lib/transitions';

const supportsViewTransitions =
  typeof document !== 'undefined' && 'startViewTransition' in document;

/**
 * On `<html>` while a screen change that moves the screen runs
 * (`transitionMovesScreen`): the modules shown on every screen are captured
 * apart from the page then, so they hold still over it (globals.css).
 */
const PINNED_APART_ATTRIBUTE = 'data-pinned-apart';

let pinnedApartChanges = 0;

/**
 * Hold the pinned layer apart for the length of one screen change. Counted,
 * because a change started over a running one skips that one, whose end then
 * lands while the new one still needs the mark. Returns the release, safe to
 * call twice.
 */
function holdPinnedApart(): () => void {
  pinnedApartChanges += 1;
  document.documentElement.setAttribute(PINNED_APART_ATTRIBUTE, '');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pinnedApartChanges -= 1;
    if (pinnedApartChanges === 0) document.documentElement.removeAttribute(PINNED_APART_ATTRIBUTE);
  };
}

const noRelease = () => {};

/**
 * Wraps a DOM update in the View Transitions API for smooth compositor-driven
 * animation. Falls back to a direct update when the API isn't available.
 *
 * View Transitions capture GPU-backed screenshots of the old and new states,
 * then animate between them as flat textures on the compositor thread. This is
 * dramatically cheaper than animating live DOM layers.
 */
function startScreenTransition(
  updateFn: () => void,
  effect: TransitionEffect,
  durationMs: number,
  easing: string,
  direction: TransitionDirection,
) {
  if (!supportsViewTransitions || durationMs === 0 || effect === 'none') {
    updateFn();
    return;
  }

  // Set before the old screen is captured, so the pinned layer is in that
  // capture under its own name; lifted once the change is over or skipped.
  // A fade leaves the layer in the page's capture, glass and all.
  const release = transitionMovesScreen(effect) ? holdPinnedApart() : noRelease;
  const vt = document.startViewTransition(() => {
    flushSync(updateFn);
  });
  vt.finished.then(release, release);

  const kf = getViewTransitionKeyframes(effect, direction);

  vt.ready
    .then(() => {
      const opts: KeyframeAnimationOptions = { duration: durationMs, easing, fill: 'both' };

      document.documentElement.animate(kf.exit, {
        ...opts,
        pseudoElement: '::view-transition-old(root)',
      });
      document.documentElement.animate(kf.enter, {
        ...opts,
        pseudoElement: '::view-transition-new(root)',
      });
    })
    .catch(() => {
      // A concurrent startViewTransition() call aborted this transition. The
      // DOM update already committed via flushSync; only the animation is lost.
    });
}

/**
 * Returns a referentially stable `transition(updateFn)` that runs the update
 * inside a View Transition using the CURRENT transition settings.
 *
 * The stability is the point. ScreenRotator's navigation callbacks
 * (`goToScreen` / `nextScreen` / `prevScreen`) are dependencies of several
 * effects and are handed to the remote-command layer, so recreating them every
 * time an unrelated transition setting changes would churn all of that. Reading
 * the live config through refs keeps this callback's identity fixed for the
 * component's lifetime while still honouring an edit made seconds ago.
 *
 * Keeping the refs here rather than in ScreenRotator is what lets the
 * navigation callbacks list honest dependency arrays: previously each one
 * carried an `eslint-disable react-hooks/exhaustive-deps` to account for the
 * refs being read but not declared.
 */
export function useScreenTransition(
  settings: GlobalSettings,
): (updateFn: () => void, direction?: TransitionDirection) => void {
  const tc = getTransitionConfig(settings.transitionEffect, settings.transitionDuration);

  const effectRef = useRef<TransitionEffect>(settings.transitionEffect ?? 'fade');
  const durationMsRef = useRef(tc.duration * 1000);
  const easingRef = useRef(tc.easing);

  useEffect(() => {
    effectRef.current = settings.transitionEffect ?? 'fade';
    durationMsRef.current = tc.duration * 1000;
    easingRef.current = tc.easing;
  }, [settings.transitionEffect, tc.duration, tc.easing]);

  // Direction is a per-call argument (not a ref): backward mirrors the
  // directional effects so prev navigation animates the way it moves.
  return useCallback((updateFn: () => void, direction: TransitionDirection = 'forward') => {
    startScreenTransition(updateFn, effectRef.current, durationMsRef.current, easingRef.current, direction);
  }, []);
}

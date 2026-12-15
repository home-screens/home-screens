'use client';

import { startTransition, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { GlobalSettings, Screen, TransitionEffect } from '@/types/config';
import { getTransitionConfig, getViewTransitionKeyframes, transitionMovesScreen, type TransitionDirection } from '@/lib/transitions';
import { loadScreenCode } from '@/lib/module-components';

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
 * The parts of the wall that hold still while the screen moves: the dots and
 * the modules shown on every screen. While a view transition runs the browser
 * hands every tap to the page itself (`<html>`), so a tap on one of these
 * reached nothing; the last such tap is made again on what is under the
 * finger once the change is over. A tap on the moving screen stays lost on
 * purpose: what is under the finger by then is not what the person saw.
 */
const HOLDS_STILL = '[data-pagination], [data-pinned-layer]';

let runningChanges = 0;
let tapDuringChange: { x: number; y: number } | null = null;

function noteTapDuringChange(e: MouseEvent) {
  if (e.target === document.documentElement) tapDuringChange = { x: e.clientX, y: e.clientY };
}

function changeStarted() {
  runningChanges += 1;
  if (runningChanges === 1) window.addEventListener('click', noteTapDuringChange, { capture: true });
}

function changeEnded() {
  runningChanges -= 1;
  if (runningChanges > 0) return;
  window.removeEventListener('click', noteTapDuringChange, { capture: true });
  const tap = tapDuringChange;
  tapDuringChange = null;
  if (!tap) return;
  const under = document.elementFromPoint(tap.x, tap.y);
  const still = under?.closest(HOLDS_STILL);
  const control = still ? under?.closest('button, a, [role="button"]') : null;
  if (control instanceof HTMLElement && still?.contains(control)) control.click();
}

/**
 * The longest a change waits, inside its transition, for React to draw the
 * new screen. The browser paints nothing while it waits, the clock included,
 * so the modules' code is fetched before the transition starts; what is left
 * is React taking up code that has just arrived, a few microtasks. The cap
 * only keeps something unforeseen from stopping the wall for long.
 */
const SCREEN_DRAWN_WAIT_MS = 300;

/**
 * Wraps the drawing of the new screen in the View Transitions API for smooth
 * compositor-driven animation. Only called where the API is there and the
 * effect moves something.
 *
 * View Transitions capture GPU-backed screenshots of the old and new states,
 * then animate between them as flat textures on the compositor thread. This is
 * dramatically cheaper than animating live DOM layers.
 *
 * `draw` puts the new screen on the page and returns what the browser waits
 * for before it takes the new picture.
 */
function startScreenTransition(
  draw: () => Promise<void> | undefined,
  effect: TransitionEffect,
  durationMs: number,
  easing: string,
  direction: TransitionDirection,
) {
  // Set before the old screen is captured, so the pinned layer is in that
  // capture under its own name; lifted once the change is over or skipped.
  // A fade leaves the layer in the page's capture, glass and all.
  const release = transitionMovesScreen(effect) ? holdPinnedApart() : noRelease;
  let vt: ViewTransition;
  try {
    vt = document.startViewTransition(draw);
  } catch {
    // Never expected; the new screen must be drawn all the same.
    release();
    void draw();
    return;
  }
  changeStarted();
  let ended = false;
  const end = () => {
    release();
    if (ended) return;
    ended = true;
    changeEnded();
  };
  vt.finished.then(end, end);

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
      // new screen is drawn all the same; only the animation is lost.
    });
}

interface MoveAsked {
  direction: TransitionDirection;
}

export interface ScreenChange {
  /**
   * The screen to draw. It is the one the wall is headed for, except while
   * a move waits for that screen's modules' code: then it is still the one
   * the move leaves, which stays live (its clock ticks, its taps land).
   */
  shown: Screen | null;
  /**
   * Asks for a move: `update` (the state that says where the wall is
   * headed) runs at once, and the screen it brings is drawn with the chosen
   * effect, moving `direction`, as soon as its modules' code is here.
   */
  move: (update: () => void, direction?: TransitionDirection) => void;
}

/**
 * Where the wall is headed (`heading`) and what it draws (`shown`), kept
 * apart so that a screen whose code has not arrived never stops the wall.
 *
 * Every screen change, asked for or not, first changes where the wall is
 * headed: the index, the opened or pinned screen, the takeover. That commits
 * at once, so a key, a flick or a tap that comes while the new screen is on
 * its way reads where the wall is going: Escape after Open goes back from the
 * opened screen (to the screen still drawn, so nothing moves), a second arrow
 * counts from the screen the first one asked for, and a dot moves the wall
 * from there.
 *
 * What is drawn then follows:
 * - A move (`move`) with an effect that moves something, where the browser
 *   has view transitions: the change waits for the new screen's module code
 *   (`loadScreenCode`) with the old screen still drawn and live, then runs
 *   the transition. Its update draws the new screen in one commit, so the
 *   browser's old picture is the screen being left and its new picture the
 *   one arriving. Waiting inside the transition instead (the earlier way)
 *   froze the whole wall, its clock included, because the browser paints
 *   nothing while a transition's update is pending. Further moves asked
 *   during the wait go into the same one: the wall moves once, from the
 *   screen it shows to the last one asked for, the way the last ask points.
 * - Anything else (a rule's takeover, a change of the screen list, a move
 *   with the effect None or a duration of 0, a browser with no view
 *   transitions): the new screen is drawn in a transition of React's own.
 *   React keeps the old screen up and live until the new one's code is
 *   here, then shows it in one commit.
 *
 * `move` is referentially stable, and the effect settings are read when a
 * move starts. ScreenRotator's navigation callbacks (`goToScreen` /
 * `nextScreen` / `prevScreen`) are dependencies of several effects and are
 * handed to the remote-command layer, so recreating them every time an
 * unrelated transition setting changed would churn all of that.
 */
export function useScreenTransition(settings: GlobalSettings, heading: Screen | null, screens: Screen[]): ScreenChange {
  const effect: TransitionEffect = settings.transitionEffect ?? 'fade';
  const tc = getTransitionConfig(settings.transitionEffect, settings.transitionDuration);
  const durationMs = tc.duration * 1000;
  const animates = supportsViewTransitions && effect !== 'none' && durationMs > 0;

  const headingId = heading?.id ?? null;
  const [drawnId, setDrawnId] = useState<string | null>(headingId);
  const [moveAsked, setMoveAsked] = useState<MoveAsked | null>(null);

  // The screen React has put on the page, for a transition's update to wait
  // on: the layout effect runs in the same commit as the screen it names.
  const drawnRef = useRef(drawnId);
  const waitersRef = useRef(new Set<() => void>());
  // The screen a transition has been started for and not drawn yet: the
  // browser runs its update a frame later, and a render in between must not
  // start a second one for the same screen.
  const startedForRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    drawnRef.current = drawnId;
    startedForRef.current = null;
    waitersRef.current.forEach((check) => check());
  }, [drawnId]);

  // Draws screen `id` and lets go of the move that asked for it (not of one
  // asked since, which still wants its own effect).
  const draw = useCallback((id: string | null, asked: MoveAsked | null) => {
    setDrawnId(id);
    setMoveAsked((current) => (current === asked ? null : current));
  }, []);

  const drawInTransition = useCallback((id: string | null, asked: MoveAsked) => {
    flushSync(() => { draw(id, asked); });
    if (drawnRef.current === id) return undefined;
    // React is still taking up the code of a module that has just arrived.
    return new Promise<void>((resolve) => {
      const waiters = waitersRef.current;
      const done = () => {
        clearTimeout(timer);
        waiters.delete(check);
        resolve();
      };
      const check = () => { if (drawnRef.current === id) done(); };
      const timer = setTimeout(done, SCREEN_DRAWN_WAIT_MS);
      waiters.add(check);
    });
  }, [draw]);

  useLayoutEffect(() => {
    if (headingId === drawnId) {
      // A move that ended where the wall already is (Escape while an open
      // waited for its code): nothing to draw.
      if (moveAsked) setMoveAsked(null);
      return;
    }
    if (!moveAsked || !animates || !heading) {
      startTransition(() => { draw(headingId, moveAsked); });
      return;
    }
    if (startedForRef.current === headingId) return;
    let cancelled = false;
    const start = (arrived: boolean) => {
      if (cancelled) return;
      if (!arrived) {
        // Some of its code could not be loaded: no effect, and React shows
        // what it can (a module that cannot load says so in its own box).
        startTransition(() => { draw(headingId, moveAsked); });
        return;
      }
      startedForRef.current = headingId;
      startScreenTransition(() => drawInTransition(headingId, moveAsked), effect, durationMs, tc.easing, moveAsked.direction);
    };
    const arriving = loadScreenCode(heading);
    if (arriving === null) start(true);
    else void arriving.then(start);
    return () => { cancelled = true; };
  }, [heading, headingId, drawnId, moveAsked, animates, effect, durationMs, tc.easing, draw, drawInTransition]);

  // Without an effect there is nothing to wait for: the change is drawn the
  // way any other is.
  const animatesRef = useRef(animates);
  useLayoutEffect(() => { animatesRef.current = animates; }, [animates]);
  const move = useCallback((update: () => void, direction: TransitionDirection = 'forward') => {
    if (animatesRef.current) setMoveAsked({ direction });
    update();
  }, []);

  const shown = drawnId === headingId ? heading : screens.find((s) => s.id === drawnId) ?? heading;
  return { shown, move };
}

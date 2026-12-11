'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Never shrink past this fraction of the requested size: below it the view is
 * unreadable anyway, and a hard floor bounds the search. 0.3 is where the
 * Forecast page at 4x-large with a seven-day list still fits a portrait wall
 * (the type lands a little above medium there).
 */
export const FIT_MIN_FACTOR = 0.3;
/** Bisection steps. 7 gives ~0.5% precision over the [FIT_MIN_FACTOR, 1] range. */
const STEPS = 7;

/**
 * Attribute the caller must stamp on the measured element, carrying the factor
 * that element is currently rendered at.
 *
 * This is the hook's half of a two-way contract, and it is load-bearing — see
 * the staleness note on `useFitScale`. Without it the hook cannot tell whether
 * the layout it is about to measure belongs to the probe it is testing.
 */
export const FIT_FACTOR_ATTR = 'data-fit-factor';

/**
 * Attribute the caller stamps with `settled`, so a test (or anything else
 * waiting on the layout) can tell a finished fit from one still bisecting
 * without guessing at a timeout.
 */
export const FIT_SETTLED_ATTR = 'data-fit-settled';

/**
 * Attribute for an interior box whose content must fit inside it.
 *
 * The root's scroll metrics only see overflow past the root's own edge. A
 * fixed-width column can hold content wider than itself without moving
 * either number — the content renders over the neighbouring column — and
 * the loop would report a fit. The landscape Panorama hero did exactly that:
 * the temperature and its icon spilled out of the left column and over the
 * temperature ribbon, at factor 1, with every overflow check green. Stamp
 * the column (or card) and the loop measures it alongside the root.
 */
export const FIT_MEASURE_ATTR = 'data-fit-measure';

/**
 * How many frames to wait for React to commit a probe before giving up.
 *
 * A caller that never stamps the attribute is measured immediately (see
 * `isCommitted`), so this only governs a caller that *does* stamp and whose
 * commit is slow. It was 20, after which the loop measured the stale layout
 * anyway — which is the section-11 corruption reappearing whenever the
 * machine is busy for a third of a second: a cold server start, a burst of
 * parallel work, a Pi under load. Five seconds is far past any real commit,
 * and on expiry the loop settles (see the expiry branch in `measure`) instead
 * of measuring something it knows is stale.
 */
const MAX_COMMIT_WAIT_FRAMES = 300;

export interface FitScale {
  /** The scale factor to render at right now (1 while the first probe runs). */
  factor: number;
  /** True once the search has finished and `factor` is final for these deps. */
  settled: boolean;
}

/**
 * The largest scale factor at which a fixed-height layout still fits its canvas.
 *
 * Panorama and Almanac are vertical stacks of fixed-height cards, unlike the
 * other fullscreen modules whose grids reflow, so a large `typographySize` can
 * push them past the canvas and clip.
 *
 * This bisects rather than shrinking one-directionally. A shrink-only loop
 * converges on *a* factor that fits, not the *largest* one, and the landing
 * point depends on how many passes it took — which made the rendered hero
 * non-monotonic across typography sizes (2x-large came out larger than
 * 4x-large). Bisection always returns the best factor for a given content set,
 * so bigger settings reliably render bigger.
 *
 * Returns 1 whenever the content already fits, so the common sizes pay nothing.
 * With `enabled` false (a view that scrolls instead of shrinking) it returns 1,
 * settled, without measuring.
 *
 * "Fits" is judged on the measured element and on every descendant stamped
 * with `FIT_MEASURE_ATTR` — see that attribute for why the root alone is not
 * enough.
 *
 * ## Why the caller must stamp `FIT_FACTOR_ATTR`
 *
 * Each step dispatches `setFit` with the probe and schedules the next measurement
 * for the following animation frame. That silently assumes React has committed
 * the probe by then, and it has not: React's scheduler commits on a
 * MessageChannel task, so under load — rapid config edits are exactly that —
 * the commit slips past the next frame.
 *
 * When it slips, the loop judges the new probe against the *previous* layout.
 * A "does not fit" verdict for a probe that would have fit drags `hi` down and
 * the bisection converges inside the wrong interval: measured live, a probe of
 * 0.67 was judged against the 1.0 layout (`scrollHeight` 2153 vs a 1920 box)
 * and the view settled around 0.66 instead of 0.88. Type came out tiny, the
 * `flex: 1` sections absorbed the slack, and the 7-day rows spread apart — and
 * it stuck, because nothing re-runs the effect until the deps change again.
 * Reloading the page was the only cure.
 *
 * So the loop no longer trusts the clock. It reads the factor off the very
 * element it is about to measure: React writes the attribute and the styles in
 * the same commit, so an attribute that matches the probe proves the layout
 * does too. If it does not match yet, the frame is skipped, not counted.
 */
export function useFitScale(ref: RefObject<HTMLElement | null>, deps: unknown[], enabled = true): FitScale {
  const [fit, setFit] = useState<FitScale>({ factor: 1, settled: !enabled });
  const stateRef = useRef({ lo: FIT_MIN_FACTOR, hi: 1, step: 0, probe: 1, proven: false });

  useLayoutEffect(() => {
    if (!enabled) {
      // The view scrolls or pages itself, so it is drawn at full size and never measured.
      setFit({ factor: 1, settled: true });
      return;
    }
    const el = ref.current;
    if (!el) return;

    // `proven` is whether any probe has been measured to fit; until it is,
    // `lo` is the unmeasured FIT_MIN_FACTOR floor and must not be settled on.
    stateRef.current = { lo: FIT_MIN_FACTOR, hi: 1, step: 0, probe: 1, proven: false };
    setFit({ factor: 1, settled: false });

    let cancelled = false;
    let raf = 0;
    let waited = 0;

    /**
     * Whether the element is rendered at `probe` right now. An absent
     * attribute means the caller opted out of the contract; treat the layout
     * as current rather than blocking on a promise nobody made.
     */
    const isCommitted = (node: HTMLElement, probe: number) => {
      const stamped = node.getAttribute(FIT_FACTOR_ATTR);
      if (stamped === null) return true;
      return Math.abs(Number(stamped) - probe) < 1e-9;
    };

    const overflows = (box: HTMLElement) =>
      box.scrollHeight - box.clientHeight > 1 || box.scrollWidth - box.clientWidth > 1;

    /** The root and every stamped interior box hold their content. */
    const fits = (node: HTMLElement) => {
      if (overflows(node)) return false;
      for (const box of node.querySelectorAll<HTMLElement>(`[${FIT_MEASURE_ATTR}]`)) {
        if (overflows(box)) return false;
      }
      return true;
    };

    /**
     * Whether a web font is still on its way. The measured text is laid out
     * in the fallback face until the woff2 lands (`font-display: swap`), and
     * the swap changes every line's height after the bisection has settled,
     * with nothing to re-run it: the first fit after a cold build came out at
     * 0.83 where a warm one gave 0.75. Reading layout is what starts the
     * load, so this is checked *after* the measurement that triggered it.
     */
    const fontsLoading = () =>
      typeof document !== 'undefined' && document.fonts?.status === 'loading';

    const measure = () => {
      if (cancelled) return;
      const node = ref.current;
      if (!node) return;
      const st = stateRef.current;

      // Measuring a layout that belongs to the previous probe corrupts the
      // bisection permanently, so wait for the commit instead of guessing.
      if (!isCommitted(node, st.probe)) {
        if (waited < MAX_COMMIT_WAIT_FRAMES) {
          waited += 1;
          raf = requestAnimationFrame(measure);
          return;
        }
        // The commit never arrived. A stale measurement is never right — it
        // is exactly the corruption the stamp exists to prevent — so this
        // probe is not judged. Settle on the largest factor measured to fit
        // if there is one; otherwise on the layout actually on screen, which
        // is the only factor known to have committed (the FIT_MIN_FACTOR floor
        // has been measured by nobody, and is the tiny type this loop exists
        // to avoid). Loud, so the next field occurrence can be diagnosed.
        const onScreen = Number(node.getAttribute(FIT_FACTOR_ATTR));
        const fallback = st.proven ? st.lo : (Number.isFinite(onScreen) ? onScreen : 1);
        console.warn(
          `[useFitScale] probe ${st.probe.toFixed(3)} never committed after ${MAX_COMMIT_WAIT_FRAMES} frames `
          + `(step ${st.step}, on screen ${onScreen}); settling on ${fallback.toFixed(3)}`,
        );
        st.probe = fallback;
        setFit({ factor: fallback, settled: true });
        return;
      }
      waited = 0;

      const fitted = fits(node);
      if (fontsLoading()) {
        // That measurement was taken in the fallback face. Throw it away and
        // take it again once the real one is in.
        document.fonts.ready.then(() => { if (!cancelled) raf = requestAnimationFrame(measure); });
        return;
      }

      if (fitted) {
        // The current probe fits. It is the best known lower bound; if we are
        // still searching, try larger, otherwise settle here.
        st.lo = st.probe;
        st.proven = true;
      } else {
        st.hi = st.probe;
      }

      if (st.step === 0 && st.lo === 1) {
        // Fitted at full size, nothing to do.
        setFit({ factor: 1, settled: true });
        return;
      }
      if (st.step >= STEPS) {
        st.probe = st.lo;
        setFit({ factor: st.lo, settled: true });
        return;
      }

      st.step += 1;
      st.probe = (st.lo + st.hi) / 2;
      setFit({ factor: st.probe, settled: false });
      raf = requestAnimationFrame(measure);
    };

    raf = requestAnimationFrame(measure);
    return () => { cancelled = true; cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller passes the layout inputs
  }, [enabled, ...deps]);

  return fit;
}

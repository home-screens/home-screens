'use client';
import { useRef, useState, useLayoutEffect } from 'react';

/** Never scale below this, however small the box gets, unless the caller sets its own floor. */
const MIN_FONT_PX = 6;
/** Leave a sliver of slack so sub-pixel rounding can't reintroduce an overflow. */
const SAFETY = 0.995;
/** Stop once the largest known-fitting and smallest known-too-big scales are this close. */
const TOLERANCE = 0.02;
/**
 * Hard cap on measure/correct rounds per content change. Each round is a
 * re-render; the bracket halves every round, so 8 is far more precision than
 * TOLERANCE needs and exists only to bound pathological content.
 */
const MAX_STEPS = 8;
/**
 * How much smaller the content has to measure, as a share of the size it
 * settled at, before a fit is worth trying again for a bigger one. Letters
 * and digits of slightly different widths must not move the size back and forth.
 */
const LOOSER_BY = 0.04;

/** The content as it measured when the fit settled at this scale in this box. */
interface Settled { key: string; box: string; scale: number; width: number; height: number; shape: string }

/** The words with every digit alike: "9 mph" and "12 mph" differ, "11 mph" and "12 mph" do not. */
const textShape = (el: HTMLElement) => (el.textContent ?? '').replace(/\d/g, '0');

/**
 * Scales a font size down until the measured content fits its box, landing on
 * the largest size that fits.
 *
 * `useScaledFontSize` derives a font size from the container height alone, which
 * only works when a view's footprint is a fixed multiple of its font size. That
 * assumption breaks for any layout whose size depends on configuration or width:
 * the weather `current` view is 12.4em tall with one stat and 15.1em with six,
 * because the stats row wraps; `daily` runs out of width before height once it
 * lays five day columns side by side. No single scale factor fits those, so the
 * content has to be measured.
 *
 * Attach `boxRef` to the fixed-size container and `contentRef` to a wrapper
 * around the content: either a natural-height one (measured via offsetHeight)
 * or a fill-height one whose children overflow (measured via scrollHeight).
 * Both axes are fitted.
 *
 * Pass a `resetKey` that changes whenever the content itself changes (which
 * config rows render, the day count, …) so the fit is recomputed from scratch
 * rather than staying shrunk after the content gets shorter. A change in the
 * box's own size restarts the search on its own: the caller has nothing to
 * pass for that.
 *
 * Content that changes under the same key (a forecast with wider numbers, a
 * card's text size) starts it again as well: when it no longer fits at the
 * size the fit settled on, and when it got smaller or reads differently, so
 * the size may come back up. A caller that sets its own floor only ever gets
 * the first once the fit has settled: a countdown in words would change size
 * as its seconds go from two digits to one. Reaching the floor is not settling:
 * the caller shows less there, and the rest grows back into the room it left.
 *
 * Never scales up past `desired`: when the content already fits, `fontSize` is
 * `desired` unchanged, so views that never overflow render exactly as before.
 *
 * Never scales below `minFontSize` either. Content that still does not fit
 * there settles at exactly that size, which a caller can check for and then
 * show less rather than shrink further.
 */
export function useFitFontSize(desired: number, resetKey: string, minFontSize = MIN_FONT_PX): {
  boxRef: React.RefObject<HTMLDivElement | null>;
  contentRef: React.RefObject<HTMLDivElement | null>;
  fontSize: number;
} {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // `lo` is the largest scale measured to fit, `hi` the smallest measured not to.
  // Keyed so a change in `desired`/`resetKey` renders at full size again before
  // re-measuring; storing the key alongside avoids a reset-then-measure effect
  // ordering problem.
  const [fit, setFit] = useState({ key: '', box: '', scale: 1, lo: 0, hi: Infinity, steps: 0 });
  const key = `${desired}|${resetKey}`;
  const matches = fit.key === key;
  const scale = matches ? fit.scale : 1;
  const lo = matches ? fit.lo : 0;
  const hi = matches ? fit.hi : Infinity;
  const steps = matches ? fit.steps : 0;
  const settledRef = useRef<Settled | null>(null);

  // Layout effect: measure and correct before the browser paints, so an
  // overflowing first frame never reaches the screen.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) return;

    let cancelled = false;
    const step = (next: typeof fit) => {
      settledRef.current = null;
      setFit(next);
    };

    const measure = () => {
      if (cancelled) return;
      const boxH = box.clientHeight;
      const boxW = box.clientWidth;
      // offsetHeight covers a natural-height wrapper; scrollHeight covers a
      // fill-height one whose own children overflow (the `combined` view splits
      // itself into fixed 25/25/50 bands, so its wrapper is always exactly the
      // box height while the rows inside a band spill past the bottom).
      const contentH = Math.max(content.offsetHeight, content.scrollHeight);
      // Width matters too: a forecast row of day columns overflows sideways
      // before it overflows down. `scrollWidth` only sees overflow past the END
      // edge, so any row measured this way must pack toward the start when it
      // overflows (justify-between/start, never around/center: those split the
      // overflow across both edges and would leave half of it unmeasured).
      const contentW = content.scrollWidth;
      if (!boxH || !contentH) return;

      // The measured text is laid out in the fallback face until the woff2
      // lands (`font-display: swap`), and the swap moves every line after the
      // search has settled with nothing to re-run it. Reading the layout above
      // is what starts the load, so this is checked after the measurement it
      // invalidates, not before. Same guard `useFitScale` carries.
      if (typeof document !== 'undefined' && document.fonts?.status === 'loading') {
        document.fonts.ready.then(() => { if (!cancelled) measure(); });
        return;
      }

      // A box that changed size invalidates the bracket: it was measured
      // against the old one, and a settled bracket otherwise pins the fit
      // forever: a box that grows can never win back the size it lost,
      // because "fits" is all a larger box can ever report.
      const boxKey = `${boxW}x${boxH}`;
      if (matches && fit.box !== boxKey) {
        step({ key, box: boxKey, scale: 1, lo: 0, hi: Infinity, steps: 0 });
        return;
      }

      // Fit is judged in pixels, not by how small the correction got: a
      // step-size threshold tolerates a different number of pixels at every
      // scale and box size, and left `current` one pixel over at 600x700 while
      // passing at every other size.
      const fits = contentH <= boxH && (!contentW || contentW <= boxW);
      const settled: Settled = { key, box: boxKey, scale, width: contentW, height: contentH, shape: textShape(content) };

      // Settled here before. The bracket is closed, so on its own it would
      // keep this size whatever the content does now. Compared only at the
      // scale it settled on: every other scale measures differently anyway.
      const seen = settledRef.current;
      if (matches && seen && seen.key === key && seen.box === boxKey && seen.scale === scale) {
        const overflows = !fits
          && (contentH > seen.height || contentW > seen.width)
          && desired * scale > minFontSize * 1.001;
        const mayGrow = minFontSize === MIN_FONT_PX
          && (settled.shape !== seen.shape
            || contentH < seen.height * (1 - LOOSER_BY)
            || contentW < seen.width * (1 - LOOSER_BY));
        // It cannot chase itself: settling draws nothing, so the next look
        // comes from a new render or a new size, not from this one.
        if (overflows || mayGrow) {
          step({ key, box: boxKey, scale: 1, lo: 0, hi: Infinity, steps: 0 });
        }
        return;
      }

      const nextLo = fits ? Math.max(lo, scale) : lo;
      const nextHi = fits ? hi : Math.min(hi, scale);

      // Nothing bigger than `desired` is on the table, so a fit at scale 1 is
      // done. A new key is recorded even then: left unrecorded, the bracket of
      // the key before it stays in state, and the moment that key comes back
      // (a size stepped down and straight back up) its settled bracket is
      // resumed for content that has since changed, and pins it overflowing.
      if (fits && nextHi === Infinity) {
        if (!matches) step({ key, box: boxKey, scale: 1, lo: 0, hi: Infinity, steps: 0 });
        return;
      }
      // Bracket tight enough, or out of rounds: settle on a size known to fit.
      if (steps >= MAX_STEPS || nextHi - nextLo <= TOLERANCE) {
        if (!fits && nextLo > 0 && nextLo < scale) {
          step({ key, box: boxKey, scale: nextLo, lo: nextLo, hi: nextHi, steps: steps + 1 });
        } else {
          settledRef.current = settled;
        }
        return;
      }

      // Overflowing with no known-good scale yet: jump straight to the
      // proportional estimate, which is usually within a few percent. After
      // that the bracket bisects, so a bad estimate costs rounds, not accuracy.
      const next = fits
        ? Math.min(1, (scale + nextHi) / 2)
        : nextLo > 0
          ? (nextLo + scale) / 2
          : Math.max(
            Math.min(1, minFontSize / desired),
            scale * Math.min(boxH / contentH, boxW && contentW ? boxW / contentW : 1) * SAFETY,
          );

      if (Math.abs(next - scale) > 0.001) {
        step({ key, box: boxKey, scale: next, lo: nextLo, hi: nextHi, steps: steps + 1 });
      } else if (minFontSize === MIN_FONT_PX) {
        settledRef.current = settled;
      }
      // At a floor of the caller's own nothing is settled yet: the caller now
      // shows less, and what is left grows back into the room that makes.
    };

    const ro = new ResizeObserver(measure);
    ro.observe(box);
    ro.observe(content);
    measure();
    return () => { cancelled = true; ro.disconnect(); };
  });

  return { boxRef, contentRef, fontSize: desired * scale };
}

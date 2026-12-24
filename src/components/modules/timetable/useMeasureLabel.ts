'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { estimateLabelPx, LABEL_TYPE, type MeasureLabel } from '@/lib/timetable-layout';

/**
 * Label widths read off the page, in the typeface the household picked.
 *
 * The probe is drawn at the label's real size rather than at a large one and
 * scaled: a wall without fractional letter positions rounds every letter to a
 * whole pixel, and a long name at 14px gathers several of them.
 */

/** Everything measured with the typefaces loaded so far. */
const widths = new Map<string, number>();
const listeners = new Set<() => void>();
let probe: HTMLSpanElement | null = null;
let version = 0;
let watching = false;

/** A typeface arriving changes every width that was read in its stand-in. */
function fontsChanged(): void {
  widths.clear();
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  // Watched from the first card on, so nothing read before a card left can be stale when one comes back.
  if (!watching && document.fonts?.addEventListener) {
    document.fonts.addEventListener('loadingdone', fontsChanged);
    watching = true;
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function readWidth(text: string, fontFamily: string, kind: keyof typeof LABEL_TYPE, fontPx: number): number {
  const key = `${kind}|${fontPx}|${fontFamily}|${text}`;
  const known = widths.get(key);
  if (known !== undefined) return known;
  if (!probe?.isConnected) {
    probe = document.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;pointer-events:none;white-space:pre';
    document.body.appendChild(probe);
  }
  const type = LABEL_TYPE[kind];
  probe.style.fontFamily = fontFamily;
  probe.style.fontSize = `${fontPx}px`;
  probe.style.fontWeight = String(type.weight);
  probe.style.letterSpacing = `${type.spacingEm}em`;
  probe.textContent = text;
  // The style's own width, which a zoomed-out editor canvas does not scale.
  const width = parseFloat(getComputedStyle(probe).width);
  probe.textContent = '';
  const settled = width > 0 ? width : estimateLabelPx(text, kind, fontPx);
  widths.set(key, settled);
  return settled;
}

/** A measure for `cardModel` in this typeface, a new one each time a typeface finishes loading. */
export function useMeasureLabel(fontFamily: string): MeasureLabel {
  const loaded = useSyncExternalStore(subscribe, () => version, () => 0);
  return useMemo<MeasureLabel>(
    () => (text, kind, fontPx) =>
      typeof document === 'undefined' ? estimateLabelPx(text, kind, fontPx) : readWidth(text, fontFamily, kind, fontPx),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `loaded` is what makes the widths new
    [fontFamily, loaded],
  );
}

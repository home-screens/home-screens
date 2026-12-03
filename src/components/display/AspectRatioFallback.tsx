'use client';

import { useEffect } from 'react';
import { RATIO_BY_VAR, RATIO_VAR } from '@/lib/aspect-box';

/** How long to wait after the page changes before looking for new boxes. */
const SETTLE_MS = 150;
const BOXES = `[style*="${RATIO_VAR}"]`;

function browserHasAspectRatio(): boolean {
  try {
    return CSS.supports('aspect-ratio', '1 / 1');
  } catch {
    return false;
  }
}

/**
 * Gives an old browser the shape of a box it cannot work out for itself.
 *
 * A wall box sized by a ratio is written with `aspectBox`. A current browser
 * reads the `aspect-ratio` and this component does nothing at all. A browser
 * without it (Chromium before 88, a 2022 smart TV) would leave the box with
 * no height, so this finds each one, watches the side the layout sets, and
 * writes the other side from the ratio.
 */
export default function AspectRatioFallback() {
  useEffect(() => {
    if (browserHasAspectRatio() || typeof ResizeObserver === 'undefined') return;

    const size = (el: HTMLElement) => {
      const ratio = Number(el.style.getPropertyValue(RATIO_VAR));
      if (!(ratio > 0)) return;
      if (el.style.getPropertyValue(RATIO_BY_VAR).trim() === 'height') {
        const want = el.offsetHeight * ratio;
        if (el.offsetHeight > 0 && Math.abs(el.offsetWidth - want) > 0.5) el.style.width = `${want}px`;
      } else {
        const want = el.offsetWidth / ratio;
        if (el.offsetWidth > 0 && Math.abs(el.offsetHeight - want) > 0.5) el.style.height = `${want}px`;
      }
    };

    const watched = new WeakSet<Element>();
    const resizes = new ResizeObserver((entries) => {
      for (const entry of entries) size(entry.target as HTMLElement);
    });
    const scan = () => {
      const boxes = document.querySelectorAll<HTMLElement>(BOXES);
      for (let i = 0; i < boxes.length; i++) {
        const el = boxes[i];
        if (!watched.has(el)) {
          watched.add(el);
          resizes.observe(el);
        }
        size(el);
      }
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        scan();
      }, SETTLE_MS);
    };
    scan();
    const changes = new MutationObserver(later);
    changes.observe(document.documentElement, { subtree: true, childList: true });
    return () => {
      changes.disconnect();
      resizes.disconnect();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);

  return null;
}

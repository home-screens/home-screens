'use client';

import { useEffect } from 'react';
import { findSafeMixes, parseComputedColor, resolveColor, toRgbaString, type MixContext, type Rgba } from '@/lib/color-mix-safe';

/** How long to wait after the page changes before working the colours out again. */
const SETTLE_MS = 150;

/** Where a wrapped mix can sit: an inline style, or an SVG shape's own colour attributes. */
const HOLDERS = ['style', 'fill', 'stroke', 'stop-color', 'flood-color'];
const WRAPPED = HOLDERS.map((a) => `[${a}*="--hsm-"]`).join(',');

function browserHasColorMix(): boolean {
  try {
    return CSS.supports('color', 'color-mix(in srgb, red, blue)');
  } catch {
    return false;
  }
}

/**
 * Gives an old browser the colours it cannot mix for itself.
 *
 * Every inline `color-mix()` on the wall is written by `mixSafe` as
 * `var(--hsm-x, color-mix(...))`. A current browser uses the mix and this
 * component does nothing at all. A browser without `color-mix()` (a smart
 * TV's own browser from before 2025) would paint nothing there, so this
 * finds each such element, works the mix out against that element's own
 * variables and text colour, and sets `--hsm-x` on it. It runs again a
 * moment after anything on the page changes, because a new card, an opened
 * sheet or a changed theme colour all mean new answers.
 */
export default function ColorMixFallback() {
  useEffect(() => {
    if (browserHasColorMix()) return;

    const probe = document.createElement('span');
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const parsed = new Map<string, Rgba | null>();
    const parse = (color: string): Rgba | null => {
      const known = parsed.get(color);
      if (known !== undefined) return known;
      probe.style.color = '';
      probe.style.color = color;
      const result = probe.style.color ? parseComputedColor(getComputedStyle(probe).color) : null;
      parsed.set(color, result);
      return result;
    };

    const scan = () => {
      const elements = document.querySelectorAll<HTMLElement | SVGElement>(WRAPPED);
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        const mixes = findSafeMixes(HOLDERS.map((a) => el.getAttribute(a) ?? '').join(';'));
        if (mixes.length === 0) continue;
        const computed = getComputedStyle(el);
        const ctx: MixContext = {
          variable: (name) => computed.getPropertyValue(name),
          currentColor: parseComputedColor(computed.color) ?? [255, 255, 255, 1],
          parse,
        };
        for (const { name, expr } of mixes) {
          const color = resolveColor(expr, ctx);
          if (!color) continue;
          const value = toRgbaString(color);
          if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
        }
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
    const observer = new MutationObserver(later);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: [...HOLDERS, 'class'] });
    return () => {
      observer.disconnect();
      if (timer !== undefined) clearTimeout(timer);
      probe.remove();
    };
  }, []);

  return null;
}

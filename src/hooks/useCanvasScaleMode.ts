'use client';

import { useLayoutEffect, useState } from 'react';
import {
  DEFAULT_CANVAS_SCALE_MODE,
  ZOOM_CHECK_FACTOR,
  canvasScaleModeFromCheck,
  type CanvasScaleMode,
} from '@/lib/canvas-scale';

/** What the check found in this browser. Null until it has run; it runs once per page. */
let found: CanvasScaleMode | null = null;

/**
 * Ask the browser itself whether it applies an ancestor's `zoom` twice, by
 * laying out one hidden box and reading two widths (see
 * `canvasScaleModeFromCheck`). No user agent is read: an engine that is
 * fixed one day goes back to `zoom` with no change here. Whatever stops the
 * check from running leaves `zoom`, which is what every browser had before.
 */
function checkCanvasScaleMode(): CanvasScaleMode {
  if (found) return found;
  if (typeof document === 'undefined' || !document.body) return DEFAULT_CANVAS_SCALE_MODE;
  let holder: HTMLDivElement | null = null;
  try {
    // A clipped box of no size, so the check takes no room and is never seen.
    holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    const zoomed = document.createElement('div');
    zoomed.style.cssText = `zoom:${ZOOM_CHECK_FACTOR}`;
    const box = document.createElement('div');
    box.style.cssText = 'container-type:size;width:100px;height:100px';
    const child = document.createElement('div');
    child.style.cssText = 'width:100cqw;height:1px';
    box.appendChild(child);
    zoomed.appendChild(box);
    holder.appendChild(zoomed);
    document.body.appendChild(holder);
    found = canvasScaleModeFromCheck(box.offsetWidth, child.offsetWidth);
  } catch {
    found = DEFAULT_CANVAS_SCALE_MODE;
  } finally {
    holder?.remove();
  }
  return found;
}

/**
 * How this browser should scale the wall's canvas (`canvasScaleStyle`).
 *
 * The server and the first render say `zoom`, so the page hydrates as it was
 * sent. The check runs once after mount, before the browser paints, and its
 * answer is kept for every canvas mounted after that.
 */
export function useCanvasScaleMode(): CanvasScaleMode {
  const [mode, setMode] = useState<CanvasScaleMode>(DEFAULT_CANVAS_SCALE_MODE);
  useLayoutEffect(() => {
    setMode(checkCanvasScaleMode());
  }, []);
  return mode;
}

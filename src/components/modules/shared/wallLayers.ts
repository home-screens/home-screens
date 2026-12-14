'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { FOCUSABLE } from '@/hooks/useFocusTrap';
import { spendHeldKey, type KeyPressLike } from '@/lib/spent-keys';
import { wallTakesTouch } from '@/lib/wall-touch-gate';

/**
 * The sheets, cards and takeovers open over the wall, newest on top, for a
 * wall worked from a keyboard, a button pad or a remote. While one is open:
 *
 * - Focus is in it. It moves there as the layer opens, Tab and Shift+Tab go
 *   round the layer's own controls, and focus that lands anywhere else (a tap
 *   on the wall beside a sheet drawn inside its card, a control that went
 *   away under it) is put back. Chromium 85 has no `inert`, so this is what
 *   keeps the wall behind from being reached.
 * - Escape or the browser's Back key does what the layer says they do
 *   (`onDismiss`: a sheet closes), and is kept from everything else either
 *   way: a remote's Back never leaves the page, and never goes back from an
 *   opened screen behind the layer.
 * - Enter or Space with no control picked is a tap on the layer, where the
 *   layer says what a tap does (`onActivate`).
 * - The up and down arrows, Page Up, Page Down, Home and End that no control
 *   takes move a part of the layer that scrolls by itself (a recipe's steps,
 *   a long list), as a finger would. Nothing in such a part need take Tab.
 * - The wall's own keys wait (`useKeyNavigation` asks `wallLayerIsOpen`).
 *
 * Like a touch, a key on a sleeping or dimmed wall only wakes it
 * (`wallTakesTouch`). When a layer closes, focus goes back to what had it
 * before the layer opened, and a key still held down then is spent
 * (`spendHeldKey`), so it cannot press the button focus went back to.
 */

export interface WallLayerOptions {
  /** Escape or the browser's Back key. Absent: those keys do nothing here. */
  onDismiss?: () => void;
  /** Enter or Space with focus on the layer itself rather than one of its controls. Absent: the keys are left alone. */
  onActivate?: () => void;
  /** Any key while this layer is on top: someone is at the wall (an idle wait starts over). */
  onKey?: () => void;
}

interface Layer {
  element: () => HTMLElement | null;
  options: () => WallLayerOptions;
  /** What had focus before this layer opened, for when it closes. */
  returnTo: Element | null;
}

const layers: Layer[] = [];

/**
 * Keys that went down while a layer was open and have not come up yet. One
 * still down when the layer on top closes is spent (`spendHeldKey`): focus
 * goes back to the button that opened the layer, and the held key's repeats
 * (Enter) or release (Space) would press it.
 */
const keysDown = new Map<string, KeyPressLike>();

function topLayer(): Layer | undefined {
  return layers[layers.length - 1];
}

/** True while any sheet or takeover is open over the wall. */
export function wallLayerIsOpen(): boolean {
  return layers.length > 0;
}

/** Whether `node` belongs to the layer on top, or nothing is open: keys meant for it are its own. */
export function wallLayerOnTop(node: Node | null): boolean {
  const top = topLayer();
  if (!top) return true;
  const el = top.element();
  return !!el && !!node && el.contains(node);
}

function focusQuietly(el: HTMLElement): void {
  el.focus({ preventScroll: true });
}

/** Drawn and enabled: a control Tab may land on. */
function reachable(control: HTMLElement, root: HTMLElement): boolean {
  if (control.tabIndex < 0 || control.matches(':disabled')) return false;
  for (let node: HTMLElement | null = control; node && node !== root; node = node.parentElement) {
    if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

/** Room kept round a control brought into view, so its focus ring shows whole. */
const REVEAL_MARGIN_PX = 6;

/** A part that scrolls by itself: a list or a grid of faces with more in it than shows. */
function scrollsItself(box: HTMLElement): boolean {
  const { overflowX, overflowY } = getComputedStyle(box);
  const scrollable = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
  return (scrollable(overflowY) && box.scrollHeight > box.clientHeight)
    || (scrollable(overflowX) && box.scrollWidth > box.clientWidth);
}

/** A part that scrolls by itself up and down, with more in it than shows. */
function scrollsUpAndDown(box: HTMLElement): boolean {
  if (box.scrollHeight <= box.clientHeight) return false;
  const { overflowY } = getComputedStyle(box);
  return overflowY === 'auto' || overflowY === 'scroll';
}

/** Room left to scroll that way, in the box's own pixels. */
function roomToScroll(box: HTMLElement, down: boolean): number {
  return down ? box.scrollHeight - box.clientHeight - box.scrollTop : box.scrollTop;
}

/** How far a key moves a part: `line` for an arrow, `page` for Page Up and Page Down, `end` for Home and End. */
type ScrollReach = 'line' | 'page' | 'end';

const SCROLL_KEYS: Record<string, { down: boolean; reach: ScrollReach }> = {
  ArrowDown: { down: true, reach: 'line' },
  ArrowUp: { down: false, reach: 'line' },
  PageDown: { down: true, reach: 'page' },
  PageUp: { down: false, reach: 'page' },
  End: { down: true, reach: 'end' },
  Home: { down: false, reach: 'end' },
};

/**
 * The fewest pixels an arrow moves a part. An arrow moves a fifth of what
 * shows, so a remote reads a tall box in a few presses; a page is what shows
 * less one arrow's worth, which stays in sight to read on from.
 */
const SCROLL_LINE_MIN_PX = 40;

/**
 * The part a scroll key moves: the nearest one round the picked control that
 * can still go that way, or else the first in the layer that can (the last,
 * going up), so the keys alone read every part from top to bottom.
 */
function scrollPartFor(root: HTMLElement, from: Element | null, down: boolean): HTMLElement | null {
  const canGo = (box: HTMLElement) => scrollsUpAndDown(box) && roomToScroll(box, down) >= 1;
  if (from && root.contains(from)) {
    for (let box = from instanceof HTMLElement ? from : from.parentElement; box; box = box.parentElement) {
      if (canGo(box)) return box;
      if (box === root) break;
    }
  }
  const parts: HTMLElement[] = canGo(root) ? [root] : [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLElement && canGo(node)) parts.push(node);
  }
  return (down ? parts[0] : parts[parts.length - 1]) ?? null;
}

/** Whether the key was typed into something that keeps arrows for itself. */
function typingInto(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

/**
 * A scroll key that nothing on the layer took (a control that means
 * something by it stops its default): move the part `scrollPartFor` picks.
 * Heard after the page's own handlers, which is why it is its own listener.
 */
function onScrollKey(e: KeyboardEvent): void {
  const key = SCROLL_KEYS[e.key];
  if (!key || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  const el = topLayer()?.element();
  if (!el || typingInto(e.target)) return;
  const box = scrollPartFor(el, document.activeElement, key.down);
  if (!box) return;
  e.preventDefault();
  if (!wallTakesTouch()) return;
  const line = Math.max(SCROLL_LINE_MIN_PX, box.clientHeight / 5);
  const step = key.reach === 'end' ? Infinity : key.reach === 'page' ? Math.max(line, box.clientHeight - line) : line;
  const room = roomToScroll(box, key.down);
  const top = box.scrollTop + (key.down ? 1 : -1) * Math.min(step, room);
  // A held key steps at once; a single press glides, as a browser's own does.
  if (typeof box.scrollTo === 'function') box.scrollTo({ top, behavior: e.repeat ? 'auto' : 'smooth' });
  else box.scrollTop = top;
}

/** How far `from` to `to` must move to hold `[from, to]` inside `[lo, hi]`, the nearest way. */
function nearestShift(from: number, to: number, lo: number, hi: number): number {
  if (from < lo) return from - lo;
  if (to > hi) return Math.min(to - hi, from - lo);
  return 0;
}

/**
 * Scroll every part of the layer that scrolls by itself (a grid of faces, a
 * list) just far enough to show `control`, the way a browser does for Tab.
 * Focus moves with `preventScroll`, because a plain focus would also scroll
 * the wall behind the layer, whose boxes clip rather than scroll. A box that
 * only clips (`overflow: hidden`) is never moved, nor anything outside the
 * layer. Measured against each box's drawn size, so a wall drawn with `zoom`
 * or a transform scrolls by the right amount in old browsers and new.
 */
function revealInLayer(control: HTMLElement, root: HTMLElement): void {
  for (let box = control.parentElement; box; box = box.parentElement) {
    if (scrollsItself(box)) {
      const outer = box.getBoundingClientRect();
      const ky = box.offsetHeight > 0 ? outer.height / box.offsetHeight : 1;
      const kx = box.offsetWidth > 0 ? outer.width / box.offsetWidth : 1;
      const top = outer.top + box.clientTop * ky;
      const left = outer.left + box.clientLeft * kx;
      const rect = control.getBoundingClientRect();
      const m = REVEAL_MARGIN_PX;
      const dy = nearestShift(rect.top - m * ky, rect.bottom + m * ky, top, top + box.clientHeight * ky);
      const dx = nearestShift(rect.left - m * kx, rect.right + m * kx, left, left + box.clientWidth * kx);
      if (dy !== 0 && ky > 0) box.scrollTop += dy / ky;
      if (dx !== 0 && kx > 0) box.scrollLeft += dx / kx;
    }
    if (box === root) return;
  }
}

/** Tab inside the layer: the next or previous control, round the end, or the layer itself when it has none. */
function moveFocus(root: HTMLElement, back: boolean): void {
  const controls = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((c) => reachable(c, root));
  if (controls.length === 0) {
    focusQuietly(root);
    return;
  }
  const at = controls.indexOf(document.activeElement as HTMLElement);
  const next = at === -1
    ? (back ? controls.length - 1 : 0)
    : (at + (back ? -1 : 1) + controls.length) % controls.length;
  focusQuietly(controls[next]);
  revealInLayer(controls[next], root);
}

function onKeyDown(e: KeyboardEvent): void {
  keysDown.set(e.code || e.key, { key: e.key, code: e.code });
  const top = topLayer();
  if (!top) return;
  const options = top.options();
  options.onKey?.();
  // Ctrl, Alt and Command belong to the browser (Ctrl+Tab changes tabs).
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const el = top.element();
  if (e.key === 'Tab') {
    if (!el) return;
    e.preventDefault();
    moveFocus(el, e.shiftKey);
    return;
  }
  if (e.key === 'Escape' || e.key === 'BrowserBack') {
    e.preventDefault();
    // A held key closes one layer, not every layer under it in turn.
    if (!e.repeat && options.onDismiss && wallTakesTouch()) options.onDismiss();
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && options.onActivate) {
    const active = document.activeElement;
    // A picked control answers its own Enter and Space.
    if (el && active && active !== el && el.contains(active)) return;
    e.preventDefault();
    if (!e.repeat && wallTakesTouch()) options.onActivate();
  }
}

function onKeyUp(e: KeyboardEvent): void {
  keysDown.delete(e.code || e.key);
}

/** The window lost focus: a key let go meanwhile is never heard coming up. */
function onBlur(): void {
  keysDown.clear();
}

function onFocusIn(e: FocusEvent): void {
  const el = topLayer()?.element();
  if (!el || !(e.target instanceof Node) || el.contains(e.target)) return;
  focusQuietly(el);
}

function listen(on: boolean): void {
  // Capture, so the layer hears its keys before a handler inside the page
  // can stop them; the wall's own keys are gated on `wallLayerIsOpen`.
  if (on) {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onScrollKey);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('focusin', onFocusIn, true);
  } else {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keydown', onScrollKey);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('focusin', onFocusIn, true);
    keysDown.clear();
  }
}

function openWallLayer(element: () => HTMLElement | null, options: () => WallLayerOptions): () => void {
  const layer: Layer = { element, options, returnTo: document.activeElement };
  layers.push(layer);
  if (layers.length === 1) listen(true);
  const el = element();
  if (el) {
    // Focusable itself, so focus has a place inside even with no control
    // (a sheet whose buttons hold still for a moment as it opens). No ring:
    // the whole layer is not a control.
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.setAttribute('data-wall-layer', '');
    focusQuietly(el);
  }
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    const index = layers.indexOf(layer);
    const wasTop = index === layers.length - 1;
    if (index !== -1) layers.splice(index, 1);
    // Read before the listeners go, which forgets them.
    const held = wasTop ? Array.from(keysDown.values()) : [];
    if (layers.length === 0) listen(false);
    if (!wasTop) return;
    // A key that closed this layer, or was down as it closed, belonged to it,
    // not to what has focus next.
    held.forEach(spendHeldKey);
    const nextEl = topLayer()?.element() ?? null;
    const back = layer.returnTo;
    if (back instanceof HTMLElement && back !== document.body && back.isConnected && (!nextEl || nextEl.contains(back))) {
      focusQuietly(back);
    } else if (nextEl) {
      focusQuietly(nextEl);
    }
  };
}

/**
 * Make the element this ref lands on a layer over the wall while `open` (see
 * above). Every sheet gets this through `useWallSheet`; a takeover that is
 * not a sheet (the full-screen timer) uses it directly. The options are read
 * at each key press, so they may change from render to render.
 */
export function useWallLayer<T extends HTMLElement = HTMLDivElement>({ open = true, ...options }: WallLayerOptions & { open?: boolean } = {}): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const optionsRef = useRef<WallLayerOptions>(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  useEffect(() => {
    if (!open) return;
    return openWallLayer(() => ref.current, () => optionsRef.current);
  }, [open]);
  return ref;
}

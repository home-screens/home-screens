'use client';

import { useSyncExternalStore } from 'react';

/** The least a finger can be asked to hit, in px. */
const FINGER_PX = 44;

const COARSE = '(any-pointer: coarse)';

/** A finger has touched this page: it is a touchscreen whatever the browser says about itself. */
let fingerSeen = false;

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia?.(COARSE);
  // `addEventListener` on a media query is newer than some browsers a wall runs in.
  query?.addEventListener?.('change', onChange);
  const onPointer = (event: PointerEvent) => {
    if (event.pointerType !== 'touch' || fingerSeen) return;
    fingerSeen = true;
    onChange();
  };
  window.addEventListener('pointerdown', onPointer, true);
  return () => {
    query?.removeEventListener?.('change', onChange);
    window.removeEventListener('pointerdown', onPointer, true);
  };
}

function snapshot(): boolean {
  if (fingerSeen || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia(COARSE).matches;
}

/**
 * Whether this screen can be touched, for sizes only: a control that stays
 * finger-sized on a small touch wall may follow the wall's scale on a small
 * TV nobody touches. Never use it to take a control away. Where the browser
 * cannot say, and on the server, the answer is yes, so a control is too big
 * rather than too small to hit.
 */
export function useWallTouch(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}

/** `px` on a wall nobody touches; never under a finger's 44 px on one they do. */
export function fingerSize(px: number, touch: boolean): number {
  return touch ? Math.max(FINGER_PX, px) : px;
}

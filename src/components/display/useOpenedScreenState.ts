'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { interactionIsHeld, useInteractionHeld } from '@/lib/interaction-hold';
import { useOpenedScreen } from './useOpenedScreen';

/**
 * A screen that shows only when opened, while it is up: which one, the screen
 * the display left to show it (null when nothing was showing), and the
 * opener's quiet time.
 */
export interface OpenedScreen {
  screenId: string;
  returnTo: string | null;
  goBackAfterMs: number;
}

/**
 * Which opened screen is up, if any. Split from `useOpenedScreenBack` because
 * the rotator's navigation callbacks clear this state, and the way back is
 * itself built from those callbacks: one hook could not sit on both sides.
 *
 * `openedRef` is the same value for callbacks that must not change identity
 * when a screen is opened. `restartOpened` is for the opened screen being
 * asked for again: it stays, and its quiet time starts over.
 */
export function useOpenedScreenState() {
  const [opened, setOpened] = useState<OpenedScreen | null>(null);
  const openedRef = useRef(opened);
  useEffect(() => { openedRef.current = opened; }, [opened]);
  const [openedRestarts, setOpenedRestarts] = useState(0);
  const restartOpened = useCallback(() => { setOpenedRestarts((n) => n + 1); }, []);
  return { opened, openedRef, setOpened, openedRestarts, restartOpened };
}

interface OpenedScreenBackOptions {
  opened: OpenedScreen | null;
  openedRestarts: number;
  /** The screen in front right now; a rule takeover over the opened screen is not it. */
  renderedScreenId: string | null;
  /** The name of the screen the display goes back to, for the chip. */
  returnScreenName: string | null;
  returnFromOpened: () => void;
}

/**
 * The way back from an opened screen: its quiet time (any touch starts it
 * again, and when it runs out the display goes back), the Escape key, and
 * what the back chip needs to draw itself. Only while the opened screen is
 * really the one in front (a rule takeover over it holds the clock), and not
 * while an overlay such as a recipe card holds the display: the card's own
 * close rule wins, and the chip steps aside with the page under it.
 *
 * Returns undefined while no opened screen is in front.
 */
export function useOpenedScreenBack({ opened, openedRestarts, renderedScreenId, returnScreenName, returnFromOpened }: OpenedScreenBackOptions) {
  const openedInFront = opened !== null && renderedScreenId === opened.screenId;
  const overlayHeld = useInteractionHeld();
  const goesBackAt = useOpenedScreen(openedInFront ? opened.screenId : null, opened?.goBackAfterMs ?? 0, returnFromOpened, overlayHeld, openedRestarts);
  const openedBack = useMemo(
    () => (openedInFront ? { name: returnScreenName, onBack: returnFromOpened, hidden: overlayHeld, goesBackAt } : undefined),
    [openedInFront, returnScreenName, returnFromOpened, overlayHeld, goesBackAt],
  );

  // Escape on a keyboard (a laptop showing the wall) does what the chip does.
  useEffect(() => {
    if (!openedInFront) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || interactionIsHeld()) return;
      returnFromOpened();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openedInFront, returnFromOpened]);

  return openedBack;
}

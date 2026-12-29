'use client';

import { createContext, useContext } from 'react';
import type { DockScreen } from '@/lib/screen-dock';

/**
 * The rotation a module is part of, for modules that show or steer it (the
 * Display Control dock). ScreenRotator provides the live rotation list, every
 * switched-on screen of the display, and the showing screen; the editor
 * canvas provides the active display's screens and the selected tab, so the
 * dock in the editor shows the real screens.
 *
 * `showScreen` shows a screen by id on this very rotation (no hub round
 * trip): a jump when the screen is rotating, a pinned stay when it is not.
 * A screen that shows only when opened stays for its own quiet time
 * (`Screen.goBackAfterMs`) and then the display goes back. Null where
 * nothing rotates: unit tests and the background-provider layer.
 */
export interface RotationState {
  /** The rotation as it stands, in order. */
  screens: readonly DockScreen[];
  /** Every switched-on screen of the display, rotating or not, in editor order. */
  allScreens: readonly DockScreen[];
  /** The screen in front of the viewer; null when nothing shows. */
  activeScreenId: string | null;
  showScreen: (screenId: string) => void;
  /**
   * How wide the screen dots are, in display pixels, for a module whose words
   * share the foot of the screen with them. Absent where none are drawn.
   */
  dotsWidth?: number;
  /** The bottom padding that lifts words clear of the dots, where they are drawn smaller than `PAGINATION_CLEAR_PX` allows for. */
  dotsClear?: number;
  /** A sideways swipe leads to another screen: swiping is on and there is one to go to. */
  swipeChangesScreen?: boolean;
}

const RotationContext = createContext<RotationState | null>(null);

export const RotationProvider = RotationContext.Provider;

export function useRotation(): RotationState | null {
  return useContext(RotationContext);
}

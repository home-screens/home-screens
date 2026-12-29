'use client';

import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { hidePageBehind } from '@/lib/hide-page-behind';

interface SheetDialogOptions {
  /** What Escape does. Leave out for a sheet that Escape must not close (one busy saving). */
  onClose?: () => void;
  /** Where focus lands as it opens; see `useFocusTrap`. A phone sheet takes `container`, which keeps the keyboard down. */
  focus?: 'first' | 'container' | 'field';
  /** False while a sheet that stays mounted is closed or covered. */
  active?: boolean;
  /** A field inside that focused itself as it mounted (`autoFocus`) keeps focus; see `useFocusTrap`. */
  keepAutoFocus?: boolean;
  /** False for a sheet that leaves the page beside it in use: a screen reader then still reads the page. */
  hidesPage?: boolean;
}

export interface SheetDialogProps<T extends HTMLElement> {
  ref: RefObject<T | null>;
  role: 'dialog';
  'aria-modal': true;
  tabIndex: -1;
  onKeyDown: (event: KeyboardEvent<T>) => void;
}

/**
 * What every phone sheet and full-screen form needs to be the modal dialog it
 * says it is: focus moves into it, Tab stays inside it, a screen reader reads
 * nothing behind it, Escape closes it, and focus goes back to what opened it. Spread the result onto the panel and
 * give it an `aria-label` and `outline: none`.
 *
 * One Escape closes one sheet, the one on top: the key press stops here, and
 * a press that came from a dialog nested inside this one (a time picker in a
 * sheet) is left for that dialog.
 */
export function useSheetDialog<T extends HTMLElement>({ onClose, focus = 'container', active = true, keepAutoFocus = false, hidesPage = true }: SheetDialogOptions): SheetDialogProps<T> {
  // Shown again before focus goes back to the page, and hidden only once focus
  // has left it: a browser does not hide what has focus. Effects are set up and
  // cleaned up in the order they are written, so one stands on each side of the trap.
  const showPage = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => showPage.current?.(), [active, hidesPage]);
  const ref = useFocusTrap<T>({ focus, active, keepAutoFocus });
  useEffect(() => {
    showPage.current = active && hidesPage && ref.current ? hidePageBehind(ref.current) : undefined;
  }, [active, hidesPage, ref]);
  return {
    ref,
    role: 'dialog',
    'aria-modal': true,
    tabIndex: -1,
    onKeyDown: (event) => {
      if (event.key !== 'Escape' || !active || !onClose) return;
      if ((event.target as HTMLElement).closest('[role="dialog"]') !== event.currentTarget) return;
      event.stopPropagation();
      onClose();
    },
  };
}

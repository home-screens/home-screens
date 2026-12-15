'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { DISPLAY_LAYERS } from '@/lib/display-layers';
import type { FullscreenThemeTokens } from '@/lib/fullscreen-themes';
import type { EventTapStyle } from '@/types/config';
import { useWallSheet } from './useWallSheet';
import { useFreshPressesOnly, useSettling } from '@/hooks/useSheetTapGuard';

export interface WallOverlayProps {
  /** What the dialog is called (the event, the meal, the day). */
  label: string;
  onClose: () => void;
  /** How long it stays with nobody touching it; every touch, key or turn of a mouse wheel starts the wait over. */
  autoCloseMs: number;
  /** Something is open on top (an event's detail, a recipe card): the wait stops until it closes. */
  paused?: boolean;
  /** Starts the wait over when it changes (a new recipe on the same card). */
  restartKey?: string | number | boolean | null;
  /** A tap on the scrim closes. Off for a surface that fills the screen with controls of its own. */
  closeOnScrim?: boolean;
  /** The scrim's colour. */
  scrim?: string;
  /**
   * It can open under a finger still on the screen (the grown-up pad after a
   * long press): only a press that starts on it counts (`useFreshPressesOnly`).
   */
  freshPressesOnly?: boolean;
  testId?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * The frame every sheet and card over the wall shares. It portals to the
 * body, so it escapes the screen's own zoom (which is why what it holds is
 * sized from the window, not in the module's pixels), sits below the sleep
 * and alert overlays so those still take the screen, holds rotation and
 * flick navigation while open, and closes itself after `autoCloseMs` with
 * nobody touching it, so a kiosk nobody stands at never shows a sheet
 * forever. Worked from a keyboard, focus moves into it and stays there, and
 * Escape or Back closes it (`useWallSheet`). A tap on the scrim closes it, except within a double tap of
 * opening: the second tap of a double tap on what opened the sheet lands on
 * the scrim, and must not close what it just opened. For the same moment its
 * buttons take no taps either.
 *
 * No `data-swipe-ignore`: flick navigation is already off while the overlay
 * holds the screen, and the attribute's stylesheet side effect would allow
 * pinch and double-tap zoom over the overlay on a real touchscreen.
 */
export function WallOverlay({
  label, onClose, autoCloseMs, paused = false, restartKey, closeOnScrim = true, scrim = 'rgba(0,0,0,0.62)',
  freshPressesOnly = false, testId, className, style, children,
}: WallOverlayProps) {
  const { touched, settled, sheetRef } = useWallSheet({ onClose, autoCloseMs, paused, restartKey });
  const fresh = useFreshPressesOnly();
  // The second tap of a double tap on what opened it lands on whatever of the
  // sheet is now under the finger (an event row, Change, Remove): its buttons
  // take no taps for that long, the same as the dark part.
  const settling = useSettling(null);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-testid={testId}
      className={className ? `wall-overlay ${className}` : 'wall-overlay'}
      onClick={closeOnScrim ? settled(onClose) : undefined}
      onPointerDown={touched}
      // Reading a long sheet with a mouse wheel is someone at it too.
      onWheel={touched}
      {...(freshPressesOnly ? fresh : {})}
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: DISPLAY_LAYERS.moduleOverlay,
        // A plain scrim, no backdrop blur: a full-screen blur over content that
        // repaints (the today pulse) re-blurs the whole surface every frame.
        background: scrim,
        cursor: closeOnScrim ? 'pointer' : undefined,
        animation: 'wall-scrim-in 200ms ease-out',
        ...style,
      }}
    >
      {/* `contents`: no box of its own, so the sheet lays out as if it were not there. */}
      <fieldset disabled={settling} style={{ display: 'contents' }}>{children}</fieldset>
    </div>,
    document.body,
  );
}

type WallSheetPanelProps = {
  /** A sheet rising from the bottom, or a card in the middle. */
  variant: EventTapStyle;
  theme: FullscreenThemeTokens;
  children: ReactNode;
  /** The caller's own marks for its tests. */
  [attr: `data-${string}`]: string | undefined;
} & (
  | { footer?: undefined; edge?: undefined }
  | {
      /**
       * What stays at the foot of the panel while everything above it
       * scrolls (an event's Change, Remove and Close), so a long read never
       * pushes the buttons out of sight. Unset, the whole panel scrolls.
       */
      footer: ReactNode;
      /** The colour of a band across the top, under the grabber, that stays put while what is under it scrolls. */
      edge?: string;
    }
);

/** How tall the fade is at the foot of a part with more below it. */
const MORE_BELOW_FADE = 'clamp(56px, 10vmin, 120px)';
/** The last of it, where the content is gone entirely, so a line cut by the edge never shows half drawn. */
const MORE_BELOW_CLEAR = 'clamp(8px, 1.5vmin, 18px)';
/**
 * The fade itself: the content goes clear rather than under a colour, so it
 * works on a see-through theme surface the same as on a solid one.
 */
const MORE_BELOW_MASK = `linear-gradient(to bottom, #000 calc(100% - ${MORE_BELOW_FADE}), transparent calc(100% - ${MORE_BELOW_CLEAR}))`;

/**
 * The footer can hold a question with big buttons (Remove: just this day or
 * every time?). On a short screen that could outgrow the panel, and a cut
 * footer would hide its last button, so past this it scrolls itself.
 */
const FOOTER_MAX_HEIGHT = '70vh';

/** Whether a scrolling box has more below what shows, kept up as it scrolls and as what is in it changes size. */
function useMoreBelow(box: RefObject<HTMLDivElement | null>, content: RefObject<HTMLDivElement | null>, on: boolean): boolean {
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const read = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 1);
    read();
    el.addEventListener('scroll', read, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(el);
    if (content.current) observer?.observe(content.current);
    return () => {
      el.removeEventListener('scroll', read);
      observer?.disconnect();
    };
  }, [box, content, on]);
  return on && more;
}

/**
 * The panel of the calendar's sheets (an event's detail, a day's events): a
 * scrolling surface in the theme at most 900 px wide, as a bottom sheet with
 * a grabber or a centred card, that rises or grows into place. Taps inside
 * it never reach the scrim.
 *
 * Given a `footer`, only what is above the footer scrolls, and a fade at the
 * foot of that part says there is more until the end is reached.
 */
export function WallSheetPanel({ variant, theme, children, footer, edge, ...attrs }: WallSheetPanelProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const moreBelow = useMoreBelow(boxRef, contentRef, footer !== undefined);
  const shape: CSSProperties = variant === 'sheet'
    ? {
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 0,
        width: 'min(100%, 900px)',
        borderRadius: 'min(36px, 5vmin) min(36px, 5vmin) 0 0',
        boxShadow: '0 -16px 60px rgba(0,0,0,0.35)',
        animation: 'wall-sheet-in 250ms ease-out',
      }
    : {
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        width: 'min(calc(100% - 10vmin), 900px)',
        borderRadius: 'min(28px, 4vmin)',
        boxShadow: '0 24px 80px rgba(0,0,0,0.35)',
        animation: 'wall-card-in 250ms ease-out',
      };
  const grabber = variant === 'sheet' && (
    <div style={{ padding: 'clamp(12px, 2vmin, 22px) 0 6px', flex: 'none' }}>
      <div style={{ width: 'min(96px, 12vmin)', height: 10, borderRadius: 5, background: theme.border, margin: '0 auto' }} />
    </div>
  );

  if (footer === undefined) {
    return (
      <div
        {...attrs}
        className="wall-sheet-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          maxHeight: '88vh',
          overflowY: 'auto',
          overflowX: 'hidden',
          scrollbarWidth: 'none',
          background: theme.surface,
          cursor: 'default',
          ...shape,
        }}
      >
        {grabber}
        {children}
      </div>
    );
  }

  return (
    <div
      {...attrs}
      className="wall-sheet-panel"
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        maxHeight: '88vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: theme.surface,
        cursor: 'default',
        ...shape,
      }}
    >
      {grabber}
      {edge && <div style={{ flex: 'none', height: 12, background: edge }} />}
      <div
        ref={boxRef}
        data-sheet-scroll=""
        data-more-below={moreBelow ? '' : undefined}
        className="wall-sheet-panel"
        style={{
          flex: '1 1 auto',
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          // A pull past either end moves nothing behind it (on Android, not the page's own pull-to-reload).
          overscrollBehavior: 'contain',
          scrollbarWidth: 'none',
          ...(moreBelow ? { WebkitMaskImage: MORE_BELOW_MASK, maskImage: MORE_BELOW_MASK } : null),
        }}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      <div
        data-sheet-footer=""
        className="wall-sheet-panel"
        style={{ flex: 'none', maxHeight: FOOTER_MAX_HEIGHT, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', scrollbarWidth: 'none' }}
      >
        {footer}
      </div>
    </div>
  );
}

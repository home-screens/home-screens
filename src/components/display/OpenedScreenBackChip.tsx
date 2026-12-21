'use client';

import { useMemo, type CSSProperties, type ReactNode } from 'react';
import type { GlobalSettings, Screen } from '@/types/config';
import { useTranslate } from '@/i18n';
import { getThemeTokens } from '@/lib/fullscreen-themes';
import { openedScreenTheme } from '@/lib/on-demand-screen';
import { wallPressProps } from '@/components/modules/shared/wallPress';
import { BACK_CHIP_HOME, CHIP_CLEAR_PX, CHIP_HEIGHT, CHIP_INSET, type BackChipPlace } from '@/lib/back-chip-place';

import { mixSafe } from '@/lib/color-mix-safe';
interface OpenedScreenBackChipProps {
  /** The opened screen in front of the viewer, for its theme. */
  screen: Screen | null;
  /** The name of the screen the display left; null when it has nowhere to go back to. */
  returnName: string | null;
  settings: Pick<GlobalSettings, 'fullscreenTheme'>;
  onBack: () => void;
  /** Drawn to show its place (the editor canvas): no tap, and a dashed edge marks the strip. */
  inert?: boolean;
  /** An overlay holds the display: keep the strip, hide the chip. */
  chipHidden?: boolean;
  /** When the display goes back on its own (epoch ms); the chip drains over the last seconds. */
  goesBackAt?: number | null;
  /** Hover words for the editor's drawn copy. */
  title?: string;
  /** Clear of the modules shown on every screen (`backChipPlace`); bottom left when not given. */
  place?: BackChipPlace;
}

/** How long before going back the chip starts draining, so a touch can keep the screen. */
export const LEAVING_WARNING_MS = 15_000;
/** The small button's warning ring: how far outside the button it runs, and how thick it is. */
const RING_OUTSET = 9;
const RING_WIDTH = 7;
/** The page-colour line drawn along the middle of the ink one. */
const RING_INNER_WIDTH = 3;
const RING_SIZE = CHIP_HEIGHT + RING_OUTSET * 2;
const RING_RADIUS = (RING_SIZE - RING_WIDTH) / 2;
const RING_LENGTH = Math.round(2 * Math.PI * RING_RADIUS);
/** The fade at the top of the strip, so a row cut by it reads as "more below". */
const FADE_PX = 36;

/**
 * The way back from a screen that shows only when opened. Drawn inside the
 * display frame, bottom left, in a strip painted the opened screen's own page
 * colour so the screen reads as one page with a way home at its foot, and
 * where the pagination dots are not (they are hidden while an opened screen
 * is up, since it has no place in the rotation). The chip is filled with the
 * theme's ink so it reads as a control from across a room. In its last
 * fifteen seconds a thin line along its top edge empties, the only warning
 * that the screen is about to go back, and any touch refills it.
 *
 * A screen can ask for the small button instead (`place.look === 'small'`):
 * the same button with its arrow alone, round, in a corner, floating over
 * the screen's content with no strip under it. Its warning is a ring around
 * it that empties over the same fifteen seconds.
 */
export default function OpenedScreenBackChip({ screen, returnName, settings, onBack, inert = false, chipHidden = false, goesBackAt = null, title, place = BACK_CHIP_HOME }: OpenedScreenBackChipProps) {
  const t = useTranslate('core');
  const tokens = getThemeTokens(openedScreenTheme(screen, settings.fullscreenTheme));
  const label = returnName ? t('openedScreen.backTo', { name: returnName }) : t('openedScreen.back');
  // Measured once per deadline: the drain starts this many ms from then,
  // negative when the deadline is already less than LEAVING_WARNING_MS away
  // (the line starts part drained). The chip redraws on every clock tick, and
  // a delay measured again from a later now would pull the running drain
  // early. Keyed on the deadline so a touch (a new deadline) starts it again
  // from full.
  const drainDelay = useMemo(() => (goesBackAt ? goesBackAt - LEAVING_WARNING_MS - Date.now() : 0), [goesBackAt]);
  const small = place.look === 'small';
  const arrow = (
    <svg viewBox="0 0 24 24" width={34} height={34} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d="M19 12H5" /><path d="m12 19-7-7 7-7" />
    </svg>
  );
  const button = (children: ReactNode, style: CSSProperties) => (
    <button
      type="button"
      {...(inert ? {} : wallPressProps)}
      onClick={inert ? undefined : onBack}
      aria-disabled={inert || undefined}
      aria-label={label}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        height: CHIP_HEIGHT,
        border: 0,
        background: tokens.text,
        color: tokens.bg,
        font: 'inherit',
        cursor: inert ? 'default' : 'pointer',
        touchAction: 'manipulation',
        ...style,
      }}
    >
      {children}
    </button>
  );

  if (small) {
    return (
      <div
        data-testid="opened-screen-back"
        data-look="small"
        data-chip-hidden={chipHidden ? '' : undefined}
        title={title}
        style={{ position: 'absolute', left: place.left, top: place.top, width: CHIP_HEIGHT, height: CHIP_HEIGHT, zIndex: 100 }}
      >
        {!chipHidden && button(
          <>
            {arrow}
            {goesBackAt && (
              <svg
                key={goesBackAt}
                data-testid="opened-screen-leaving"
                aria-hidden="true"
                width={RING_SIZE}
                height={RING_SIZE}
                viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
                style={{ position: 'absolute', left: -RING_OUTSET, top: -RING_OUTSET, pointerEvents: 'none', transform: 'rotate(-90deg)' }}
              >
                {/* Two lines, ink under the page colour, so the ring shows on a
                    light page and on a dark picture alike. */}
                {[{ color: tokens.text, width: RING_WIDTH }, { color: tokens.bg, width: RING_INNER_WIDTH }].map((line) => (
                  <circle
                    key={line.color}
                    cx={RING_SIZE / 2}
                    cy={RING_SIZE / 2}
                    r={RING_RADIUS}
                    fill="none"
                    stroke={line.color}
                    strokeWidth={line.width}
                    strokeDasharray={RING_LENGTH}
                    style={{
                      opacity: 0,
                      animation: `opened-screen-ring ${LEAVING_WARNING_MS}ms linear ${drainDelay}ms forwards`,
                    }}
                  />
                ))}
              </svg>
            )}
          </>,
          {
            justifyContent: 'center',
            width: CHIP_HEIGHT,
            padding: 0,
            borderRadius: '50%',
            // A thin edge in the page colour, so the button holds on a dark picture and a light one.
            boxShadow: `0 10px 30px rgba(0, 0, 0, 0.35), 0 0 0 3px ${tokens.bg}`,
          },
        )}
        <style>{`@keyframes opened-screen-ring { from { opacity: 1; stroke-dashoffset: 0; } to { opacity: 1; stroke-dashoffset: ${RING_LENGTH}px; } }`}</style>
      </div>
    );
  }

  return (
    <div
      data-testid="opened-screen-back"
      data-look="banner"
      data-chip-hidden={chipHidden ? '' : undefined}
      title={title}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        // A raised chip takes the strip up with it, and centres in its top part.
        height: CHIP_CLEAR_PX + place.lift,
        paddingBottom: place.lift,
        boxSizing: 'border-box',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        paddingLeft: place.left,
        paddingRight: CHIP_INSET,
        background: tokens.bg,
        backgroundImage: tokens.bgImage,
        borderTop: inert ? mixSafe(`3px dashed color-mix(in srgb, ${tokens.text} 35%, transparent)`) : undefined,
      }}
    >
      {!inert && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: -FADE_PX,
            height: FADE_PX,
            background: `linear-gradient(to bottom, transparent, ${tokens.bg})`,
            pointerEvents: 'none',
          }}
        />
      )}
      {!chipHidden && button(
        <>
          {arrow}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
          {goesBackAt && (
            <span
              key={goesBackAt}
              data-testid="opened-screen-leaving"
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                height: 6,
                background: tokens.bg,
                opacity: 0,
                transformOrigin: 'left center',
                animation: `opened-screen-drain ${LEAVING_WARNING_MS}ms linear ${drainDelay}ms forwards`,
              }}
            />
          )}
        </>,
        {
          overflow: 'hidden',
          gap: 16,
          padding: '0 32px 0 24px',
          borderRadius: 999,
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.25)',
          fontSize: 30,
          fontWeight: 600,
          whiteSpace: 'nowrap',
          maxWidth: place.maxWidth,
        },
      )}
      <style>{'@keyframes opened-screen-drain { from { opacity: 1; transform: scaleX(1); } to { opacity: 1; transform: scaleX(0); } }'}</style>
    </div>
  );
}

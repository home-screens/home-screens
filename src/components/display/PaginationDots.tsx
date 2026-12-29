'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Screen } from '@/types/config';
import { useTranslate } from '@/i18n';
import {
  MAX_PAGINATION_DOTS as MAX_DOTS,
  PAGINATION_DOT_PX,
  PAGINATION_HIT_PX,
  PAGINATION_GAP_PX,
  PAGINATION_BOTTOM_PX,
  PAGINATION_PLATE_PAD_PX,
  PAGINATION_PROGRESS_W_PX,
  PAGINATION_PROGRESS_H_PX,
} from '@/lib/constants';
import { WallButton } from '@/components/modules/shared/WallButton';

export interface RotationProgress {
  /** Epoch ms the current dwell was armed (useScreenRotationTimer). */
  startedAt: number;
  /** The dwell length; the line is full when this much has elapsed. */
  durationMs: number;
}

interface PaginationDotsProps {
  screens: Screen[];
  activeIndex: number;
  paused: boolean;
  onDotClick: (index: number) => void;
  /**
   * Tap on the paused pill. Omitted (editor preview) and the pill is a plain
   * "Paused" badge with no countdown and nothing to tap.
   */
  onResume?: () => void;
  /** When the paused rotation resumes on its own; null = only a tap resumes it. */
  pausedUntil?: number | null;
  /** Progress line under the active dot; null hides it (sticky screen, or off in settings). */
  progress?: RotationProgress | null;
  /** True while the wall is asleep, or the screen is in art mode and asked for no dots: keep the layout, stop drawing (see ScreenRotator). */
  hidden?: boolean;
  /**
   * False keeps the paused pill away: the editor's Preview is always held,
   * and a pill over the content it exists to show only gets in the way. The
   * pause glyph on the active dot still says so.
   */
  showPausePill?: boolean;
  /** Drawn smaller on a small wall nobody touches (`paginationScale`). */
  scale?: number;
}

/** How long the screen name stays up after a tap. */
const NAME_FLASH_MS = 2_000;

/**
 * The kiosk's screen indicator: one dot per screen, a thin progress line
 * centred under the row that fills over the screen's dwell, and the paused
 * pill. With more than MAX_DOTS screens it collapses to `‹  7 / 24  ›`, where
 * the counter is the active dot (double-tap to pause) and the arrows step.
 * A tap on any of it flashes the destination screen's name for a moment.
 *
 * Purely presentational. The double-tap-to-pause gesture lives in
 * `usePauseRotation`: this only reports which dot was tapped, and the pill's
 * tap calls `onResume`.
 *
 * Hit targets are 44px (the dots themselves are 10px) because this is driven by
 * fingers on a wall-mounted panel, not a mouse. The pill is sized to be read
 * from across the room (22px at the wall's native pixels).
 *
 * The progress line is a compositor animation, not a rAF loop, stepped one
 * pixel at a time so a Pi draws a frame only when the line visibly grows and
 * the main thread stays free. See `ProgressFill` for why it is a Web
 * Animation pinned to `startedAt` rather than a CSS one.
 */
export default function PaginationDots({
  screens,
  activeIndex,
  paused,
  onDotClick,
  onResume,
  pausedUntil = null,
  progress = null,
  hidden = false,
  showPausePill = true,
  scale = 1,
}: PaginationDotsProps) {
  const t = useTranslate('core');
  const [flashedName, setFlashedName] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);

  // Countdown clock for the pill, ticking only while there is a deadline.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!paused || pausedUntil === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [paused, pausedUntil]);

  if (screens.length <= 1) return null;

  const tap = (index: number) => {
    onDotClick(index);
    if (index === activeIndex) return;
    const name = screens[index]?.name;
    if (!name) return;
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlashedName(name);
    flashTimer.current = setTimeout(() => setFlashedName(null), NAME_FLASH_MS);
  };

  const compact = screens.length > MAX_DOTS;
  const activeLabel = paused ? t('pagination.resume') : t('pagination.pause');

  const hitTarget: React.CSSProperties = {
    position: 'relative',
    minWidth: PAGINATION_HIT_PX,
    height: PAGINATION_HIT_PX,
    padding: 0,
    border: 'none',
    background: 'none',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'rgba(255,255,255,0.85)',
  };

  const pauseGlyph = (
    <span style={{ display: 'flex', gap: 2, filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.5))' }}>
      <span style={{ width: 3, height: 10, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
      <span style={{ width: 3, height: 10, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
    </span>
  );

  // The line is centred under the whole dot row (never under one dot: at
  // 200px it is as wide as a four-dot row, so hanging it off the active dot
  // read as a bar that had slid to one side). It sits just under the dots,
  // inside the 44px hit strip, and spans at least the row.
  const progressLine = progress && progress.durationMs > 0 ? (
    <span
      aria-hidden="true"
      data-testid="rotation-progress"
      style={{
        position: 'absolute',
        left: '50%',
        top: PAGINATION_HIT_PX / 2 + PAGINATION_DOT_PX / 2 + 8,
        width: '100%',
        minWidth: PAGINATION_PROGRESS_W_PX,
        height: PAGINATION_PROGRESS_H_PX,
        transform: 'translateX(-50%)',
        borderRadius: PAGINATION_PROGRESS_H_PX,
        backgroundColor: 'rgba(255,255,255,0.12)',
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      <ProgressFill
        key={progress.startedAt}
        startedAt={progress.startedAt}
        durationMs={progress.durationMs}
        paused={paused}
      />
    </span>
  ) : null;

  let resumeText: string | null = null;
  if (paused && onResume) {
    if (pausedUntil === null) {
      resumeText = t('pagination.tapToResume');
    } else {
      const remaining = Math.max(0, pausedUntil - now);
      const time = remaining >= 60_000
        ? t('pagination.minutes', { count: Math.ceil(remaining / 60_000) })
        : t('pagination.seconds', { count: Math.max(1, Math.ceil(remaining / 1_000)) });
      resumeText = t('pagination.resumesIn', { time });
    }
  }

  return (
    <>
      <div
        // Tapping a dot is navigation, and the double-tap on the active dot is
        // the explicit pause; neither wants the brief tap hold underneath it.
        data-rotation-hold="off"
        // Holds still while the screen moves, so a tap here during a change
        // is made again once it is over (useScreenTransition).
        data-pagination=""
        style={{
          position: 'absolute',
          bottom: PAGINATION_BOTTOM_PX * scale,
          left: '50%',
          transform: scale === 1 ? 'translateX(-50%)' : `translateX(-50%) scale(${scale})`,
          transformOrigin: 'bottom center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
          zIndex: 100,
          viewTransitionName: 'pagination',
          contentVisibility: hidden ? 'hidden' : undefined,
        }}
      >
        {paused && showPausePill && (
          <WallButton
            data-testid="pause-pill"
            onClick={onResume}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              marginBottom: 8,
              padding: '16px 28px 16px 22px',
              borderRadius: 999,
              border: '1px solid #3a3b41',
              backgroundColor: 'rgba(20,21,26,0.92)',
              boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
              color: '#fff',
              fontSize: 22,
              lineHeight: 1.2,
              whiteSpace: 'nowrap',
              cursor: onResume ? 'pointer' : 'default',
              animation: 'pause-fade-in 0.3s ease-out',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 34,
                height: 34,
                borderRadius: '50%',
                backgroundColor: '#e6e7eb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                flex: 'none',
              }}
            >
              <span style={{ width: 5, height: 16, borderRadius: 1, backgroundColor: '#111' }} />
              <span style={{ width: 5, height: 16, borderRadius: 1, backgroundColor: '#111' }} />
            </span>
            <span style={{ fontWeight: 600 }}>{t('pagination.paused')}</span>
            {resumeText && <span style={{ color: '#9aa0ab' }}>{resumeText}</span>}
          </WallButton>
        )}
        {flashedName && (
          <span
            data-testid="pagination-label"
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: 'rgba(255,255,255,0.85)',
              backgroundColor: 'rgba(0,0,0,0.45)',
              padding: '3px 8px',
              borderRadius: 6,
              maxWidth: 360,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              animation: 'pause-fade-in 0.3s ease-out',
            }}
          >
            {flashedName}
          </span>
        )}
        {compact ? (
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 4 }} data-testid="pagination-compact">
            <WallButton
              onClick={() => tap((activeIndex - 1 + screens.length) % screens.length)}
              aria-label={t('pagination.previousScreen')}
              style={hitTarget}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </WallButton>
            <WallButton
              onClick={() => tap(activeIndex)}
              aria-label={activeLabel}
              aria-current="true"
              style={{ ...hitTarget, gap: 8, padding: '0 6px' }}
            >
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '0.04em',
                  textShadow: '0 1px 3px rgba(0,0,0,0.5)',
                }}
              >
                {activeIndex + 1} / {screens.length}
              </span>
              {paused && pauseGlyph}
            </WallButton>
            <WallButton
              onClick={() => tap((activeIndex + 1) % screens.length)}
              aria-label={t('pagination.nextScreen')}
              style={hitTarget}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </WallButton>
            {progressLine}
          </div>
        ) : (
          <div
            data-testid="pagination-dots"
            style={{
              position: 'relative',
              display: 'flex',
              gap: PAGINATION_GAP_PX,
              // A dark plate under the light dots, so they read on a light
              // full-screen page as well as a dark one.
              background: 'rgba(0, 0, 0, 0.32)',
              borderRadius: 999,
              padding: `0 ${PAGINATION_PLATE_PAD_PX}px`,
            }}
          >
            {screens.map((s, i) => {
              const isActive = i === activeIndex;
              const showPause = isActive && paused;
              if (isActive && !showPausePill && paused) {
                // The Preview is always held and cannot resume: the glyph says
                // so without being a button that reads as "pause".
                return (
                  <span key={s.id} data-testid="pagination-held" title={t('pagination.heldInPreview')} style={{ ...hitTarget, width: PAGINATION_HIT_PX, cursor: 'default' }}>
                    {pauseGlyph}
                  </span>
                );
              }
              return (
                <WallButton
                  key={s.id}
                  onClick={() => tap(i)}
                  aria-label={
                    isActive ? activeLabel : s.name ? t('pagination.goToNamed', { number: i + 1, name: s.name }) : t('pagination.goTo', { number: i + 1 })
                  }
                  aria-current={isActive ? 'true' : undefined}
                  style={{ ...hitTarget, width: PAGINATION_HIT_PX }}
                >
                  {showPause ? pauseGlyph : (
                    <span
                      style={{
                        width: PAGINATION_DOT_PX,
                        height: PAGINATION_DOT_PX,
                        borderRadius: '50%',
                        backgroundColor: isActive ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.3)',
                        boxShadow: '0 0 0 1px rgba(0,0,0,0.15), 0 1px 3px rgba(0,0,0,0.1)',
                        transition: 'background-color 0.3s',
                        display: 'block',
                      }}
                    />
                  )}
                </WallButton>
              );
            })}
            {progressLine}
          </div>
        )}
      </div>

      <style>{`
        @keyframes pause-fade-in {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </>
  );
}

/**
 * The fill of the progress line: scaleX 0 → 1 over the dwell, driven by the
 * Web Animations API rather than a CSS `animation` so its clock is pinned to
 * the dwell's own `startedAt`.
 *
 * Two things went wrong with the CSS version. Every parent re-render (a
 * commands poll, a status post) recomputed a negative `animation-delay`, and
 * Chromium applies a delay change as if it had been there from the start, so
 * each re-render shoved the line forward by the time already elapsed and it
 * sat full for the back half of every dwell. And on a Pi the animation's own
 * start is the first frame after the screen transition finishes capturing,
 * which lands well after the timer was armed, so the line ran late. Setting
 * `startTime` on the document timeline sidesteps both: the position is
 * always (now − startedAt) / duration, whenever the frame gets painted.
 *
 * Keyed on `startedAt` by the caller, so a new dwell is a fresh animation.
 */
function ProgressFill({ startedAt, durationMs, paused }: RotationProgress & { paused: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const animRef = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof el.animate !== 'function') return;
    // One step per device pixel of the track: the line still looks
    // continuous, but Chromium only draws when it grows a pixel (about 7
    // frames a second on a 30 s dwell) instead of on every refresh. The rect
    // includes the display's scale, so these are the pixels on the glass.
    const trackPx = el.parentElement?.getBoundingClientRect().width || PAGINATION_PROGRESS_W_PX;
    const steps = Math.max(1, Math.round(trackPx * (window.devicePixelRatio || 1)));
    const anim = el.animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: durationMs, easing: `steps(${steps})`, fill: 'forwards' },
    );
    const elapsed = Math.min(Math.max(Date.now() - startedAt, 0), durationMs);
    const timelineNow = typeof document.timeline?.currentTime === 'number'
      ? document.timeline.currentTime
      : performance.now();
    anim.startTime = timelineNow - elapsed;
    animRef.current = anim;
    return () => {
      anim.cancel();
      animRef.current = null;
    };
  }, [startedAt, durationMs]);

  useLayoutEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    if (paused) anim.pause();
    // play() on a finished animation would rewind it; only lift a pause.
    else if (anim.playState === 'paused') anim.play();
  }, [paused, startedAt, durationMs]);

  return (
    <span
      ref={ref}
      data-testid="rotation-progress-fill"
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        backgroundColor: 'rgba(255,255,255,0.6)',
        transformOrigin: 'left center',
        transform: 'scaleX(0)',
      }}
    />
  );
}

'use client';

import { useLayoutEffect, useState } from 'react';
import { TEXT_OPACITY } from '@/lib/constants';
import { useTranslate } from '@/i18n';
import { useFitFontSize } from '@/hooks/useFitFontSize';
import { DayArtLayer } from '@/components/modules/shared/DayArtLayer';
import CountdownTimer from './CountdownTimer';
import { countdownEventsThatFit, countdownListCrowded } from './countdown-utils';
import type { CountdownViewProps } from './types';

/** Where the timers stop shrinking: flip labels are 0.3em, so below this they cannot be read. */
const MIN_TIMER_PX = 20;

/**
 * Every event, one under another. The list shrinks to fit its box: sized off
 * the box height alone, three events in the default card cut the third in
 * half. Past the smallest readable size it keeps the events that fit whole
 * and says how many more there are.
 */
export default function CountdownAllView({ events, config, scale, basePx, textPx, art }: CountdownViewProps) {
  const t = useTranslate('modules');
  // Everything that changes how tall the list draws starts the fit again with
  // every event: the list, format and precision, the countdown's scale, and
  // the card's text size, which sets the gaps. A smaller size that now fits
  // them all must never keep an old "+N more", and a larger one must find it
  // again. (The box is the other thing; the fit and the limit both watch it.)
  const listKey = `${events.map((e) => e.id).join('|')}|${config.format ?? 'flip'}|${config.precision ?? 'auto'}|${basePx}|${scale}|${textPx}`;
  const floor = Math.min(basePx, MIN_TIMER_PX);
  const { boxRef, contentRef, fontSize } = useFitFontSize(basePx, listKey, floor);
  // Everything in the list follows the fitted timer size.
  const fit = fontSize / basePx;
  const namePx = Math.max(12, 14 * scale * fit);
  // How many events fit at the smallest size, and whether the list had to
  // close up around the one left, for the list and box it was counted in.
  const [limit, setLimit] = useState<{ key: string; box: string; count: number; crowded: boolean; noMoreLine?: boolean } | null>(null);
  const current = limit && limit.key === listKey ? limit : null;
  const shown = current ? Math.min(current.count, events.length) : events.length;
  const crowded = !!current?.crowded;
  // Closed up around one event and the line still does not fit: half a line
  // of "+N more" along the bottom edge reads as a fault, so it is left out.
  const noMoreLine = !!current?.noMoreLine;

  useLayoutEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const boxKey = `${box.clientWidth}x${box.clientHeight}`;
    // A new list or a resized card starts again with every event.
    if (limit && (limit.key !== listKey || limit.box !== boxKey)) {
      setLimit(null);
      return;
    }
    if (fontSize > floor * 1.001 || content.offsetHeight <= box.clientHeight) return;
    if (crowded && shown === 1) {
      if (!noMoreLine && limit) setLimit({ ...limit, noMoreLine: true });
      return;
    }
    // At the smallest size and still too tall: keep the events that fit whole
    // above a line for "+N more" (its gap and its 1.5 line height). Rects are
    // on-screen pixels and the box's height is a layout one; the editor
    // canvas zooms its previews, so the rows are converted back.
    const rect = content.getBoundingClientRect();
    const zoom = content.offsetHeight > 0 ? rect.height / content.offsetHeight : 1;
    const bottoms = [...content.querySelectorAll('[data-countdown-event]')].map((row) => (row.getBoundingClientRect().bottom - rect.top) / zoom);
    const moreLine = (parseFloat(getComputedStyle(content).rowGap) || 0) + 1.5 * namePx;
    const room = box.clientHeight - moreLine;
    const count = countdownEventsThatFit(bottoms, room, shown);
    const nowCrowded = countdownListCrowded(bottoms, room, count, crowded);
    if (count !== shown || nowCrowded !== crowded) setLimit({ key: listKey, box: boxKey, count, crowded: nowCrowded });
  }, [boxRef, contentRef, limit, listKey, fontSize, floor, namePx, shown, crowded, noMoreLine]);

  if (events.length === 0) {
    return <p style={{ fontSize: '0.875em', opacity: TEXT_OPACITY.dim }}>{t('countdown.noUpcoming')}</p>;
  }

  return (
    <div ref={boxRef} className="flex-1 min-h-0 overflow-hidden">
      {/* Crowded, only one event is left, so the gap closed is the one above "+N more". */}
      <div ref={contentRef} className="flex flex-col" style={{ gap: crowded ? 0 : `${1.2 * scale * fit}em` }}>
        {events.slice(0, shown).map((event, index) => {
          // The picture is the next event's, so it sits behind that event's
          // rows and no one else's. The row is its positioned anchor and
          // stacking context, as a calendar cell is, with a little room
          // around the timer so the picture reads as a panel, unless that
          // room would cost the line saying how many more there are.
          const withArt = index === 0 && !!art;
          return (
            <div
              key={event.id}
              data-countdown-event=""
              className={`flex flex-col items-center${withArt ? ' relative isolate overflow-hidden' : ''}`}
              style={{
                gap: `${0.3 * scale * fit}em`,
                ...(withArt ? { padding: crowded ? 0 : `${0.5 * scale * fit}em 0`, borderRadius: `${0.5 * scale * fit}em` } : {}),
              }}
            >
              {withArt && <DayArtLayer decor={art} />}
              <p
                className="font-medium truncate w-full text-center"
                style={{ fontSize: `${namePx}px`, opacity: TEXT_OPACITY.secondary }}
              >
                {event.name}
                {event.time.past && !event.stayingForToday && <span className="ml-1 font-normal">{t('countdown.agoSuffix')}</span>}
              </p>
              {event.stayingForToday ? (
                <p
                  className="font-semibold text-center"
                  style={{ fontSize: `${fontSize}px`, opacity: TEXT_OPACITY.heading }}
                >
                  {t('countdown.todayBang')}
                </p>
              ) : (
                <CountdownTimer time={event.time} config={config} fontSizePx={fontSize} />
              )}
            </div>
          );
        })}
        {shown < events.length && !noMoreLine && (
          <p className="text-center" style={{ fontSize: `${namePx}px`, opacity: TEXT_OPACITY.tertiary }}>
            {t('countdown.moreCount', { count: events.length - shown })}
          </p>
        )}
      </div>
    </div>
  );
}

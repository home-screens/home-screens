'use client';

import { useLayoutEffect, useState } from 'react';
import { TEXT_OPACITY } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import { ArcGauge, TEMP_STOPS } from './health-draw';
import { HealthHeader, HealthNotice, READING_ICON, TrendLine, seriesOf, toneColor, useTypeWidth, windowLabel } from './parts';
import { noticeFor, trendable, type HealthViewProps } from './view-support';
import type { HealthModel } from './health-model';
import type { SystemHealthReading } from '@/types/config';

/**
 * A gauge with nothing to show: the empty arc, faded, and a sentence inside
 * it saying why. For a computer that cannot share readings, or has no sensor
 * for the reading the card shows.
 */
export function GaugeMessage({ reading, aside, message, model }: { reading: SystemHealthReading; aside: string; message: string; model: HealthModel }) {
  const [areaRef, area] = useElementBox();
  const size = Math.max(60, Math.min(area.width, area.height));
  return (
    <div className="flex flex-col h-full w-full" data-testid="system-health-gauge">
      <HealthHeader icon={READING_ICON[reading]} title={model.t(`system-health.readings.${reading}`)} aside={aside} />
      <div ref={areaRef} className="flex-1 min-h-0 flex items-start justify-center" style={{ marginTop: '0.3em' }}>
        {area.width > 0 && (
          <div className="relative" style={{ width: size, height: size }}>
            <ArcGauge size={size} fraction={0} stops={TEMP_STOPS} faded />
            <div className="absolute flex items-center justify-center text-center" style={{ top: 0, left: 0, right: 0, bottom: 0, padding: `0 ${Math.round(size * 0.2)}px` }}>
              <p data-testid="system-health-message" style={{ fontSize: '0.85em', lineHeight: 1.4, opacity: TEXT_OPACITY.secondary }}>{message}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Below this share of the card's width, a ring with a notice under it is too small to keep the trend as well. */
const CROWDED_RING = 0.72;
/** The widest the value may be, as a share of the ring: what fits inside it with air either side. */
const VALUE_ROOM = 0.62;

/**
 * One reading, big: a gradient arc with the number and its word inside, the
 * trend tucked into the arc's open bottom, and a notice under it when
 * something needs a look.
 */
export function GaugeView({ computer, readings, history, settings, model, clock }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  const [areaRef, area] = useElementBox();
  const face = model.face(settings.reading, readings);
  const stale = computer.freshness === 'stale';
  const notice = noticeFor(computer, settings.extras, model);
  const title = model.t(`system-health.readings.${settings.reading}`);
  const trendWanted = settings.trendHours > 0 && trendable(settings.reading);
  // A notice matters more than the trend: on a card too short for the ring,
  // the trend and the notice together, the trend gives way so the ring keeps
  // its size. Decided once for each card size and notice, so taking the trend
  // away (which gives the ring room again) never brings it back in a loop.
  const noticeText = notice?.text ?? '';
  const fitKey = `${noticeText}|${Math.round(root.width)}x${Math.round(root.height)}`;
  const [crowdedAt, setCrowdedAt] = useState<string | null>(null);
  const [valueRef, valueWidthPerPx] = useTypeWidth<HTMLDivElement>();
  const trendDropped = crowdedAt === fitKey;
  useLayoutEffect(() => {
    if (!noticeText || !trendWanted || trendDropped || area.width === 0) return;
    if (Math.min(area.width, area.height) < area.width * CROWDED_RING) setCrowdedAt(fitKey);
  }, [noticeText, trendWanted, trendDropped, area.width, area.height, fitKey]);

  if (!face) {
    return <GaugeMessage reading={settings.reading} aside={model.nameOf(computer)} message={model.t('system-health.noTemperature')} model={model} />;
  }

  const color = toneColor(face.tone);
  const size = Math.max(60, Math.min(area.width, area.height));
  // A long value ("1.1 GB free") gets smaller type so it stays inside the ring.
  const valuePx = Math.min(size * 0.27, valueWidthPerPx ? (size * VALUE_ROOM) / valueWidthPerPx : Infinity);
  const showTrend = trendWanted && !trendDropped;
  const values = showTrend ? seriesOf(history, settings.reading as 'temperature' | 'busy' | 'memory', model) : [];
  const fmt = (n: number) => (settings.reading === 'temperature' ? `${model.whole(n)}°` : `${model.whole(n)}%`);

  return (
    <div ref={rootRef} className="flex flex-col h-full w-full" data-testid="system-health-gauge" data-trend={showTrend ? 'shown' : 'hidden'}>
      <HealthHeader icon={READING_ICON[settings.reading]} title={title} aside={model.nameOf(computer)} />
      <div ref={areaRef} className="flex-1 min-h-0 relative flex items-start justify-center" style={{ marginTop: '0.3em', opacity: stale ? 0.5 : 1 }}>
        {area.width > 0 && (
          <div className="relative" style={{ width: size, height: size }}>
            <ArcGauge size={size} fraction={face.fraction} stops={face.stops} ticks={face.ticks} />
            <div className="absolute flex flex-col items-center justify-center" style={{ top: 0, left: 0, right: 0, bottom: 0 }}>
              <div ref={valueRef} className="flex items-start tabular-nums" style={{ fontSize: valuePx, fontWeight: 300, lineHeight: 1, letterSpacing: '-0.03em' }}>
                <span data-testid="system-health-value">{face.value}</span>
                <span style={{ fontSize: '0.34em', fontWeight: 400, opacity: TEXT_OPACITY.secondary, marginTop: '0.28em', marginLeft: '0.06em', letterSpacing: 0 }}>{face.unit}</span>
              </div>
              {/* One line, however long the word: the arc's open bottom gives it room past the ring. */}
              <div className="whitespace-nowrap" style={{ color, fontWeight: 600, fontSize: Math.max(11, size * 0.058), marginTop: '0.35em' }} data-testid="system-health-word">{face.word}</div>
              {stale && (
                <div style={{ fontSize: Math.max(10, size * 0.045), opacity: TEXT_OPACITY.secondary, marginTop: '0.2em' }}>
                  {model.lastHeard(computer.reportedAt, clock.nowMs)}
                </div>
              )}
              {!showTrend && face.detail && (
                <div style={{ fontSize: Math.max(10, size * 0.045), opacity: TEXT_OPACITY.dim, marginTop: '0.3em' }}>{face.detail}</div>
              )}
            </div>
          </div>
        )}
      </div>
      {showTrend && (
        <TrendLine
          values={values}
          color={color}
          label={values.length < 2 ? model.t('system-health.trend.filling') : windowLabel(history, settings.trendHours, model, clock)}
          rangeText={values.length < 2 ? '' : model.t('system-health.trend.range', { low: fmt(Math.min(...values)), high: fmt(Math.max(...values)) })}
          // Into the arc's open bottom, which is empty below the knob ends.
          style={{ marginTop: `${-Math.round(size * 0.1)}px`, position: 'relative' }}
        />
      )}
      {notice && <HealthNotice text={notice.text} tone={notice.tone} />}
    </div>
  );
}

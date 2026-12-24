'use client';

import { useLayoutEffect, useState } from 'react';
import { TEXT_OPACITY } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import { ArcGauge, TEMP_STOPS } from './health-draw';
import { HealthHeader, HealthMessage, READING_ICON, TrendLine, ViewParts, seriesOf, toneColor, useCardFit, useTypeWidth, windowLabel, wordsBesideNotice } from './parts';
import { SILENT_FADE, noticeFor, silenceOf, trendable, type HealthViewProps } from './view-support';
import { GAUGE_HEADER_EM, GAUGE_VALUE, gaugeLeastRing, gaugeRingFits, linesFitRing, type RingLine } from './fit';
import type { HealthModel } from './health-model';
import type { SystemHealthReading } from '@/types/config';

/**
 * A gauge with nothing to show: the empty arc, faded, and a sentence inside
 * it saying why. For a computer that cannot share readings, or has no sensor
 * for the reading the card shows. On a card whose ring cannot hold the
 * sentence, the sentence takes the whole card, as on every other view, with
 * its own shorter forms. The ring stays laid out, out of sight, so what is
 * measured never changes with what is shown.
 */
/** The least ring a sentence is drawn inside, in pixels, and the share of the ring's height the sentence may take. */
const MESSAGE_RING = { leastPx: 60, share: 0.6 };

export function GaugeMessage({ reading, aside, message, short = message, tiny, bleedPx, model }: { reading: SystemHealthReading; aside: string; message: string; short?: string; tiny?: string; bleedPx?: number; model: HealthModel }) {
  const [areaRef, area] = useElementBox();
  const [wordsRef, words] = useElementBox<HTMLParagraphElement>('border');
  const room = Math.min(area.width, area.height);
  const size = Math.max(MESSAGE_RING.leastPx, room);
  const plain = area.width > 0 && (room < MESSAGE_RING.leastPx || words.height > size * MESSAGE_RING.share);
  return (
    <div className="relative h-full w-full">
      {plain && (
        <div className="flex flex-col h-full w-full">
          <HealthMessage short={short} tiny={tiny} bleedPx={bleedPx}>{message}</HealthMessage>
        </div>
      )}
      <div
        className="flex flex-col h-full w-full"
        data-testid="system-health-gauge"
        aria-hidden={plain || undefined}
        style={plain ? { position: 'absolute', top: 0, left: 0, visibility: 'hidden' } : undefined}
      >
        <HealthHeader icon={READING_ICON[reading]} title={model.t(`system-health.readings.${reading}`)} aside={aside} />
        <div ref={areaRef} className="flex-1 min-h-0 flex items-start justify-center" style={{ marginTop: '0.3em' }}>
          {area.width > 0 && (
            <div className="relative" style={{ width: size, height: size }}>
              <ArcGauge size={size} fraction={0} stops={TEMP_STOPS} faded />
              <div className="absolute flex items-center justify-center text-center" style={{ top: 0, left: 0, right: 0, bottom: 0, padding: `0 ${Math.round(size * 0.2)}px` }}>
                <p ref={wordsRef} data-testid={plain ? undefined : 'system-health-message'} style={{ fontSize: '0.85em', lineHeight: 1.4, opacity: TEXT_OPACITY.secondary }}>{message}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Below this share of the card's width, a ring with a notice under it is too
 * small to keep the trend as well; without a notice, below the second share
 * or the least size, where the trend tucked into the ring would cross its word.
 */
const CROWDED_RING = { notice: 0.72, alone: 0.5, leastPx: 110 };
/**
 * The least type sizes inside the ring, in pixels: its word, and the small
 * lines under it. On a ring small enough for these to matter they keep them,
 * so the least ring is measured at them.
 */
const LEAST_PX = { word: 11, line: 10 };
/** The lines inside the ring: the room above each and their line height, in their own ems. */
const RING_LINE = { wordGap: 0.35, silentGap: 0.2, detailGap: 0.3, height: 1.25 };

/**
 * One reading, big: a gradient arc with the number and its word inside, the
 * trend tucked into the arc's open bottom, and a notice under it when
 * something needs a look. On a card too small for the ring and the whole
 * notice, `planCard` decides what gives way, as on every view.
 */
export function GaugeView({ computer, readings, history, settings, model, clock, fontPx }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  const [areaRef, area] = useElementBox();
  const face = model.face(settings.reading, readings);
  // A gauge says a computer has gone quiet inside its ring, under the word.
  const silence = silenceOf(computer, model, clock);
  const notice = silence ? null : noticeFor(computer, settings.extras, model, clock);
  const title = model.t(`system-health.readings.${settings.reading}`);
  const trendWanted = settings.trendHours > 0 && trendable(settings.reading);
  // How wide the value and each line inside the ring are for each pixel of
  // their type: the lines measured out of sight at their least sizes, so
  // what fits never changes what is measured.
  const [valueRef, valueWidthPerPx] = useTypeWidth<HTMLDivElement>();
  const [wordRef, wordWidthPerPx] = useTypeWidth<HTMLSpanElement>();
  const [quietRef, quietWidthPerPx] = useTypeWidth<HTMLSpanElement>();
  const [lineRef, lineWidthPerPx] = useTypeWidth<HTMLSpanElement>();
  const [detailRef, detailWidthPerPx] = useTypeWidth<HTMLSpanElement>();
  const ringLine = (perPx: number | null, px: number, gap: number): RingLine => ({ width: (perPx ?? 0) * px, height: px * (gap + RING_LINE.height) });
  const wordLine = ringLine(wordWidthPerPx, LEAST_PX.word, RING_LINE.wordGap);
  // A quiet computer's line gives way to "Not answering" in a small ring, so
  // the least ring holds the word and that. The detail line ("On for 14
  // days") is the first to go, so it asks for no room of its own.
  const quietLine = silence ? [ringLine(quietWidthPerPx, LEAST_PX.line, RING_LINE.silentGap)] : [];
  const leastRing = gaugeLeastRing(valueWidthPerPx, [wordLine, ...quietLine]);
  // In words with no room for the notice, the word says what needs a look;
  // for a computer gone quiet, that it is not answering.
  const words = wordsBesideNotice(face, notice);
  const fit = useCardFit({
    notice,
    face,
    beside: words.beside,
    // A quiet computer's Gauge has no notice: its word, "Not answering", names the trouble.
    alone: silence ? { word: silence.word, tone: 'quiet' } : words.alone,
    fontPx,
    width: root.width,
    height: root.height - GAUGE_HEADER_EM * fontPx,
    title: GAUGE_HEADER_EM * fontPx,
    icon: READING_ICON[settings.reading],
    fade: silence ? SILENT_FADE : 1,
    body: gaugeRingFits(root.width, leastRing),
  });
  const plan = fit.plan;
  // The ring matters more than the trend: on a card too short for the ring,
  // the trend and a notice together (or, on a small card, the ring and the
  // trend alone), the trend gives way so the ring keeps its size. Decided once
  // for each card size and notice, so taking the trend away (which gives the
  // ring room again) never brings it back in a loop. The line inside the ring
  // for a computer that has gone quiet crowds it the way a notice does.
  const noticeText = (plan.notice === 'short' ? notice?.short : plan.notice === 'full' ? notice?.text : null) ?? silence?.line ?? '';
  const fitKey = `${noticeText}|${Math.round(root.width)}x${Math.round(root.height)}`;
  const [crowdedAt, setCrowdedAt] = useState<string | null>(null);
  const trendDropped = crowdedAt === fitKey;
  useLayoutEffect(() => {
    if (!trendWanted || trendDropped || !plan.body || area.width === 0) return;
    const least = Math.max(area.width * (noticeText ? CROWDED_RING.notice : CROWDED_RING.alone), CROWDED_RING.leastPx, leastRing);
    if (Math.min(area.width, area.height) < least) setCrowdedAt(fitKey);
  }, [noticeText, trendWanted, trendDropped, plan.body, area.width, area.height, fitKey, leastRing]);

  if (!face) {
    return <GaugeMessage reading={settings.reading} aside={model.nameOf(computer)} message={model.t('system-health.noTemperature')} tiny={model.t('system-health.noReadingsTiny')} model={model} />;
  }

  const color = toneColor(face.tone);
  const size = Math.min(area.width, area.height);
  // A long value ("1.1 GB free") gets smaller type so it stays inside the ring.
  const valuePx = Math.min(size * GAUGE_VALUE.type, valueWidthPerPx ? (size * GAUGE_VALUE.room) / valueWidthPerPx : Infinity);
  const wordPx = Math.max(LEAST_PX.word, size * 0.058);
  const linePx = Math.max(LEAST_PX.line, size * 0.045);
  const values = trendWanted && !trendDropped ? seriesOf(history, settings.reading as 'temperature' | 'busy' | 'memory', model) : [];
  // A quiet computer's trend will not fill in, so it is drawn only from what came before.
  const showTrend = plan.body && trendWanted && !trendDropped && !(silence && values.length < 2);
  // "Last heard 12 minutes ago" inside the ring where it fits clear of the
  // arc, else just "Not answering".
  const wordAtSize = ringLine(wordWidthPerPx, wordPx, RING_LINE.wordGap);
  const silentText = silence && lineWidthPerPx != null && linesFitRing(size, valuePx, [
    wordAtSize,
    ringLine(lineWidthPerPx, linePx, RING_LINE.silentGap),
  ]) ? silence.line : silence?.word;
  const silentAtSize = silence ? [ringLine(silentText === silence.line ? lineWidthPerPx : quietWidthPerPx, linePx, RING_LINE.silentGap)] : [];
  // The detail line only where it fits under the rest clear of the arc.
  const showDetail = !showTrend && !!face.detail && detailWidthPerPx != null
    && linesFitRing(size, valuePx, [wordAtSize, ...silentAtSize, ringLine(detailWidthPerPx, linePx, RING_LINE.detailGap)]);
  const fmt = (n: number) => (settings.reading === 'temperature' ? `${model.whole(n)}°` : `${model.whole(n)}%`);
  const lineStyle = { lineHeight: RING_LINE.height, whiteSpace: 'nowrap' } as const;

  return (
    <div ref={rootRef} className="relative flex flex-col h-full w-full" data-testid="system-health-gauge" data-trend={showTrend ? 'shown' : 'hidden'} data-ring={plan.body ? 'shown' : 'hidden'}>
      <ViewParts hidden={fit.bare}>
        <HealthHeader icon={READING_ICON[settings.reading]} title={title} aside={model.nameOf(computer)} />
        <div aria-hidden="true" className="absolute whitespace-nowrap" style={{ left: 0, top: 0, visibility: 'hidden' }}>
          <span ref={wordRef} className="inline-block" style={{ fontWeight: 600, fontSize: LEAST_PX.word }}>{face.word}</span>
          {silence && <span ref={quietRef} className="inline-block" style={{ fontSize: LEAST_PX.line }}>{silence.word}</span>}
          {silence && <span ref={lineRef} className="inline-block" style={{ fontSize: LEAST_PX.line }}>{silence.line}</span>}
          {face.detail && <span ref={detailRef} className="inline-block" style={{ fontSize: LEAST_PX.line }}>{face.detail}</span>}
        </div>
        <div ref={areaRef} className="flex-1 min-h-0 relative flex items-start justify-center" style={{ marginTop: '0.3em', opacity: silence ? SILENT_FADE : 1 }}>
          {area.width > 0 && plan.body && (
            <div className="relative" style={{ width: size, height: size }}>
              <ArcGauge size={size} fraction={face.fraction} stops={face.stops} ticks={face.ticks} />
              <div className="absolute flex flex-col items-center justify-center" style={{ top: 0, left: 0, right: 0, bottom: 0 }}>
                <div ref={valueRef} className="flex items-start tabular-nums" style={{ fontSize: valuePx, fontWeight: 300, lineHeight: 1, letterSpacing: '-0.03em' }}>
                  <span data-testid="system-health-value">{face.value}</span>
                  <span style={{ fontSize: '0.34em', fontWeight: 400, opacity: TEXT_OPACITY.secondary, marginTop: '0.28em', marginLeft: '0.06em', letterSpacing: 0 }}>{face.unit}</span>
                </div>
                {/* One line, however long the word: the least ring is sized to hold it. */}
                <div style={{ ...lineStyle, color, fontWeight: 600, fontSize: wordPx, marginTop: `${RING_LINE.wordGap}em` }} data-testid="system-health-word">{face.word}</div>
                {silence && (
                  <div data-testid="system-health-silent" style={{ ...lineStyle, fontSize: linePx, opacity: TEXT_OPACITY.secondary, marginTop: `${RING_LINE.silentGap}em` }}>
                    {silentText}
                  </div>
                )}
                {showDetail && (
                  <div style={{ ...lineStyle, fontSize: linePx, opacity: TEXT_OPACITY.dim, marginTop: `${RING_LINE.detailGap}em` }}>{face.detail}</div>
                )}
              </div>
            </div>
          )}
          {fit.words('system-health-gauge-words')}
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
        {fit.notice}
      </ViewParts>
      {fit.overlay}
      {fit.measures}
    </div>
  );
}

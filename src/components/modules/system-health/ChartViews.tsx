'use client';

import { useId } from 'react';
import { Thermometer } from 'lucide-react';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import {
  TEMP_HOT_FROM_C,
  TEMP_WARM_FROM_C,
  temperatureBand,
  temperatureFraction,
  toUnit,
  type HealthSample,
} from '@/lib/system-health';
import { TEMP_STOPS, colorAt, smoothPath, TONE_COLOR } from './health-draw';
import { HealthHeader, HealthMessage, READING_ICON, ViewParts, atText, hourStartOf, hourText, toneColor, useCardFit, wallHourOf, windowLabel, wordsBesideNotice, type HealthClock } from './parts';
import { SILENT_FADE, silenceOf, type HealthNoticeText, type HealthViewProps, type Silence } from './view-support';
import { CHART_TOP_EM, HOURS_TOP_EM, chartFits, hoursGap, hoursStripFits, planHours } from './fit';

type Charted = 'temperature' | 'busy' | 'memory';

function valueOf(sample: HealthSample, reading: Charted, unit: HealthViewProps['model']['unit']): number | null {
  if (reading === 'temperature') return sample.tempC == null ? null : toUnit(sample.tempC, unit);
  return reading === 'busy' ? sample.busy : sample.memory;
}

/** A tidy step for the value axis: tens of degrees Fahrenheit, fives of Celsius and percent. */
function niceRange(lo: number, hi: number, step: number): [number, number] {
  let a = Math.floor(lo / step) * step;
  let b = Math.ceil(hi / step) * step;
  if (b - a < step * 2) { a -= step; b += step; }
  return [a, b];
}

/** A computer gone quiet says so at the foot of a chart, whole or in a few words. */
function silenceNotice(silence: Silence | null): HealthNoticeText | null {
  return silence ? { text: silence.line, short: silence.word, tone: 'quiet' } : null;
}

/** Out of sight across the top of the view, still measured, for a part the card has no room for. */
const MEASURED_ONLY: React.CSSProperties = { position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden' };

/** Where the line's highest and lowest moments fell. */
function extremes<P extends { v: number }>(points: readonly P[]): { hi: P; lo: P } {
  let hi = points[0];
  let lo = points[0];
  for (const p of points) {
    if (p.v > hi.v) hi = p;
    if (p.v < lo.v) lo = p;
  }
  return { hi, lo };
}

/**
 * The last 6 or 24 hours as a line, with the Warm and Too hot lines drawn
 * across it for temperature and the day's high and low called out. On a card
 * too small for the line, `planCard` decides what gives way, as on every
 * view: the high and low first when they are wider than the card, then the
 * line and the reading over it, for the reading in words.
 */
export function ChartView({ computer, readings, history, settings, model, clock, fontPx }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  const [areaRef, area] = useElementBox();
  const [topRef, top] = useElementBox('border');
  const [readingRef, reading0] = useElementBox('border');
  const [extremesRef, extremesBox] = useElementBox('border');
  const gradientId = `hs-chart-${useId().replace(/:/g, '')}`;
  const wanted: Charted = settings.reading === 'storage' ? 'temperature' : settings.reading;
  const reading: Charted = wanted === 'temperature' && readings.tempC == null ? 'busy' : wanted;
  const face = model.face(reading, readings);
  const hours = settings.trendHours || 24;
  const fromMs = clock.nowMs - hours * 3_600_000;
  // A point from just before the window (the hub's clock or its last answer a
  // little behind the wall's) is drawn at the window's left edge so the line
  // reaches it, but keeps when it really was: `at`, which the High and Low say.
  const points = history.flatMap((s) => {
    const v = valueOf(s, reading, model.unit);
    return v == null || s.t < fromMs - 3_600_000 ? [] : [{ t: Math.max(s.t, fromMs), at: s.t, v }];
  });
  const color = face ? toneColor(face.tone) : TONE_COLOR.ok;
  const fmt = (v: number) => (reading === 'temperature' ? `${model.whole(v)}°` : `${model.whole(v)}%`);
  // A computer that has gone quiet: its line as far as it went, faded, and when it was last heard under it.
  const silence = silenceOf(computer, model, clock);
  const fade = silence ? SILENT_FADE : 1;
  const notice = silenceNotice(silence);
  // The window's label under the line, where a quiet computer's notice goes instead.
  const bottomPx = !silence && points.length >= 2 ? (0.66 * 1.5 + 0.2 * 0.66) * fontPx : 0;
  const card = useCardFit({
    notice,
    face,
    ...wordsBesideNotice(face, notice),
    fontPx,
    width: root.width,
    height: root.height - CHART_TOP_EM * fontPx,
    title: CHART_TOP_EM * fontPx,
    icon: READING_ICON[reading],
    fade,
    body: chartFits({ width: root.width, readingWidth: reading0.width, topPx: top.height, bottomPx, fontPx }),
  });
  // The high and low give way whole on a card narrower than they are.
  const extremesFit = root.width === 0 || extremesBox.width <= root.width;

  // The drawing's own sizes, in pixels: room for the axis labels round the line.
  const axisPx = 16;
  const padL = 2.4 * axisPx;
  const padR = 0.6 * axisPx;
  const padT = 0.5 * axisPx;
  const padB = 1.4 * axisPx;
  const W = area.width;
  const H = area.height;

  let chart: React.ReactNode = null;
  if (W > 0 && H > 0 && points.length >= 2) {
    const values = points.map((p) => p.v);
    const warm = reading === 'temperature' ? toUnit(TEMP_WARM_FROM_C, model.unit) : null;
    const hot = reading === 'temperature' ? toUnit(TEMP_HOT_FROM_C, model.unit) : null;
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    // Show the Warm line when the line comes near it, so "how close" is visible.
    if (warm != null && hi > warm - (model.unit === 'fahrenheit' ? 12 : 7)) hi = Math.max(hi, (hot as number) + 1);
    const step = reading === 'temperature' && model.unit === 'fahrenheit' ? 10 : 5;
    [lo, hi] = niceRange(lo, hi, step);
    if (reading !== 'temperature') { lo = Math.max(0, lo); hi = Math.min(100, hi); }
    const x = (t: number) => padL + ((W - padL - padR) * (t - fromMs)) / (clock.nowMs - fromMs);
    const y = (v: number) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo));
    const xy = points.map((p) => [x(p.t), y(p.v)] as const);
    const line = smoothPath(xy);
    const last = xy[xy.length - 1];
    const { hi: high, lo: low } = extremes(points);
    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
    const labelEvery = Math.max(1, Math.ceil(ticks.length / 5));
    // Hour labels keep clear of the y labels on the left and of the "Now" label
    // on the right, however long "Now" is in the household's language (an
    // estimate at 11 px: about 0.6 of the size a character, half a label of gap).
    const nowRoom = model.t('system-health.chart.now').length * 6.6 + 22;
    const xTimes = axisHours(fromMs, clock, hours === 24 ? 6 : 2).filter((t) => x(t) > padL + 24 && x(t) < W - padR - nowRoom);
    const warmY = warm != null ? y(warm) : null;
    const hotY = hot != null ? y(hot) : null;
    const span = H - padT - padB;
    const warmStop = warmY != null ? Math.max(0, Math.min(1, (warmY - padT) / span)) : 0;
    const hotStop = hotY != null ? Math.max(0, Math.min(1, (hotY - padT) / span)) : 0;

    chart = (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }} aria-hidden="true">
        <defs>
          <linearGradient id={`${gradientId}a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity={0.3} />
            <stop offset="1" stopColor={color} stopOpacity={0} />
          </linearGradient>
          <linearGradient id={`${gradientId}l`} x1="0" y1={padT} x2="0" y2={H - padB} gradientUnits="userSpaceOnUse">
            {reading === 'temperature' ? (
              <>
                <stop offset="0" stopColor={TONE_COLOR.hot} />
                <stop offset={hotStop} stopColor={TONE_COLOR.hot} />
                <stop offset={Math.min(1, hotStop + 0.001)} stopColor={TONE_COLOR.warm} />
                <stop offset={warmStop} stopColor={TONE_COLOR.warm} />
                <stop offset={Math.min(1, warmStop + 0.02)} stopColor={TONE_COLOR.ok} />
                <stop offset="1" stopColor="#2dd4bf" />
              </>
            ) : (
              <>
                <stop offset="0" stopColor={color} />
                <stop offset="1" stopColor={color} />
              </>
            )}
          </linearGradient>
        </defs>
        {ticks.map((v, i) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.05} />
            {i % labelEvery === 0 && (
              <text x={padL - 8} y={y(v) + 4} fill="currentColor" fillOpacity={0.4} fontSize={11} textAnchor="end">{fmt(v)}</text>
            )}
          </g>
        ))}
        {hotY != null && warmY != null && hotY >= padT && (
          <rect x={padL} y={hotY} width={W - padL - padR} height={Math.max(0, warmY - hotY)} fill={TONE_COLOR.warm} fillOpacity={0.06} />
        )}
        {warmY != null && warmY >= padT && warmY <= H - padB && (
          <g>
            <line x1={padL} x2={W - padR} y1={warmY} y2={warmY} stroke={TONE_COLOR.warm} strokeOpacity={0.5} strokeDasharray="3 4" />
            <text x={W - padR - 2} y={warmY - 5} fill={TONE_COLOR.warm} fillOpacity={0.8} fontSize={10.5} textAnchor="end">
              {model.t('system-health.chart.warmAbove', { temp: fmt(warm as number) })}
            </text>
          </g>
        )}
        {hotY != null && hotY >= padT && hotY <= H - padB && (
          <g>
            <line x1={padL} x2={W - padR} y1={hotY} y2={hotY} stroke={TONE_COLOR.hot} strokeOpacity={0.45} strokeDasharray="3 4" />
            <text x={W - padR - 2} y={hotY + 13} fill={TONE_COLOR.hot} fillOpacity={0.75} fontSize={10.5} textAnchor="end">
              {model.t('system-health.chart.hotAt', { temp: fmt(hot as number) })}
            </text>
          </g>
        )}
        <path d={`${line}L${last[0]} ${H - padB}L${xy[0][0]} ${H - padB}Z`} fill={`url(#${gradientId}a)`} />
        <path d={line} fill="none" stroke={`url(#${gradientId}l)`} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(high.t)} cy={y(high.v)} r={3} fill="currentColor" fillOpacity={0.8} />
        <circle cx={x(low.t)} cy={y(low.v)} r={3} fill="currentColor" fillOpacity={0.8} />
        <circle cx={last[0]} cy={last[1]} r={9} fill={color} opacity={0.22} />
        <circle cx={last[0]} cy={last[1]} r={4.5} fill={color} stroke="white" strokeWidth={1.5} />
        {xTimes.map((t) => (
          <text key={t} x={x(t)} y={H - 5} fill="currentColor" fillOpacity={0.4} fontSize={11} textAnchor="middle">{hourText(t, clock)}</text>
        ))}
        <text x={W - padR} y={H - 5} fill="currentColor" fillOpacity={0.55} fontSize={11} textAnchor="end">{model.t('system-health.chart.now')}</text>
      </svg>
    );
  }

  const ext = points.length >= 2 ? extremes(points) : null;
  const body = card.plan.body;
  return (
    <div ref={rootRef} className="relative flex flex-col h-full w-full" data-testid="system-health-chart">
      <ViewParts hidden={card.bare}>
        <HealthHeader icon={READING_ICON[reading]} title={model.t(`system-health.readings.${reading}`)} aside={model.nameOf(computer)} />
        {/* Measured whatever the plan, so dropping it never changes what is measured. */}
        <div
          ref={topRef}
          className="flex flex-wrap items-end justify-between shrink-0"
          style={{ marginTop: '0.5em', columnGap: '1em', rowGap: '0.35em', opacity: fade, ...(body ? {} : MEASURED_ONLY) }}
          aria-hidden={!body || undefined}
        >
          {face && (
            <div ref={readingRef} className="flex items-baseline whitespace-nowrap" style={{ gap: '0.6em' }}>
              <span className="tabular-nums" style={{ fontSize: '2.6em', fontWeight: 300, lineHeight: 1, letterSpacing: '-0.03em' }}>
                <span data-testid={body ? 'system-health-value' : undefined}>{face.value}</span>
                <span style={{ fontSize: '0.4em', opacity: TEXT_OPACITY.secondary, verticalAlign: '0.95em', marginLeft: '0.08em' }}>{face.unit}</span>
              </span>
              <span style={{ color, fontWeight: 600, fontSize: '0.85em' }} data-testid={body ? 'system-health-word' : undefined}>{face.word}</span>
            </div>
          )}
          {ext && (
            <div
              ref={extremesRef}
              className="tabular-nums whitespace-nowrap"
              style={{ fontSize: '0.72em', lineHeight: 1.5, textAlign: 'right', ...(extremesFit ? {} : { position: 'absolute', visibility: 'hidden' }) }}
              aria-hidden={!extremesFit || undefined}
              data-testid="system-health-extremes"
            >
              <div>
                <span style={{ opacity: TEXT_OPACITY.tertiary }}>{model.t('system-health.chart.high')}</span> {fmt(ext.hi.v)}{' '}
                <span style={{ opacity: TEXT_OPACITY.tertiary }}>{atText(ext.hi.at, clock, model)}</span>
              </div>
              <div>
                <span style={{ opacity: TEXT_OPACITY.tertiary }}>{model.t('system-health.chart.low')}</span> {fmt(ext.lo.v)}{' '}
                <span style={{ opacity: TEXT_OPACITY.tertiary }}>{atText(ext.lo.at, clock, model)}</span>
              </div>
            </div>
          )}
        </div>
        {!body && <div className="flex-1 min-h-0" style={{ marginTop: '0.5em', opacity: fade }}>{card.words('system-health-chart-words')}</div>}
        {body && (
        <div ref={areaRef} className="flex-1 min-h-0" style={{ marginTop: '0.6em', opacity: fade }}>
          {points.length < 2 && (
            <div className="h-full flex items-center justify-center" style={{ fontSize: '0.75em', opacity: TEXT_OPACITY.tertiary }}>
              {/* The line fills in only while the computer keeps reporting. */}
              {silence ? silence.word : model.t('system-health.trend.filling')}
            </div>
          )}
          {chart}
        </div>
        )}
        {body && !silence && points.length >= 2 && (
          <div className="shrink-0" style={{ fontSize: '0.66em', lineHeight: 1.5, opacity: TEXT_OPACITY.tertiary, marginTop: '0.2em' }}>
            {windowLabel(history, hours, model, clock)}
          </div>
        )}
        {card.notice}
      </ViewParts>
      {card.overlay}
      {card.measures}
    </div>
  );
}

/** The whole hours after `fromMs` that fall on every `step`th hour of the household's clock (6 PM, midnight, 6 AM). */
function axisHours(fromMs: number, clock: HealthClock, step: number): number[] {
  const out: number[] = [];
  for (let t = hourStartOf(clock.nowMs, clock); t > fromMs; t -= 3_600_000) {
    if (wallHourOf(t, clock) % step === 0) out.unshift(t);
  }
  return out;
}

/**
 * The last day as 24 of the household's clock hours, the current one last,
 * each with its warmest moment, or null when the hub was not watching.
 */
function hourPeaks(history: readonly HealthSample[], clock: HealthClock): Array<{ start: number; peakC: number | null }> {
  const from = hourStartOf(clock.nowMs, clock) - 23 * 3_600_000;
  const slots = Array.from({ length: 24 }, (_, i) => ({ start: from + i * 3_600_000, peakC: null as number | null }));
  for (const s of history) {
    if (s.tempC == null) continue;
    const i = Math.floor((s.t - from) / 3_600_000);
    if (i < 0 || i > 23) continue;
    const slot = slots[i];
    slot.peakC = slot.peakC == null ? s.tempC : Math.max(slot.peakC, s.tempC);
  }
  return slots;
}

/**
 * The last day as 24 hour cells, each coloured by its warmest moment, with
 * one line saying how the day went. On a card too small for the strip beside
 * a quiet computer's notice, `planCard` decides what gives way, as on every
 * view.
 */
export function HoursView({ computer, readings, history, model, clock, fontPx }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  // The number with its word, the hour labels and the line under the strip,
  // each on one line, measured out of sight: what the card's width can hold.
  const [valueRef, valueBox] = useElementBox('border');
  const [axisRef, axisBox] = useElementBox('border');
  const [summaryRef, summaryBox] = useElementBox('border');
  const face = model.face('temperature', readings);
  const silence = silenceOf(computer, model, clock);
  const notice = silenceNotice(silence);
  const fade = silence ? SILENT_FADE : 1;
  const card = useCardFit({
    notice,
    face,
    ...wordsBesideNotice(face, notice),
    fontPx,
    width: root.width,
    height: root.height - HOURS_TOP_EM * fontPx,
    title: HOURS_TOP_EM * fontPx,
    icon: Thermometer,
    fade,
    body: hoursStripFits({ width: root.width, valueWidth: valueBox.width, fontPx }),
  });
  const header = <HealthHeader icon={Thermometer} title={model.t('system-health.hours.title')} aside={model.nameOf(computer)} />;
  if (!face) {
    return (
      <div className="flex flex-col h-full w-full" data-testid="system-health-hours">
        {header}
        <HealthMessage>{model.t('system-health.noTemperatureView')}</HealthMessage>
      </div>
    );
  }
  // Measured before the first layout is known, so a box not yet measured shows everything.
  const wide = { axis: axisBox.width <= root.width, summary: summaryBox.width <= root.width };
  const fit = root.height > 0 ? planHours(root.height, fontPx, card.plan.notice ? card.noticePx : null, wide) : { value: true, axis: true, bottom: true };
  const body = card.plan.body;
  const slots = hourPeaks(history, clock);
  const known = slots.filter((s): s is { start: number; peakC: number } => s.peakC != null);
  const hotHours = known.filter((s) => temperatureBand(s.peakC) === 'hot').length;
  const warmHours = known.filter((s) => temperatureBand(s.peakC) === 'warm').length;
  const anyNormal = known.some((s) => temperatureBand(s.peakC) === 'normal');
  const summary = known.length === 0
    ? model.t('system-health.trend.filling')
    : hotHours > 0
      ? model.t('system-health.hours.hotFor', { count: hotHours })
      : warmHours > 0
        ? model.t('system-health.hours.warmFor', { count: warmHours })
        : anyNormal ? model.t('system-health.hours.allNormal') : model.t('system-health.hours.allCool');
  const summaryTone = hotHours > 0 ? 'hot' : warmHours > 0 ? 'warm' : 'ok';
  const peaks = known.map((s) => ({ t: s.start, v: s.peakC }));
  const ext = peaks.length > 0 ? extremes(peaks) : null;
  const color = toneColor(face.tone);
  // The number and its word, in the row over the strip and, the same, measured out of sight.
  const reading = (shown: boolean) => (
    <>
      <span className="tabular-nums" style={{ fontSize: '2.2em', fontWeight: 300, lineHeight: 1, letterSpacing: '-0.03em' }}>
        <span data-testid={shown ? 'system-health-value' : undefined}>{face.value}</span>
        <span style={{ fontSize: '0.4em', opacity: TEXT_OPACITY.secondary, verticalAlign: '0.95em', marginLeft: '0.08em' }}>{face.unit}</span>
      </span>
      <span style={{ color, fontWeight: 600, fontSize: '0.85em' }} data-testid={shown ? 'system-health-word' : undefined}>{face.word}</span>
    </>
  );
  const axisLabels = (
    <>
      {[0, 6, 12, 18].map((i) => <span key={i}>{hourText(slots[i].start, clock)}</span>)}
      <span>{model.t('system-health.chart.now')}</span>
    </>
  );
  const axisStyle: React.CSSProperties = { fontSize: '0.66em', lineHeight: 1.5, opacity: TEXT_OPACITY.tertiary };
  const summaryStyle: React.CSSProperties = { gap: '0.45em', fontSize: '0.8em', lineHeight: 1.5, opacity: 0.8 };
  const summaryLine = (
    <>
      <Thermometer size="1.1em" aria-hidden="true" style={{ color: toneColor(summaryTone), flexShrink: 0 }} />
      <span>{summary}</span>
    </>
  );

  return (
    <div ref={rootRef} className="relative flex flex-col h-full w-full" data-testid="system-health-hours">
      <ViewParts hidden={card.bare}>
        {header}
        {/* One line high: on a narrow card the High and Low wrap below it and out of sight rather than pushing the strip down. */}
        {body && fit.value && (
          <div className="flex flex-wrap items-end justify-between shrink-0 overflow-hidden" style={{ marginTop: '0.5em', height: '2.2em', columnGap: '1em', opacity: fade }}>
            <div className="flex items-baseline whitespace-nowrap" style={{ gap: '0.6em' }}>{reading(true)}</div>
            {ext && (
              <div className="tabular-nums whitespace-nowrap" style={{ fontSize: '0.72em', lineHeight: 1.5, textAlign: 'right' }}>
                <div>
                  <span style={{ opacity: TEXT_OPACITY.tertiary }}>{model.t('system-health.chart.high')}</span> {model.tempDeg(ext.hi.v)}{' '}
                  <span style={{ opacity: TEXT_OPACITY.tertiary }}>{atText(ext.hi.t, clock, model, true)}</span>
                </div>
                <div>
                  <span style={{ opacity: TEXT_OPACITY.tertiary }}>{model.t('system-health.chart.low')}</span> {model.tempDeg(ext.lo.v)}{' '}
                  <span style={{ opacity: TEXT_OPACITY.tertiary }}>{atText(ext.lo.t, clock, model, true)}</span>
                </div>
              </div>
            )}
          </div>
        )}
        {!body && <div className="flex-1 min-h-0" style={{ marginTop: '0.5em', opacity: fade }}>{card.words('system-health-hours-words')}</div>}
        {body && (
          <div className="flex-1 min-h-0 flex flex-col justify-center" style={{ marginTop: '0.7em', opacity: fade }}>
            {/* The bars grow with a taller card, up to a size that still reads as a strip; on a narrow one the gaps close up. */}
            <div className="flex" style={{ gap: hoursGap(root.width), flex: '1 1 auto', minHeight: '1em', maxHeight: '6.5em' }}>
              {slots.map((s, i) => (
                <div
                  key={s.start}
                  data-testid="system-health-hour"
                  className="flex-1 rounded-md"
                  style={{
                    background: s.peakC == null ? ink(0.06) : colorAt(TEMP_STOPS, temperatureFraction(s.peakC)),
                    opacity: s.peakC == null ? 1 : 0.88,
                    boxShadow: i === 23 ? '0 0 0 2px currentColor' : undefined,
                  }}
                />
              ))}
            </div>
            {fit.axis && <div className="flex justify-between shrink-0" style={{ ...axisStyle, marginTop: '0.45em' }}>{axisLabels}</div>}
          </div>
        )}
        {/* A computer that has gone quiet says when it was last heard where the day's summary goes. */}
        {card.notice}
        {body && !silence && fit.bottom && (
          <div className="flex items-center shrink-0 whitespace-nowrap" style={{ ...summaryStyle, marginTop: '0.6em' }}>{summaryLine}</div>
        )}
      </ViewParts>
      {card.overlay}
      {card.measures}
      <div aria-hidden="true" style={MEASURED_ONLY}>
        <div ref={valueRef} className="absolute w-max flex items-baseline whitespace-nowrap" style={{ left: 0, top: 0, gap: '0.6em' }}>{reading(false)}</div>
        {/* The labels with at least half a label's gap between them. */}
        <div ref={axisRef} className="absolute w-max flex whitespace-nowrap" style={{ ...axisStyle, left: 0, top: 0, gap: '0.5em' }}>{axisLabels}</div>
        <div ref={summaryRef} className="absolute w-max flex items-center whitespace-nowrap" style={{ ...summaryStyle, left: 0, top: 0 }}>{summaryLine}</div>
      </div>
    </div>
  );
}

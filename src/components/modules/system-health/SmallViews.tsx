'use client';

import { Cpu } from 'lucide-react';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import { useElementBox } from '@/hooks/useElementBox';
import type { HealthReadings } from '@/lib/system-health';
import type { SystemHealthExtra, SystemHealthReading } from '@/types/config';
import type { HealthModel } from './health-model';
import { HealthMessage, READING_ICON, ViewParts, toneColor, useCardFit, useFitLine, useTypeWidth } from './parts';
import { SILENT_FADE, orderedReadings, silenceOf, type HealthViewProps } from './view-support';
import { NUMBER_LEAST_PX, NUMBER_LINE_HEIGHT, bigNumberFits, bigNumberPx, compactChipFits } from './fit';

/** A short value and label for one reading beside the main one. */
function miniReading(extra: SystemHealthExtra, r: HealthReadings, model: HealthModel): { value: string; label: string; color?: string } | null {
  if (extra === 'power') {
    if (r.powerWeak == null) return null;
    return {
      value: r.powerWeak ? model.t('system-health.power.weakShort') : model.t('system-health.power.okShort'),
      label: model.t('system-health.readings.power'),
      color: toneColor(r.powerWeak ? 'warm' : 'ok'),
    };
  }
  if (extra === 'uptime') {
    if (r.uptimeSeconds == null) return null;
    const parts = model.uptimeParts(r.uptimeSeconds);
    return { value: `${parts.value} ${parts.unit}`, label: model.t('system-health.readings.uptime') };
  }
  const face = model.face(extra, r);
  if (!face) return null;
  return { value: `${face.value}${face.reading === 'storage' ? ' ' : ''}${face.unit}`, label: face.label, color: face.tone === 'ok' ? undefined : toneColor(face.tone) };
}

/**
 * A chip for a corner: the main reading with its word, then as many of the
 * ticked readings as the card has room for, in order. On a card too narrow
 * for the chip, `planCard` decides what gives way, as on every view: the
 * reading in words takes its place, then its word, then its icon alone.
 */
const LEADS: readonly SystemHealthReading[] = ['temperature', 'busy', 'memory', 'storage'];

export function CompactView({ computer, readings, settings, model, clock, fontPx }: HealthViewProps) {
  const [ref, box] = useElementBox();
  const [chipRef, chip] = useElementBox('border');
  // A chip of several readings leads with the first one the computer has, so
  // one without a temperature sensor still shows how busy and how full it is.
  const order = orderedReadings(settings);
  const lead = order.find((r): r is SystemHealthReading => (LEADS as readonly string[]).includes(r) && model.face(r as SystemHealthReading, readings) !== null);
  const face = lead ? model.face(lead, readings) : null;
  // A computer that has gone quiet keeps its last numbers, faded, and says so where the word goes.
  const silence = silenceOf(computer, model, clock);
  const fade = silence ? SILENT_FADE : 1;
  const word = { word: silence?.word ?? face?.word ?? '', tone: silence ? 'quiet' as const : face?.tone ?? 'ok' };
  const fit = useCardFit({
    notice: null, face, beside: word, alone: word, fontPx, width: box.width, height: box.height,
    icon: lead ? READING_ICON[lead] : Cpu, fade, body: compactChipFits(box.width, chip.width),
  });
  if (!lead || !face) return <HealthMessage>{model.t('system-health.noTemperature')}</HealthMessage>;
  const color = toneColor(word.tone);
  const Icon = READING_ICON[lead];
  // Room is counted in the card's own type size: the main reading takes about
  // nine of its ems, each further one about six and a half.
  const extras = order.filter((x) => x !== lead)
    .map((x) => ({ key: x, mini: miniReading(x, readings, model) }))
    .filter((x): x is { key: SystemHealthExtra; mini: NonNullable<ReturnType<typeof miniReading>> } => x.mini !== null);
  const room = box.width > 0 ? Math.max(0, Math.floor((box.width - fontPx * 9.5) / (fontPx * 6.5))) : extras.length;
  const shown = extras.slice(0, room);
  // The icon in its circle and the number over its word: drawn, and the same measured out of sight.
  const chipLead = (testIds: boolean) => (
    <>
      <div className="flex items-center justify-center rounded-full shrink-0" style={{ width: '2.5em', height: '2.5em', background: withAlpha(color, 0.16) }}>
        <Icon size="1.4em" style={{ color }} aria-hidden="true" />
      </div>
      <div className="shrink-0">
        <div className="tabular-nums" style={{ fontSize: '1.75em', lineHeight: 1, letterSpacing: '-0.02em', opacity: fade }}>
          <span data-testid={testIds ? 'system-health-value' : undefined}>{face.value}</span>
          <span style={{ fontSize: '0.5em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.1em', verticalAlign: '0.7em' }}>{face.unit}</span>
        </div>
        <div className="whitespace-nowrap" style={{ fontSize: '0.72em', fontWeight: 600, marginTop: '0.25em', color }} data-testid={testIds ? 'system-health-word' : undefined}>{word.word}</div>
      </div>
    </>
  );

  return (
    <div ref={ref} className="relative flex items-center h-full w-full min-w-0" style={{ gap: '0.9em' }} data-testid="system-health-compact">
      <ViewParts hidden={fit.bare}>
        {fit.plan.body && chipLead(true)}
        {fit.plan.body && shown.map(({ key, mini }) => (
          <div key={key} className="flex items-center min-w-0" style={{ gap: '0.9em', opacity: fade }}>
            <div className="self-stretch" style={{ width: 1, background: ink(0.12) }} />
            <div className="min-w-0">
              <div className="tabular-nums truncate" style={{ fontSize: '1.05em', lineHeight: 1.1, color: mini.color }}>{mini.value}</div>
              <div className="truncate" style={{ fontSize: '0.68em', opacity: TEXT_OPACITY.dim, marginTop: '0.15em' }}>{mini.label}</div>
            </div>
          </div>
        ))}
      </ViewParts>
      {fit.overlay}
      {fit.measures}
      <div aria-hidden="true" className="absolute" style={{ left: 0, top: 0, visibility: 'hidden' }}>
        <div ref={chipRef} className="flex items-center w-max" style={{ gap: '0.9em' }}>{chipLead(false)}</div>
      </div>
    </div>
  );
}

/** Out of sight across the top of the view, as wide as it is, to be measured. */
const MEASURED: React.CSSProperties = { position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden' };

/**
 * Big type and nothing else: for a plain wall with the card's background
 * turned off. The name gives way first, as every view's title does, then
 * the big number for the reading in words (`planCard`).
 */
export function NumberView({ computer, readings, settings, model, clock, fontPx }: HealthViewProps) {
  const [ref, box] = useElementBox();
  // The name above and the word below keep their size; the number takes the rest.
  const [nameRef, nameBox] = useElementBox('border');
  const [wordRef, wordBox] = useElementBox('border');
  const [numberRef, widthPerPx] = useTypeWidth<HTMLSpanElement>();
  const [widestRef, widestPerPx] = useTypeWidth<HTMLDivElement>();
  const face = model.face(settings.reading, readings);
  const silence = silenceOf(computer, model, clock);
  const word = { word: silence?.word ?? face?.word ?? '', tone: silence ? 'quiet' as const : face?.tone ?? 'ok' };
  // A long word ("Antwortet nicht") gets smaller type on a narrow card, and
  // past its least size takes the lines it needs, broken only between words.
  const wordFit = useFitLine({ text: word.word, room: box.width, fontPx, em: 1.1, leastEm: 0.8, style: { fontWeight: 500 } });
  const wordWhole = widestPerPx == null || widestPerPx * wordFit.px <= box.width - 1;
  const fit = useCardFit({
    notice: null, face, beside: word, alone: word, fontPx,
    width: box.width, height: box.height - nameBox.height, title: nameBox.height,
    icon: READING_ICON[settings.reading], fade: silence ? SILENT_FADE : 1,
    body: bigNumberFits({ width: box.width, widthPerPx, wordPx: wordWhole ? wordBox.height : Infinity }),
  });
  if (!face) return <HealthMessage>{model.t('system-health.noTemperature')}</HealthMessage>;
  const numberPx = box.height > 0 && widthPerPx ? Math.max(NUMBER_LEAST_PX, bigNumberPx(fit.bodyPx - wordBox.height, box.width, widthPerPx)) : 64;
  const wordStyle: React.CSSProperties = {
    fontWeight: 500, fontSize: wordFit.px, lineHeight: 1.25, paddingTop: '0.3em', color: toneColor(word.tone),
    ...(wordFit.wraps ? {} : { whiteSpace: 'nowrap' }),
  };
  const number = (testIds: boolean) => (
    <>
      <span data-testid={testIds ? 'system-health-value' : undefined}>{face.value}</span>
      <span style={{ fontSize: '0.3em', fontWeight: 300, opacity: TEXT_OPACITY.secondary, verticalAlign: '1.75em', marginLeft: '0.12em', letterSpacing: 0 }}>{face.unit}</span>
    </>
  );
  const numberStyle: React.CSSProperties = { fontWeight: 200, lineHeight: NUMBER_LINE_HEIGHT, letterSpacing: '-0.04em' };
  return (
    <div ref={ref} className="relative flex flex-col justify-center h-full w-full overflow-hidden" data-testid="system-health-number">
      <ViewParts hidden={fit.bare}>
        <div ref={nameRef} className="truncate shrink-0" style={{ fontSize: '0.8em', lineHeight: 1.3, opacity: TEXT_OPACITY.dim }}>
          {settings.reading === 'temperature' ? model.nameOf(computer) : `${model.nameOf(computer)} · ${face.label}`}
        </div>
        {fit.plan.body ? (
          <>
            <div className="whitespace-nowrap" style={{ ...numberStyle, fontSize: numberPx, opacity: silence ? SILENT_FADE : 1 }}>
              <span className="inline-block">{number(true)}</span>
            </div>
            <div className="max-w-full" style={wordStyle} data-testid="system-health-word">{word.word}</div>
          </>
        ) : <div className="flex-1 min-h-0">{fit.words('system-health-number-words')}</div>}
      </ViewParts>
      {fit.overlay}
      {fit.measures}
      {/* The word as it wraps at the card's width, its longest word, and the number's width for its size. */}
      <div aria-hidden="true" style={MEASURED}>
        <div ref={wordRef} style={wordStyle}>{word.word}</div>
        <div ref={widestRef} className="absolute w-max" style={{ left: 0, top: 0, fontWeight: 500, fontSize: wordFit.px }}>
          {word.word.split(/\s+/).map((w, i) => <div key={i} className="whitespace-nowrap">{w}</div>)}
        </div>
        <div className="absolute whitespace-nowrap" style={{ ...numberStyle, left: 0, top: 0, fontSize: 64 }}>
          <span ref={numberRef} className="inline-block">{number(false)}</span>
        </div>
        {wordFit.measure}
      </div>
    </div>
  );
}

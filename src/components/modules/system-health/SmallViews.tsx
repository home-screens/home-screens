'use client';

import { TEXT_OPACITY, ink } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import { useElementBox } from '@/hooks/useElementBox';
import type { HealthReadings } from '@/lib/system-health';
import type { SystemHealthExtra, SystemHealthReading } from '@/types/config';
import type { HealthModel } from './health-model';
import { HealthMessage, READING_ICON, toneColor, useTypeWidth } from './parts';
import { orderedReadings, type HealthViewProps } from './view-support';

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
 * ticked readings as the card has room for, in order.
 */
const LEADS: readonly SystemHealthReading[] = ['temperature', 'busy', 'memory', 'storage'];

export function CompactView({ readings, settings, model, fontPx }: HealthViewProps) {
  const [ref, box] = useElementBox();
  // A chip of several readings leads with the first one the computer has, so
  // one without a temperature sensor still shows how busy and how full it is.
  const order = orderedReadings(settings);
  const lead = order.find((r): r is SystemHealthReading => (LEADS as readonly string[]).includes(r) && model.face(r as SystemHealthReading, readings) !== null);
  const face = lead ? model.face(lead, readings) : null;
  if (!lead || !face) return <HealthMessage>{model.t('system-health.noTemperature')}</HealthMessage>;
  const color = toneColor(face.tone);
  const Icon = READING_ICON[lead];
  // Room is counted in the card's own type size: the main reading takes about
  // nine of its ems, each further one about six and a half.
  const extras = order.filter((x) => x !== lead)
    .map((x) => ({ key: x, mini: miniReading(x, readings, model) }))
    .filter((x): x is { key: SystemHealthExtra; mini: NonNullable<ReturnType<typeof miniReading>> } => x.mini !== null);
  const room = box.width > 0 ? Math.max(0, Math.floor((box.width - fontPx * 9.5) / (fontPx * 6.5))) : extras.length;
  const shown = extras.slice(0, room);

  return (
    <div ref={ref} className="flex items-center h-full w-full min-w-0" style={{ gap: '0.9em' }} data-testid="system-health-compact">
      <div
        className="flex items-center justify-center rounded-full shrink-0"
        style={{ width: '2.5em', height: '2.5em', background: withAlpha(color, 0.16) }}
      >
        <Icon size="1.4em" style={{ color }} aria-hidden="true" />
      </div>
      <div className="shrink-0">
        <div className="tabular-nums" style={{ fontSize: '1.75em', lineHeight: 1, letterSpacing: '-0.02em' }}>
          <span data-testid="system-health-value">{face.value}</span>
          <span style={{ fontSize: '0.5em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.1em', verticalAlign: '0.7em' }}>{face.unit}</span>
        </div>
        <div style={{ fontSize: '0.72em', fontWeight: 600, marginTop: '0.25em', color }} data-testid="system-health-word">{face.word}</div>
      </div>
      {shown.map(({ key, mini }) => (
        <div key={key} className="flex items-center min-w-0" style={{ gap: '0.9em' }}>
          <div className="self-stretch" style={{ width: 1, background: ink(0.12) }} />
          <div className="min-w-0">
            <div className="tabular-nums truncate" style={{ fontSize: '1.05em', lineHeight: 1.1, color: mini.color }}>{mini.value}</div>
            <div className="truncate" style={{ fontSize: '0.68em', opacity: TEXT_OPACITY.dim, marginTop: '0.15em' }}>{mini.label}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

const NUMBER_LINE_HEIGHT = 0.95;

/** Big type and nothing else: for a plain wall with the card's background turned off. */
export function NumberView({ computer, readings, settings, model }: HealthViewProps) {
  const [ref, box] = useElementBox();
  // The name above and the word below keep their size; the number takes the rest.
  const [nameRef, nameBox] = useElementBox('border');
  const [wordRef, wordBox] = useElementBox('border');
  const [numberRef, widthPerPx] = useTypeWidth<HTMLSpanElement>();
  const face = model.face(settings.reading, readings);
  if (!face) return <HealthMessage>{model.t('system-health.noTemperature')}</HealthMessage>;
  const numberPx = box.height > 0 && widthPerPx
    ? Math.max(24, Math.min((box.height - nameBox.height - wordBox.height) / NUMBER_LINE_HEIGHT - 2, (box.width * 0.97) / widthPerPx))
    : 64;
  return (
    <div ref={ref} className="flex flex-col justify-center h-full w-full overflow-hidden" data-testid="system-health-number">
      <div ref={nameRef} className="truncate" style={{ fontSize: '0.8em', opacity: TEXT_OPACITY.dim }}>
        {settings.reading === 'temperature' ? model.nameOf(computer) : `${model.nameOf(computer)} · ${face.label}`}
      </div>
      <div className="whitespace-nowrap" style={{ fontSize: numberPx, fontWeight: 200, lineHeight: NUMBER_LINE_HEIGHT, letterSpacing: '-0.04em' }}>
        <span ref={numberRef} className="inline-block">
          <span data-testid="system-health-value">{face.value}</span>
          <span style={{ fontSize: '0.3em', fontWeight: 300, opacity: TEXT_OPACITY.secondary, verticalAlign: '1.75em', marginLeft: '0.12em', letterSpacing: 0 }}>{face.unit}</span>
        </span>
      </div>
      <div ref={wordRef} className="truncate" style={{ fontSize: '1.1em', fontWeight: 500, paddingTop: '0.3em', color: toneColor(face.tone) }} data-testid="system-health-word">{face.word}</div>
    </div>
  );
}

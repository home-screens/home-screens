'use client';

import { useRef } from 'react';
import { Cpu } from 'lucide-react';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import { formatDateInTZ } from '@/lib/timezone';
import type { SystemHealthExtra } from '@/types/config';
import { Sparkline, colorAt } from './health-draw';
import { HealthHeader, HealthNotice, READING_ICON, seriesOf, toneColor, windowLabel } from './parts';
import { noticeFor, orderedReadings, trendable, type HealthViewProps } from './view-support';
import { useFitCount } from '../shared/useFitCount';

interface Row {
  key: SystemHealthExtra;
  label: string;
  word: string;
  wordColor?: string;
  value: string;
  unit: string;
  /** A trend line for this reading, a bar for storage, or nothing. */
  viz: 'trend' | 'bar' | 'none';
  color: string;
  fraction: number;
}

/** Every ticked reading as a row: its word, a small trend line, and the number on the right. */
export function ListView({ computer, readings, history, settings, model, clock, fontPx }: HealthViewProps) {
  const rows: Row[] = [];
  for (const key of orderedReadings(settings)) {
    if (key === 'power') {
      if (readings.powerWeak == null) continue;
      rows.push({
        key,
        label: model.t('system-health.readings.power'),
        word: readings.powerWeak ? model.t('system-health.concerns.powerWeak') : model.t('system-health.power.steady'),
        wordColor: toneColor(readings.powerWeak ? 'warm' : 'ok'),
        value: readings.powerWeak ? model.t('system-health.power.weakShort') : model.t('system-health.power.okShort'),
        unit: '',
        viz: 'none',
        color: toneColor('ok'),
        fraction: 0,
      });
      continue;
    }
    if (key === 'uptime') {
      if (readings.uptimeSeconds == null) continue;
      const parts = model.uptimeParts(readings.uptimeSeconds);
      rows.push({
        key,
        label: model.t('system-health.readings.uptime'),
        word: model.t('system-health.since', {
          date: formatDateInTZ(new Date(clock.nowMs - readings.uptimeSeconds * 1000), clock.timezone, { month: 'short', day: 'numeric' }, clock.locale),
        }),
        value: parts.value,
        unit: ` ${parts.unit}`,
        viz: 'none',
        color: toneColor('ok'),
        fraction: 0,
      });
      continue;
    }
    const face = model.face(key, readings);
    if (!face) continue;
    rows.push({
      key,
      label: face.label,
      word: face.reading === 'storage' && face.tone === 'ok' ? face.short : face.word,
      wordColor: face.reading === 'storage' && face.tone === 'ok' ? undefined : toneColor(face.tone),
      value: face.reading === 'storage' ? model.whole(face.fraction * 100) : face.value,
      unit: face.reading === 'storage' ? model.t('system-health.percentUsed') : face.unit,
      viz: face.reading === 'storage' ? 'bar' : settings.trendHours > 0 && trendable(key) ? 'trend' : 'none',
      color: key === 'memory' ? '#38bdf8' : toneColor(face.tone),
      fraction: face.fraction,
    });
  }
  const notice = noticeFor(computer, settings.extras, model);
  const aside = settings.trendHours > 0 ? windowLabel(history, settings.trendHours, model, clock) : (readings.model ?? undefined);
  // A card too short for every row keeps the first ones whole and drops the
  // rest, in the order the card lists them, rather than cutting one in half.
  const rowsRef = useRef<HTMLDivElement>(null);
  const visible = useFitCount(rowsRef, `${rows.map((r) => r.key).join(',')}|${notice ? 1 : 0}|${fontPx}`, 0);
  const shown = visible == null ? rows : rows.slice(0, Math.max(1, visible));

  return (
    <div className="flex flex-col h-full w-full" data-testid="system-health-list" style={{ opacity: computer.freshness === 'stale' ? 0.6 : 1 }}>
      <HealthHeader icon={Cpu} title={model.nameOf(computer)} aside={aside} />
      <div ref={rowsRef} className="flex-1 min-h-0 flex flex-col justify-around overflow-hidden" style={{ marginTop: '0.4em' }}>
        {shown.map((row, i) => {
          const Icon = READING_ICON[row.key];
          return (
            <div
              key={row.key}
              data-testid={`system-health-row-${row.key}`}
              data-fit
              className="flex items-center"
              style={{ gap: '0.65em', padding: '0.45em 0', borderTop: i === 0 ? undefined : `1px solid ${ink(0.07)}` }}
            >
              <Icon size="1.25em" aria-hidden="true" style={{ opacity: TEXT_OPACITY.dim, flexShrink: 0 }} />
              <div className="flex-1 min-w-0">
                <div className="truncate" style={{ fontSize: '0.85em', fontWeight: 500 }}>{row.label}</div>
                <div className="truncate" style={{ fontSize: '0.68em', fontWeight: 500, marginTop: '0.1em', color: row.wordColor, opacity: row.wordColor ? 1 : TEXT_OPACITY.dim }}>{row.word}</div>
              </div>
              <RowViz row={row} history={history} model={model} />
              <div className="tabular-nums shrink-0 text-right" style={{ minWidth: '3.6em', fontSize: '1.05em' }}>
                {row.value}
                <span style={{ fontSize: '0.62em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.05em' }}>{row.unit}</span>
              </div>
            </div>
          );
        })}
      </div>
      {notice && <HealthNotice text={notice.text} tone={notice.tone} />}
    </div>
  );
}

function RowViz({ row, history, model }: { row: Row; history: HealthViewProps['history']; model: HealthViewProps['model'] }) {
  const [ref, box] = useElementBox();
  const width = '6em';
  if (row.viz === 'bar') {
    return (
      <div className="shrink-0 rounded-full overflow-hidden" style={{ width, height: 6, background: ink(0.08) }}>
        <div className="h-full rounded-full" style={{ width: `${Math.round(row.fraction * 100)}%`, background: colorAt([[0, '#38bdf8'], [1, row.color]], row.fraction) }} />
      </div>
    );
  }
  if (row.viz === 'trend' && trendable(row.key)) {
    const values = seriesOf(history, row.key, model);
    return (
      <div ref={ref} className="shrink-0" style={{ width, height: '2em' }}>
        <Sparkline
          values={values}
          width={box.width}
          height={box.height}
          color={row.color}
          {...(row.key === 'temperature' ? {} : { min: 0, max: Math.max(40, ...values) })}
        />
      </div>
    );
  }
  return <div className="shrink-0" style={{ width }} />;
}

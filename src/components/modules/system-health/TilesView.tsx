'use client';

import { Clock, Cpu, Zap } from 'lucide-react';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import type { SystemHealthReading } from '@/types/config';
import { ArcGauge } from './health-draw';
import { HealthHeader, HealthNotice, toneColor } from './parts';
import type { ReadingFace } from './health-model';
import { noticeFor, orderedReadings, type HealthViewProps } from './view-support';

const RINGED: readonly SystemHealthReading[] = ['temperature', 'busy', 'memory', 'storage'];

/**
 * The line under a ring: temperature and how busy say their word in its
 * colour; memory and storage say how much while there is plenty, and their
 * word once they fill up.
 */
function TileLine({ face }: { face: ReadingFace }) {
  const amount = (face.reading === 'memory' || face.reading === 'storage') && face.tone === 'ok';
  return (
    <div
      className="truncate max-w-full"
      style={{ fontSize: '0.68em', fontWeight: amount ? 400 : 500, marginTop: '0.15em', color: amount ? undefined : toneColor(face.tone), opacity: amount ? TEXT_OPACITY.secondary : 1 }}
    >
      {amount ? face.short : face.word}
    </div>
  );
}

/** A small ring for each reading side by side, with power and time on as a line underneath. */
export function TilesView({ computer, readings, settings, model }: HealthViewProps) {
  const [gridRef, grid] = useElementBox();
  const order = orderedReadings(settings);
  const faces = order
    .filter((r): r is SystemHealthReading => (RINGED as readonly string[]).includes(r))
    .map((r) => model.face(r, readings))
    .filter((f): f is NonNullable<typeof f> => f !== null);
  const showPower = order.includes('power') && readings.powerWeak != null;
  const showUptime = order.includes('uptime') && readings.uptimeSeconds != null;
  const notice = noticeFor(computer, settings.extras, model);
  const gap = 10;
  // One row of tiles, or two rows of two when a row would make them too thin
  // to read (a card about as wide as it is tall).
  const n = faces.length;
  const cols = n > 2 && (grid.width - gap * (n - 1)) / n < 110 ? 2 : Math.max(1, n);
  const rows = Math.max(1, Math.ceil(n / cols));
  const tileW = (grid.width - gap * (cols - 1)) / cols;
  const tileH = (grid.height - gap * (rows - 1)) / rows;
  // The ring takes the tile's width less its padding, and leaves room under it
  // for two lines. A tile too short for that (a notice took the room) puts its
  // name across the top and the ring beside its word, and one too short even
  // for a small ring says its number in words instead.
  const stacked = Math.min(tileW - 16, tileH - 66);
  const besideRing = Math.min(tileH - 34, tileW * 0.4, 64);
  const layout: 'stacked' | 'sideways' | 'text' = stacked >= 56 ? 'stacked' : tileW >= 120 && besideRing >= 40 ? 'sideways' : 'text';
  const sideways = layout !== 'stacked';
  const ring = layout === 'sideways' ? besideRing : Math.max(36, Math.min(stacked, 150));

  return (
    <div className="flex flex-col h-full w-full" data-testid="system-health-tiles" style={{ opacity: computer.freshness === 'stale' ? 0.6 : 1 }}>
      <HealthHeader icon={Cpu} title={model.nameOf(computer)} aside={readings.model ?? undefined} />
      <div
        ref={gridRef}
        className="flex-1 min-h-0 grid"
        style={{ gap, marginTop: '0.85em', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
      >
        {grid.width > 0 && faces.map((face) => {
          const gauge = (
            <div className="relative shrink-0" style={{ width: ring, height: ring }}>
              <ArcGauge size={ring} fraction={face.fraction} stops={face.stops} sweep={300} stroke={Math.max(5, ring * 0.09)} />
              <div className="absolute flex items-center justify-center tabular-nums" style={{ top: 0, left: 0, right: 0, bottom: 0, fontSize: Math.max(12, ring * 0.24), fontWeight: 500, letterSpacing: '-0.01em' }}>
                <span style={{ lineHeight: 1 }}>
                  {/* Storage shows how full it is here, and how much is free underneath. */}
                  {face.reading === 'storage' ? model.whole(face.fraction * 100) : face.value}
                  <span style={{ fontSize: '0.5em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.06em', verticalAlign: '0.75em' }}>
                    {face.reading === 'storage' ? '%' : face.unit}
                  </span>
                </span>
              </div>
            </div>
          );
          const name = (
            <div className="truncate max-w-full" style={{ fontSize: '0.75em', fontWeight: 500, opacity: TEXT_OPACITY.heading, marginTop: sideways ? 0 : '0.55em' }}>{face.label}</div>
          );
          return (
            <div
              key={face.reading}
              data-testid={`system-health-tile-${face.reading}`}
              className={`min-w-0 min-h-0 flex flex-col rounded-xl ${sideways ? 'justify-center' : 'items-center justify-center'}`}
              style={{ background: ink(0.07), borderTop: `1px solid ${ink(0.06)}`, padding: sideways ? '0.45em 0.6em' : '0.6em 0.3em' }}
            >
              {layout === 'text' ? (
                <>
                  {name}
                  <div className="flex items-baseline min-w-0 tabular-nums" style={{ gap: '0.45em', marginTop: '0.15em' }}>
                    <span className="shrink-0" style={{ fontSize: '1.05em', fontWeight: 500 }}>
                      {face.reading === 'storage' ? model.whole(face.fraction * 100) : face.value}
                      <span style={{ fontSize: '0.6em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.05em' }}>{face.reading === 'storage' ? '%' : face.unit}</span>
                    </span>
                    <div className="min-w-0"><TileLine face={face} /></div>
                  </div>
                </>
              ) : layout === 'sideways' ? (
                <>
                  {name}
                  <div className="flex items-center min-w-0" style={{ gap: '0.5em', marginTop: '0.3em' }}>
                    {gauge}
                    <div className="min-w-0"><TileLine face={face} /></div>
                  </div>
                </>
              ) : (
                <>
                  {gauge}
                  {name}
                  <TileLine face={face} />
                </>
              )}
            </div>
          );
        })}
      </div>
      {(showPower || showUptime) && (
        <div className="flex items-center shrink-0" style={{ gap: '1.2em', fontSize: '0.72em', marginTop: '0.8em', opacity: TEXT_OPACITY.secondary }}>
          {showPower && (
            <span className="flex items-center" style={{ gap: '0.35em' }}>
              <Zap size="1.1em" aria-hidden="true" style={{ color: toneColor(readings.powerWeak ? 'warm' : 'ok') }} />
              {readings.powerWeak ? model.t('system-health.concerns.powerWeak') : model.t('system-health.power.ok')}
            </span>
          )}
          {showUptime && (
            <span className="flex items-center" style={{ gap: '0.35em' }}>
              <Clock size="1.1em" aria-hidden="true" />
              {model.onFor(readings.uptimeSeconds as number)}
            </span>
          )}
        </div>
      )}
      {notice && <HealthNotice text={notice.text} tone={notice.tone} />}
    </div>
  );
}

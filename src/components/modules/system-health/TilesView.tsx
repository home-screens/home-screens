'use client';

import { Clock, Cpu, Zap } from 'lucide-react';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import type { SystemHealthReading } from '@/types/config';
import { ArcGauge } from './health-draw';
import { HealthHeader, READING_ICON, ViewParts, toneColor, useCardFit, useFitLine, useTypeWidth, wordsBesideNotice } from './parts';
import type { ReadingFace } from './health-model';
import { SILENT_FADE, noticeFor, orderedReadings, type HealthViewProps } from './view-support';
import { POWER_LINE_EM, TILES_HEADER_EM, TILE_GAP, planTiles } from './fit';

const RINGED: readonly SystemHealthReading[] = ['temperature', 'busy', 'memory', 'storage'];

/** The line under a ring at its own size, and the least it shrinks to, in the card's ems; its line height on one line and on two. */
const TILE_LINE_EM = { own: 0.68, least: 0.56 };
const TILE_LINE_HEIGHT = 1.5;
const TILE_TWO_LINE_HEIGHT = 1.2;
/** A tile's number in words: its size in the card's ems, and its line height. */
const TILE_NUMBER = { em: 1.05, lineHeight: 1.3 };

/**
 * The line under a ring: temperature and how busy say their word in its
 * colour; memory and storage say how much while there is plenty, and their
 * word once they fill up. It takes the whole width it is given and gets
 * smaller in a narrow tile. Past its least size it takes a second line,
 * broken only between words ("Quente / demais"): `beside` a number the two
 * lines sit in the number's own height, and under a ring only where the tile
 * has `spareHeight` for the second. Else it is left out whole ("1.8 of 4 GB"
 * or nothing, never "1.8 of 4 ..."). Measured out of sight, so leaving it out
 * never gives it the room back.
 */
function TileLine({ face, fontPx, spareHeight, center = false, beside = false }: { face: ReadingFace; fontPx: number; spareHeight: number; center?: boolean; beside?: boolean }) {
  const [boxRef, box] = useElementBox();
  const [wrappedRef, wrapped] = useElementBox('border');
  const [widestRef, widestPerPx] = useTypeWidth<HTMLDivElement>();
  const amount = (face.reading === 'memory' || face.reading === 'storage') && face.tone === 'ok';
  const text = amount ? face.short : face.word;
  const weight = amount ? 400 : 500;
  const fit = useFitLine({ text, room: box.width, fontPx, em: TILE_LINE_EM.own, leastEm: TILE_LINE_EM.least, style: { fontWeight: weight } });
  const least = TILE_LINE_EM.least * fontPx;
  const twoLinePx = least * TILE_TWO_LINE_HEIGHT;
  // Beside a number the two lines sit in the number's height; under a ring they need the room one more line takes.
  const roomForTwo = beside
    ? 2 * twoLinePx <= TILE_NUMBER.em * TILE_NUMBER.lineHeight * fontPx
    : spareHeight >= 2 * twoLinePx - least * TILE_LINE_HEIGHT;
  // At the least size on two lines: each word whole, no third line, and room in the tile for the second.
  const twoLines = fit.wraps && widestPerPx != null && widestPerPx * least <= box.width - 1
    && Math.round(wrapped.height / twoLinePx) === 2 && roomForTwo;
  const style: React.CSSProperties = {
    fontSize: fit.px, fontWeight: weight,
    lineHeight: twoLines ? TILE_TWO_LINE_HEIGHT : TILE_LINE_HEIGHT, marginTop: twoLines && beside ? 0 : '0.15em',
    color: amount ? undefined : toneColor(face.tone), opacity: amount ? TEXT_OPACITY.secondary : 1,
  };
  return (
    <div
      ref={boxRef}
      className={beside ? 'relative flex-1 min-w-0' : 'relative w-full'}
      // Two lines beside a number stand in its middle, where one line keeps to its baseline.
      style={{ textAlign: center ? 'center' : undefined, alignSelf: twoLines && beside ? 'center' : undefined }}
    >
      {(!fit.wraps || twoLines) && (
        <div className={twoLines ? undefined : 'whitespace-nowrap'} data-testid={`system-health-tile-line-${face.reading}`} style={style}>
          {text}
        </div>
      )}
      {fit.measure}
      {/* At the least size, as it would wrap in the tile's width, and one word to a line. */}
      <div aria-hidden="true" className="absolute" style={{ left: 0, right: 0, top: 0, visibility: 'hidden' }}>
        <div ref={wrappedRef} style={{ fontSize: least, fontWeight: weight, lineHeight: TILE_TWO_LINE_HEIGHT }}>{text}</div>
        <div ref={widestRef} className="absolute w-max" style={{ left: 0, top: 0, fontSize: least, fontWeight: weight }}>
          {text.split(/\s+/).map((word, i) => <div key={i} className="whitespace-nowrap">{word}</div>)}
        </div>
      </div>
    </div>
  );
}

/**
 * The widest the number and its unit may be, as a share of a tile's ring:
 * what fits inside its stroke and knob, wherever the knob sits, with air
 * either side.
 */
const TILE_VALUE_ROOM = 0.52;

/**
 * A tile's ring, with its number inside when it has one. The unit sits
 * beside the number on its line, never raised to the ring's shoulder where a
 * warm reading puts the knob, and the two are sized together from their
 * measured width so a three-digit Fahrenheit reading stays clear of the arc.
 */
function TileRing({ face, ring, value, unit }: { face: ReadingFace; ring: number; value?: string; unit?: string }) {
  const [valueRef, widthPerPx] = useTypeWidth<HTMLSpanElement>();
  const px = Math.min(Math.max(12, ring * 0.24), widthPerPx ? (ring * TILE_VALUE_ROOM) / widthPerPx : Infinity);
  return (
    <div className="relative shrink-0" style={{ width: ring, height: ring }}>
      <ArcGauge size={ring} fraction={face.fraction} stops={face.stops} sweep={300} stroke={Math.max(5, ring * 0.09)} />
      {value != null && (
        <div className="absolute flex items-center justify-center tabular-nums" style={{ top: 0, left: 0, right: 0, bottom: 0, fontSize: px, fontWeight: 500, letterSpacing: '-0.01em' }}>
          <span ref={valueRef} className="inline-block whitespace-nowrap" style={{ lineHeight: 1 }}>
            {value}
            <span style={{ fontSize: '0.55em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.08em', verticalAlign: '0.3em' }}>{unit}</span>
          </span>
        </div>
      )}
    </div>
  );
}

/** A tile's number in words, for a tile whose ring is too small to hold it. */
function TileNumber({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="shrink-0 tabular-nums whitespace-nowrap" style={{ fontSize: `${TILE_NUMBER.em}em`, lineHeight: TILE_NUMBER.lineHeight, fontWeight: 500 }}>
      {value}
      <span style={{ fontSize: '0.6em', opacity: TEXT_OPACITY.secondary, marginLeft: '0.05em' }}>{unit}</span>
    </span>
  );
}

/**
 * A small ring for each reading side by side, with power and time on as a
 * line underneath. On a card too small for one tile beside its notice,
 * `planCard` decides what gives way, as on every view: the first reading in
 * words takes the tiles' place.
 */
export function TilesView({ computer, readings, settings, model, clock, fontPx }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  const order = orderedReadings(settings);
  const faces = order
    .filter((r): r is SystemHealthReading => (RINGED as readonly string[]).includes(r))
    .map((r) => model.face(r, readings))
    .filter((f): f is NonNullable<typeof f> => f !== null);
  const showPower = order.includes('power') && readings.powerWeak != null;
  const showUptime = order.includes('uptime') && readings.uptimeSeconds != null;
  const notice = noticeFor(computer, settings.extras, model, clock);
  const fade = computer.freshness === 'stale' ? SILENT_FADE : 1;
  const powerLine = showPower || showUptime;
  // The tiles in `px` of height under the header, with the power line in its place if there is one.
  const tilesIn = (px: number) => planTiles({ n: faces.length, width: root.width, height: px - (powerLine ? POWER_LINE_EM * fontPx : 0), powerLine, fontPx });
  const fit = useCardFit({
    notice,
    face: faces[0] ?? null,
    ...wordsBesideNotice(faces[0] ?? null, notice),
    fontPx,
    width: root.width,
    height: root.height - TILES_HEADER_EM * fontPx,
    title: TILES_HEADER_EM * fontPx,
    icon: faces[0] ? READING_ICON[faces[0].reading] : Cpu,
    fade,
    body: (px) => tilesIn(px) !== null,
  });
  // Worked out from the card's own height less the header and the notice,
  // which are measured whatever the plan, so dropping a part never changes what is measured.
  const plan = root.width > 0 && fit.plan.body ? tilesIn(fit.bodyPx) : null;
  const layout = plan?.layout ?? 'stacked';
  const sideways = layout !== 'stacked';
  const ring = plan?.ring ?? 0;
  const powerShown = powerLine && (plan ? plan.power : root.width === 0);
  const spare = plan?.spare ?? 0;
  const words = fit.words('system-health-tiles-words');

  return (
    <div ref={rootRef} className="relative flex flex-col h-full w-full" data-testid="system-health-tiles">
      <ViewParts hidden={fit.bare}>
        <HealthHeader icon={Cpu} title={model.nameOf(computer)} aside={readings.model ?? undefined} />
        <div
          className="flex-1 min-h-0 grid"
          style={{
            gap: TILE_GAP,
            marginTop: '0.85em',
            opacity: fade,
            gridTemplateColumns: `repeat(${plan?.cols ?? 1}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${plan?.rows ?? 1}, minmax(0, 1fr))`,
          }}
        >
          {words}
          {plan && faces.slice(0, plan.count).map((face) => {
            // Storage shows how full it is here, and how much is free underneath.
            const value = face.reading === 'storage' ? model.whole(face.fraction * 100) : face.value;
            const unit = face.reading === 'storage' ? '%' : face.unit;
            const name = (
              <div className="truncate max-w-full" style={{ fontSize: '0.75em', lineHeight: 1.4, fontWeight: 500, opacity: TEXT_OPACITY.heading, marginTop: sideways ? 0 : '0.55em' }}>{face.label}</div>
            );
            return (
              <div
                key={face.reading}
                data-testid={`system-health-tile-${face.reading}`}
                className={`min-w-0 min-h-0 flex flex-col rounded-xl ${sideways ? 'justify-center' : 'items-center justify-center'}`}
                style={{ background: ink(0.07), borderTop: `1px solid ${ink(0.06)}`, padding: layout === 'text' ? '0.35em 0.6em' : sideways ? '0.45em 0.6em' : '0.6em 0.3em' }}
              >
                {layout === 'text' ? (
                  <>
                    {name}
                    <div className="flex items-baseline min-w-0" style={{ gap: '0.45em', marginTop: '0.15em' }}>
                      <TileNumber value={value} unit={unit} />
                      <TileLine face={face} fontPx={fontPx} spareHeight={spare} beside />
                    </div>
                  </>
                ) : layout === 'sideways' ? (
                  <>
                    {name}
                    {/* A ring this small has no room for the number inside: it goes beside, over the word. */}
                    <div className="flex items-center min-w-0" style={{ gap: '0.6em', marginTop: '0.3em' }}>
                      <TileRing face={face} ring={ring} />
                      <div className="flex-1 min-w-0">
                        <TileNumber value={value} unit={unit} />
                        <TileLine face={face} fontPx={fontPx} spareHeight={spare} />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <TileRing face={face} ring={ring} value={value} unit={unit} />
                    {name}
                    <TileLine face={face} fontPx={fontPx} spareHeight={spare} center />
                  </>
                )}
              </div>
            );
          })}
        </div>
        {powerShown && (
          <div className="flex items-center shrink-0 whitespace-nowrap overflow-hidden" style={{ gap: '1.2em', fontSize: '0.72em', lineHeight: 1.5, marginTop: '0.8em', opacity: TEXT_OPACITY.secondary * fade }}>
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
        {fit.notice}
      </ViewParts>
      {fit.overlay}
      {fit.measures}
    </div>
  );
}

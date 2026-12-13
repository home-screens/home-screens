'use client';

import { useRef } from 'react';
import { AlertTriangle, Check, Cpu, HardDrive, MemoryStick, Thermometer, WifiOff, Zap, type LucideIcon } from 'lucide-react';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import {
  healthConcerns,
  needsAttention,
  temperatureBand,
  temperatureFraction,
  temperatureTone,
  type HealthComputer,
  type HealthConcern,
  type HealthTone,
} from '@/lib/system-health';
import { MoreLine } from '../shared/MoreLine';
import { clampLines } from '../shared/clampLines';
import { useFitCount } from '../shared/useFitCount';
import { TEMP_STOPS, colorAt } from './health-draw';
import type { HealthModel } from './health-model';
import { HealthHeader, timeText, toneColor, type HealthClock } from './parts';

const ONLY_WORTH_KNOWING: ReadonlySet<HealthConcern> = new Set(['warm', 'veryBusy']);

/** The first thing about a display worth saying, if any. */
function firstConcern(c: HealthComputer): HealthConcern | undefined {
  return healthConcerns(c)[0];
}

function concernTone(concern: HealthConcern | undefined): HealthTone {
  if (!concern) return 'ok';
  if (concern === 'notAnswering') return 'quiet';
  if (concern === 'hot' || concern === 'slowedForHeat' || concern.endsWith('AlmostFull')) return 'hot';
  return 'warm';
}

/** The picture beside the headline: a tick, or what the most serious concern is about. */
function concernIcon(concern: HealthConcern | undefined): LucideIcon {
  switch (concern) {
    case undefined: case 'warm': case 'veryBusy': return Check;
    case 'notAnswering': return WifiOff;
    case 'powerWeak': return Zap;
    case 'storageAlmostFull': case 'storageGettingFull': return HardDrive;
    case 'memoryAlmostFull': case 'memoryGettingFull': return MemoryStick;
    case 'slowedForHeat': return Thermometer;
    default: return AlertTriangle;
  }
}

/** The line above the rows: everyone fine, one display that needs a look, or how many do. */
function headline(computers: readonly HealthComputer[], model: HealthModel) {
  const sharing = computers.filter((c) => c.freshness !== 'none');
  const quiet = computers.length - sharing.length;
  const needing = sharing.filter((c) => needsAttention(c));
  const fine = sharing.length - needing.length;
  const quietLine = quiet > 0 ? model.t('system-health.displays.quiet', { count: quiet }) : null;
  if (needing.length === 0) {
    const warm = sharing.find((c) => firstConcern(c) === 'warm');
    return {
      title: sharing.length === 0 ? model.t('system-health.displays.noReadings') : model.t('system-health.displays.allFine', { count: sharing.length }),
      sub: [
        warm ? model.t('system-health.displays.nameConcern', { name: model.nameOf(warm), concern: model.t('system-health.concerns.warm') }) : null,
        quietLine,
      ].filter(Boolean).join(' · '),
      tone: 'ok' as HealthTone,
      icon: Check,
    };
  }
  const worstConcern = healthConcerns(needing[0]).find((k) => !ONLY_WORTH_KNOWING.has(k));
  const worst = concernTone(worstConcern);
  if (needing.length === 1) {
    const only = needing[0];
    return {
      title: model.t('system-health.displays.oneNeedsLook', { name: model.nameOf(only) }),
      sub: [
        worstConcern ? model.t(`system-health.concerns.${worstConcern}`) : null,
        fine > 0 ? model.t('system-health.displays.othersFine', { count: fine }) : null,
        quietLine,
      ].filter(Boolean).join(' · '),
      tone: worst,
      icon: concernIcon(worstConcern),
    };
  }
  return {
    title: model.t('system-health.displays.needLook', { count: needing.length }),
    sub: [
      ...needing.map((c) => model.t('system-health.displays.nameConcern', {
        name: model.nameOf(c),
        concern: model.t(`system-health.concerns.${healthConcerns(c).find((k) => !ONLY_WORTH_KNOWING.has(k))}`),
      })),
      fine > 0 ? model.t('system-health.displays.fine', { count: fine }) : null,
      quietLine,
    ].filter(Boolean).join(' · '),
    tone: worst,
    icon: concernIcon(worstConcern),
  };
}

const GRID = 'grid items-center';
const COLUMNS = '0.6em minmax(0,1fr) 3.4em 3.4em 2.3em 1.1em';

/** Every display on one line each, the ones that need a look first, under one line that sums them up. */
export function DisplaysView({ displays, model, clock, fontPx }: { displays: HealthComputer[]; model: HealthModel; clock: HealthClock; fontPx: number }) {
  const listRef = useRef<HTMLDivElement>(null);
  const key = displays.map((d) => `${d.id}:${d.freshness}:${firstConcern(d) ?? ''}`).join('|');
  const visible = useFitCount(listRef, key, fontPx * 1.2);
  const head = headline(displays, model);
  const headColor = toneColor(head.tone);
  const HeadIcon = head.icon;
  const shown = visible == null ? displays : displays.slice(0, visible);
  const hidden = displays.length - shown.length;
  const hiddenNeedLook = displays.slice(shown.length).some((d) => needsAttention(d));

  return (
    <div className="flex flex-col h-full w-full" data-testid="system-health-displays">
      <HealthHeader icon={Cpu} title={model.t('system-health.displays.title')} />
      <div className="flex items-center shrink-0" style={{ gap: '0.75em', marginTop: '0.65em' }}>
        <div className="flex items-center justify-center rounded-full shrink-0" style={{ width: '2.3em', height: '2.3em', background: withAlpha(headColor, 0.16) }}>
          <HeadIcon size="1.25em" style={{ color: headColor }} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="truncate" style={{ fontSize: '1.2em', fontWeight: 500, letterSpacing: '-0.01em' }} data-testid="system-health-headline">{head.title}</div>
          {head.sub && <div style={{ ...clampLines(2), fontSize: '0.72em', lineHeight: 1.35, opacity: TEXT_OPACITY.dim, marginTop: '0.15em' }}>{head.sub}</div>}
        </div>
      </div>
      {/* The grid keeps the rows' type size so its em columns line up with theirs; only the words are smaller. */}
      <div className={GRID} style={{ gridTemplateColumns: COLUMNS, columnGap: '0.6em', padding: '0 0.75em', opacity: 0.4, marginTop: '0.6em' }}>
        <span />
        <span />
        <span className="whitespace-nowrap" style={{ gridColumn: '3 / 5', textAlign: 'right', fontSize: '0.66em' }}>{model.t('system-health.displays.columns.temperature')}</span>
        <span className="whitespace-nowrap" style={{ textAlign: 'right', fontSize: '0.66em' }}>{model.t('system-health.displays.columns.busy')}</span>
        <span />
      </div>
      <div ref={listRef} className="flex-1 min-h-0 overflow-hidden flex flex-col" style={{ gap: '0.4em', marginTop: '0.35em' }}>
        {shown.map((c) => <DisplayRow key={c.id} computer={c} model={model} clock={clock} />)}
      </div>
      <MoreLine
        n={hidden}
        label={model.t('system-health.displays.more', { count: hidden })}
        testId="system-health-more"
        style={{ fontSize: '0.72em', padding: '0.3em 0.75em 0', color: hiddenNeedLook ? toneColor('warm') : undefined }}
      />
    </div>
  );
}

function DisplayRow({ computer, model, clock }: { computer: HealthComputer; model: HealthModel; clock: HealthClock }) {
  const r = computer.readings;
  const concern = firstConcern(computer);
  const subParts = [computer.isHub ? model.t('system-health.homeScreens') : null, r?.model ?? null];
  // Heat shows in the temperature and weak power in the bolt; a filling disk
  // or memory has no column of its own, so the row says it.
  if (concern && /Full$/.test(concern)) subParts.unshift(model.t(`system-health.concerns.${concern}`));
  const sub = subParts.filter(Boolean).join(' · ');
  const rowStyle = { gridTemplateColumns: COLUMNS, columnGap: '0.6em', padding: '0.55em 0.75em', background: ink(0.07), borderTop: `1px solid ${ink(0.06)}` };

  if (computer.freshness === 'none' || !r) {
    return (
      <div data-fit data-testid={`system-health-display-${computer.id}`} className={`${GRID} rounded-lg`} style={{ ...rowStyle, opacity: 0.55 }}>
        <span className="rounded-full" style={{ width: '0.55em', height: '0.55em', background: ink(0.3) }} />
        <Name name={model.nameOf(computer)} sub={sub} />
        <span style={{ gridColumn: '3 / 7', fontSize: '0.75em', opacity: 0.8 }}>{model.t('system-health.displays.doesntShare')}</span>
      </div>
    );
  }
  if (computer.freshness === 'stale') {
    const at = computer.reportedAt ? Date.parse(computer.reportedAt) : NaN;
    return (
      <div data-fit data-testid={`system-health-display-${computer.id}`} className={`${GRID} rounded-lg`} style={{ ...rowStyle, opacity: 0.55 }}>
        <span className="rounded-full" style={{ width: '0.55em', height: '0.55em', background: ink(0.3) }} />
        <Name name={model.nameOf(computer)} sub={sub} />
        <span style={{ gridColumn: '3 / 7', fontSize: '0.75em', opacity: 0.8 }}>
          {Number.isFinite(at) ? model.t('system-health.displays.notHeardSince', { time: timeText(at, clock) }) : model.t('system-health.concerns.notAnswering')}
        </span>
      </div>
    );
  }
  const tone = r.tempC != null ? temperatureTone(temperatureBand(r.tempC)) : concernTone(concern);
  const dot = toneColor(concern && !ONLY_WORTH_KNOWING.has(concern) ? concernTone(concern) : tone);
  return (
    <div data-fit data-testid={`system-health-display-${computer.id}`} className={`${GRID} rounded-lg`} style={rowStyle}>
      <span className="rounded-full" style={{ width: '0.55em', height: '0.55em', background: dot, boxShadow: `0 0 8px ${dot}` }} />
      <Name name={model.nameOf(computer)} sub={sub} />
      {r.tempC != null ? (
        <span className="relative rounded-full" style={{ height: 6, background: `linear-gradient(90deg, ${withAlpha('#60a5fa', 0.25)}, ${withAlpha('#34d399', 0.25)} 45%, ${withAlpha('#fbbf24', 0.28)} 72%, ${withAlpha('#f87171', 0.3)})` }}>
          <i
            className="absolute rounded-full"
            style={{
              top: '50%', left: `${temperatureFraction(r.tempC) * 100}%`, width: 11, height: 11, marginTop: -5.5, marginLeft: -5.5,
              background: colorAt(TEMP_STOPS, temperatureFraction(r.tempC)), border: '2px solid rgba(255,255,255,0.92)',
            }}
          />
        </span>
      ) : <span />}
      <span className="tabular-nums text-right" style={{ fontSize: '0.9em' }}>
        {r.tempC != null ? <>{model.tempDeg(r.tempC)}<span style={{ fontSize: '0.8em', opacity: TEXT_OPACITY.tertiary }}>{model.unitSymbol.slice(1)}</span></> : ''}
      </span>
      <span className="tabular-nums text-right" style={{ fontSize: '0.78em', opacity: TEXT_OPACITY.secondary }}>{model.whole(r.busy)}%</span>
      <span className="flex justify-end">
        <Zap size="1em" aria-hidden="true" style={{ color: r.powerWeak ? toneColor('warm') : 'currentColor', opacity: r.powerWeak ? 1 : 0.3 }} />
      </span>
    </div>
  );
}

function Name({ name, sub }: { name: string; sub: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate" style={{ fontSize: '0.86em', fontWeight: 500 }}>{name}</span>
      {sub && <span className="block truncate" style={{ fontSize: '0.67em', opacity: TEXT_OPACITY.dim, marginTop: '0.1em' }}>{sub}</span>}
    </span>
  );
}

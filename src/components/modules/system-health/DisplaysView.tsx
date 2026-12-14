'use client';

import { useRef } from 'react';
import { useElementBox } from '@/hooks/useElementBox';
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
import { BareCard, HealthHeader, TroubleIcon, ViewParts, toneColor, troubleIconPx, useTypeWidth, type HealthClock } from './parts';
import { DISPLAYS_BAR_FROM_EM, DISPLAYS_TOP_EM, ICON_LEAST_PX, planCard, planDisplays } from './fit';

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

/** How many displays the line under the headline names before it counts the rest. */
const NAMED_IN_SUMMARY = 2;

/**
 * The line above the rows: everyone fine, one display that needs a look, or
 * how many do. However many displays a home has, the summary under it stays
 * short: it names the first two that need a look (the rows list them all)
 * and counts the rest. The displays come in `sortForAttention`'s order, so
 * the two named are the most serious, and a problem happening now is named
 * before a display that has gone quiet.
 */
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
  // One left over is named too: its name says more than "1 more needs a look".
  const named = needing.length <= NAMED_IN_SUMMARY + 1 ? needing.length : NAMED_IN_SUMMARY;
  const unnamed = needing.length - named;
  return {
    title: model.t('system-health.displays.needLook', { count: needing.length }),
    sub: [
      ...needing.slice(0, named).map((c) => model.t('system-health.displays.nameConcern', {
        name: model.nameOf(c),
        concern: model.t(`system-health.concerns.${healthConcerns(c).find((k) => !ONLY_WORTH_KNOWING.has(k))}`),
      })),
      unnamed > 0 ? model.t('system-health.displays.moreNeedLook', { count: unnamed }) : null,
      fine > 0 ? model.t('system-health.displays.fine', { count: fine }) : null,
      quietLine,
    ].filter(Boolean).join(' · '),
    tone: worst,
    icon: concernIcon(worstConcern),
  };
}

const GRID = 'grid items-center';

/**
 * The row's columns: a dot, the name, the temperature bar and number, how
 * busy, the power bolt. A narrow card leaves the bar out. `rest` spans from
 * the temperature to the end, for a row that says a sentence instead.
 */
const COLUMNS = {
  wide: { template: '0.6em minmax(0,1fr) 3.4em 3.4em 2.3em 1.1em', temperature: '3 / 5', rest: '3 / 7' },
  narrow: { template: '0.6em minmax(0,1fr) 3.4em 2.3em 1.1em', temperature: '3 / 4', rest: '3 / 6' },
} as const;
type Columns = (typeof COLUMNS)[keyof typeof COLUMNS];

/** The headline's title at its own size and the least it shrinks to, in the card's ems, and its icon with the gap beside it. */
const TITLE_EM = { own: 1.2, least: 0.85 };
const HEAD_ICON_EM = 2.3;
const HEAD_GAP_EM = 0.75;
/** The summary under the title, in the card's ems. */
const SUMMARY_EM = 0.72;
const TITLE_STYLE: React.CSSProperties = { fontWeight: 500, letterSpacing: '-0.01em' };

type Headline = ReturnType<typeof headline>;
/** The headline with its summary, without it, and its title alone (no icon), as the plan's words forms. */
type HeadlineForm = 'own' | 'least' | 'word';

/**
 * The headline in the forms a card gives way through, each measured out of
 * sight at the card's width: the icon with the title and the summary, the
 * icon with the title, and the title alone in its colour. The title shrinks
 * on a narrow card and past its least size takes the lines it needs, broken
 * only between words ("3 precisam / de atenção"); a word wider than its room
 * even then makes that form not fit at all (`Infinity`). The forms with the
 * icon also need a column beside it twice as wide as the icon, and every
 * word of the summary whole in it: never a word per line or a name cut at
 * the card's edge.
 */
function useHeadline(head: Headline, fontPx: number, width: number) {
  const [titleRef, titlePerPx] = useTypeWidth<HTMLDivElement>();
  const [widestRef, widestPerPx] = useTypeWidth<HTMLDivElement>();
  const [subWidestRef, subWidestPerPx] = useTypeWidth<HTMLDivElement>();
  const [ownRef, ownBox] = useElementBox('border');
  const [leastRef, leastBox] = useElementBox('border');
  const [wordRef, wordBox] = useElementBox('border');
  const color = toneColor(head.tone);
  const Icon = head.icon;
  /** The title's size in `room` pixels, whether it takes more than one line, and whether each of its words fits whole. */
  const sized = (room: number) => {
    const own = TITLE_EM.own * fontPx;
    const least = TITLE_EM.least * fontPx;
    const fitPx = titlePerPx && room > 0 ? (room - 1) / titlePerPx : own;
    const px = Math.max(least, Math.min(own, fitPx));
    return { px, wraps: fitPx < least, whole: widestPerPx == null || widestPerPx * px <= room - 1 };
  };
  const column = width - (HEAD_ICON_EM + HEAD_GAP_EM) * fontPx;
  const beside = sized(column);
  const alone = sized(width);
  const besideFits = beside.whole && column >= 2 * HEAD_ICON_EM * fontPx;
  const subFits = !head.sub || subWidestPerPx == null || subWidestPerPx * SUMMARY_EM * fontPx <= column - 1;
  const node = (form: HeadlineForm, shown: boolean) => {
    const iconed = form !== 'word';
    const t = iconed ? beside : alone;
    return (
      <div className="flex items-center" style={{ gap: `${HEAD_GAP_EM}em`, justifyContent: iconed ? undefined : 'center' }}>
        {iconed && (
          <div className="flex items-center justify-center rounded-full shrink-0" style={{ width: `${HEAD_ICON_EM}em`, height: `${HEAD_ICON_EM}em`, background: withAlpha(color, 0.16) }}>
            <Icon size="1.25em" style={{ color }} aria-hidden="true" />
          </div>
        )}
        <div className={iconed ? 'min-w-0 flex-1' : 'min-w-0 max-w-full text-center'}>
          <div
            style={{
              ...TITLE_STYLE, fontSize: t.px, lineHeight: t.wraps || !iconed ? 1.25 : 1.5,
              color: iconed ? undefined : color, ...(t.wraps ? {} : { whiteSpace: 'nowrap' }),
            }}
            data-testid={shown ? 'system-health-headline' : undefined}
          >
            {head.title}
          </div>
          {form === 'own' && head.sub && (
            <div
              data-testid={shown ? 'system-health-summary' : undefined}
              style={{ ...clampLines(2), fontSize: `${SUMMARY_EM}em`, lineHeight: 1.35, opacity: TEXT_OPACITY.dim, marginTop: '0.15em' }}
            >
              {head.sub}
            </div>
          )}
        </div>
      </div>
    );
  };
  const heights = {
    own: besideFits && subFits ? ownBox.height : Infinity,
    least: besideFits ? leastBox.height : Infinity,
    row: Infinity,
    word: alone.whole ? wordBox.height : Infinity,
  };
  const measure = (
    <div aria-hidden="true" style={{ position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden' }}>
      <div ref={ownRef}>{node('own', false)}</div>
      <div ref={leastRef} className="absolute" style={{ left: 0, right: 0, top: 0 }}>{node('least', false)}</div>
      <div ref={wordRef} className="absolute" style={{ left: 0, right: 0, top: 0 }}>{node('word', false)}</div>
      <div ref={titleRef} className="absolute w-max whitespace-nowrap" style={{ ...TITLE_STYLE, left: 0, top: 0, fontSize: TITLE_EM.own * fontPx }}>{head.title}</div>
      <div ref={widestRef} className="absolute w-max" style={{ ...TITLE_STYLE, left: 0, top: 0, fontSize: TITLE_EM.own * fontPx }}>
        {head.title.split(/\s+/).map((word, i) => <div key={i} className="whitespace-nowrap">{word}</div>)}
      </div>
      <div ref={subWidestRef} className="absolute w-max" style={{ left: 0, top: 0, fontSize: SUMMARY_EM * fontPx }}>
        {(head.sub ?? '').split(/\s+/).map((word, i) => <div key={i} className="whitespace-nowrap">{word}</div>)}
      </div>
    </div>
  );
  return { heights, node, measure, color, Icon };
}

/**
 * Every display on one line each, the ones that need a look first, under one
 * line that sums them up. On a card too small for a row, `planCard` decides
 * what gives way, as on every view: the headline alone in the rows' place,
 * then without its summary, then the title without its icon, with the
 * header giving way before it; then the headline's icon alone.
 */
export function DisplaysView({ displays, model, clock, fontPx }: { displays: HealthComputer[]; model: HealthModel; clock: HealthClock; fontPx: number }) {
  const listRef = useRef<HTMLDivElement>(null);
  const [rootRef, root] = useElementBox();
  const head = headline(displays, model);
  const words = useHeadline(head, fontPx, root.width);
  const title = DISPLAYS_TOP_EM * fontPx;
  // Decided from the card's size and the headline's heights, none of which
  // the decision changes: every form is measured out of sight.
  const rowsIn = (px: number) => planDisplays({ px, width: root.width, fontPx, headline: { summary: words.heights.own, bare: words.heights.least }, displays: displays.length });
  const plan = root.width > 0
    ? planCard({
      height: root.height - title, title, iconFits: Math.min(root.width, root.height) >= ICON_LEAST_PX,
      body: (px) => rowsIn(px) !== null, words: words.heights, wordsAlone: words.heights, notice: null, named: true,
    })
    : { title: true, body: true, words: null, notice: null, icon: false };
  const bare = !plan.title && !plan.body;
  const fit = (plan.body && root.width > 0 ? rowsIn(root.height - title) : null) ?? { columns: true, summary: true };
  const headForm: HeadlineForm = plan.body ? (fit.summary ? 'own' : 'least') : plan.words === 'own' ? 'own' : plan.words === 'word' ? 'word' : 'least';
  const cols = root.width > 0 && root.width < DISPLAYS_BAR_FROM_EM * fontPx ? COLUMNS.narrow : COLUMNS.wide;
  const key = `${displays.map((d) => `${d.id}:${d.freshness}:${firstConcern(d) ?? ''}`).join('|')}|${plan.body}|${fit.columns}|${fit.summary}|${cols.template}`;
  const visible = useFitCount(listRef, key, fontPx * 1.2);
  const shown = visible == null ? displays : displays.slice(0, visible);
  const hidden = displays.length - shown.length;
  const hiddenNeedLook = displays.slice(shown.length).some((d) => needsAttention(d));

  return (
    <div ref={rootRef} className="relative flex flex-col h-full w-full" data-testid="system-health-displays">
      <ViewParts hidden={bare}>
        <HealthHeader icon={Cpu} title={model.t('system-health.displays.title')} />
        {(plan.body || plan.words) && <div className="shrink-0" style={{ marginTop: '0.65em' }}>{words.node(headForm, !bare)}</div>}
        {/* The grid keeps the rows' type size so its em columns line up with theirs; only the words are smaller. */}
        {plan.body && fit.columns && (
          <div className={GRID} style={{ gridTemplateColumns: cols.template, columnGap: '0.6em', padding: '0 0.75em', opacity: 0.4, marginTop: '0.6em' }}>
            <span />
            <span />
            <span className="whitespace-nowrap" style={{ gridColumn: cols.temperature, textAlign: 'right', fontSize: '0.66em' }}>{model.t('system-health.displays.columns.temperature')}</span>
            <span className="whitespace-nowrap" style={{ textAlign: 'right', fontSize: '0.66em' }}>{model.t('system-health.displays.columns.busy')}</span>
            <span />
          </div>
        )}
        {plan.body && (
          <div ref={listRef} className="flex-1 min-h-0 overflow-hidden flex flex-col" style={{ gap: '0.4em', marginTop: '0.35em' }}>
            {shown.map((c) => <DisplayRow key={c.id} computer={c} model={model} clock={clock} cols={cols} />)}
          </div>
        )}
        {plan.body && (
          <MoreLine
            n={hidden}
            label={model.t('system-health.displays.more', { count: hidden })}
            testId="system-health-more"
            style={{ fontSize: '0.72em', padding: '0.3em 0.75em 0', color: hiddenNeedLook ? toneColor('warm') : undefined }}
          />
        )}
      </ViewParts>
      {bare && (plan.words || plan.icon) && (
        <BareCard>
          {plan.icon
            ? <TroubleIcon icon={words.Icon} color={words.color} size={troubleIconPx(root.width, root.height, fontPx)} />
            : <div className="h-full flex flex-col justify-center">{words.node(headForm, true)}</div>}
        </BareCard>
      )}
      {words.measure}
    </div>
  );
}

function DisplayRow({ computer, model, clock, cols }: { computer: HealthComputer; model: HealthModel; clock: HealthClock; cols: Columns }) {
  const r = computer.readings;
  const concern = firstConcern(computer);
  const subParts = [computer.isHub ? model.t('system-health.homeScreens') : null, r?.model ?? null];
  // Heat shows in the temperature and weak power in the bolt; a filling disk
  // or memory has no column of its own, so the row says it.
  if (concern && /Full$/.test(concern)) subParts.unshift(model.t(`system-health.concerns.${concern}`));
  const sub = subParts.filter(Boolean).join(' · ');
  const rowStyle = { gridTemplateColumns: cols.template, columnGap: '0.6em', padding: '0.55em 0.75em', background: ink(0.07), borderTop: `1px solid ${ink(0.06)}` };

  if (computer.freshness === 'none' || !r) {
    return (
      <div data-fit data-testid={`system-health-display-${computer.id}`} className={`${GRID} rounded-lg`} style={{ ...rowStyle, opacity: 0.55 }}>
        <span className="rounded-full" style={{ width: '0.55em', height: '0.55em', background: ink(0.3) }} />
        <Name name={model.nameOf(computer)} sub={sub} />
        <span style={{ gridColumn: cols.rest, fontSize: '0.75em', opacity: 0.8 }}>{model.t('system-health.displays.doesntShare')}</span>
      </div>
    );
  }
  if (computer.freshness === 'stale') {
    return (
      <div data-fit data-testid={`system-health-display-${computer.id}`} className={`${GRID} rounded-lg`} style={{ ...rowStyle, opacity: 0.55 }}>
        <span className="rounded-full" style={{ width: '0.55em', height: '0.55em', background: ink(0.3) }} />
        <Name name={model.nameOf(computer)} sub={sub} />
        <span style={{ gridColumn: cols.rest, fontSize: '0.75em', opacity: 0.8 }}>
          {/* The same words every view uses for a computer that has gone quiet, which hold for a day or a week as well as an hour. */}
          {model.lastHeard(computer.reportedAt, clock.nowMs)}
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
      {cols === COLUMNS.narrow ? null : r.tempC != null ? (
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

'use client';

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Clock, Cpu, HardDrive, MemoryStick, Thermometer, WifiOff, Zap, type LucideIcon } from 'lucide-react';
import { TEXT_OPACITY } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import { formatDateInTZ, formatTimeOfDay, isoDateInTZ, wallClockParts } from '@/lib/timezone';
import { useElementBox } from '@/hooks/useElementBox';
import { HEALTH_SAMPLE_MS, toUnit, type HealthSample, type HealthTone } from '@/lib/system-health';
import type { SystemHealthExtra, TimeFormat } from '@/types/config';
import { clampLines } from '../shared/clampLines';
import { Sparkline, TONE_COLOR } from './health-draw';
import type { HealthModel, ReadingFace } from './health-model';
import { ICON_LEAST_PX, planCard, type CardPlan, type NoticeForm, type NoticeHeights, type WordsForm, type WordsHeights } from './fit';
import { wordInPlaceOfNotice, type HealthNoticeText } from './view-support';

export const READING_ICON: Record<SystemHealthExtra, LucideIcon> = {
  temperature: Thermometer,
  busy: Cpu,
  memory: MemoryStick,
  storage: HardDrive,
  power: Zap,
  uptime: Clock,
};

/** The household clock a view writes times in. */
export interface HealthClock {
  timezone?: string;
  timeFormat: TimeFormat;
  locale: string;
  nowMs: number;
}

function timeText(ms: number, clock: HealthClock): string {
  return formatTimeOfDay(new Date(ms), { timeFormat: clock.timeFormat, locale: clock.locale, timezone: clock.timezone });
}

/** How many of the household's days before today `ms` falls: 0 today, 1 yesterday. */
function daysAgo(ms: number, clock: HealthClock): number {
  const day = (t: number) => Date.parse(`${isoDateInTZ(new Date(t), clock.timezone)}T00:00:00Z`);
  return Math.round((day(clock.nowMs) - day(ms)) / 86_400_000);
}

/**
 * When a moment on a chart came, for its High and Low: "at 5:30 PM" today,
 * "yesterday at 5:30 PM", and the day's name before that ("Fri at 11:50 PM"),
 * so a point from almost a day ago never reads as a few minutes ago.
 * `hourOnly` names a whole hour ("at 6 PM"), as the Hour by hour card does.
 */
export function atText(ms: number, clock: HealthClock, model: Pick<HealthModel, 't'>, hourOnly = false): string {
  const time = hourOnly ? hourText(ms, clock) : timeText(ms, clock);
  const days = daysAgo(ms, clock);
  if (days <= 0) return model.t('system-health.chart.at', { time });
  if (days === 1) return model.t('system-health.chart.atYesterday', { time });
  const day = formatDateInTZ(new Date(ms), clock.timezone, { weekday: 'short' }, clock.locale);
  return model.t('system-health.chart.atDay', { day, time });
}

/** A whole hour for an axis: "6 PM" on a 12-hour clock, "18:00" on a 24-hour one (a bare "18" reads as a number). */
export function hourText(ms: number, clock: HealthClock): string {
  return formatTimeOfDay(new Date(ms), {
    timeFormat: clock.timeFormat, locale: clock.locale, timezone: clock.timezone, hourOnly: clock.timeFormat !== '24h',
  });
}

/** The start of the household's hour holding `ms`, as an instant (a zone half an hour off UTC included). */
export function hourStartOf(ms: number, clock: Pick<HealthClock, 'timezone'>): number {
  const { minuteOfDay } = wallClockParts(new Date(ms), clock.timezone);
  return ms - (minuteOfDay % 60) * 60_000 - (ms % 60_000);
}

/** The household's hour of day at `ms`, 0 to 23. */
export function wallHourOf(ms: number, clock: Pick<HealthClock, 'timezone'>): number {
  return Math.floor(wallClockParts(new Date(ms), clock.timezone).minuteOfDay / 60);
}

/**
 * How wide an element's text is for each pixel of its type size, measured in the
 * browser: big type is sized to its room from this rather than guessed from the
 * number of characters (a 1 is far narrower than an 8, "GB free" wider than "%").
 * The width scales with the type, so sizing from it settles in one pass. A
 * callback ref watched by a ResizeObserver, like `useElementBox`, so a late
 * font or a change of font measures again. The element must not be `inline`.
 * Null until it has been laid out.
 */
export function useTypeWidth<T extends HTMLElement = HTMLElement>(): [(el: T | null) => void, number | null] {
  const [perPx, setPerPx] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const attach = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = () => {
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (!(px > 0) || el.offsetWidth === 0) return;
      const next = el.offsetWidth / px;
      setPerPx((was) => (was != null && Math.abs(was - next) < 0.01 ? was : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  }, []);
  return [attach, perPx];
}

/**
 * The small line across the top of a card: an icon and a name on the left, a
 * quieter label on the right. On a card too narrow for both the label wraps
 * onto a second line the header's height hides, so it drops out whole rather
 * than cutting the title short. A name with less room than its first letter
 * and an ellipsis is left out, never clipped to a sliver of a letter; the
 * card's plan (`planCard`) drops the whole header where the reading needs it.
 */
export function HealthHeader({ icon: Icon, title, aside }: { icon: LucideIcon; title: string; aside?: string }) {
  const [titleRef, titleBox] = useElementBox<HTMLSpanElement>();
  const [leastRef, least] = useElementBox<HTMLSpanElement>('border');
  const tooNarrow = least.width > 0 && titleBox.width < least.width - 0.5;
  return (
    <div className="flex flex-wrap items-center justify-between shrink-0 overflow-hidden" style={{ fontSize: '0.78em', columnGap: '0.6em', height: '1.4em', lineHeight: '1.4em' }}>
      <span className="flex items-center min-w-0 max-w-full" style={{ gap: '0.45em', opacity: TEXT_OPACITY.heading, fontWeight: 500 }}>
        <Icon size="1.15em" aria-hidden="true" style={{ flexShrink: 0 }} />
        {/* Kept in its place while left out, so the room it is measured in never changes. */}
        <span ref={titleRef} className="truncate" style={tooNarrow ? { visibility: 'hidden' } : undefined} aria-hidden={tooNarrow || undefined}>{title}</span>
        <span ref={leastRef} aria-hidden="true" className="absolute whitespace-nowrap" style={{ left: 0, top: 0, visibility: 'hidden' }}>{`${Array.from(title)[0] ?? ''}…`}</span>
      </span>
      {aside && <span className="whitespace-nowrap" style={{ opacity: TEXT_OPACITY.dim }}>{aside}</span>}
    </div>
  );
}

/**
 * A view's own parts (its title, picture and notice), laid out as always but
 * out of sight while the card shows only its reading with no title
 * (`CardFit.overlay`): what they measure never changes with the plan, so
 * dropping the title never brings it back on the next layout.
 */
export function ViewParts({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <div style={{ display: 'contents', visibility: hidden ? 'hidden' : undefined }} aria-hidden={hidden || undefined}>
      {children}
    </div>
  );
}

/** The size of the icon a card too small for words shows, in the card's ems, as a Compact chip draws it. */
const ICON_EM = 2.5;

/** How large that icon is drawn in a box this size: as a Compact chip draws it, or as large as the box where that is less. */
export function troubleIconPx(width: number, height: number, fontPx: number): number {
  return Math.min(width, height, ICON_EM * fontPx);
}

/**
 * A whole icon in a tinted circle, for a card too small for any words: what
 * the trouble is about (a thermometer for heat, a bolt for power, a cut
 * connection for a computer gone quiet) in its colour, or the view's own
 * icon in the reading's colour.
 */
export function TroubleIcon({ icon: Icon, color, size }: { icon: LucideIcon; color: string; size: number }) {
  return (
    <div className="h-full w-full flex items-center justify-center">
      <div
        data-testid="system-health-icon"
        className="flex items-center justify-center rounded-full shrink-0"
        style={{ width: size, height: size, background: withAlpha(color, 0.16) }}
      >
        <Icon size={Math.round(size * 0.56)} style={{ color }} aria-hidden="true" />
      </div>
    </div>
  );
}

/**
 * The card with no title, over the view's own parts (kept out of sight in
 * `ViewParts`): what is left of the reading filling it (faded for a computer
 * gone quiet), and a notice at its foot. The view's root must be positioned.
 */
export function BareCard({ children, notice = null, fade = 1 }: { children: ReactNode; notice?: ReactNode; fade?: number }) {
  return (
    <div className="absolute flex flex-col" style={{ top: 0, left: 0, right: 0, bottom: 0 }} data-testid="system-health-bare">
      <div className="flex-1 min-h-0" style={{ opacity: fade }}>{children}</div>
      {notice}
    </div>
  );
}

interface FitLineOptions {
  text: string;
  /** The width the line may take, in pixels. */
  room: number;
  fontPx: number;
  em: number;
  leastEm: number;
  /** The line's weight and spacing, which its width depends on. */
  style?: React.CSSProperties;
}

/**
 * The type size for one line of words: its own size, or smaller on a card
 * too narrow for it, down to `leastEm` of the card's type. `wraps` says it
 * does not fit even then. The words are measured out of sight by `measure`,
 * which the caller places in a positioned parent, so the size chosen never
 * changes what is measured.
 */
export function useFitLine({ text, room, fontPx, em, leastEm, style }: FitLineOptions): { px: number; wraps: boolean; measure: ReactNode } {
  const [measureRef, perPx] = useTypeWidth<HTMLSpanElement>();
  const fitPx = perPx && room > 0 ? (room - 1) / perPx : em * fontPx;
  const measure = (
    <span
      ref={measureRef}
      aria-hidden="true"
      className="absolute whitespace-nowrap"
      style={{ left: 0, top: 0, visibility: 'hidden', fontSize: em * fontPx, fontWeight: style?.fontWeight, letterSpacing: style?.letterSpacing }}
    >
      {text}
    </span>
  );
  return { px: Math.max(leastEm * fontPx, Math.min(em * fontPx, fitPx)), wraps: fitPx < leastEm * fontPx, measure };
}

/** The least share of its own size a notice's words shrink to, so that their longest word fits the box whole. */
const NOTICE_LEAST_SCALE = 0.8;

/**
 * A tinted line under a card for its most serious concern, or for a computer
 * that has gone quiet. On a card too narrow for its longest word
 * ("Desacelerando") the words get smaller until that word fits. Past that
 * the notice is not whole: `onWhole` says so, and every view then shows its
 * few words or none (`planCard`), so a word is never broken into pieces. The
 * longest word is measured out of sight at the notice's own size, so the
 * size chosen never changes what is measured.
 */
function HealthNotice({ text, tone, testId = 'system-health-notice', onWhole }: {
  text: string;
  tone: HealthTone;
  testId?: string;
  /** Whether its longest word fits the box at its least size. */
  onWhole?: (whole: boolean) => void;
}) {
  const color = TONE_COLOR[tone];
  const Icon = tone === 'hot' ? AlertTriangle : tone === 'quiet' ? WifiOff : Zap;
  const [roomRef, room] = useElementBox<HTMLSpanElement>();
  const [widestRef, widest] = useElementBox<HTMLSpanElement>('border');
  const scale = room.width > 0 && widest.width > room.width ? Math.max(NOTICE_LEAST_SCALE, (room.width - 1) / widest.width) : 1;
  const whole = room.width === 0 || widest.width * NOTICE_LEAST_SCALE <= room.width - 1;
  useLayoutEffect(() => onWhole?.(whole), [whole, onWhole]);
  return (
    <div
      data-testid={testId}
      role="status"
      className="relative flex items-start shrink-0 rounded-lg"
      style={{
        gap: '0.5em',
        marginTop: '0.75em',
        padding: '0.5em 0.65em',
        fontSize: '0.75em',
        lineHeight: 1.35,
        background: withAlpha(color, 0.13),
        border: `1px solid ${withAlpha(color, 0.28)}`,
      }}
    >
      <Icon size="1.15em" aria-hidden="true" style={{ color, flexShrink: 0, marginTop: '0.05em' }} />
      {/* All the room beside the icon, whatever the words, so its width is the room they have. */}
      <span ref={roomRef} data-testid={`${testId}-text`} style={{ flex: '1 1 0%', minWidth: 0, overflowWrap: 'anywhere', fontSize: scale < 1 ? `${scale}em` : undefined }}>{text}</span>
      {/* One word to a line, so this is as wide as the longest. */}
      <span ref={widestRef} aria-hidden="true" className="absolute" style={{ left: 0, top: 0, visibility: 'hidden' }}>
        {text.split(/\s+/).map((word, i) => <span key={i} className="block whitespace-nowrap">{word}</span>)}
      </span>
    </div>
  );
}

/** The reading in words: its number's own size and the least it shrinks to, and its word's, in the card's ems. */
const READING_NUMBER_EM = { own: 1.55, least: 1 };
const READING_WORD_EM = { own: 0.72, least: 0.56 };
/** The gap between the number and its word on one line, in the card's ems. */
const READING_ROW_GAP_EM = 0.4;

/** Out of sight across the top of a positioned box, as wide as it is, to be measured. */
const OUT_OF_SIGHT: React.CSSProperties = { position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden' };
/** Out of sight at the foot of a positioned box, for the form of a notice not shown. */
const OUT_OF_SIGHT_BELOW: React.CSSProperties = { position: 'absolute', left: 0, right: 0, bottom: 0, visibility: 'hidden' };

/** One line per word, each kept whole: as wide as the longest word. */
function wordPerLine(text: string) {
  return text.split(/\s+/).map((word, i) => <span key={i} className="block whitespace-nowrap">{word}</span>);
}

/** A reading's word ("Too hot", "Power too weak"), as the reading in words draws it under its number or alone. */
export interface ReadingWord {
  /** Its height with the room above it, measured at the card's width, on as many lines as it takes. */
  height: number;
  /** Whether each of its words fits the card whole: on one line sized to fit, or past its least size, each at that size. */
  whole: boolean;
  /** The out-of-sight copies that measure it, for a positioned box as wide as the card. */
  measure: ReactNode;
  /** The word as drawn under its number. */
  line: ReactNode;
  /** The word alone, filling its box, for a card with room for nothing more. */
  alone: (testId: string) => ReactNode;
}

/**
 * A reading's word as the reading in words draws it: smaller on a narrow card
 * ("Strom zu schwach"), and past its least size on more lines, broken only
 * between words. Every view's word alone on its smallest cards is this one,
 * the Face's included, so the same card says the same words in every view.
 */
export function useReadingWord({ word, color, fontPx, width }: { word: string; color: string; fontPx: number; width: number }): ReadingWord {
  const fit = useFitLine({ text: word, room: width, fontPx, em: READING_WORD_EM.own, leastEm: READING_WORD_EM.least, style: { fontWeight: 600 } });
  const [blockRef, block] = useElementBox('border');
  const [widestRef, widestPerPx] = useTypeWidth<HTMLDivElement>();
  // On one line it is sized to fit; on more, each word must fit whole at the least size.
  const whole = !fit.wraps || widestPerPx == null || widestPerPx * fit.px <= width - 1;
  // Its room above it is padding, so the measured block includes it.
  const style: React.CSSProperties = { color, fontWeight: 600, fontSize: fit.px, lineHeight: 1.15, paddingTop: '0.2em', ...(fit.wraps ? {} : { whiteSpace: 'nowrap' }) };
  const line = <div className="max-w-full" style={style} data-testid="system-health-word">{word}</div>;
  const measure = (
    <div aria-hidden="true" style={OUT_OF_SIGHT}>
      <div ref={blockRef} className="text-center" style={style}>{word}</div>
      <div ref={widestRef} className="absolute w-max" style={{ left: 0, top: 0, fontWeight: 600, fontSize: fit.px }}>{wordPerLine(word)}</div>
      {fit.measure}
    </div>
  );
  const alone = (testId: string) => (
    <div className="h-full w-full flex flex-col items-center justify-center text-center" data-testid={testId}>{line}</div>
  );
  return { height: block.height, whole, measure, line, alone };
}

interface ReadingWordsFit {
  heights: WordsHeights;
  /** The out-of-sight copies that measure it, for a positioned box as wide as the card. */
  measure: ReactNode;
  /**
   * The reading in words filling a box `roomPx` tall in the form the plan
   * chose: the number over its word, the number at its own size or smaller
   * to fit, never below its least; the number beside its word; its word alone.
   */
  node: (roomPx: number, testId: string, form: WordsForm) => ReactNode;
}

/**
 * A reading in words, which takes a card's picture's place where there is no
 * room for it (a gauge's ring, a thermometer, a List's rows, the tiles): the
 * number over its word. A long word ("Strom zu schwach") gets smaller on a
 * narrow card, and past its least size takes a second line, broken only
 * between words. On a card wide enough but too short for the two lines (a
 * strip 60 px tall), the number stands beside its word on one line.
 * Measured out of sight at the card's `width`, so a view can ask whether it
 * fits before it draws it; a word wider than the card even at its least size
 * makes it not fit at all (`Infinity`).
 */
function useReadingWords({ face, word, color, fontPx, width }: { face: ReadingFace | null; word: string; color: string; fontPx: number; width: number }): ReadingWordsFit {
  const said = useReadingWord({ word, color, fontPx, width });
  const [numberRef, numberPerPx] = useTypeWidth<HTMLDivElement>();
  const [rowRef, row] = useElementBox('border');
  const own = READING_NUMBER_EM.own * fontPx;
  const least = READING_NUMBER_EM.least * fontPx;
  // A long value ("1.1 GB free") gets smaller to keep inside the card's width.
  const numberCap = Math.min(own, numberPerPx && width > 0 ? (width - 1) / numberPerPx : Infinity);
  const whole = face != null && said.whole && numberCap >= least;
  // On one line, the number at its least and the word at its own size: measured, never guessed.
  const rowFits = face != null && row.width > 0 && row.width <= width - 1;
  const heights: WordsHeights = {
    own: whole ? numberCap + said.height : Infinity,
    least: whole ? least + said.height : Infinity,
    row: rowFits ? row.height : Infinity,
    word: face != null && said.whole ? said.height : Infinity,
  };
  const rowWordStyle: React.CSSProperties = { color, fontWeight: 600, fontSize: READING_WORD_EM.own * fontPx, lineHeight: 1.15 };
  const rowStyle: React.CSSProperties = { gap: `${READING_ROW_GAP_EM}em` };
  const numberStyle = (px: number): React.CSSProperties => ({ fontSize: px, fontWeight: 300, lineHeight: 1, letterSpacing: '-0.02em' });
  const unit = (value: string) => (
    <span style={{ fontSize: '0.45em', fontWeight: 400, opacity: TEXT_OPACITY.secondary, marginLeft: '0.08em', letterSpacing: 0 }}>{value}</span>
  );
  const number = face && <><span>{face.value}</span>{unit(face.unit)}</>;
  const measure = (
    <>
      {said.measure}
      <div aria-hidden="true" style={OUT_OF_SIGHT}>
        <div ref={numberRef} className="absolute w-max tabular-nums whitespace-nowrap" style={{ left: 0, top: 0, ...numberStyle(own) }}>{number}</div>
        <div ref={rowRef} className="absolute w-max flex items-baseline whitespace-nowrap" style={{ left: 0, top: 0, ...rowStyle }}>
          <div className="tabular-nums" style={numberStyle(least)}>{number}</div>
          <div style={rowWordStyle}>{word}</div>
        </div>
      </div>
    </>
  );
  const node = (roomPx: number, testId: string, form: WordsForm) => {
    if (!face) return null;
    const value = (px: number) => (
      <div className="tabular-nums whitespace-nowrap" style={numberStyle(px)}>
        <span data-testid="system-health-value">{face.value}</span>
        {unit(face.unit)}
      </div>
    );
    if (form === 'row') {
      // As large as the room's height and the card's width leave it, from its least size.
      const grow = Math.min(roomPx - row.height, numberPerPx ? (width - 1 - row.width) / numberPerPx : 0);
      return (
        <div className="h-full w-full flex items-center justify-center" data-testid={testId}>
          <div className="flex items-baseline whitespace-nowrap" style={rowStyle}>
            {value(Math.max(least, Math.min(own, least + Math.max(0, grow))))}
            <div style={rowWordStyle} data-testid="system-health-word">{word}</div>
          </div>
        </div>
      );
    }
    if (form === 'word') return said.alone(testId);
    return (
      <div className="h-full w-full flex flex-col items-center justify-center text-center" data-testid={testId}>
        {value(Math.max(least, Math.min(numberCap, roomPx - said.height)))}
        {said.line}
      </div>
    );
  };
  return { heights, measure, node };
}

/** Both forms of a notice, the one not shown kept in the page out of sight, so choosing between them never changes what is measured. */
function useNoticeForms(notice: HealthNoticeText | null): { heights: NoticeHeights | null; node: (form: NoticeForm | null) => ReactNode } {
  const [fullRef, fullBox] = useElementBox('border');
  const [shortRef, shortBox] = useElementBox('border');
  const [whole, setWhole] = useState({ full: true, short: true });
  const onFull = useCallback((w: boolean) => setWhole((was) => (was.full === w ? was : { ...was, full: w })), []);
  const onShort = useCallback((w: boolean) => setWhole((was) => (was.short === w ? was : { ...was, short: w })), []);
  const heights = notice ? { full: whole.full ? fullBox.height : Infinity, short: whole.short ? shortBox.height : Infinity } : null;
  const node = (form: NoticeForm | null) => notice && (
    <>
      {/* Measured with its margin, which a flow-root keeps inside the box. */}
      <div ref={fullRef} className="shrink-0" style={{ display: 'flow-root', ...(form === 'full' ? {} : OUT_OF_SIGHT_BELOW) }} aria-hidden={form !== 'full' || undefined}>
        <HealthNotice text={notice.text} tone={notice.tone} testId={form === 'full' ? undefined : 'system-health-notice-measure'} onWhole={onFull} />
      </div>
      <div ref={shortRef} className="shrink-0" style={{ display: 'flow-root', ...(form === 'short' ? {} : OUT_OF_SIGHT_BELOW) }} aria-hidden={form !== 'short' || undefined}>
        <HealthNotice text={notice.short} tone={notice.tone} testId={form === 'short' ? undefined : 'system-health-notice-measure'} onWhole={onShort} />
      </div>
    </>
  );
  return { heights, node };
}

/** A card's fit to its size by `planCard`, and the parts it draws. */
export interface CardFit {
  plan: CardPlan;
  /** The height left for the body under the notice the plan chose, and that notice's height (0 with none). */
  bodyPx: number;
  noticePx: number;
  /** The out-of-sight copies the plan measures; the view's root must be positioned and as wide as the card. */
  measures: ReactNode;
  /** The notice in the form the plan chose, with every form kept in the page to be measured; for the foot of the view. */
  notice: ReactNode;
  /** The reading in words, where the plan puts them in the body's place under the title; null otherwise. */
  words: (testId: string) => ReactNode;
  /**
   * Whether the title gave way with the picture, so the card shows only
   * `overlay`: the view keeps its own parts in `ViewParts`, out of sight.
   */
  bare: boolean;
  /** The card with no title, over the view's own parts: the reading in words, a notice, or a whole icon. Null otherwise. */
  overlay: ReactNode;
}

/** Whether a word in this tone says something on its own, without its number. A plain "Normal" or "Cool" does not. */
export function troubled(tone: HealthTone): boolean {
  return tone === 'warm' || tone === 'hot' || tone === 'quiet';
}

/** The icon for a card too small for words: what its trouble is about, else the view's own. */
export function troubleIcon(own: LucideIcon, notice: HealthNoticeText | null, tone: HealthTone): LucideIcon {
  if (tone === 'quiet') return WifiOff;
  return notice?.about ? READING_ICON[notice.about] : own;
}

/**
 * The one way every System Health view fits a small card: both forms of the
 * notice and the reading in words are measured out of sight at the card's
 * width, and `planCard` decides what keeps its place, the title included. A
 * view says only whether its own picture fits a given height (`body`), how
 * tall its title is, and which word goes under the number beside a notice
 * and with none (the second names the trouble: `wordInPlaceOfNotice`).
 */
export function useCardFit({ notice, named, face, beside, alone, fontPx, width, height, title = 0, icon, fade = 1, body }: {
  notice: HealthNoticeText | null;
  /** Whether the word alone names a trouble (`planCard`): with a notice, or a word in a hot, warm or quiet tone, unless said otherwise. */
  named?: boolean;
  face: ReadingFace | null;
  beside: { word: string; tone: HealthTone };
  alone: { word: string; tone: HealthTone };
  fontPx: number;
  /** The card's width inside its padding, or 0 before it is measured. */
  width: number;
  /** The room under the title for the body, or the words, and the notice. */
  height: number;
  /** The title's height with the gap under it, in pixels; 0 for a view with none. */
  title?: number;
  /** The view's own icon, for a card too small for words where no trouble names another. */
  icon: LucideIcon;
  /** How strongly the reading is drawn with no title: faded for a computer gone quiet, as the view draws it. */
  fade?: number;
  body: (px: number) => boolean;
}): CardFit {
  const forms = useNoticeForms(notice);
  const withNotice = useReadingWords({ face, word: beside.word, color: TONE_COLOR[beside.tone], fontPx, width });
  const withoutNotice = useReadingWords({ face, word: alone.word, color: TONE_COLOR[alone.tone], fontPx, width });
  const full = height + title;
  // Before the card is measured it assumes its title, its picture and its whole notice.
  const plan: CardPlan = width > 0
    ? planCard({
      height, title, iconFits: Math.min(width, full) >= ICON_LEAST_PX, body,
      words: withNotice.heights, wordsAlone: withoutNotice.heights, notice: forms.heights,
      named: named ?? (notice != null || troubled(alone.tone)),
    })
    : { title: title > 0, body: true, words: null, notice: notice ? 'full' : null, icon: false };
  const bare = !plan.title && !plan.body;
  const noticePx = plan.notice && forms.heights ? forms.heights[plan.notice] : 0;
  const bodyPx = (bare ? full : height) - noticePx;
  const shown = plan.notice ? withNotice : withoutNotice;
  const words = (testId: string) => (plan.words ? shown.node(bodyPx, testId, plan.words) : null);
  const overlay = bare && (
    <BareCard
      // The icon names the silence itself, so only a reading is faded.
      fade={plan.icon ? 1 : fade}
      notice={plan.notice && notice && (
        // A copy of the form the plan chose, as wide as the one measured, so as tall.
        <div className="shrink-0" style={{ display: 'flow-root' }}>
          <HealthNotice text={plan.notice === 'full' ? notice.text : notice.short} tone={notice.tone} />
        </div>
      )}
    >
      {plan.icon
        ? <TroubleIcon icon={troubleIcon(icon, notice, alone.tone)} color={TONE_COLOR[alone.tone]} size={troubleIconPx(width, full, fontPx)} />
        : words('system-health-words')}
    </BareCard>
  );
  return {
    plan,
    bodyPx,
    noticePx,
    measures: <>{withNotice.measure}{withoutNotice.measure}</>,
    notice: forms.node(bare ? null : plan.notice),
    words: (testId) => (bare ? null : words(testId)),
    bare,
    overlay: overlay || null,
  };
}

/**
 * The word under the number beside a notice (the reading's own), and with
 * none, which names the trouble the notice would have.
 */
export function wordsBesideNotice(face: ReadingFace | null, notice: HealthNoticeText | null): { beside: { word: string; tone: HealthTone }; alone: { word: string; tone: HealthTone } } {
  if (!face) return { beside: { word: '', tone: 'ok' }, alone: { word: '', tone: 'ok' } };
  return { beside: { word: face.word, tone: face.tone }, alone: wordInPlaceOfNotice(face, notice) };
}

/** The values of one reading along the history, in the card's units; nulls dropped. */
export function seriesOf(history: readonly HealthSample[], reading: 'temperature' | 'busy' | 'memory', model: HealthModel): number[] {
  if (reading === 'temperature') {
    return history.flatMap((s) => (s.tempC == null ? [] : [toUnit(s.tempC, model.unit)]));
  }
  return history.map((s) => (reading === 'busy' ? s.busy : s.memory));
}

/**
 * "Last 6 hours", or "Since 10:20 AM" while the hub has not yet watched that
 * long (it remembers in memory, so a restart starts the line over).
 */
export function windowLabel(history: readonly HealthSample[], hours: number, model: HealthModel, clock: HealthClock): string {
  const first = history[0]?.t;
  const windowStart = clock.nowMs - hours * 3_600_000;
  if (first != null && first > windowStart + 2 * HEALTH_SAMPLE_MS) {
    return model.t('system-health.trend.since', { time: timeText(first, clock) });
  }
  return model.t('system-health.trend.hours', { count: hours });
}

/** A trend line the width of its card, with its window on the left and its range on the right. */
export function TrendLine({
  values,
  color,
  label,
  rangeText,
  heightEm = 2.6,
  style,
}: {
  values: readonly number[];
  color: string;
  label: string;
  /** "151° to 159°"; drawn only once there is a line. */
  rangeText: string;
  heightEm?: number;
  style?: React.CSSProperties;
}) {
  const [ref, box] = useElementBox();
  if (values.length < 2) {
    return (
      <div className="shrink-0" style={{ fontSize: '0.68em', opacity: TEXT_OPACITY.tertiary, textAlign: 'center', ...style }}>
        {label}
      </div>
    );
  }
  return (
    <div className="shrink-0" style={style} data-testid="system-health-trend">
      <div ref={ref} style={{ height: `${heightEm}em` }}>
        <Sparkline values={values} width={box.width} height={box.height} color={color} />
      </div>
      <div className="flex justify-between" style={{ fontSize: '0.68em', opacity: TEXT_OPACITY.dim, marginTop: '0.25em', gap: '1em' }}>
        <span className="truncate">{label}</span>
        <span className="shrink-0">{rangeText}</span>
      </div>
    </div>
  );
}

const MESSAGE_EM = 0.85;
const MESSAGE_STYLE: React.CSSProperties = { fontSize: `${MESSAGE_EM}em`, lineHeight: 1.4, opacity: TEXT_OPACITY.secondary, maxWidth: '18em' };
/** The box's side padding, in a copy's own ems, for a copy measured out of sight at `em` of the card's type. */
const sideAt = (em: number) => `${(1 / em).toFixed(4)}em`;
/** The sizes the short form tries, largest first, in the card's ems. */
const SHORT_EM = [MESSAGE_EM, 0.76, 0.68] as const;
/** The few words with their icon never get smaller than this share of the message's size. */
const TINY_LEAST_SCALE = 0.6;

/**
 * A copy of a message out of sight, to measure its height: at `em` of the
 * card's type, and as wide as it is when shown (the whole message keeps its
 * cap, the short form takes the box's whole width).
 */
function hiddenCopy(em: number, capped: boolean): React.CSSProperties {
  return {
    ...MESSAGE_STYLE, fontSize: `${em}em`, maxWidth: capped ? MESSAGE_STYLE.maxWidth : 'none',
    position: 'absolute', left: sideAt(em), right: sideAt(em), top: 0, margin: '0 auto', visibility: 'hidden',
  };
}

/**
 * A plain centred message inside a card: no readings, or no reading of the
 * chosen kind. On a card too short for the whole message (a Compact chip),
 * `short` takes its place, at the largest of a few sizes it fits whole; on
 * one too small even for that, `tiny` (two words) beside an icon, on one line,
 * and on one narrower than its longest word, the icon alone.
 * A sentence is never cut. Every form is measured out of sight at the box's
 * width, so the choice never changes what is measured. `bleedPx` is how far,
 * top and bottom together, a message that fills the whole card may reach into
 * the card's padding, which is empty and inside its border.
 */
export function HealthMessage({ children, short, tiny, bleedPx = 0, testId = 'system-health-message' }: {
  children: ReactNode;
  short?: string;
  tiny?: string;
  bleedPx?: number;
  testId?: string;
}) {
  const [boxRef, box] = useElementBox();
  const [wholeRef, whole] = useElementBox('border');
  const [short0Ref, short0] = useElementBox<HTMLParagraphElement>('border');
  const [short1Ref, short1] = useElementBox<HTMLParagraphElement>('border');
  const [short2Ref, short2] = useElementBox<HTMLParagraphElement>('border');
  const [tinyRef, tinyBox] = useElementBox('border');
  const [wordRef, word] = useElementBox('border');
  const roomPx = box.height + bleedPx;
  const useShort = short != null && box.height > 0 && whole.height > roomPx;
  const shortAt = useShort ? [short0, short1, short2].findIndex((copy) => copy.height <= roomPx) : -1;
  const useTiny = useShort && shortAt < 0 && tiny != null;
  // Past the last size with no few words to fall back on, the smallest, held to two lines.
  const shortEm = SHORT_EM[shortAt < 0 ? SHORT_EM.length - 1 : shortAt];
  const tinyScale = tinyBox.width > box.width && box.width > 0 ? Math.max(TINY_LEAST_SCALE, (box.width - 1) / tinyBox.width) : 1;
  // Narrower even than that: the two words take a line each rather than being cut.
  const tinyWraps = box.width > 0 && tinyBox.width * TINY_LEAST_SCALE > box.width;
  // Narrower than the longest of the few words at their least size: the icon alone, which says the words to a screen reader.
  const iconOnly = word.width > 0 && word.width > box.width;
  const shortRefs = [short0Ref, short1Ref, short2Ref];
  const tinyRow = (style: React.CSSProperties) => (
    <span className="inline-flex items-center" style={{ gap: '0.5em', ...style }}>
      <Cpu size="1.15em" aria-hidden="true" style={{ color: TONE_COLOR.quiet, flexShrink: 0 }} />
      <span>{tiny}</span>
    </span>
  );
  return (
    <div ref={boxRef} data-testid={testId} className="relative flex-1 min-h-0 flex items-center justify-center text-center" style={{ padding: '0 1em' }}>
      <p ref={wholeRef} aria-hidden={useShort || undefined} style={useShort ? hiddenCopy(MESSAGE_EM, true) : MESSAGE_STYLE}>{children}</p>
      {useShort && SHORT_EM.map((em, i) => <p key={em} ref={shortRefs[i]} aria-hidden="true" style={hiddenCopy(em, false)}>{short}</p>)}
      {/* At the message's own size and on one line, to measure how far the few words must shrink. */}
      {useShort && tiny != null && (
        <div ref={tinyRef} aria-hidden="true" className="absolute whitespace-nowrap" style={{ left: 0, top: 0, visibility: 'hidden', fontSize: `${MESSAGE_EM}em`, opacity: TEXT_OPACITY.secondary }}>
          {tinyRow({})}
        </div>
      )}
      {/* As wide as the longest of the few words at their least size. */}
      {useShort && tiny != null && (
        <div ref={wordRef} aria-hidden="true" className="absolute" style={{ left: 0, top: 0, visibility: 'hidden', width: 'min-content', fontSize: `${MESSAGE_EM * TINY_LEAST_SCALE}em` }}>
          {tiny}
        </div>
      )}
      {useTiny && iconOnly ? (
        <p data-testid="system-health-message-icon" role="img" aria-label={tiny} style={{ ...MESSAGE_STYLE, maxWidth: 'none' }}>
          <Cpu size="1.6em" aria-hidden="true" style={{ color: TONE_COLOR.quiet }} />
        </p>
      ) : useTiny ? (
        <p data-testid="system-health-message-tiny" className={tinyWraps ? undefined : 'whitespace-nowrap'} style={{ ...MESSAGE_STYLE, fontSize: `${MESSAGE_EM * tinyScale}em`, maxWidth: 'none' }}>
          {tinyRow({})}
        </p>
      ) : useShort && (
        // The whole width, so it takes as few lines as it can.
        <p style={{ ...MESSAGE_STYLE, fontSize: `${shortEm}em`, maxWidth: 'none', ...(shortAt < 0 ? clampLines(2) : {}) }}>{short}</p>
      )}
    </div>
  );
}

export function toneColor(tone: HealthTone): string {
  return TONE_COLOR[tone];
}

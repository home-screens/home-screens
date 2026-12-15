'use client';

import { useId } from 'react';
import { Cpu, Thermometer } from 'lucide-react';
import { TEXT_OPACITY } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import { useElementBox } from '@/hooks/useElementBox';
import { isoDateInTZ, parseDateInTZ } from '@/lib/timezone';
import {
  TEMP_COOL_BELOW_C,
  TEMP_HOT_FROM_C,
  TEMP_SCALE_C,
  TEMP_WARM_FROM_C,
  healthConcerns,
  healthMood,
  temperatureBand,
  temperatureTone,
  type HealthConcern,
  type HealthMood,
} from '@/lib/system-health';
import { clampLines } from '../shared/clampLines';
import { TEMP_STOPS } from './health-draw';
import type { SystemHealthExtra } from '@/types/config';
import {
  BareCard, HealthHeader, HealthMessage, READING_ICON, TroubleIcon, ViewParts, toneColor, troubleIcon, troubleIconPx, troubled,
  useCardFit, useFitLine, useReadingWord, useTypeWidth, wordsBesideNotice,
} from './parts';
import { SILENT_FADE, noticeFor, silenceOf, wordInPlaceOfNotice, type HealthViewProps } from './view-support';
import { FACE_TOP_EM, THERMO_LABELS_PX, THERMO_LEAST_PX, THERMO_TOP_EM, planFace, planThermometer, thermometerFits } from './fit';

/**
 * A soft wash of the card's tone behind a view, a radial gradient rather than a
 * blur. It reaches out past the card's padding to the card's own edge, which
 * clips it, so a wash centred near a corner fades into the card's border instead
 * of stopping in a straight line where the padding begins.
 */
function Wash({ color, at }: { color: string; at: string }) {
  return (
    <div
      aria-hidden="true"
      className="absolute pointer-events-none"
      style={{ top: '-3em', left: '-3em', right: '-3em', bottom: '-3em', background: `radial-gradient(75% 60% at ${at}, ${withAlpha(color, 0.13)}, transparent 65%)` }}
    />
  );
}

/** The thermometer drawn `height` tall: its bulb, its tube, the tube's centre, and how far its right side reaches before the scale. */
function drawingOf(height: number) {
  const bulbR = Math.max(14, height * 0.08);
  const tubeW = bulbR * 0.75;
  const cx = bulbR + 4;
  return { bulbR, tubeW, cx, left: cx + tubeW / 2 };
}

/**
 * A glass thermometer: the column rises along the temperature scale with the
 * Normal, Warm and Too hot marks beside it, and the reading and its word to
 * the right. On a card too short for the drawing, the reading in words takes
 * its place; `planCard` decides, as on every view.
 */
export function ThermometerView({ computer, readings, history, model, settings, clock, fontPx }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  const [areaRef, area] = useElementBox();
  const [numberRef, numberPerPx] = useTypeWidth<HTMLDivElement>();
  const [wordRef, wordPerPx] = useTypeWidth<HTMLDivElement>();
  const [detailsRef, detailsPerPx] = useTypeWidth<HTMLDivElement>();
  const id = `hs-th-${useId().replace(/:/g, '')}`;
  const header = <HealthHeader icon={Thermometer} title={model.t('system-health.readings.temperature')} aside={model.nameOf(computer)} />;
  const face = model.face('temperature', readings);
  const notice = noticeFor(computer, settings.extras, model, clock);
  // The reading beside a drawing `height` tall, as the browser measured its words.
  const besideAt = (width: number, height: number) => {
    const drawing = drawingOf(height);
    return planThermometer({
      width,
      height,
      svgWidth: { labels: drawing.left + THERMO_LABELS_PX.with, bare: drawing.left + THERMO_LABELS_PX.without },
      gapPx: 1.1 * fontPx,
      fontPx,
      numberPerPx: width > 0 ? numberPerPx : null,
      wordPx: (wordPerPx ?? 0) * 0.95 * fontPx,
      detailsPx: (detailsPerPx ?? 0) * 0.72 * fontPx,
    });
  };
  const silent = silenceOf(computer, model, clock) != null;
  const card = useCardFit({
    notice,
    face,
    ...wordsBesideNotice(face, notice),
    fontPx,
    width: root.width,
    height: root.height - THERMO_TOP_EM * fontPx,
    title: THERMO_TOP_EM * fontPx,
    icon: Thermometer,
    fade: silent ? SILENT_FADE : 1,
    body: thermometerFits((height) => besideAt(root.width, height).column),
  });
  if (!face || readings.tempC == null) {
    return (
      <div className="flex flex-col h-full w-full" data-testid="system-health-thermometer">
        {header}
        <HealthMessage>{model.t('system-health.noTemperatureView')}</HealthMessage>
      </div>
    );
  }
  const tempC = readings.tempC;
  const color = toneColor(face.tone);
  const fade = silent ? SILENT_FADE : 1;
  // Today's high, from the household's midnight: the card asks for the whole last day.
  const midnight = parseDateInTZ(isoDateInTZ(new Date(clock.nowMs), clock.timezone), clock.timezone).getTime();
  const highC = history.reduce<number | null>(
    (m, s) => (s.tempC == null || s.t < midnight ? m : m == null ? s.tempC : Math.max(m, s.tempC)),
    null,
  );

  // The drawing fills the area's height; its width follows from it.
  const H = area.height;
  const { bulbR, tubeW, cx } = drawingOf(H);
  const tubeTop = tubeW / 2 + 4;
  const tubeBot = H - bulbR * 2 + 4;
  // Only once the area measures what the plan gave it: before the first
  // measurement the plan assumes the drawing, and the area may be far shorter.
  const drawn = card.plan.body && H >= THERMO_LEAST_PX;
  const fit = besideAt(area.width, H);
  const beside = fit.column && drawn;
  const W = cx + tubeW / 2 + (fit.labels ? THERMO_LABELS_PX.with : THERMO_LABELS_PX.without);
  const span = TEMP_SCALE_C.max - TEMP_SCALE_C.min;
  const yOf = (c: number) => tubeBot - ((tubeBot - tubeTop) * (Math.max(TEMP_SCALE_C.min, Math.min(TEMP_SCALE_C.max, c)) - TEMP_SCALE_C.min)) / span;
  const fillY = yOf(tempC);
  const bulbY = tubeBot + bulbR - 4;
  const colW = tubeW * 0.6;
  const marks: Array<[number, string]> = [[TEMP_COOL_BELOW_C, model.tempDeg(TEMP_COOL_BELOW_C)], [TEMP_WARM_FROM_C, model.tempDeg(TEMP_WARM_FROM_C)], [TEMP_HOT_FROM_C, model.tempDeg(TEMP_HOT_FROM_C)]];
  const minor: number[] = [];
  for (let c = TEMP_SCALE_C.min + 5; c < TEMP_SCALE_C.max; c += 5) if (!marks.some(([m]) => m === c)) minor.push(c);

  return (
    <div ref={rootRef} className="flex flex-col h-full w-full relative" data-testid="system-health-thermometer" data-drawing={drawn ? 'shown' : 'hidden'}>
      <ViewParts hidden={card.bare}>
        <Wash color={color} at="20% 85%" />
        {header}
        <div ref={areaRef} className="flex-1 min-h-0 flex items-center relative overflow-hidden" style={{ gap: '1.1em', marginTop: '0.75em', opacity: fade }}>
          {card.words('system-health-thermometer-words')}
          {drawn && (
            <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', flexShrink: 0 }} aria-hidden="true">
              <defs>
                <linearGradient id={`${id}g`} x1="0" y1={yOf(TEMP_SCALE_C.min)} x2="0" y2={yOf(TEMP_SCALE_C.max)} gradientUnits="userSpaceOnUse">
                  {TEMP_STOPS.map(([at, c]) => <stop key={at} offset={at} stopColor={c} />)}
                </linearGradient>
                <linearGradient id={`${id}s`} x1="0" x2="1">
                  <stop offset="0" stopColor="#fff" stopOpacity={0} />
                  <stop offset="0.35" stopColor="#fff" stopOpacity={0.22} />
                  <stop offset="0.6" stopColor="#fff" stopOpacity={0} />
                </linearGradient>
              </defs>
              <rect x={cx - tubeW / 2} y={tubeTop - tubeW / 2} width={tubeW} height={tubeBot - tubeTop + tubeW} rx={tubeW / 2} fill="currentColor" fillOpacity={0.08} stroke="currentColor" strokeOpacity={0.18} />
              <circle cx={cx} cy={bulbY} r={bulbR} fill="currentColor" fillOpacity={0.08} stroke="currentColor" strokeOpacity={0.18} />
              {/* A halo the colour of the reading: a wider, faint column instead of a blur. */}
              <g opacity={0.25}>
                <rect x={cx - colW} y={fillY - 2} width={colW * 2} height={bulbY - fillY + 2} rx={colW} fill={color} />
                <circle cx={cx} cy={bulbY} r={bulbR - 1} fill={color} />
              </g>
              <rect x={cx - colW / 2} y={fillY} width={colW} height={tubeBot - fillY + colW} rx={colW / 2} fill={`url(#${id}g)`} />
              <circle cx={cx} cy={bulbY} r={bulbR - tubeW * 0.35} fill={TEMP_STOPS[0][1]} />
              <circle cx={cx} cy={bulbY} r={bulbR - tubeW * 0.35} fill={color} opacity={0.6} />
              <rect x={cx - tubeW / 2 + 2} y={tubeTop - tubeW / 2 + 3} width={tubeW - 4} height={tubeBot - tubeTop} rx={tubeW / 2 - 2} fill={`url(#${id}s)`} />
              <circle cx={cx - bulbR * 0.3} cy={bulbY - bulbR * 0.33} r={bulbR * 0.17} fill="#fff" opacity={0.35} />
              {minor.map((c) => (
                <line key={c} x1={cx + tubeW / 2 + 5} x2={cx + tubeW / 2 + 9} y1={yOf(c)} y2={yOf(c)} stroke="currentColor" strokeOpacity={0.18} strokeWidth={1.2} />
              ))}
              {marks.map(([c, label]) => (
                <g key={c}>
                  <line x1={cx + tubeW / 2 + 5} x2={cx + tubeW / 2 + 13} y1={yOf(c)} y2={yOf(c)} stroke="currentColor" strokeOpacity={0.4} strokeWidth={1.5} strokeLinecap="round" />
                  {fit.labels && <text x={cx + tubeW / 2 + 18} y={yOf(c) + 4} fill="currentColor" fillOpacity={0.45} fontSize={11.5}>{label}</text>}
                </g>
              ))}
            </svg>
          )}
          {/* Every line keeps to one line: on a narrow card what does not fit gives way whole (planThermometer).
              Out of sight it is still measured, for the plan to know whether it would fit. */}
          <div className="min-w-0 whitespace-nowrap" style={beside ? undefined : { position: 'absolute', visibility: 'hidden' }} aria-hidden={!beside || undefined}>
            <div ref={numberRef} className="tabular-nums w-max" style={{ fontSize: fit.numberPx, fontWeight: 300, lineHeight: 1, letterSpacing: '-0.03em' }}>
              <span data-testid={beside ? 'system-health-value' : undefined}>{face.value}</span>
              <span style={{ fontSize: '0.36em', opacity: TEXT_OPACITY.secondary, verticalAlign: '1.05em', marginLeft: '0.06em' }}>{face.unit}</span>
            </div>
            <div ref={wordRef} className="w-max" style={{ color, fontWeight: 600, fontSize: '0.95em', marginTop: '0.4em' }} data-testid={beside ? 'system-health-word' : undefined}>{face.word}</div>
            <div
              ref={detailsRef}
              className="w-max"
              style={{ fontSize: '0.72em', opacity: TEXT_OPACITY.dim, marginTop: '0.9em', lineHeight: 1.5, ...(fit.details ? {} : { position: 'absolute', visibility: 'hidden' }) }}
            >
              <div>{model.t('system-health.thermometer.warmFrom', { temp: model.tempDeg(TEMP_WARM_FROM_C) })}</div>
              <div>{model.t('system-health.thermometer.hotFrom', { temp: model.tempDeg(TEMP_HOT_FROM_C) })}</div>
              {highC != null && <div>{model.t('system-health.thermometer.high', { temp: model.tempDeg(highC) })}</div>}
            </div>
          </div>
        </div>
        {card.notice}
      </ViewParts>
      {card.overlay}
      {card.measures}
    </div>
  );
}

type Eyes = 'open' | 'closed' | 'squint' | 'tired';
type Mouth = 'smile' | 'wavy' | 'o' | 'flat';

const MOOD_LOOK: Record<HealthMood, { eyes: Eyes; mouth: Mouth; sweat?: boolean; steam?: boolean; bolt?: boolean; zzz?: boolean }> = {
  cool: { eyes: 'open', mouth: 'smile' },
  ok: { eyes: 'open', mouth: 'smile' },
  warm: { eyes: 'open', mouth: 'flat', sweat: true },
  hot: { eyes: 'squint', mouth: 'wavy', sweat: true, steam: true },
  power: { eyes: 'tired', mouth: 'flat', bolt: true },
  full: { eyes: 'open', mouth: 'o' },
  sleep: { eyes: 'closed', mouth: 'flat', zzz: true },
  quiet: { eyes: 'closed', mouth: 'flat' },
};

/** The concerns the Face calls running out of room, most serious first. */
const FILLING: readonly HealthConcern[] = ['storageAlmostFull', 'memoryAlmostFull', 'storageGettingFull', 'memoryGettingFull'];

function moodColor(mood: HealthMood, tempC: number | null, filling: HealthConcern | undefined): string {
  switch (mood) {
    case 'hot': return toneColor('hot');
    // Almost full is red, getting full amber, as on every other view.
    case 'full': return toneColor(filling === 'storageAlmostFull' || filling === 'memoryAlmostFull' ? 'hot' : 'warm');
    case 'warm': case 'power': return toneColor('warm');
    case 'sleep': case 'quiet': return toneColor('quiet');
    default: return toneColor(tempC != null ? temperatureTone(temperatureBand(tempC)) : 'ok');
  }
}

const INK = '#0b1220';

/** The chip character: a rounded square with pins down each side, and a face for its mood. Drawn on a 170 box. */
function ChipFace({ mood, color, size }: { mood: HealthMood; color: string; size: number }) {
  const id = `hs-face-${useId().replace(/:/g, '')}`;
  const look = MOOD_LOOK[mood];
  const eye = (x: number) => {
    if (look.eyes === 'closed') return <path d={`M${x - 9} 76q9 7 18 0`} stroke={INK} strokeWidth={4.5} fill="none" strokeLinecap="round" />;
    if (look.eyes === 'squint') return <path d={`M${x - 9} 72l18 6M${x - 9} 80l18-2`} stroke={INK} strokeWidth={4.5} fill="none" strokeLinecap="round" />;
    if (look.eyes === 'tired') {
      return (
        <g>
          <ellipse cx={x} cy={77} rx={7.5} ry={8} fill={INK} />
          <rect x={x - 11} y={66} width={22} height={9} fill={color} />
          <path d={`M${x - 10} 74h20`} stroke={INK} strokeWidth={3} strokeLinecap="round" />
        </g>
      );
    }
    return (
      <g>
        <ellipse cx={x} cy={76} rx={7.5} ry={9} fill={INK} />
        <circle cx={x + 2.5} cy={72.5} r={2.6} fill="#fff" />
      </g>
    );
  };
  const mouth = look.mouth === 'smile'
    ? <path d="M68 98q17 16 34 0" stroke={INK} strokeWidth={5} fill="none" strokeLinecap="round" />
    : look.mouth === 'wavy'
      ? <path d="M66 104q5-6 9 0t9 0 9 0 9 0" stroke={INK} strokeWidth={4.5} fill="none" strokeLinecap="round" />
      : look.mouth === 'o'
        ? <ellipse cx={85} cy={104} rx={7} ry={8} fill={INK} />
        : <path d="M72 104h26" stroke={INK} strokeWidth={5} strokeLinecap="round" />;
  return (
    <svg width={size} height={size} viewBox="0 0 170 170" style={{ display: 'block', overflow: 'visible' }} aria-hidden="true" data-testid={`system-health-face-${mood}`}>
      <defs>
        <radialGradient id={`${id}g`} cx="38%" cy="30%" r="80%">
          <stop offset="0" stopColor="#fff" stopOpacity={0.55} />
          <stop offset="0.45" stopColor="#fff" stopOpacity={0} />
        </radialGradient>
        <radialGradient id={`${id}h`} cx="50%" cy="50%" r="50%">
          <stop offset="0.5" stopColor={color} stopOpacity={0.32} />
          <stop offset="1" stopColor={color} stopOpacity={0} />
        </radialGradient>
      </defs>
      {/* A glow behind the chip: a radial gradient rather than a blur filter. */}
      <circle cx={85} cy={85} r={82} fill={`url(#${id}h)`} />
      {[52, 72, 92, 112].map((y) => (
        <g key={y} fill={color} opacity={0.55}>
          <rect x={18} y={y} width={14} height={6} rx={3} />
          <rect x={138} y={y} width={14} height={6} rx={3} />
        </g>
      ))}
      <rect x={30} y={30} width={110} height={110} rx={34} fill={color} />
      <rect x={30} y={30} width={110} height={110} rx={34} fill={`url(#${id}g)`} />
      {eye(66)}
      {eye(104)}
      <ellipse cx={52} cy={96} rx={8} ry={5} fill="#fff" opacity={0.25} />
      <ellipse cx={118} cy={96} rx={8} ry={5} fill="#fff" opacity={0.25} />
      {mouth}
      {look.sweat && <path d="M130 44q7 11 0 16q-7-5 0-16Z" fill="#bae6fd" stroke={INK} strokeWidth={2} />}
      {look.steam && (
        <g stroke="currentColor" strokeOpacity={0.7} strokeWidth={3.5} fill="none" strokeLinecap="round">
          <path d="M62 22q-6-7 0-13t0-13" />
          <path d="M85 20q-6-7 0-13t0-13" />
          <path d="M108 22q-6-7 0-13t0-13" />
        </g>
      )}
      {look.bolt && (
        <g transform="translate(122 108)">
          <circle r={17} fill={INK} opacity={0.9} />
          <path d="M2-11-7 2h7l-2 9 9-13h-7z" fill={color} />
        </g>
      )}
      {look.zzz && (
        <g fill="currentColor" fillOpacity={0.8} fontWeight={700}>
          <text x={128} y={36} fontSize={18}>z</text>
          <text x={142} y={22} fontSize={13}>z</text>
        </g>
      )}
    </svg>
  );
}

/** The least a face is drawn, in pixels: smaller it reads as a blob, and the word under it speaks alone. */
const FACE_LEAST_PX = 28;
/** The face's word ("Too hot!") at its own size and the least it shrinks to, in the card's ems, and its weight and spacing. */
const FACE_WORD_EM = { own: 1.15, least: 0.85 };
const FACE_WORD_STYLE: React.CSSProperties = { fontWeight: 500, letterSpacing: '-0.01em' };
/** The line under the word: its line height, and the most lines it takes. */
const FACE_SUB_LINE = 1.5;
const FACE_SUB_LINES = 2;

/** Every reading the Face sums up, ticked under "Also show" or not. */
const EVERY_READING = Object.keys(READING_ICON) as SystemHealthExtra[];

/**
 * For the kids: one friendly face that sums up every reading, the most
 * serious thing first, with a line saying how it feels. The face takes the
 * height the words under it leave, so it never reaches up over the header
 * (its steam included); on a short card the line under the word gives way
 * first, then the face, then the title over the word. Past that the Face
 * names the trouble as every other view does on a card this small ("Too
 * hot"), then shows the trouble's own icon (`planFace`).
 */
export function FaceView({ computer, readings, model, clock, fontPx }: HealthViewProps) {
  const [rootRef, root] = useElementBox();
  const [areaRef, area] = useElementBox();
  const [wordRef, wordBox] = useElementBox('border');
  const [subRef, subBox] = useElementBox('border');
  const [widestRef, widestPerPx] = useTypeWidth<HTMLDivElement>();
  const mood = healthMood(computer);
  const concerns = healthConcerns(computer);
  const filling = FILLING.find((c) => concerns.includes(c));
  const color = moodColor(mood, readings.tempC, filling);
  // On a card too small for its own words, the Face says what every other
  // view of this computer says there ("Too hot", "Power too weak", "Not
  // answering"), and past that shows the same icon. Null while all is well,
  // where a plain "Normal" alone says nothing and the chip stands for it.
  const notice = noticeFor(computer, EVERY_READING, model, clock);
  const temperature = model.face('temperature', readings);
  const alone = temperature ? wordInPlaceOfNotice(temperature, notice) : notice && { word: notice.short, tone: notice.tone };
  const trouble = alone && (notice != null || troubled(alone.tone)) ? alone : null;
  const said = useReadingWord({ word: trouble?.word ?? '', color: toneColor(trouble?.tone ?? 'ok'), fontPx, width: root.width });
  // With no notice the word is the temperature's own ("Warm"), so its icon is the thermometer.
  const bareIcon = trouble
    ? { icon: troubleIcon(Thermometer, notice, trouble.tone), color: toneColor(trouble.tone) }
    : { icon: Cpu, color };
  const temp = readings.tempC != null ? ` · ${model.tempDeg(readings.tempC)}${model.unitSymbol.slice(1)}` : '';
  let sub: string;
  switch (mood) {
    case 'sleep': sub = silenceOf(computer, model, clock)?.line ?? ''; break;
    case 'full':
      sub = filling === 'storageAlmostFull' || filling === 'storageGettingFull'
        ? model.t('system-health.face.subs.fullStorage', { size: model.bytes(readings.storageFree) })
        : filling === 'memoryAlmostFull' ? model.t('system-health.face.subs.fullMemory') : model.t('system-health.concerns.memoryGettingFull');
      break;
    case 'power': sub = model.t('system-health.face.subs.power'); break;
    case 'hot': sub = `${model.t('system-health.face.subs.hot')}${temp}`; break;
    default: sub = `${model.t(`system-health.face.subs.${mood}`)}${temp}`;
  }
  // The word shrinks to fit a narrow card ("Em plena forma"), and past its
  // least size takes the lines it needs, broken only between words.
  const says = model.t(`system-health.face.says.${mood}`);
  const wordFit = useFitLine({ text: says, room: area.width, fontPx, em: FACE_WORD_EM.own, leastEm: FACE_WORD_EM.least, style: FACE_WORD_STYLE });
  // The line under the word shrinks to fit a narrow card, and past its least
  // size takes two lines ("Dernier signe de vie il y a 24 minutes"), never
  // more: a line that needs three gives way whole.
  const subFit = useFitLine({ text: sub, room: area.width, fontPx, em: 0.75, leastEm: 0.62 });
  const subStyle: React.CSSProperties = { fontSize: subFit.px, lineHeight: FACE_SUB_LINE, ...(subFit.wraps ? {} : { whiteSpace: 'nowrap' }) };
  // Heights with the room above each, measured at the card's width, so what gives way never changes them.
  // A word wider than the card even at the least size is left out whole, never broken.
  const wordWhole = widestPerPx == null || widestPerPx * FACE_WORD_EM.least * fontPx <= area.width - 1;
  const wordPx = wordWhole ? wordBox.height : Infinity;
  const subLines = subFit.px > 0 ? Math.round(subBox.height / (subFit.px * FACE_SUB_LINE)) : 0;
  const subPx = subLines <= FACE_SUB_LINES ? subBox.height + 0.2 * subFit.px : Infinity;
  // The face takes what is left after the lines under it, and never all of
  // it: the glow needs room round it.
  const faceIn = (px: number) => Math.min(area.width * 0.72, px * 0.9);
  const shortPx = trouble && said.whole && said.height > 0 ? said.height : Infinity;
  // Before the card is measured: its title and its words, with no face yet.
  const plan = area.width > 0
    ? planFace({ height: area.height, title: FACE_TOP_EM * fontPx, width: root.width, word: wordPx, sub: subPx, short: shortPx, gap: 0.55 * wordFit.px, faceIn, leastFace: FACE_LEAST_PX })
    : { title: true, face: 0, word: true, sub: true, short: false, icon: false };
  // Under the title, or in the card's place with none.
  const shown = plan.title ? plan : { face: 0, word: false, sub: false, short: false };
  const wordStyle: React.CSSProperties = { ...FACE_WORD_STYLE, fontSize: wordFit.px, lineHeight: 1.5, color, ...(wordFit.wraps ? {} : { whiteSpace: 'nowrap' }) };
  const subLine = (
    <div className="text-center max-w-full" style={{ ...subStyle, opacity: TEXT_OPACITY.secondary, marginTop: '0.2em', ...(subFit.wraps ? clampLines(FACE_SUB_LINES) : {}) }} data-testid="system-health-face-line">
      {sub}
    </div>
  );

  return (
    <div ref={rootRef} className="flex flex-col h-full w-full relative" data-testid="system-health-face">
      <ViewParts hidden={!plan.title}>
        <Wash color={color} at="50% 35%" />
        <HealthHeader icon={Cpu} title={model.nameOf(computer)} />
        <div ref={areaRef} className="flex-1 min-h-0 flex flex-col items-center justify-center relative" style={{ marginTop: '0.4em' }}>
          {area.height > 0 && shown.face > 0 && <ChipFace mood={mood} color={color} size={shown.face} />}
          <div
            ref={wordRef}
            className="text-center max-w-full"
            style={{
              ...wordStyle, marginTop: shown.face > 0 ? '0.55em' : 0,
              ...(shown.word ? {} : { position: 'absolute', left: 0, right: 0, top: 0, visibility: 'hidden' }),
            }}
            aria-hidden={!shown.word || undefined}
            data-testid={shown.word ? 'system-health-word' : undefined}
          >
            {says}
          </div>
          {shown.sub && subLine}
          {shown.short && said.alone('system-health-words')}
          {/* The line under the word as it would wrap at the card's width, to count its lines. */}
          <div ref={subRef} aria-hidden="true" className="absolute text-center" style={{ ...subStyle, left: 0, right: 0, top: 0, visibility: 'hidden' }}>{sub}</div>
          {/* The word's longest word, to know it fits whole. */}
          <div ref={widestRef} aria-hidden="true" className="absolute w-max" style={{ ...FACE_WORD_STYLE, left: 0, top: 0, fontSize: FACE_WORD_EM.least * fontPx, visibility: 'hidden' }}>
            {says.split(/\s+/).map((word, i) => <div key={i} className="whitespace-nowrap">{word}</div>)}
          </div>
          {wordFit.measure}
          {subFit.measure}
        </div>
      </ViewParts>
      {!plan.title && (plan.word || plan.short || plan.icon) && (
        <BareCard>
          {plan.icon ? <TroubleIcon icon={bareIcon.icon} color={bareIcon.color} size={troubleIconPx(root.width, root.height, fontPx)} /> : plan.short ? said.alone('system-health-words') : (
            <div className="h-full flex flex-col items-center justify-center">
              <div className="text-center max-w-full" style={wordStyle} data-testid="system-health-word">{says}</div>
              {plan.sub && subLine}
            </div>
          )}
        </BareCard>
      )}
      {/* The word naming the trouble at the card's width, as every view measures it. */}
      {trouble && said.measure}
    </div>
  );
}

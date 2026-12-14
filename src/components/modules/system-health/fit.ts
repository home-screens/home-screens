/**
 * How each System Health view fits a card smaller than it was drawn for.
 * Pure: a view measures its box (and any part whose height depends only on
 * the card's width, such as a notice that wraps) and these decide which
 * parts keep their place. Each decision is made from measurements the
 * decision itself cannot change, so dropping a part never makes it come back
 * on the next layout. What gives way first is each view's least important
 * part, never the line that says something needs a look.
 */

export const TILE_GAP = 10;
/** The header's height and the room under it, in the card's ems. */
export const TILES_HEADER_EM = 0.78 * 1.4 + 0.85;
/** The power and time-on line: one line at 0.72em and the room above it. */
export const POWER_LINE_EM = 0.72 * 1.5 + 0.72 * 0.8;
/** The smallest tile that still says its name and number in words, in ems. */
const TEXT_TILE_EM = { height: 0.75 * 1.4 + 0.15 + 1.05 * 1.3 + 0.7, width: 6.5 };

export type TileLayout = 'stacked' | 'sideways' | 'text';

/**
 * The number over its word beside a small ring, in ems: its height, and the
 * least width with the tile's padding and the gap to the ring.
 */
const SIDE_COLUMN_EM = { height: 1.05 * 1.3 + 0.68 * 0.15 + 0.68 * 1.5, width: 2.7 + 1.2 + 0.6 };

/**
 * How a tile of this size draws: a ring with two lines under it, a small ring
 * with the number and its word beside it under the name (a notice took the
 * height), or its number in words; null when not even the words fit. `spare`
 * is the height the tile has past what that layout needs with its word on one
 * line, which a long word ("Quente demais") may take for a second line.
 */
function tileLayout(tileW: number, tileH: number, fontPx: number): { layout: TileLayout; ring: number; spare: number } | null {
  const stacked = Math.min(tileW - 16, tileH - 66);
  if (stacked >= 56) {
    const ring = Math.min(stacked, 150);
    return { layout: 'stacked', ring, spare: tileH - 66 - ring };
  }
  // The ring gives the number beside it the room it needs.
  const beside = Math.min(tileH - 34, tileW * 0.4, tileW - SIDE_COLUMN_EM.width * fontPx, 64);
  const column = SIDE_COLUMN_EM.height * fontPx;
  if (tileW >= 120 && beside >= 40 && tileH - 34 >= column) return { layout: 'sideways', ring: beside, spare: tileH - 34 - column };
  const text = TEXT_TILE_EM.height * fontPx;
  if (tileH >= text && tileW >= TEXT_TILE_EM.width * fontPx) return { layout: 'text', ring: 0, spare: tileH - text };
  return null;
}

export interface TilePlan {
  /** How many of the readings get a tile, from the first. */
  count: number;
  cols: number;
  rows: number;
  layout: TileLayout;
  ring: number;
  /** The height each tile has past what its layout needs, for a word that takes a second line. */
  spare: number;
  /** Whether the power and time-on line keeps its place under the tiles. */
  power: boolean;
}

/**
 * What a card of this size can draw without anything overlapping, giving way
 * in order: every tile in one row, or two rows of two when a row would make
 * them too thin to read; then the power and time-on line; then the last tiles.
 * Null when not one tile fits, which leaves the header and the notice.
 */
export function planTiles({ n, width, height, powerLine, fontPx }: {
  n: number;
  /** The room for the tiles with the power line in place, if there is one. */
  width: number;
  height: number;
  powerLine: boolean;
  fontPx: number;
}): TilePlan | null {
  if (n === 0) return { count: 0, cols: 1, rows: 1, layout: 'text', ring: 0, spare: 0, power: powerLine };
  const powerPx = powerLine ? POWER_LINE_EM * fontPx : 0;
  const tries: Array<{ count: number; power: boolean }> = [];
  if (powerLine) tries.push({ count: n, power: true });
  for (let count = n; count >= 1; count--) tries.push({ count, power: false });
  for (const { count, power } of tries) {
    const h = height + (powerLine && !power ? powerPx : 0);
    const wide = (width - TILE_GAP * (count - 1)) / count;
    const shapes = count > 2 && wide < 110 ? [2, count] : [count];
    for (const cols of shapes) {
      const rows = Math.ceil(count / cols);
      const fit = tileLayout((width - TILE_GAP * (cols - 1)) / cols, (h - TILE_GAP * (rows - 1)) / rows, fontPx);
      if (fit) return { count, cols, rows, power, ...fit };
    }
  }
  return null;
}

/** A gauge's header with the gap under it, in the card's ems. */
export const GAUGE_HEADER_EM = 0.78 * 1.4 + 0.3;

export type NoticeForm = 'full' | 'short';

/**
 * A notice's height whole and in its few words, as the browser measured them
 * at the card's width (so neither depends on what the card draws). A form
 * whose longest word is wider than the card even at its least size is
 * `Infinity`: it would have to break that word into pieces, so it never fits.
 */
export interface NoticeHeights {
  full: number;
  short: number;
}

/**
 * The reading in words (the number over its word), measured at the card's
 * width: its height with the number at its own size, with the number at its
 * least, and its word alone. `Infinity` where its word, or the number, is
 * wider than the card even at its least size.
 */
export interface WordsHeights {
  own: number;
  least: number;
  word: number;
}

/** What a card with a notice under it draws. */
export interface CardPlan {
  /** The view's own picture: a gauge's ring, a thermometer, the rows of a List, the tiles, the chart, the strip of hours. */
  body: boolean;
  /**
   * The reading in words in the body's place: at its own size, or with the
   * number smaller to fit the room, which only a card with no room for its
   * notice either gets; or, on a card too small even for that, the word
   * naming the trouble with no number. Null with the body, or on a card too
   * small for any of them.
   */
  words: 'own' | 'shrunk' | 'word' | null;
  /**
   * The notice whole or in its few words. Null with no notice, or on a card
   * with room only for the reading in words, where the word under the number
   * names what needs a look (`wordInPlaceOfNotice`).
   */
  notice: NoticeForm | null;
}

/**
 * The one order in which every System Health card with a notice gives way,
 * whatever its view:
 * 1. its picture with the whole notice, then with the notice in a few words;
 * 2. the reading in words in the picture's place, with the whole notice, then
 *    with the few words;
 * 3. the reading in words alone, its word naming the trouble ("181 °F Too
 *    hot", "Power too weak"), at its own size and then with the number
 *    smaller: on a card this small the number and its word matter more than
 *    the advice;
 * 4. only where even that does not fit, the word naming the trouble alone
 *    ("Power too weak", or "Not answering" for a computer gone quiet), then
 *    the notice in a few words alone, each only if it fits whole;
 * 5. else nothing under the header.
 * A notice is never cut at the card's foot or broken into pieces of words:
 * a form that would be is `Infinity` high, so it never fits. With no notice
 * the picture, then the words, then nothing.
 * `height` is the room under the header for the body (or the words) and the
 * notice; `body` says whether the picture fits a given height.
 */
export function planCard({ height, body, words, wordsAlone, notice, named = notice != null }: {
  height: number;
  body: (px: number) => boolean;
  /** The reading in words beside a notice, with its own word. */
  words: WordsHeights;
  /** The reading in words with no notice, its word naming the trouble. */
  wordsAlone: WordsHeights;
  notice: NoticeHeights | null;
  /**
   * Whether the word alone names a trouble, so it says something without its
   * number: with a notice, or for a computer gone quiet. A plain "Normal" alone does not.
   */
  named?: boolean;
}): CardPlan {
  const alone = (): CardPlan => {
    if (height >= wordsAlone.own) return { body: false, words: 'own', notice: null };
    if (height >= wordsAlone.least) return { body: false, words: 'shrunk', notice: null };
    if (named && height >= wordsAlone.word) return { body: false, words: 'word', notice: null };
    if (notice && notice.short <= height) return { body: false, words: null, notice: 'short' };
    return { body: false, words: null, notice: null };
  };
  if (!notice) return body(height) ? { body: true, words: null, notice: null } : alone();
  const forms: NoticeForm[] = ['full', 'short'];
  for (const form of forms) if (notice[form] <= height && body(height - notice[form])) return { body: true, words: null, notice: form };
  for (const form of forms) if (height - notice[form] >= words.own) return { body: false, words: 'own', notice: form };
  return alone();
}

/** Whether a gauge's ring fits a card this wide and `px` tall: it keeps at least its least size. */
export function gaugeRingFits(width: number, leastRing: number): (px: number) => boolean {
  return (px) => Math.min(width, px) >= leastRing;
}
/** The value inside a gauge's ring: its type as a share of the ring, and the widest it may be, also as a share. */
export const GAUGE_VALUE = { type: 0.27, room: 0.62 } as const;
/** The smallest ring a gauge draws, in pixels, however short its words, and the most the least may grow to. */
const GAUGE_RING_PX = { least: 88, most: 240 } as const;

/**
 * How far from a gauge ring's centre its inside reaches, clear of the
 * stroke and of the knob's rim, as `ArcGauge` draws a ring of this size.
 */
function ringInside(size: number): number {
  const stroke = Math.max(4, size * 0.055);
  return size / 2 - Math.max(4, size * 0.03) - stroke - Math.max(1.5, stroke * 0.2) - Math.max(1, stroke * 0.11);
}

/** A line of words under a gauge's value: its width and its height with the room above it, in pixels. */
export interface RingLine {
  width: number;
  height: number;
}

/**
 * Whether the lines under a value of `valuePx`, the whole stack centred in a
 * ring of `size`, keep every corner inside it, where neither the arc nor the
 * knob can cross them. A hot reading puts the knob beside the word.
 */
export function linesFitRing(size: number, valuePx: number, under: readonly RingLine[]): boolean {
  const inside = ringInside(size);
  let bottom = (valuePx - under.reduce((sum, line) => sum + line.height, 0)) / 2;
  for (const line of under) {
    bottom += line.height;
    if (Math.hypot(line.width / 2, bottom) > inside) return false;
  }
  return true;
}

/**
 * The smallest ring that holds its value and the lines under it (the word,
 * and for a quiet computer "Not answering") clear of the arc and the knob.
 * The lines are measured at their least type sizes, which they keep on any
 * ring this small, so a longer word ("Quente demais") asks for a wider ring.
 */
export function gaugeLeastRing(valueWidthPerPx: number | null, under: readonly RingLine[]): number {
  for (let size = GAUGE_RING_PX.least; size < GAUGE_RING_PX.most; size += 2) {
    const valuePx = Math.min(size * GAUGE_VALUE.type, valueWidthPerPx ? (size * GAUGE_VALUE.room) / valueWidthPerPx : Infinity);
    if (linesFitRing(size, valuePx, under)) return size;
  }
  return GAUGE_RING_PX.most;
}

/** A thermometer's header with the gap under it, in the card's ems. */
export const THERMO_TOP_EM = 0.78 * 1.4 + 0.75;

/**
 * Whether a thermometer drawing fits `px` of height: at least its least
 * height, and with its reading beside it at that height (`planThermometer`'s
 * column), since a thermometer with no number says less than the number and
 * its word.
 */
export function thermometerFits(readsBeside: (drawingPx: number) => boolean): (px: number) => boolean {
  return (px) => px >= THERMO_LEAST_PX && readsBeside(px);
}

/** The List's header with the gap under it, in the card's ems. */
export const LIST_TOP_EM = 0.78 * 1.4 + 0.4;
/** One row of the List, in the card's ems: its padding, then its name over its word (at line height 1.5). */
const LIST_ROW_EM = 0.45 * 2 + 0.85 * 1.5 + 0.68 * (0.1 + 1.5);
/**
 * The narrowest List whose rows read, in the card's ems: the icon, the gaps
 * and the number take about six and a half, and the name and word need about
 * five and a half more ("Temperature" over "Too hot"). Narrower, the reading
 * in words takes the rows' place.
 */
const LIST_ROWS_FROM_EM = 12;

/** Whether a List's rows fit a card this wide and `px` tall: at least its first row, whole. */
export function listRowsFit(width: number, fontPx: number): (px: number) => boolean {
  return (px) => width >= LIST_ROWS_FROM_EM * fontPx && px >= LIST_ROW_EM * fontPx;
}

/** The reading beside the thermometer at its own size, and the smallest it may shrink to on a narrow card, in the card's ems. */
const THERMO_NUMBER_EM = { full: 3.2, least: 1.4 };
/** The room the scale's labels take beside the tube, in pixels, and what is left of it without them. */
export const THERMO_LABELS_PX = { with: 52, without: 14 };
/** Below this height the thermometer is too short to read, so the card keeps only its words. */
export const THERMO_LEAST_PX = 72;
/** The word under the reading, and the three lines under that, in the card's ems. */
const THERMO_WORD_EM = 0.95 * 1.5 + 0.95 * 0.4;
const THERMO_DETAILS_EM = 0.72 * 0.9 + 0.72 * 1.5 * 3;

/**
 * What fits beside a thermometer of this size, giving way in order: the lines
 * about the bands and today's high, then the scale's labels, then the size of
 * the reading, down to a least size; past that the reading goes and the
 * thermometer keeps its scale. All widths are as the browser measured them.
 */
export function planThermometer({ width, height, svgWidth, gapPx, fontPx, numberPerPx, wordPx, detailsPx }: {
  /** The room for the drawing and the words side by side. */
  width: number;
  height: number;
  /** The drawing's width with and without its scale labels. */
  svgWidth: { labels: number; bare: number };
  gapPx: number;
  fontPx: number;
  /** The reading's width for each pixel of its type, or null before it is measured. */
  numberPerPx: number | null;
  wordPx: number;
  detailsPx: number;
}): { labels: boolean; column: boolean; numberPx: number; details: boolean } {
  const full = THERMO_NUMBER_EM.full * fontPx;
  if (numberPerPx == null) return { labels: true, column: true, numberPx: full, details: true };
  // The words stand in a column as tall as the drawing, the reading over its word.
  const byHeight = height - THERMO_WORD_EM * fontPx;
  for (const labels of [true, false]) {
    const room = width - (labels ? svgWidth.labels : svgWidth.bare) - gapPx;
    const numberPx = Math.min(full, room / numberPerPx, byHeight);
    if (numberPx >= THERMO_NUMBER_EM.least * fontPx && wordPx <= room) {
      const tallEnough = height >= (THERMO_NUMBER_EM.full + THERMO_WORD_EM + THERMO_DETAILS_EM) * fontPx;
      return { labels, column: true, numberPx, details: numberPx >= full && detailsPx <= room && tallEnough };
    }
  }
  return { labels: true, column: false, numberPx: full, details: false };
}

/** The parts of the Hour by hour card, in the card's ems: what each takes with the room above it. */
const HOURS_EM = {
  header: 0.78 * 1.4,
  value: 0.5 + 2.2,
  bars: 0.7 + 2.2,
  axis: 0.66 * 0.45 + 0.66 * 1.5,
  summary: 0.8 * 0.6 + 0.8 * 1.5,
};

/**
 * Which parts of the Hour by hour card a box this tall has room for. The
 * strip of hours is the view and always stays. The hour labels give way
 * first, then the line saying how the day went, then the reading above the
 * strip. A notice in the bottom line's place (a computer that has gone quiet)
 * never gives way; its height is passed in, since it can wrap.
 */
export function planHours(heightPx: number, fontPx: number, noticePx: number | null): { value: boolean; axis: boolean; bottom: boolean } {
  const em = (n: number) => n * fontPx;
  const show = { value: true, axis: true, bottom: true };
  let used = em(HOURS_EM.header + HOURS_EM.bars + HOURS_EM.value + HOURS_EM.axis) + (noticePx ?? em(HOURS_EM.summary));
  if (used > heightPx) { show.axis = false; used -= em(HOURS_EM.axis); }
  if (used > heightPx && noticePx == null) { show.bottom = false; used -= em(HOURS_EM.summary); }
  if (used > heightPx) show.value = false;
  return show;
}

/** The Hour by hour card's header, in the card's ems. */
export const HOURS_TOP_EM = HOURS_EM.header;
/** The strip of hours at its least, with the room above it, in the card's ems: below this it is not a strip. */
const HOURS_STRIP_LEAST_EM = 0.7 + 1;

/** Whether the strip of hours fits `px` of height under the header. */
export function hoursStripFits(fontPx: number): (px: number) => boolean {
  return (px) => px >= HOURS_STRIP_LEAST_EM * fontPx;
}

/** The Chart's header and the gap under it, in the card's ems. */
export const CHART_TOP_EM = 0.78 * 1.4 + 0.5;
/**
 * The least a line chart is drawn, with the gap above it, in the card's ems:
 * shorter, it is a squiggle, and the reading in words says more.
 */
const CHART_LINE_LEAST_EM = 0.6 + 3;

/**
 * Whether the Chart fits `px` of height under its header: the reading with its
 * word on one line, the high and low (measured, as they wrap under it on a
 * narrow card), and the line at its least height. `bottomPx` is the window's
 * label under the line, which a notice takes the place of.
 */
export function chartFits({ width, readingWidth, topPx, bottomPx, fontPx }: {
  width: number;
  readingWidth: number;
  topPx: number;
  bottomPx: number;
  fontPx: number;
}): (px: number) => boolean {
  return (px) => readingWidth <= width && px >= topPx + CHART_LINE_LEAST_EM * fontPx + bottomPx;
}

/**
 * Below this width, in the card's ems, the Every display rows drop their
 * temperature bar so the display's name keeps room beside the numbers.
 */
export const DISPLAYS_BAR_FROM_EM = 20;

/** Heights of the view's parts, in the card's ems, each with the room above it. */
const DISPLAYS_EM = {
  header: 0.78 * 1.4,
  /** The headline's icon, and its title line with the room under it for the summary. */
  icon: 0.65 + 2.3,
  title: 0.65 + 1.2 * 1.5 + 0.72 * 0.15,
  columns: 0.6 + 0.66 * 1.5,
  row: 0.35 + 0.55 * 2 + 0.86 * 1.5 + 0.67 * 0.1 + 0.67 * 1.5,
  more: 0.72 * 1.5 + 0.72 * 0.3,
};

/**
 * What a card this tall keeps above its rows so that at least one row fits:
 * the column labels give way first, then the summary under the headline.
 */
export function planDisplays(heightPx: number, fontPx: number, summaryPx: number, displays: number): { columns: boolean; summary: boolean } {
  const em = (n: number) => n * fontPx;
  const headlineWith = (summary: boolean) => Math.max(em(DISPLAYS_EM.icon), summary && summaryPx > 0 ? em(DISPLAYS_EM.title) + summaryPx : 0);
  const need = em(DISPLAYS_EM.row + (displays > 1 ? DISPLAYS_EM.more : 0));
  const room = (summary: boolean, columns: boolean) => heightPx - em(DISPLAYS_EM.header) - headlineWith(summary) - (columns ? em(DISPLAYS_EM.columns) : 0);
  if (room(true, true) >= need) return { columns: true, summary: true };
  if (room(true, false) >= need) return { columns: false, summary: true };
  return { columns: false, summary: false };
}

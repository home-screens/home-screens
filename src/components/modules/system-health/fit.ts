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
 * The reading in words, measured at the card's width: the number over its
 * word with the number at its own size and at its least; the number beside
 * its word on one line, for a card wide enough and too short for the two
 * lines; and its word alone. `Infinity` where its word, or the number, is
 * wider than the card even at its least size.
 */
export interface WordsHeights {
  own: number;
  least: number;
  row: number;
  word: number;
}

/** How the reading in words is drawn: see `WordsHeights`; `shrunk` is the number over its word at less than its own size. */
export type WordsForm = 'own' | 'shrunk' | 'row' | 'word';

/** What a card draws. */
export interface CardPlan {
  /**
   * Whether the title across the top (an icon and a name) keeps its place.
   * It is the first thing to give way: on a card with no room for it and any
   * of the reading, the reading takes the whole card.
   */
  title: boolean;
  /** The view's own picture: a gauge's ring, a thermometer, the rows of a List, the tiles, the chart, the strip of hours. */
  body: boolean;
  /**
   * The reading in words in the body's place: at its own size, or with the
   * number smaller to fit the room, which only a card with no room for its
   * notice either gets; then the number beside its word on one line; or, on
   * a card too small even for that, the word naming the trouble with no
   * number. Null with the body, or on a card too small for any of them.
   */
  words: WordsForm | null;
  /**
   * The notice whole or in its few words. Null with no notice, or on a card
   * with room only for the reading in words, where the word under the number
   * names what needs a look (`wordInPlaceOfNotice`).
   */
  notice: NoticeForm | null;
  /** On a card too small for any words, a whole icon in the colour of the trouble (or of the reading), as a Compact chip draws it. */
  icon: boolean;
}

/** The smallest icon a card too small for words draws, in pixels; smaller, the card is left empty rather than show a speck. */
export const ICON_LEAST_PX = 18;

/**
 * The one order in which every System Health card gives way, whatever its
 * view:
 * 1. its picture with the whole notice, then with the notice in a few words;
 * 2. the reading in words in the picture's place, with the whole notice, then
 *    with the few words;
 * 3. the reading in words alone, its word naming the trouble ("181 °F Too
 *    hot", "Power too weak"), at its own size, then with the number smaller,
 *    then with the number beside the word on one line: on a card this small
 *    the number and its word matter more than the advice;
 * 4. only where even that does not fit, the word naming the trouble alone
 *    ("Power too weak", or "Not answering" for a computer gone quiet), then
 *    the notice in a few words alone, each only if it fits whole;
 * 5. the title gives way wherever the whole card holds more of the reading
 *    than the room under it does: the number where only its word fitted
 *    under the title, the word where only the notice did, anything where
 *    nothing did (steps 2 to 4 tried in the whole card);
 * 6. else a whole icon in the trouble's colour (`iconFits`), with no title;
 * 7. else nothing at all.
 * A notice is never cut at the card's foot or broken into pieces of words:
 * a form that would be is `Infinity` high, so it never fits. With no notice
 * the picture, then the words, then the icon. A title is kept only above
 * something of the reading, so a card never shows its name and nothing else.
 * `height` is the room under the title for the body (or the words) and the
 * notice, and `title` the height the title takes with the gap under it (0
 * for a view with none); `body` says whether the picture fits a given height.
 */
export function planCard({ height, title = 0, iconFits = false, body, words, wordsAlone, notice, named = notice != null }: {
  height: number;
  title?: number;
  /** Whether a whole icon of at least `ICON_LEAST_PX` fits the card. */
  iconFits?: boolean;
  body: (px: number) => boolean;
  /** The reading in words beside a notice, with its own word. */
  words: WordsHeights;
  /** The reading in words with no notice, its word naming the trouble. */
  wordsAlone: WordsHeights;
  notice: NoticeHeights | null;
  /**
   * Whether the word alone names a trouble, so it says something without its
   * number: with a notice, a hot or warm word, or for a computer gone quiet.
   * A plain "Normal" alone does not.
   */
  named?: boolean;
}): CardPlan {
  type Under = Pick<CardPlan, 'body' | 'words' | 'notice'>;
  const under = (room: number, picture: (px: number) => boolean): Under => {
    const alone = (): Under => {
      if (room >= wordsAlone.own) return { body: false, words: 'own', notice: null };
      if (room >= wordsAlone.least) return { body: false, words: 'shrunk', notice: null };
      if (room >= wordsAlone.row) return { body: false, words: 'row', notice: null };
      if (named && room >= wordsAlone.word) return { body: false, words: 'word', notice: null };
      if (notice && notice.short <= room) return { body: false, words: null, notice: 'short' };
      return { body: false, words: null, notice: null };
    };
    if (!notice) return picture(room) ? { body: true, words: null, notice: null } : alone();
    const forms: NoticeForm[] = ['full', 'short'];
    for (const form of forms) if (notice[form] <= room && picture(room - notice[form])) return { body: true, words: null, notice: form };
    for (const form of forms) if (room - notice[form] >= words.own) return { body: false, words: 'own', notice: form };
    return alone();
  };
  /** How much of the reading a plan shows: the picture, the number, its word alone, the few words of the notice, nothing. */
  const shows = (p: Under) => (p.body ? 4 : p.words && p.words !== 'word' ? 3 : p.words ? 2 : p.notice ? 1 : 0);
  const titled = under(height, body);
  // The picture never goes without its title; the words may.
  const bare = title > 0 ? under(height + title, () => false) : titled;
  if (shows(titled) === 0 && shows(bare) === 0) return { title: false, body: false, words: null, notice: null, icon: iconFits };
  if (shows(titled) >= shows(bare)) return { title: title > 0, ...titled, icon: false };
  return { title: false, ...bare, icon: false };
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
 * never gives way; its height is passed in, since it can wrap. The hour
 * labels and the line under the strip are left out whole on a card too
 * narrow for them on one line (`wide`), as measured, rather than run
 * together or cut.
 */
export function planHours(heightPx: number, fontPx: number, noticePx: number | null, wide: { axis: boolean; summary: boolean } = { axis: true, summary: true }): { value: boolean; axis: boolean; bottom: boolean } {
  const em = (n: number) => n * fontPx;
  const show = { value: true, axis: wide.axis, bottom: noticePx != null || wide.summary };
  let used = em(HOURS_EM.header + HOURS_EM.bars + HOURS_EM.value) + (show.axis ? em(HOURS_EM.axis) : 0) + (noticePx ?? (show.bottom ? em(HOURS_EM.summary) : 0));
  if (used > heightPx && show.axis) { show.axis = false; used -= em(HOURS_EM.axis); }
  if (used > heightPx && noticePx == null && show.bottom) { show.bottom = false; used -= em(HOURS_EM.summary); }
  if (used > heightPx) show.value = false;
  return show;
}

/** The Hour by hour card's header and the gap under it, in the card's ems. */
export const HOURS_TOP_EM = HOURS_EM.header + 0.5;
/**
 * The strip of hours at its least, with the room above it past the gap under
 * the header, in the card's ems: below this it is not a strip.
 */
const HOURS_STRIP_LEAST_EM = 0.7 + 1 - 0.5;
/** The strip's 24 cells: the narrowest each may be, and the gap between them at its most and its least, in pixels. */
const HOURS_CELL = { leastPx: 3, gapPx: { most: 4, least: 1 } } as const;

/** The gap between the strip's cells on a strip this wide: 4 px where there is room, closing up to 1 px on a narrow card. */
export function hoursGap(width: number): number {
  const room = Math.floor((width - 24 * HOURS_CELL.leastPx) / 23);
  return Math.max(HOURS_CELL.gapPx.least, Math.min(HOURS_CELL.gapPx.most, room));
}

/**
 * Whether the strip of hours fits `px` of height under the header on a card
 * this wide: its 24 cells each at least 3 px with a gap between them, and
 * the reading over it (the number and its word, `valueWidth` as measured) on
 * one line. On a narrower card the reading in words takes its place.
 */
export function hoursStripFits({ width, valueWidth, fontPx }: { width: number; valueWidth: number; fontPx: number }): (px: number) => boolean {
  const stripLeast = 24 * HOURS_CELL.leastPx + 23 * HOURS_CELL.gapPx.least;
  return (px) => width >= stripLeast && valueWidth <= width && px >= HOURS_STRIP_LEAST_EM * fontPx;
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
/**
 * The narrowest card that lists the displays, in its ems: a row without its
 * bar takes about eleven and a half for its dot, numbers, bolt, gaps and
 * padding, and the name needs some left. Narrower, the headline alone says
 * how they are.
 */
const DISPLAYS_ROWS_FROM_EM = 15;

/** The Every display header and the gap under it, over the headline, in the card's ems. */
export const DISPLAYS_TOP_EM = 0.78 * 1.4 + 0.65;

/** Heights of the view's parts under the headline, in the card's ems, each with the room above it. */
const DISPLAYS_EM = {
  columns: 0.6 + 0.66 * 1.5,
  row: 0.35 + 0.55 * 2 + 0.86 * 1.5 + 0.67 * 0.1 + 0.67 * 1.5,
  more: 0.72 * 1.5 + 0.72 * 0.3,
};

/**
 * What a card keeps above its rows so that at least one row fits under the
 * headline, in `px` under the header: the column labels give way first, then
 * the summary under the headline. Null on a card too narrow for a row
 * (`DISPLAYS_ROWS_FROM_EM`) or too short for one, where the headline takes
 * the card. `headline` is its height as measured, with its summary and without.
 */
export function planDisplays({ px, width, fontPx, headline, displays }: {
  px: number;
  width: number;
  fontPx: number;
  headline: { summary: number; bare: number };
  displays: number;
}): { columns: boolean; summary: boolean } | null {
  if (width < DISPLAYS_ROWS_FROM_EM * fontPx) return null;
  const em = (n: number) => n * fontPx;
  const need = em(DISPLAYS_EM.row + (displays > 1 ? DISPLAYS_EM.more : 0));
  const room = (summary: boolean, columns: boolean) => px - (summary ? headline.summary : headline.bare) - (columns ? em(DISPLAYS_EM.columns) : 0);
  if (room(true, true) >= need) return { columns: true, summary: true };
  if (room(true, false) >= need) return { columns: false, summary: true };
  if (room(false, false) >= need) return { columns: false, summary: false };
  return null;
}

/**
 * Whether a Compact chip (its icon in a circle, the number over its word
 * beside it) fits a card this wide, as measured with no further readings:
 * narrower, the reading in words takes its place rather than be cut at the
 * card's edge. A chip is a strip, so on a short card it may reach into the
 * card's padding, as it always has; only its width is asked.
 */
export function compactChipFits(width: number, chipWidth: number): (px: number) => boolean {
  return () => chipWidth > 0 && chipWidth <= width;
}

/** The Big number view's number: its line height, and the least it is drawn, in pixels. */
export const NUMBER_LINE_HEIGHT = 0.95;
export const NUMBER_LEAST_PX = 18;

/** The size of the Big number view's number in `px` of height left by its word, on a card this wide: as tall as it can be, as wide as the card lets it. */
export function bigNumberPx(px: number, width: number, widthPerPx: number): number {
  return Math.min(px / NUMBER_LINE_HEIGHT - 2, (width * 0.97) / widthPerPx);
}

/**
 * Whether the Big number view's number and its word fit `px` of height under
 * its name on a card this wide: the word whole (on as many lines as it needs,
 * each word whole, `wordPx` as measured) and the number at least its least
 * size in what is left, in both directions.
 */
export function bigNumberFits({ width, widthPerPx, wordPx }: { width: number; widthPerPx: number | null; wordPx: number }): (px: number) => boolean {
  return (px) => widthPerPx != null && wordPx < Infinity && bigNumberPx(px - wordPx, width, widthPerPx) >= NUMBER_LEAST_PX;
}

/** The Face's header and the gap under it, in the card's ems. */
export const FACE_TOP_EM = 0.78 * 1.4 + 0.4;

/**
 * What a Face card draws: the face this many pixels across (0 for none), its
 * word, the line under it, the word naming the trouble in their place
 * (`short`), and the title over them.
 */
export interface FacePlan {
  title: boolean;
  face: number;
  word: boolean;
  sub: boolean;
  short: boolean;
  icon: boolean;
}

/**
 * The Face's order, the shared one in its own parts: under the title, the
 * face with the word and the line under it, then without the line, then the
 * word and the line with no face, then the word alone. Where not even the
 * word fits under the title, the title gives way and the word (with its line
 * if there is room) takes the whole card. Where the face's word does not fit
 * at all, the word naming the trouble ("Too hot", "Power too weak", "Not
 * answering"), as every other view says it on a card this small, under the
 * title where it fits there and else alone; then a whole icon; then nothing.
 * `word`, `sub` and `short` are their heights as measured at the card's
 * width (`Infinity` where they cannot be drawn whole, and `short` where all
 * is well), `gap` the room between the face and the word, `faceIn` the
 * face's size in a height.
 */
export function planFace({ height, title, width, word, sub, short, gap, faceIn, leastFace }: {
  height: number;
  title: number;
  width: number;
  word: number;
  sub: number;
  short: number;
  gap: number;
  faceIn: (px: number) => number;
  leastFace: number;
}): FacePlan {
  const under = (h: number, faces: boolean): Pick<FacePlan, 'face' | 'word' | 'sub'> | null => {
    if (faces && faceIn(h - word - gap - sub) >= leastFace) return { face: faceIn(h - word - gap - sub), word: true, sub: true };
    if (faces && faceIn(h - word - gap) >= leastFace) return { face: faceIn(h - word - gap), word: true, sub: false };
    if (h >= word + sub) return { face: 0, word: true, sub: true };
    if (h >= word) return { face: 0, word: true, sub: false };
    return null;
  };
  const titled = under(height, true);
  if (titled) return { title: true, ...titled, short: false, icon: false };
  const bare = under(height + title, false);
  if (bare) return { title: false, ...bare, short: false, icon: false };
  const none = { face: 0, word: false, sub: false };
  if (height >= short) return { title: true, ...none, short: true, icon: false };
  if (height + title >= short) return { title: false, ...none, short: true, icon: false };
  return { title: false, ...none, short: false, icon: Math.min(width, height + title) >= ICON_LEAST_PX };
}

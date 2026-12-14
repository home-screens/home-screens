import { describe, it, expect } from 'vitest';
import {
  THERMO_LEAST_PX, chartFits, gaugeLeastRing, gaugeRingFits, hoursStripFits, linesFitRing, listRowsFit,
  planCard, planDisplays, planHours, planThermometer, planTiles, thermometerFits,
} from '../fit';

const FONT = 16;

describe('planTiles', () => {
  it('keeps every tile and the power line on a card with room for them', () => {
    // The mockup's 560 x 254 card less its padding.
    expect(planTiles({ n: 4, width: 526, height: 190 - 31 - 26.5, powerLine: true, fontPx: FONT }))
      .toMatchObject({ count: 4, cols: 4, rows: 1, power: true, layout: 'stacked' });
  });

  it('drops the power line before any tile', () => {
    // 300 x 120: no room under two short tiles for the power line as well.
    const plan = planTiles({ n: 4, width: 266, height: 86 - 31 - 26.5, powerLine: true, fontPx: FONT });
    expect(plan).toMatchObject({ power: false, layout: 'text' });
    expect(plan!.count).toBeGreaterThan(0);
  });

  it('drops the last tiles when even one row of words is too cramped for all four', () => {
    const plan = planTiles({ n: 4, width: 386, height: 70, powerLine: false, fontPx: FONT });
    expect(plan).toMatchObject({ count: 3, cols: 3, rows: 1, layout: 'text' });
  });

  it('gives up on tiles, leaving the header and the notice, when not one fits', () => {
    // A notice took nearly all of a 300 x 120 card.
    expect(planTiles({ n: 4, width: 266, height: 13, powerLine: true, fontPx: FONT })).toBeNull();
  });

  it('never lays a tile out below the size its ring or its words need', () => {
    for (const width of [120, 200, 300, 420, 560]) {
      for (const height of [30, 60, 90, 140, 200]) {
        const plan = planTiles({ n: 4, width, height, powerLine: true, fontPx: FONT });
        if (!plan) continue;
        const tileW = (width - 10 * (plan.cols - 1)) / plan.cols;
        const tileH = (height + (plan.power ? 0 : (0.72 * 1.5 + 0.72 * 0.8) * FONT) - 10 * (plan.rows - 1)) / plan.rows;
        if (plan.layout === 'text') {
          expect(tileW).toBeGreaterThanOrEqual(6.5 * FONT);
          expect(tileH).toBeGreaterThanOrEqual(3.2 * FONT);
        } else {
          expect(plan.ring).toBeGreaterThanOrEqual(40);
          expect(plan.ring).toBeLessThanOrEqual(tileW);
        }
      }
    }
  });
});

describe('planTiles beside a notice', () => {
  it('puts a small ring beside the number, leaving the number the room it needs', () => {
    // The mockup's 560 x 254 card with the weak power notice under it.
    const plan = planTiles({ n: 4, width: 526, height: 190 - 31 - 47 - 26.5, powerLine: true, fontPx: FONT });
    expect(plan).toMatchObject({ layout: 'sideways', cols: 4 });
    const tileW = (526 - 30) / 4;
    expect(tileW - plan!.ring).toBeGreaterThanOrEqual(4.5 * FONT);
  });
});

describe('the gauge ring', () => {
  // "Too hot" at 11 px, 600 weight, and its room above, as the ring draws it.
  const word = { width: 40, height: 11 * 1.6 };
  const quiet = { width: 66, height: 10 * 1.45 };

  it('says a hot word crosses the knob in the 66 px ring a crowded card used to draw', () => {
    expect(linesFitRing(66, 66 * 0.27, [word])).toBe(false);
  });

  it('gives a least ring that holds its lines, where a ring one step smaller does not', () => {
    for (const under of [[word], [{ ...word, width: 75 }], [word, quiet]]) {
      const least = gaugeLeastRing(2.4, under);
      expect(least).toBeGreaterThanOrEqual(88);
      expect(linesFitRing(least, Math.min(least * 0.27, (least * 0.62) / 2.4), under)).toBe(true);
      if (least > 88) expect(linesFitRing(least - 2, Math.min((least - 2) * 0.27, ((least - 2) * 0.62) / 2.4), under)).toBe(false);
    }
  });

  it('asks a longer word, or a quiet line under it, for a wider ring', () => {
    const plain = gaugeLeastRing(2.4, [word]);
    expect(gaugeLeastRing(2.4, [{ ...word, width: 75 }])).toBeGreaterThan(plain);
    expect(gaugeLeastRing(2.4, [word, quiet])).toBeGreaterThan(plain);
  });
});

describe('planCard', () => {
  /** The reading in words: with the number at its own size, at its least, and its word alone. */
  const WORDS = { own: 52, least: 40, word: 22 };
  const ring = gaugeRingFits(124, 92);

  it('keeps the picture and the whole notice on a card with room for both', () => {
    expect(planCard({ height: 284, body: gaugeRingFits(306, 92), words: WORDS, wordsAlone: WORDS, notice: { full: 72, short: 39 } }))
      .toEqual({ body: true, words: null, notice: 'full' });
  });

  it('shortens the notice to keep the picture: a 200 x 200 card with German heat advice', () => {
    expect(planCard({ height: 141.7, body: gaugeRingFits(164, 92), words: WORDS, wordsAlone: WORDS, notice: { full: 88, short: 39 } }))
      .toEqual({ body: true, words: null, notice: 'short' });
  });

  it('puts the reading in words in the picture\'s place on a 160 x 160 card with a notice, never under it', () => {
    expect(planCard({ height: 101.7, body: ring, words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 39 } }))
      .toEqual({ body: false, words: 'own', notice: 'short' });
  });

  it('keeps the whole notice under the words when it fits there', () => {
    expect(planCard({ height: 141.7, body: gaugeRingFits(164, 124), words: WORDS, wordsAlone: WORDS, notice: { full: 88, short: 39 } }))
      .toEqual({ body: false, words: 'own', notice: 'full' });
  });

  it('keeps the number and its word over the advice on a 120 x 120 card, where both do not fit', () => {
    expect(planCard({ height: 63.7, body: gaugeRingFits(86, 92), words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 39 } }))
      .toEqual({ body: false, words: 'own', notice: null });
  });

  it('makes the number smaller before it gives up the number', () => {
    expect(planCard({ height: 45, body: ring, words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 30 } }))
      .toEqual({ body: false, words: 'shrunk', notice: null });
  });

  it('keeps the word naming the trouble over a short notice that does not fit: a 90 x 90 Gauge with a power notice', () => {
    // 56 x 33.7 under the header: "Power too weak" alone fits, the number over it does not, and the short notice would be cut.
    expect(planCard({ height: 33.7, body: gaugeRingFits(56, 92), words: WORDS, wordsAlone: { own: Infinity, least: 38.5, word: 22.3 }, notice: { full: 208, short: 78.7 } }))
      .toEqual({ body: false, words: 'word', notice: null });
  });

  it('keeps the notice in a few words alone only on a card too small even for the word', () => {
    expect(planCard({ height: 20, body: ring, words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 18 } }))
      .toEqual({ body: false, words: null, notice: 'short' });
  });

  it('never picks a notice that would break a word, and shows the words in its place', () => {
    // A notice 90 px wide cannot hold "abzukühlen." whole: both forms are Infinity high.
    expect(planCard({ height: 160, body: () => false, words: WORDS, wordsAlone: WORDS, notice: { full: Infinity, short: Infinity } }))
      .toEqual({ body: false, words: 'own', notice: null });
    expect(planCard({ height: 30, body: () => false, words: WORDS, wordsAlone: WORDS, notice: { full: Infinity, short: Infinity } }))
      .toEqual({ body: false, words: 'word', notice: null });
  });

  it('shows a word alone only where it names a trouble', () => {
    // A plain "Normal" with no number says nothing; a quiet computer's "Not answering" does.
    expect(planCard({ height: 30, body: ring, words: WORDS, wordsAlone: WORDS, notice: null }))
      .toEqual({ body: false, words: null, notice: null });
    expect(planCard({ height: 30, body: ring, words: WORDS, wordsAlone: WORDS, notice: null, named: true }))
      .toEqual({ body: false, words: 'word', notice: null });
  });

  it('with no notice: the picture, then the words, then nothing', () => {
    expect(planCard({ height: 200, body: gaugeRingFits(164, 92), words: WORDS, wordsAlone: WORDS, notice: null })).toEqual({ body: true, words: null, notice: null });
    expect(planCard({ height: 60, body: ring, words: WORDS, wordsAlone: WORDS, notice: null })).toEqual({ body: false, words: 'own', notice: null });
    expect(planCard({ height: 10, body: ring, words: WORDS, wordsAlone: WORDS, notice: null })).toEqual({ body: false, words: null, notice: null });
  });

  it('never gives a part more height than the card has, and lets the notice go only for the words', () => {
    for (const width of [56, 86, 124, 164, 306]) {
      for (const height of [10, 20, 30, 40, 70, 101.7, 141.7, 200, 284]) {
        for (const notice of [null, { full: 91, short: 39 }, { full: 58, short: 58 }, { full: Infinity, short: 39 }, { full: Infinity, short: Infinity }]) {
          for (const wordsAlone of [WORDS, { own: Infinity, least: Infinity, word: 22 }, { own: Infinity, least: Infinity, word: Infinity }]) {
            const body = gaugeRingFits(width, 92);
            const plan = planCard({ height, body, words: WORDS, wordsAlone, notice });
            const noticePx = !notice || !plan.notice ? 0 : notice[plan.notice];
            const left = height - noticePx;
            expect(noticePx).toBeLessThanOrEqual(height);
            if (plan.body) expect(body(left)).toBe(true);
            expect(plan.body && plan.words !== null).toBe(false);
            const heights = plan.notice ? WORDS : wordsAlone;
            if (plan.words === 'own') expect(left).toBeGreaterThanOrEqual(heights.own);
            if (plan.words === 'shrunk') expect(left).toBeGreaterThanOrEqual(heights.least);
            if (plan.words === 'word') expect(left).toBeGreaterThanOrEqual(heights.word);
            if (!notice) expect(plan.notice).toBeNull();
            if (notice && !plan.notice && !plan.body) {
              // Dropped for the words, or on a card with no room for even its few words.
              expect(plan.words !== null || notice.short > height).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe('what each view needs for its picture', () => {
  it('draws a ring only as wide and as tall as its least size', () => {
    expect(gaugeRingFits(164, 92)(100)).toBe(true);
    expect(gaugeRingFits(86, 92)(200)).toBe(false);
    expect(gaugeRingFits(164, 92)(91)).toBe(false);
  });

  it('asks whether the reading fits beside a thermometer as tall as the room the notice leaves', () => {
    const asked: number[] = [];
    const plan = planCard({
      height: 136.5,
      body: thermometerFits((h) => { asked.push(h); return true; }),
      words: { own: 52, least: 40, word: 22 }, wordsAlone: { own: 52, least: 40, word: 22 },
      notice: { full: 88, short: 39 },
    });
    // The whole advice leaves 48.5 px, under the least thermometer, so the reading is asked about only beside the short form.
    expect(asked).toEqual([136.5 - 39]);
    expect(plan).toEqual({ body: true, words: null, notice: 'short' });
    expect(thermometerFits(() => true)(THERMO_LEAST_PX - 1)).toBe(false);
  });

  it('lists rows only on a card wide enough for a name and its number side by side', () => {
    expect(listRowsFit(90, FONT)(400)).toBe(false);
    expect(listRowsFit(180, FONT)(400)).toBe(false);
    // From 12 of the card's ems: 192 px at 16 px type.
    expect(listRowsFit(192, FONT)(60)).toBe(true);
    expect(listRowsFit(191, FONT)(60)).toBe(false);
    expect(listRowsFit(400, FONT)(20)).toBe(false);
  });

  it('draws the hour strip only with room for its bars', () => {
    expect(hoursStripFits(FONT)(40)).toBe(true);
    expect(hoursStripFits(FONT)(20)).toBe(false);
  });

  it('draws a chart only where its reading fits the width and its line has room under the top row', () => {
    const fits = chartFits({ width: 200, readingWidth: 150, topPx: 40, bottomPx: 12, fontPx: FONT });
    expect(fits(40 + 12 + 3.6 * FONT)).toBe(true);
    expect(fits(40 + 12 + 3.6 * FONT - 1)).toBe(false);
    expect(chartFits({ width: 120, readingWidth: 150, topPx: 40, bottomPx: 12, fontPx: FONT })(300)).toBe(false);
  });
});

describe('planTiles spare height', () => {
  it('says how much height a text tile has beyond its lines, for a word that needs a second', () => {
    // The 420 x 180 card beside its two-line notice: three tiles of words, 59.6 high.
    const plan = planTiles({ n: 3, width: 386, height: 59.6, powerLine: false, fontPx: FONT });
    expect(plan).toMatchObject({ layout: 'text', count: 3 });
    expect(plan!.spare).toBeCloseTo(59.6 - (0.75 * 1.4 + 0.15 + 1.05 * 1.3 + 0.7) * FONT, 5);
  });

  it('never says a tile has negative room', () => {
    for (const width of [120, 200, 300, 420, 560]) {
      for (const height of [30, 60, 90, 140, 200]) {
        const plan = planTiles({ n: 4, width, height, powerLine: false, fontPx: FONT });
        if (plan) expect(plan.spare).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('planThermometer', () => {
  const base = { height: 260, svgWidth: { labels: 80, bare: 42 }, gapPx: 17.6, fontPx: FONT, wordPx: 60, detailsPx: 110 };

  it('shows everything beside a thermometer with room for it', () => {
    expect(planThermometer({ ...base, width: 268, numberPerPx: 1.9 }))
      .toEqual({ labels: true, column: true, numberPx: 3.2 * FONT, details: true });
  });

  it('drops the lines about the bands first, keeping the reading at its size', () => {
    expect(planThermometer({ ...base, width: 200, numberPerPx: 1.9 }))
      .toEqual({ labels: true, column: true, numberPx: 3.2 * FONT, details: false });
  });

  it('then shrinks the reading to the room beside the scale', () => {
    const plan = planThermometer({ ...base, width: 170, numberPerPx: 1.9 });
    expect(plan).toMatchObject({ labels: true, column: true, details: false });
    expect(plan.numberPx).toBeCloseTo((170 - 80 - 17.6) / 1.9);
  });

  it('takes the scale labels away before giving up the reading', () => {
    // 160 wide: with labels the reading would be too small to read.
    expect(planThermometer({ ...base, width: 128, numberPerPx: 1.9 })).toMatchObject({ labels: false, column: true, details: false });
  });

  it('keeps just the thermometer when the reading cannot be read beside it, never a word per line', () => {
    expect(planThermometer({ ...base, width: 88, numberPerPx: 1.9 })).toMatchObject({ labels: true, column: false });
  });

  it('sizes the reading to the height left on a short card', () => {
    const plan = planThermometer({ ...base, width: 268, height: 60, numberPerPx: 1.9 });
    expect(plan.column).toBe(true);
    expect(plan.numberPx).toBeLessThanOrEqual(60 - 1.8 * FONT);
    expect(plan.details).toBe(false);
  });
});

describe('planHours', () => {
  it('keeps every part on the mockup-sized card', () => {
    expect(planHours(186, FONT, null)).toEqual({ value: true, axis: true, bottom: true });
  });

  it('lets the hour labels go first, then the summary, then the reading, and never the strip', () => {
    expect(planHours(140, FONT, null)).toEqual({ value: true, axis: false, bottom: true });
    expect(planHours(110, FONT, null)).toEqual({ value: true, axis: false, bottom: false });
    // 280 x 100: the strip alone under the header.
    expect(planHours(68, FONT, null)).toEqual({ value: false, axis: false, bottom: false });
  });

  it('never drops the line that says a computer has gone quiet', () => {
    expect(planHours(110, FONT, 40)).toMatchObject({ bottom: true, value: false });
    expect(planHours(60, FONT, 40).bottom).toBe(true);
  });
});

describe('planDisplays', () => {
  it('keeps the summary and the column labels on the mockup-sized card', () => {
    expect(planDisplays(388, FONT, 31, 7)).toEqual({ columns: true, summary: true });
  });

  it('drops the column labels, then the summary, so that at least one row shows', () => {
    expect(planDisplays(185, FONT, 31, 7)).toEqual({ columns: false, summary: true });
    // 300 x 200, where the rows used to give way to "and 7 more" with none shown.
    expect(planDisplays(166, FONT, 31, 7)).toEqual({ columns: false, summary: false });
  });
});

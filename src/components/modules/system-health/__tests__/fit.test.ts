import { describe, it, expect } from 'vitest';
import {
  CHART_TOP_EM, DISPLAYS_TOP_EM, FACE_TOP_EM, GAUGE_HEADER_EM, HOURS_TOP_EM, ICON_LEAST_PX, LIST_TOP_EM, THERMO_LABELS_PX,
  THERMO_LEAST_PX, THERMO_TOP_EM, TILES_HEADER_EM, bigNumberFits, chartFits, compactChipFits, gaugeLeastRing, gaugeRingFits,
  hoursGap, hoursStripFits, linesFitRing, listRowsFit, planCard, planDisplays, planFace, planHours, planThermometer, planTiles,
  thermometerFits, type CardPlan, type NoticeHeights, type WordsHeights,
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
  /** The reading in words: with the number at its own size, at its least, beside its word (here never), and its word alone. */
  const WORDS = { own: 52, least: 40, row: Infinity, word: 22 };
  const ring = gaugeRingFits(124, 92);
  /** A plan with no title and no icon, as every card with room for its reading under a view with no title draws. */
  const plain = (p: Pick<CardPlan, 'body' | 'words' | 'notice'>): CardPlan => ({ title: false, icon: false, ...p });

  it('keeps the picture and the whole notice on a card with room for both', () => {
    expect(planCard({ height: 284, body: gaugeRingFits(306, 92), words: WORDS, wordsAlone: WORDS, notice: { full: 72, short: 39 } }))
      .toEqual(plain({ body: true, words: null, notice: 'full' }));
  });

  it('shortens the notice to keep the picture: a 200 x 200 card with German heat advice', () => {
    expect(planCard({ height: 141.7, body: gaugeRingFits(164, 92), words: WORDS, wordsAlone: WORDS, notice: { full: 88, short: 39 } }))
      .toEqual(plain({ body: true, words: null, notice: 'short' }));
  });

  it('puts the reading in words in the picture\'s place on a 160 x 160 card with a notice, never under it', () => {
    expect(planCard({ height: 101.7, body: ring, words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 39 } }))
      .toEqual(plain({ body: false, words: 'own', notice: 'short' }));
  });

  it('keeps the whole notice under the words when it fits there', () => {
    expect(planCard({ height: 141.7, body: gaugeRingFits(164, 124), words: WORDS, wordsAlone: WORDS, notice: { full: 88, short: 39 } }))
      .toEqual(plain({ body: false, words: 'own', notice: 'full' }));
  });

  it('keeps the number and its word over the advice on a 120 x 120 card, where both do not fit', () => {
    expect(planCard({ height: 63.7, body: gaugeRingFits(86, 92), words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 39 } }))
      .toEqual(plain({ body: false, words: 'own', notice: null }));
  });

  it('makes the number smaller before it gives up the number', () => {
    expect(planCard({ height: 45, body: ring, words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 30 } }))
      .toEqual(plain({ body: false, words: 'shrunk', notice: null }));
  });

  it('puts the number beside its word on a card too short for the two lines, before the word alone', () => {
    // 160 x 90 Chart: 30.5 px under its title, the two lines need 31.5 at least, one line 17.
    const strip = { own: 40.3, least: 31.5, row: 17, word: 15.5 };
    expect(planCard({ height: 30.5, body: () => false, words: strip, wordsAlone: strip, notice: null, named: true }))
      .toEqual(plain({ body: false, words: 'row', notice: null }));
    // Too narrow for one line (Infinity): the word alone.
    expect(planCard({ height: 30.5, body: () => false, words: strip, wordsAlone: { ...strip, row: Infinity }, notice: null, named: true }))
      .toEqual(plain({ body: false, words: 'word', notice: null }));
  });

  it('keeps the word naming the trouble over a short notice that does not fit: a 90 x 90 Gauge with a power notice', () => {
    // 56 x 33.7 under the header: "Power too weak" alone fits, the number over it does not, and the short notice would be cut.
    expect(planCard({ height: 33.7, body: gaugeRingFits(56, 92), words: WORDS, wordsAlone: { own: Infinity, least: 38.5, row: Infinity, word: 22.3 }, notice: { full: 208, short: 78.7 } }))
      .toEqual(plain({ body: false, words: 'word', notice: null }));
  });

  it('keeps the notice in a few words alone only on a card too small even for the word', () => {
    expect(planCard({ height: 20, body: ring, words: WORDS, wordsAlone: WORDS, notice: { full: 91, short: 18 } }))
      .toEqual(plain({ body: false, words: null, notice: 'short' }));
  });

  it('never picks a notice that would break a word, and shows the words in its place', () => {
    // A notice 90 px wide cannot hold "abzukühlen." whole: both forms are Infinity high.
    expect(planCard({ height: 160, body: () => false, words: WORDS, wordsAlone: WORDS, notice: { full: Infinity, short: Infinity } }))
      .toEqual(plain({ body: false, words: 'own', notice: null }));
    expect(planCard({ height: 30, body: () => false, words: WORDS, wordsAlone: WORDS, notice: { full: Infinity, short: Infinity } }))
      .toEqual(plain({ body: false, words: 'word', notice: null }));
  });

  it('shows a word alone only where it names a trouble', () => {
    // A plain "Normal" with no number says nothing; a quiet computer's "Not answering" does.
    expect(planCard({ height: 30, body: ring, words: WORDS, wordsAlone: WORDS, notice: null }))
      .toEqual(plain({ body: false, words: null, notice: null }));
    expect(planCard({ height: 30, body: ring, words: WORDS, wordsAlone: WORDS, notice: null, named: true }))
      .toEqual(plain({ body: false, words: 'word', notice: null }));
  });

  it('with no notice: the picture, then the words, then nothing', () => {
    expect(planCard({ height: 200, body: gaugeRingFits(164, 92), words: WORDS, wordsAlone: WORDS, notice: null })).toEqual(plain({ body: true, words: null, notice: null }));
    expect(planCard({ height: 60, body: ring, words: WORDS, wordsAlone: WORDS, notice: null })).toEqual(plain({ body: false, words: 'own', notice: null }));
    expect(planCard({ height: 10, body: ring, words: WORDS, wordsAlone: WORDS, notice: null })).toEqual(plain({ body: false, words: null, notice: null }));
  });

  describe('with a title', () => {
    /** The Gauge's title and the gap under it at 16 px type. */
    const TITLE = (0.78 * 1.4 + 0.3) * FONT;
    /** "181 °F Too hot" measured at 26 px wide (a 60 x 60 card): no number fits, "Too / hot" on two lines does. */
    const FLOOR = { own: Infinity, least: Infinity, row: Infinity, word: 22.5 };
    const notice = { full: 208, short: 78.7 };

    it('keeps the title over the reading wherever both fit: a 90 x 90 Gauge', () => {
      expect(planCard({ height: 56 - TITLE, title: TITLE, body: gaugeRingFits(56, 92), words: WORDS, wordsAlone: { own: Infinity, least: 31.5, row: Infinity, word: 15.5 }, notice }))
        .toEqual({ title: true, body: false, words: 'shrunk', notice: null, icon: false });
    });

    it('drops the title for the word naming the trouble on a 60 x 60 card, never a title with nothing under it', () => {
      expect(planCard({ height: 26 - TITLE, title: TITLE, iconFits: true, body: gaugeRingFits(26, 92), words: FLOOR, wordsAlone: FLOOR, notice }))
        .toEqual({ title: false, body: false, words: 'word', notice: null, icon: false });
    });

    it('puts the number beside its word across a 200 x 60 strip, with no title', () => {
      const strip = { own: 40.3, least: 31.5, row: 17, word: 15.5 };
      expect(planCard({ height: 26 - TITLE, title: TITLE, iconFits: true, body: gaugeRingFits(166, 92), words: strip, wordsAlone: strip, notice }))
        .toEqual({ title: false, body: false, words: 'row', notice: null, icon: false });
    });

    it('shows a whole icon where not even the word fits the card, and nothing at all where the icon does not either', () => {
      const none = { own: Infinity, least: Infinity, row: Infinity, word: Infinity };
      expect(planCard({ height: 26 - TITLE, title: TITLE, iconFits: true, body: () => false, words: none, wordsAlone: none, notice }))
        .toEqual({ title: false, body: false, words: null, notice: null, icon: true });
      expect(planCard({ height: 10 - TITLE, title: TITLE, iconFits: false, body: () => false, words: none, wordsAlone: none, notice }))
        .toEqual({ title: false, body: false, words: null, notice: null, icon: false });
    });

    it('keeps the title over a short notice when no reading fits even without it', () => {
      const none = { own: Infinity, least: Infinity, row: Infinity, word: Infinity };
      expect(planCard({ height: 60, title: TITLE, iconFits: true, body: () => false, words: none, wordsAlone: none, notice: { full: Infinity, short: 39 } }))
        .toEqual({ title: true, body: false, words: null, notice: 'short', icon: false });
    });

    it('never draws the picture without its title', () => {
      // The ring would fit the whole card, not the room under the title: the words take its place under the title.
      expect(planCard({ height: 90 - TITLE, title: TITLE, iconFits: true, body: gaugeRingFits(200, 90), words: WORDS, wordsAlone: WORDS, notice: null }))
        .toEqual({ title: true, body: false, words: 'own', notice: null, icon: false });
    });
  });

  it('never gives a part more height than the card has, and lets the notice go only for the words', () => {
    for (const width of [56, 86, 124, 164, 306]) {
      for (const height of [10, 20, 30, 40, 70, 101.7, 141.7, 200, 284]) {
        for (const title of [0, 22.3]) {
          for (const notice of [null, { full: 91, short: 39 }, { full: 58, short: 58 }, { full: Infinity, short: 39 }, { full: Infinity, short: Infinity }]) {
            for (const wordsAlone of [WORDS, { own: Infinity, least: Infinity, row: 17, word: 22 }, { own: Infinity, least: Infinity, row: Infinity, word: Infinity }]) {
              const body = gaugeRingFits(width, 92);
              const room = height - title;
              const plan = planCard({ height: room, title, iconFits: true, body, words: WORDS, wordsAlone, notice });
              const noticePx = !notice || !plan.notice ? 0 : notice[plan.notice];
              const left = (plan.title ? room : height) - noticePx;
              expect(left).toBeGreaterThanOrEqual(0);
              if (plan.body) expect(body(left)).toBe(true);
              if (plan.body) expect(plan.title).toBe(title > 0);
              expect(plan.body && plan.words !== null).toBe(false);
              const heights = plan.notice ? WORDS : wordsAlone;
              if (plan.words === 'own') expect(left).toBeGreaterThanOrEqual(heights.own);
              if (plan.words === 'shrunk') expect(left).toBeGreaterThanOrEqual(heights.least);
              if (plan.words === 'row') expect(left).toBeGreaterThanOrEqual(heights.row);
              if (plan.words === 'word') expect(left).toBeGreaterThanOrEqual(heights.word);
              // A title only over something of the reading or its notice; an icon only alone.
              if (plan.title) expect(plan.body || plan.words !== null || plan.notice !== null).toBe(true);
              if (plan.icon) expect([plan.title, plan.body, plan.words, plan.notice]).toEqual([false, false, null, null]);
              if (!notice) expect(plan.notice).toBeNull();
              if (notice && !plan.notice && !plan.body) {
                // Dropped for the words, or on a card with no room for even its few words.
                expect(plan.words !== null || notice.short > height).toBe(true);
              }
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
      words: { own: 52, least: 40, row: Infinity, word: 22 }, wordsAlone: { own: 52, least: 40, row: Infinity, word: 22 },
      notice: { full: 88, short: 39 },
    });
    // The whole advice leaves 48.5 px, under the least thermometer, so the reading is asked about only beside the short form.
    expect(asked).toEqual([136.5 - 39]);
    expect(plan).toEqual({ title: false, body: true, words: null, notice: 'short', icon: false });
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
    const fits = hoursStripFits({ width: 526, valueWidth: 150, fontPx: FONT });
    expect(fits(20)).toBe(true);
    expect(fits(19)).toBe(false);
  });

  it('draws the hour strip only on a card wide enough for its 24 cells and the reading over it on one line', () => {
    // 90 x 200 and 120 x 200: 56 and 86 px for 24 cells, where "181 °F Too hot" cut sideways and the cells were not drawn.
    expect(hoursStripFits({ width: 56, valueWidth: 40, fontPx: FONT })(400)).toBe(false);
    expect(hoursStripFits({ width: 86, valueWidth: 40, fontPx: FONT })(400)).toBe(false);
    // Room for the cells at 3 px with 1 px gaps, but not for the reading beside its word.
    expect(hoursStripFits({ width: 126, valueWidth: 135, fontPx: FONT })(400)).toBe(false);
    expect(hoursStripFits({ width: 166, valueWidth: 135, fontPx: FONT })(400)).toBe(true);
  });

  it('closes the gaps between the hour cells on a narrow card, keeping 4 px where there is room', () => {
    expect(hoursGap(526)).toBe(4);
    expect(hoursGap(126)).toBe(2);
    expect(hoursGap(95)).toBe(1);
    for (const width of [95, 110, 126, 166, 200, 526]) {
      const gap = hoursGap(width);
      expect((width - 23 * gap) / 24).toBeGreaterThanOrEqual(3);
    }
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

  it('leaves out the hour labels and the line under the strip whole where they do not fit the width on one line', () => {
    // "20:0002:0008:0014:" run together, and "Too hot f..." cut, on a narrow card.
    expect(planHours(186, FONT, null, { axis: false, summary: true })).toEqual({ value: true, axis: false, bottom: true });
    expect(planHours(186, FONT, null, { axis: true, summary: false })).toEqual({ value: true, axis: true, bottom: false });
    // Without the labels, the line under the strip keeps its place on a card that used to drop it for them.
    expect(planHours(140, FONT, null, { axis: false, summary: true })).toEqual({ value: true, axis: false, bottom: true });
  });
});

describe('planDisplays', () => {
  /** The headline as measured: with its two-line summary, and without it (the icon's height). */
  const headline = { summary: 62, bare: 36.8 };
  /** The room under the header and the gap under it, on a card `h` tall inside its padding. */
  const under = (h: number) => h - (0.78 * 1.4 + 0.65) * FONT;

  it('keeps the summary and the column labels on the mockup-sized card', () => {
    expect(planDisplays({ px: under(306), width: 466, fontPx: FONT, headline, displays: 7 })).toEqual({ columns: true, summary: true });
  });

  it('drops the column labels, then the summary, so that at least one row shows', () => {
    expect(planDisplays({ px: under(185), width: 466, fontPx: FONT, headline, displays: 7 })).toEqual({ columns: false, summary: true });
    // 300 x 200, where the rows used to give way to "and 7 more" with none shown.
    expect(planDisplays({ px: under(166), width: 266, fontPx: FONT, headline, displays: 7 })).toEqual({ columns: false, summary: false });
  });

  it('lists no rows on a card too short for one, or too narrow for a row\'s numbers, where the headline takes the card', () => {
    expect(planDisplays({ px: under(100), width: 466, fontPx: FONT, headline, displays: 7 })).toBeNull();
    // 120 x 200: "181°" was cut at the right edge of the first row.
    expect(planDisplays({ px: under(166), width: 86, fontPx: FONT, headline, displays: 7 })).toBeNull();
    expect(planDisplays({ px: under(166), width: 239, fontPx: FONT, headline, displays: 7 })).toBeNull();
    expect(planDisplays({ px: under(166), width: 240, fontPx: FONT, headline, displays: 7 })).not.toBeNull();
  });
});

describe('every view at every size from the editor\'s 60 px floor up', () => {
  /**
   * The reading in words as the browser measures it at a card's width, modelled
   * on Inter at 16 px: the number "181 °F" (2.4 px of width a pixel of type)
   * over its word at 0.72 em, the word wrapping between its words past 0.56 em,
   * and the number beside the word on one line. A form that cannot be drawn
   * whole at this width is `Infinity` high, as `useReadingWords` gives it.
   */
  function wordsAt(width: number, word: string): WordsHeights {
    const charPx = (px: number) => px * 0.56;
    const widest = Math.max(...word.split(' ').map((w) => w.length));
    const ownPx = 0.72 * FONT;
    const fitPx = Math.min(ownPx, (width - 1) / (word.length * 0.56));
    const px = Math.max(0.56 * FONT, fitPx);
    const wraps = fitPx < 0.56 * FONT;
    if (wraps && widest * charPx(px) > width - 1) return { own: Infinity, least: Infinity, row: Infinity, word: Infinity };
    const lines = wraps ? Math.ceil((word.length * charPx(px)) / (width - 1)) : 1;
    const block = lines * px * 1.15 + 0.2 * px;
    const numberCap = Math.min(1.55 * FONT, (width - 1) / 2.4);
    const whole = numberCap >= FONT;
    const rowWidth = 2.4 * FONT + 0.4 * FONT + word.length * charPx(ownPx);
    return {
      own: whole ? numberCap + block : Infinity,
      least: whole ? FONT + block : Infinity,
      row: rowWidth <= width - 1 ? FONT * 1.05 : Infinity,
      word: block,
    };
  }

  /** "Slowing down to cool off. Give it some air, or a fan." in a notice this wide, and "Slowing down" alone: Infinity where "Slowing" cannot fit whole. */
  function noticeAt(width: number): NoticeHeights {
    const inner = width - 2.3 * FONT;
    if (inner < 7 * 0.8 * 0.78 * FONT * 0.56 * 1.4) return { full: Infinity, short: Infinity };
    const line = 0.78 * FONT * 1.45;
    const lines = (chars: number) => Math.ceil((chars * 0.78 * FONT * 0.56) / inner);
    return { full: lines(53) * line + 0.9 * FONT, short: lines(12) * line + 0.9 * FONT };
  }

  /** Each view's title (with the gap under it) and whether its picture fits a height, on a card this size inside its padding. */
  const VIEWS: Record<string, (w: number) => { title: number; body: (px: number) => boolean }> = {
    gauge: (w) => ({ title: GAUGE_HEADER_EM * FONT, body: gaugeRingFits(w, gaugeLeastRing(2.4, [{ width: 40, height: 11 * 1.6 }])) }),
    thermometer: (w) => ({
      title: THERMO_TOP_EM * FONT,
      body: thermometerFits((px) => planThermometer({
        width: w, height: px, svgWidth: { labels: 30 + THERMO_LABELS_PX.with, bare: 30 + THERMO_LABELS_PX.without },
        gapPx: 1.1 * FONT, fontPx: FONT, numberPerPx: 2.4, wordPx: 45, detailsPx: 110,
      }).column),
    }),
    compact: (w) => ({ title: 0, body: compactChipFits(w, 150) }),
    number: (w) => ({ title: 0.8 * 1.3 * FONT, body: bigNumberFits({ width: w, widthPerPx: 1.9, wordPx: 1.1 * FONT * 1.25 + 0.3 * FONT }) }),
    tiles: (w) => ({ title: TILES_HEADER_EM * FONT, body: (px) => planTiles({ n: 4, width: w, height: px, powerLine: true, fontPx: FONT }) !== null }),
    list: (w) => ({ title: LIST_TOP_EM * FONT, body: listRowsFit(w, FONT) }),
    chart: (w) => ({ title: CHART_TOP_EM * FONT, body: chartFits({ width: w, readingWidth: 150, topPx: 2.2 * FONT, bottomPx: 18, fontPx: FONT }) }),
    hours: (w) => ({ title: HOURS_TOP_EM * FONT, body: hoursStripFits({ width: w, valueWidth: 150, fontPx: FONT }) }),
    displays: (w) => ({
      title: DISPLAYS_TOP_EM * FONT,
      body: (px) => planDisplays({ px, width: w, fontPx: FONT, headline: { summary: 62, bare: 36.8 }, displays: 7 }) !== null,
    }),
  };
  /** Card sizes from the editor's floor up, inside the 16 px padding and 1 px border. */
  const SIZES = [60, 70, 80, 90, 100, 120, 140, 160, 200, 240, 300, 380, 460, 560].map((n) => n - 34);
  /** How much of the reading a plan shows, as `planCard` ranks it. */
  const shows = (p: CardPlan) => (p.body ? 4 : p.words && p.words !== 'word' ? 3 : p.words ? 2 : p.notice ? 1 : 0);

  for (const [view, at] of Object.entries(VIEWS)) {
    it(`the ${view} view never keeps a part that does not fit, nor a title over nothing`, () => {
      for (const width of SIZES) {
        for (const height of SIZES) {
          const { title, body } = at(width);
          for (const [word, notice] of [['Too hot', noticeAt(width)], ['Power too weak', noticeAt(width)], ['Not answering', null], ['Too hot', null]] as const) {
            const words = wordsAt(width, word);
            const room = height - title;
            const iconFits = Math.min(width, height) >= ICON_LEAST_PX;
            const plan = planCard({ height: room, title, iconFits, body, words: wordsAt(width, 'Too hot'), wordsAlone: words, notice, named: true });
            const at = `${view} ${width + 34} x ${height + 34}, ${word}${notice ? ' with a notice' : ''}`;
            // What the plan keeps, in the room it has: under the title, or the whole card without it.
            const left = (plan.title ? room : height) - (plan.notice && notice ? notice[plan.notice] : 0);
            expect(left, at).toBeGreaterThanOrEqual(0);
            if (plan.body) expect(body(left), at).toBe(true);
            if (plan.body) expect(plan.title, at).toBe(title > 0);
            const heights = plan.notice ? wordsAt(width, 'Too hot') : words;
            if (plan.words === 'own') expect(left, at).toBeGreaterThanOrEqual(heights.own);
            if (plan.words === 'shrunk') expect(left, at).toBeGreaterThanOrEqual(heights.least);
            if (plan.words === 'row') expect(left, at).toBeGreaterThanOrEqual(heights.row);
            if (plan.words === 'word') expect(left, at).toBeGreaterThanOrEqual(heights.word);
            // Never a title alone: 60 x 60 cards used to show the title's icon and half a letter.
            if (plan.title) expect(shows(plan), at).toBeGreaterThan(0);
            if (plan.icon) expect([plan.title, plan.body, plan.words, plan.notice], at).toEqual([false, false, null, null]);
            if (plan.icon) expect(Math.min(width, height), at).toBeGreaterThanOrEqual(ICON_LEAST_PX);
            // The reading wins over the title: whatever of it the whole card holds, the plan shows as much.
            const best = height >= Math.min(words.own, words.least, words.row) ? 3 : height >= words.word ? 2 : 0;
            expect(shows(plan), at).toBeGreaterThanOrEqual(best);
            // An empty card only where not even a whole icon fits.
            if (shows(plan) === 0 && !plan.icon) expect(iconFits, at).toBe(false);
          }
        }
      }
    });
  }

  it('the face view keeps its face, word and line only where they fit, and never its title alone', () => {
    // The face's word whole, or wider than the card; the word naming the trouble on one line, on two, or none (all is well).
    for (const word of [27.6, Infinity]) {
      for (const short of [15.5, 22.5, Infinity]) {
        for (const width of SIZES) {
          for (const height of SIZES) {
            const title = FACE_TOP_EM * FONT;
            const sub = width < 90 ? Infinity : 2 * 14.9;
            const gap = 0.55 * 1.15 * FONT;
            const faceIn = (px: number) => Math.min(width * 0.72, px * 0.9);
            const plan = planFace({ height: height - title, title, width, word, sub, short, gap, faceIn, leastFace: 28 });
            const at = `face ${width + 34} x ${height + 34}, word ${word}, short ${short}`;
            const room = plan.title ? height - title : height;
            const used = (plan.face > 0 ? plan.face / 0.9 + gap : 0) + (plan.word ? word : 0) + (plan.sub ? sub : 0) + (plan.short ? short : 0);
            expect(used, at).toBeLessThanOrEqual(room + 0.01);
            if (plan.face > 0) expect(plan.face, at).toBeGreaterThanOrEqual(28);
            if (plan.title) expect(plan.word || plan.short, at).toBe(true);
            if (!plan.word) expect(height < word, at).toBe(true);
            // The face's own word first; the word naming the trouble only in its place.
            if (plan.short) expect(plan.word, at).toBe(false);
            if (!plan.word && !plan.short) expect(height < short, at).toBe(true);
            if (plan.icon) expect([plan.word, plan.short], at).toEqual([false, false]);
            if (plan.icon) expect(Math.min(width, height), at).toBeGreaterThanOrEqual(ICON_LEAST_PX);
          }
        }
      }
    }
  });

  /** A Face card `w` x `h` inside its padding, its word ("Too hot!") 27.6 high unless said, with no room for its line. */
  function face(w: number, h: number, short: number, word = 27.6) {
    const title = FACE_TOP_EM * FONT;
    return planFace({ height: h - title, title, width: w, word, sub: Infinity, short, gap: 0.55 * 1.15 * FONT, faceIn: (px) => Math.min(w * 0.72, px * 0.9), leastFace: 28 });
  }

  it('a 200 x 60 face too short for its own word says the trouble\'s word on one line, as every other view does, not an icon', () => {
    // 166 x 26: "Too hot!" needs 27.6; "Too hot" at the reading's size 15.5.
    expect(face(166, 26, 15.5)).toEqual({ title: false, face: 0, word: false, sub: false, short: true, icon: false });
  });

  it('a 90 x 90 face whose own word is too wide keeps its title over the trouble\'s word where that fits under it', () => {
    // 56 x 56: "Not answering" cannot be drawn whole at the face's least size; at the reading's it takes two lines, 22.5.
    expect(face(56, 56, 22.5, Infinity)).toEqual({ title: true, face: 0, word: false, sub: false, short: true, icon: false });
  });

  it('a face with no trouble to name, or no room for its word, falls back to the icon', () => {
    expect(face(26, 26, Infinity, Infinity)).toMatchObject({ short: false, icon: true });
    expect(face(26, 26, 40, Infinity)).toMatchObject({ short: false, icon: true });
  });
});

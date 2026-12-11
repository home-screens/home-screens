import { describe, expect, it } from 'vitest';
import { COOKING_START, cookingReducer, markerPageOf, shownPageOf, type CookingAction, type CookingState } from '../recipe-cooking';

/**
 * A recipe of seven steps cut into three pages: page one holds the
 * ingredients and two steps, the others the rest.
 */
const pages = [[0, 1], [2, 3, 4], [5, 6]];
const stepCount = 7;
/** Page one filled by the ingredients: its Steps box is empty. */
const fullFirst = [[], [0, 1], [2]];

const at = (over: Partial<CookingState>): CookingState => ({ ...COOKING_START, ...over });
const next: CookingAction = { type: 'next', pages, stepCount };
const back: CookingAction = { type: 'back', pages };
const goTo = (page: number): CookingAction => ({ type: 'page', page, pages });

interface Row {
  name: string;
  from: Partial<CookingState>;
  action: CookingAction;
  /** What changed; everything else must be as it was, bar `touched`. */
  to: Partial<CookingState>;
  shown: number;
  usePages?: number[][];
}

const rows: Row[] = [
  // Next
  { name: 'the first Next marks the first step of page one', from: {}, action: next, to: { marker: 0 }, shown: 0 },
  { name: 'the first Next on a later page marks that page\'s first step, not step one', from: { page: 1 }, action: next, to: { marker: 2 }, shown: 1 },
  { name: 'the first Next on the last page marks its first step', from: { page: 2 }, action: next, to: { marker: 5 }, shown: 2 },
  { name: 'Next moves the marker on one step', from: { marker: 0 }, action: next, to: { marker: 1 }, shown: 0 },
  { name: 'Next past the end of a page takes the page with it', from: { marker: 1 }, action: next, to: { marker: 2 }, shown: 1 },
  { name: 'Next on the last step stays there', from: { marker: 6 }, action: next, to: { marker: 6 }, shown: 2 },
  { name: 'Next ends a peek and goes on from the marked step, not the page peeked at', from: { marker: 3, peek: 0 }, action: next, to: { marker: 4, peek: null }, shown: 1 },
  { name: 'the first Next on a page with no steps marks the first step there is', from: {}, action: { type: 'next', pages: fullFirst, stepCount: 3 }, to: { marker: 0 }, shown: 1, usePages: fullFirst },
  { name: 'Next with no steps marks nothing', from: {}, action: { type: 'next', pages: [[]], stepCount: 0 }, to: {}, shown: 0, usePages: [[]] },

  // Back
  { name: 'Back with no step marked turns the page back', from: { page: 2 }, action: back, to: { page: 1 }, shown: 1 },
  { name: 'Back with no step marked stops at page one', from: { page: 0 }, action: back, to: { page: 0 }, shown: 0 },
  { name: 'Back moves the marker back one step', from: { marker: 3 }, action: back, to: { marker: 2 }, shown: 1 },
  { name: 'Back over the start of a page takes the page with it', from: { marker: 2 }, action: back, to: { marker: 1 }, shown: 0 },
  { name: 'Back on step one stays there, still marked', from: { marker: 0 }, action: back, to: { marker: 0 }, shown: 0 },
  { name: 'Back ends a peek', from: { marker: 5, peek: 0 }, action: back, to: { marker: 4, peek: null }, shown: 1 },
  { name: 'Back leaves the page turned to alone while a step is marked', from: { page: 2, marker: 1 }, action: back, to: { marker: 0 }, shown: 0 },

  // A tap on a step
  { name: 'a tap on a step marks it', from: {}, action: { type: 'jump', step: 4 }, to: { marker: 4 }, shown: 1 },
  { name: 'a tap on a step on a page being peeked at marks it and ends the peek', from: { marker: 0, peek: 2 }, action: { type: 'jump', step: 6 }, to: { marker: 6, peek: null }, shown: 2 },
  { name: 'a tap on an earlier step goes back to it', from: { marker: 5 }, action: { type: 'jump', step: 1 }, to: { marker: 1 }, shown: 0 },

  // A page dot, or the line back to the ingredients
  { name: 'a page tap with no step marked goes to that page', from: {}, action: goTo(2), to: { page: 2 }, shown: 2 },
  { name: 'a page tap while cooking peeks and leaves the marked step alone', from: { marker: 3 }, action: goTo(0), to: { peek: 0 }, shown: 0 },
  { name: 'a peek does not move the page turned to', from: { page: 2, marker: 3 }, action: goTo(0), to: { peek: 0 }, shown: 0 },
  { name: 'a page tap on the marked step\'s own page ends the peek', from: { marker: 3, peek: 0 }, action: goTo(1), to: { peek: null }, shown: 1 },
  { name: 'a page tap while peeking looks at the other page instead', from: { marker: 3, peek: 0 }, action: goTo(2), to: { peek: 2 }, shown: 2 },

  // Ticks
  { name: 'a tick marks an ingredient line', from: {}, action: { type: 'tick', key: '0|2 eggs' }, to: { ticked: new Set(['0|2 eggs']) }, shown: 0 },
  { name: 'a second tick takes it off again', from: { ticked: new Set(['0|2 eggs', '0|flour']) }, action: { type: 'tick', key: '0|2 eggs' }, to: { ticked: new Set(['0|flour']) }, shown: 0 },
  { name: 'a line written twice is ticked one copy at a time', from: { ticked: new Set(['0|salt']) }, action: { type: 'tick', key: '1|salt' }, to: { ticked: new Set(['0|salt', '1|salt']) }, shown: 0 },
  { name: 'a tick leaves the marked step and a peek alone', from: { marker: 3, peek: 0 }, action: { type: 'tick', key: '0|flour' }, to: { ticked: new Set(['0|flour']) }, shown: 0 },
];

describe('cookingReducer', () => {
  it.each(rows)('$name', ({ from, action, to, shown, usePages }) => {
    const before = at(from);
    const after = cookingReducer(before, action);
    // Every one of these is someone at the wall: the pages stop turning by themselves.
    expect(after).toEqual({ ...before, ...to, touched: true });
    expect(shownPageOf(after, usePages ?? pages)).toBe(shown);
  });

  it('a touch anywhere stops the pages turning and changes nothing else', () => {
    const before = at({ page: 1 });
    expect(cookingReducer(before, { type: 'touch' })).toEqual({ ...before, touched: true });
  });

  it('a second touch hands back the same state, so nothing draws again', () => {
    const touched = at({ touched: true, marker: 2 });
    expect(cookingReducer(touched, { type: 'touch' })).toBe(touched);
  });

  it.each([
    [0, 1],
    [1, 2],
    [2, 0],
  ])('the clock turns page %i to page %i, round to the first after the last', (page, turned) => {
    const after = cookingReducer(at({ page }), { type: 'turn', pageCount: 3 });
    expect(after).toEqual(at({ page: turned }));
    // The clock is not a touch: the pages go on turning.
    expect(after.touched).toBe(false);
  });

  it('a new recipe starts over: page one, no step marked, nothing ticked, turning again', () => {
    const cooking = at({ page: 2, marker: 5, peek: 0, touched: true, ticked: new Set(['0|flour']) });
    expect(cookingReducer(cooking, { type: 'reset' })).toEqual({ page: 0, marker: null, peek: null, touched: false, ticked: new Set() });
  });

  it('never changes the state it was given', () => {
    const before = at({ marker: 3, ticked: new Set(['0|flour']) });
    const copy = { ...before, ticked: new Set(before.ticked) };
    for (const action of [next, back, goTo(0), { type: 'jump', step: 6 }, { type: 'tick', key: '0|flour' }, { type: 'touch' }] as CookingAction[]) {
      cookingReducer(before, action);
    }
    expect(before).toEqual(copy);
  });

  it('walks a whole recipe: read ahead, start there, peek at the ingredients, carry on', () => {
    let state = COOKING_START;
    const run = (action: CookingAction) => { state = cookingReducer(state, action); };
    run(goTo(1));
    run(next);
    expect(state.marker).toBe(2);
    run(next);
    run(goTo(0));
    expect(shownPageOf(state, pages)).toBe(0);
    expect(state.marker).toBe(3);
    run(next);
    expect(state.marker).toBe(4);
    expect(shownPageOf(state, pages)).toBe(1);
    run(next);
    expect(shownPageOf(state, pages)).toBe(2);
    run(back);
    expect(state.marker).toBe(4);
    expect(shownPageOf(state, pages)).toBe(1);
  });
});

describe('the page on view', () => {
  it('is the page turned to while no step is marked', () => {
    expect(shownPageOf(at({ page: 2 }), pages)).toBe(2);
    expect(markerPageOf(at({ page: 2 }), pages)).toBeNull();
  });

  it('is the marked step\'s page once one is marked, whatever page was turned to', () => {
    expect(markerPageOf(at({ page: 2, marker: 1 }), pages)).toBe(0);
    expect(shownPageOf(at({ page: 2, marker: 1 }), pages)).toBe(0);
  });

  it('is the page peeked at over the marked step\'s', () => {
    expect(shownPageOf(at({ marker: 1, peek: 2 }), pages)).toBe(2);
  });

  it('stays inside the pages there are when a new measurement leaves fewer', () => {
    expect(shownPageOf(at({ page: 2 }), [[0, 1, 2, 3, 4, 5, 6]])).toBe(0);
    expect(shownPageOf(at({ marker: 3, peek: 2 }), [[0, 1, 2], [3, 4, 5, 6]])).toBe(1);
  });

  it('is page one for a marked step no page holds', () => {
    expect(shownPageOf(at({ marker: 9 }), pages)).toBe(0);
  });
});

import { describe, it, expect } from 'vitest';
import {
  placeAfterSetChange,
  planReturnFromOpened,
  planShowScreen,
  rotationBlockedBy,
  type RotationFacts,
} from '@/lib/rotation-state';
import { DEFAULT_GO_BACK_AFTER_MS } from '@/lib/on-demand-screen';
import type { Screen } from '@/types/config';

const screen = (id: string, extra: Partial<Screen> = {}): Screen => ({ id, name: id, backgroundImage: '', modules: [], ...extra });
const s = (ids: string[]) => ids.map((id) => screen(id));

describe('placeAfterSetChange', () => {
  it.each([
    ['stays on the screen it was showing when its index moves', ['a', 'b', 'c'], 2, ['a', 'c'], 1],
    ['moves to the next survivor when the screen showing leaves', ['a', 'b', 'c', 'd'], 1, ['a', 'd'], 1],
    ['wraps to the first screen when nothing after it survives', ['a', 'b', 'c'], 2, ['a', 'b'], 0],
    ['lands on the first screen of an unrelated set', ['a'], 0, ['x', 'y'], 0],
    ['lands on the first screen when nothing was showing', [], 0, ['x'], 0],
    ['answers 0 for an empty set', ['a', 'b'], 1, [], 0],
  ])('%s', (_name, previous, index, next, expected) => {
    expect(placeAfterSetChange(s(previous), index, s(next))).toBe(expected);
  });
});

describe('planShowScreen', () => {
  const a = screen('a');
  const b = screen('b');
  // Switched on, but not rotating right now (off its schedule or profile).
  const evening = screen('evening');
  const book = screen('book', { rotation: 'opened', goBackAfterMs: 45_000 });
  const game = screen('game', { rotation: 'opened' });
  const facts = {
    screens: [a, b],
    openableScreens: [a, b, evening, book, game],
    openedScreenId: null as string | null,
    renderedScreenId: 'a' as string | null,
  };

  it('jumps to a screen in the rotation', () => {
    expect(planShowScreen(facts, 'b')).toEqual({ kind: 'goto', index: 1 });
  });

  it('jumps to a rotating screen even while another screen is open', () => {
    expect(planShowScreen({ ...facts, openedScreenId: 'book', renderedScreenId: 'book' }, 'a')).toEqual({ kind: 'goto', index: 0 });
  });

  it('opens a screen that shows only when opened, remembering where the display was', () => {
    expect(planShowScreen(facts, 'book')).toEqual({ kind: 'open', screenId: 'book', returnTo: 'a', goBackAfterMs: 45_000 });
  });

  it('opens with the default quiet time when the screen names none', () => {
    expect(planShowScreen(facts, 'game')).toEqual({ kind: 'open', screenId: 'game', returnTo: 'a', goBackAfterMs: DEFAULT_GO_BACK_AFTER_MS });
  });

  it('has nowhere to go back to when the opened screen was already in front, or nothing was', () => {
    expect(planShowScreen({ ...facts, renderedScreenId: 'book' }, 'book')).toMatchObject({ kind: 'open', returnTo: null });
    expect(planShowScreen({ ...facts, renderedScreenId: null }, 'book')).toMatchObject({ kind: 'open', returnTo: null });
  });

  it('goes back to another opened screen when one opens over it', () => {
    expect(planShowScreen({ ...facts, openedScreenId: 'book', renderedScreenId: 'book' }, 'game')).toMatchObject({ kind: 'open', screenId: 'game', returnTo: 'book' });
  });

  it('restarts the quiet time of the opened screen when it is asked for again', () => {
    expect(planShowScreen({ ...facts, openedScreenId: 'book', renderedScreenId: 'book' }, 'book')).toEqual({ kind: 'restart-opened' });
    // Still a restart while a rule takeover sits over it.
    expect(planShowScreen({ ...facts, openedScreenId: 'book', renderedScreenId: 'a' }, 'book')).toEqual({ kind: 'restart-opened' });
  });

  it('pins a switched-on screen that is not rotating right now', () => {
    expect(planShowScreen(facts, 'evening')).toEqual({ kind: 'pin', screenId: 'evening' });
  });

  it('ignores a screen nothing may show', () => {
    expect(planShowScreen(facts, 'nope')).toEqual({ kind: 'ignore' });
    // An opened-only screen shut by its schedule is not in openableScreens.
    expect(planShowScreen({ ...facts, openableScreens: [a, b] }, 'book')).toEqual({ kind: 'ignore' });
  });
});

describe('planReturnFromOpened', () => {
  const a = screen('a');
  const b = screen('b');
  const evening = screen('evening');
  const book = screen('book', { rotation: 'opened' });
  const facts = { screens: [a, b], enabledScreens: [a, b, evening, book] };

  it.each([
    ['goes back to the screen it left when that still rotates', 'b', { kind: 'goto', index: 1 }],
    ['pins the screen it left when that is switched on but out of the rotation', 'evening', { kind: 'pin', screenId: 'evening' }],
    ['resumes the rotation when it left nothing', null, { kind: 'resume' }],
    ['resumes the rotation when the screen it left is gone or switched off', 'gone', { kind: 'resume' }],
    ['never goes back to another screen that shows only when opened', 'book', { kind: 'resume' }],
  ])('%s', (_name, returnTo, expected) => {
    expect(planReturnFromOpened({ ...facts, returnTo })).toEqual(expected);
  });
});

describe('rotationBlockedBy', () => {
  const rotating: RotationFacts = {
    screenCount: 3,
    displayState: 'active',
    paused: false,
    rotationHeld: false,
    takeover: false,
    opened: false,
    preview: false,
  };

  it('names nothing while the wall rotates, dimmed included', () => {
    expect(rotationBlockedBy(rotating)).toBeNull();
    expect(rotationBlockedBy({ ...rotating, displayState: 'dimmed' })).toBeNull();
    expect(rotationBlockedBy({ ...rotating, screenCount: 2 })).toBeNull();
  });

  it.each<[Partial<RotationFacts>, string]>([
    [{ screenCount: 1 }, 'single-screen'],
    [{ screenCount: 0 }, 'single-screen'],
    [{ displayState: 'asleep' }, 'asleep'],
    [{ paused: true }, 'paused'],
    [{ rotationHeld: true }, 'held'],
    [{ takeover: true }, 'takeover'],
    [{ opened: true }, 'opened'],
    [{ preview: true }, 'preview'],
  ])('%j alone is %s', (change, cause) => {
    expect(rotationBlockedBy({ ...rotating, ...change })).toBe(cause);
  });

  it('names the first cause when several hold', () => {
    expect(rotationBlockedBy({ ...rotating, displayState: 'asleep', paused: true, preview: true })).toBe('asleep');
    expect(rotationBlockedBy({ ...rotating, takeover: true, opened: true })).toBe('takeover');
  });

  it('is blocked exactly when any one cause holds', () => {
    // Every combination of the seven causes: only "none of them" rotates.
    for (let bits = 0; bits < 128; bits++) {
      const facts: RotationFacts = {
        screenCount: bits & 1 ? 1 : 2,
        displayState: bits & 2 ? 'asleep' : 'active',
        paused: !!(bits & 4),
        rotationHeld: !!(bits & 8),
        takeover: !!(bits & 16),
        opened: !!(bits & 32),
        preview: !!(bits & 64),
      };
      expect(rotationBlockedBy(facts) === null).toBe(bits === 0);
    }
  });
});

// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import { makeTestSettings } from '@/test-utils';
import type { Screen, TransitionEffect } from '@/types/config';

/**
 * Two things a screen change does around the browser's view transition.
 *
 * The modules shown on every screen are captured apart from the page only
 * while a screen change that slides, zooms, turns or blurs the screen runs
 * (`data-pinned-apart` on <html>, and the rule in globals.css that names the
 * pinned layer then). Named all the time, the layer was a backdrop root, and
 * a pinned card's frosted glass blurred nothing: the screen under it read
 * sharp on the wall while the editor's copy blurred it. A fade leaves the
 * layer in the page's own capture, where its glass keeps working.
 *
 * And the browser paints nothing while a transition's update is pending, the
 * wall's clock included. A move to a screen whose modules' code has not
 * arrived waited inside the transition, so the whole wall stopped for up to
 * two seconds. It now waits before the transition starts, with the old
 * screen still drawn and live, and every move asked for meanwhile goes into
 * the one that follows.
 */

interface FakeTransition {
  finish: () => void;
  skip: () => void;
}

const started: FakeTransition[] = [];

function installViewTransitions() {
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (update: () => unknown) => {
      let finish!: () => void;
      let skip!: () => void;
      const finished = new Promise<void>((resolve, reject) => { finish = resolve; skip = () => reject(new DOMException('Skipped', 'AbortError')); });
      // The browser captures the old screen first, then runs the update.
      queueMicrotask(() => { void update(); });
      started.push({ finish, skip });
      return { ready: Promise.resolve(), finished, updateCallbackDone: Promise.resolve() };
    },
  });
  document.documentElement.animate = vi.fn() as unknown as typeof document.documentElement.animate;
}

/** Module code per screen: absent means it is here; a promise means it is on the way. */
const code = vi.hoisted(() => ({ arriving: new Map<string, Promise<boolean>>() }));
vi.mock('@/lib/module-components', () => ({
  loadScreenCode: (screen: { id: string }) => code.arriving.get(screen.id) ?? null,
}));

function screenOf(id: string): Screen {
  return { id, name: id, backgroundImage: '', modules: [] };
}
const SCREENS = ['home', 'weather', 'notes', 'day'].map(screenOf);
const byId = (id: string) => SCREENS.find((s) => s.id === id)!;

async function load() {
  vi.resetModules();
  return (await import('../useScreenTransition')).useScreenTransition;
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const marked = () => document.documentElement.hasAttribute('data-pinned-apart');

/** The hook with the state that says where the wall is headed, as ScreenRotator holds it. */
async function hook(effect: TransitionEffect) {
  const useScreenTransition = await load();
  const settings = makeTestSettings({ transitionEffect: effect });
  return renderHook(() => {
    const [heading, setHeading] = useState('home');
    const change = useScreenTransition(settings, byId(heading), SCREENS);
    return { ...change, headTo: setHeading };
  }).result;
}

type Hooked = Awaited<ReturnType<typeof hook>>;
const moveTo = (result: Hooked, id: string, direction?: 'forward' | 'backward') =>
  act(() => { result.current.move(() => result.current.headTo(id), direction); });

/** Code for a screen that arrives when `arrive` is called. */
function codeOnTheWay(id: string) {
  let arrive!: (ok?: boolean) => void;
  code.arriving.set(id, new Promise<boolean>((resolve) => { arrive = (ok = true) => resolve(ok); }));
  return async (ok?: boolean) => {
    code.arriving.delete(id);
    arrive(ok);
    await settle();
  };
}

describe('useScreenTransition and the layer of modules shown on every screen', () => {
  beforeEach(() => {
    started.length = 0;
    code.arriving.clear();
    installViewTransitions();
  });
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    document.documentElement.removeAttribute('data-pinned-apart');
  });

  it.each<TransitionEffect>(['slide', 'slide-up', 'zoom', 'flip', 'blur'])(
    'holds the layer apart from before the old screen is captured until a %s is over',
    async (effect) => {
      const result = await hook(effect);
      await moveTo(result, 'weather');
      expect(started).toHaveLength(1);
      expect(marked()).toBe(true);
      await settle();
      expect(result.current.shown?.id).toBe('weather');
      expect(marked()).toBe(true);
      started[0].finish();
      await settle();
      expect(marked()).toBe(false);
    },
  );

  it.each<TransitionEffect>(['fade', 'crossfade'])('leaves the layer in the page\'s own capture for a %s', async (effect) => {
    const result = await hook(effect);
    await moveTo(result, 'weather');
    expect(started).toHaveLength(1);
    expect(marked()).toBe(false);
    await settle();
    expect(result.current.shown?.id).toBe('weather');
    expect(marked()).toBe(false);
    started[0].finish();
  });

  it('keeps the mark while a change started over a running one is still going', async () => {
    const result = await hook('slide');
    await moveTo(result, 'weather');
    await settle();
    await moveTo(result, 'notes');
    expect(started).toHaveLength(2);
    // The browser skips the first change when the second starts.
    started[0].skip();
    await settle();
    expect(marked()).toBe(true);
    started[1].finish();
    await settle();
    expect(marked()).toBe(false);
  });

  it('never marks the page for an instant change', async () => {
    const result = await hook('none');
    await moveTo(result, 'weather');
    expect(result.current.shown?.id).toBe('weather');
    expect(marked()).toBe(false);
    expect(started).toHaveLength(0);
  });

  it('names the pinned layer in globals.css only while the page is marked', () => {
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toMatch(/html\[data-pinned-apart\] \[data-pinned-layer\] \{\s*view-transition-name: pinned-modules;\s*\}/);
    // Nowhere else: a name the layer keeps at rest would make it a backdrop root again.
    const named = css.split('\n').filter((line) => /view-transition-name:\s*pinned-modules/.test(line));
    expect(named).toHaveLength(1);
  });

  it('shows only the live picture of the layer, so a ticking clock never shows two seconds', () => {
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).toMatch(/::view-transition-old\(pinned-modules\) \{\s*animation: none;\s*opacity: 0;\s*\}/);
    expect(css).toMatch(/::view-transition-new\(pinned-modules\),\s*::view-transition-group\(pinned-modules\) \{\s*animation: none;\s*\}/);
  });
});

describe('useScreenTransition while the new screen\'s code is on the way', () => {
  beforeEach(() => {
    started.length = 0;
    code.arriving.clear();
    installViewTransitions();
  });
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    document.documentElement.removeAttribute('data-pinned-apart');
  });

  it('starts no transition until the code has come, and keeps the old screen drawn meanwhile', async () => {
    const result = await hook('slide');
    const arrive = codeOnTheWay('weather');
    await moveTo(result, 'weather');
    await settle();
    // Nothing holds the browser's painting: no transition has started.
    expect(started).toHaveLength(0);
    expect(result.current.shown?.id).toBe('home');

    await arrive();
    expect(started).toHaveLength(1);
    expect(result.current.shown?.id).toBe('weather');
  });

  it('makes moves asked for during the wait one move, to the last screen asked for', async () => {
    const result = await hook('slide');
    const weatherArrives = codeOnTheWay('weather');
    const notesArrives = codeOnTheWay('notes');
    await moveTo(result, 'weather');
    await moveTo(result, 'notes');
    await weatherArrives();
    // Weather's code alone does not start it: the wall is headed for Notes.
    expect(started).toHaveLength(0);
    expect(result.current.shown?.id).toBe('home');
    await notesArrives();
    expect(started).toHaveLength(1);
    expect(result.current.shown?.id).toBe('notes');
  });

  it('moves the way the last move asked for points', async () => {
    const result = await hook('slide');
    const arrive = codeOnTheWay('day');
    await moveTo(result, 'weather');
    await settle();
    started[0].finish();
    await moveTo(result, 'day', 'backward');
    await arrive();
    const enter = vi.mocked(document.documentElement.animate).mock.calls
      .filter(([, options]) => (options as { pseudoElement?: string }).pseudoElement === '::view-transition-new(root)')
      .at(-1)?.[0] as Keyframe[];
    expect(String(enter[0].transform)).toContain('-100%');
  });

  it('draws nothing new when the wall is headed back to the screen still drawn', async () => {
    const result = await hook('slide');
    const arrive = codeOnTheWay('weather');
    await moveTo(result, 'weather');
    // Escape on an opened screen whose code is still on the way.
    await moveTo(result, 'home', 'backward');
    await arrive();
    expect(started).toHaveLength(0);
    expect(result.current.shown?.id).toBe('home');
  });

  it('draws the screen without the effect when its code cannot be loaded', async () => {
    const result = await hook('slide');
    const arrive = codeOnTheWay('weather');
    await moveTo(result, 'weather');
    await arrive(false);
    expect(started).toHaveLength(0);
    expect(result.current.shown?.id).toBe('weather');
  });
});

describe('useScreenTransition and a tap while the screen moves', () => {
  let tapped: string[];
  let elementFromPoint: ((x: number, y: number) => Element | null) | undefined;

  beforeEach(() => {
    started.length = 0;
    code.arriving.clear();
    installViewTransitions();
    tapped = [];
    document.body.innerHTML = `
      <div data-pagination><button id="dot-3" type="button">3</button></div>
      <div data-testid="display-canvas"><button id="module" type="button">chore</button></div>`;
    for (const id of ['dot-3', 'module']) document.getElementById(id)!.addEventListener('click', () => tapped.push(id));
    elementFromPoint = document.elementFromPoint;
  });
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    document.documentElement.removeAttribute('data-pinned-apart');
    document.body.innerHTML = '';
    document.elementFromPoint = elementFromPoint!;
  });

  /** A tap during a running transition: the browser hands it to <html>. */
  const tapDuringChange = (x: number) => {
    document.documentElement.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: 10 }));
  };
  /** What is under the finger once the change is over: x 3 is the dot, x 9 a module on the screen. */
  const layout = () => {
    document.elementFromPoint = (x: number) => document.getElementById(x === 3 ? 'dot-3' : 'module');
  };

  it('taps the dot again once the change is over', async () => {
    layout();
    const result = await hook('slide');
    await moveTo(result, 'weather');
    await settle();
    tapDuringChange(3);
    expect(tapped).toEqual([]);
    started[0].finish();
    await settle();
    expect(tapped).toEqual(['dot-3']);
  });

  it('waits for the last of several changes, and taps only the last tap', async () => {
    layout();
    const result = await hook('slide');
    await moveTo(result, 'weather');
    await settle();
    tapDuringChange(9);
    tapDuringChange(3);
    await moveTo(result, 'notes');
    started[0].skip();
    await settle();
    expect(tapped).toEqual([]);
    started[1].finish();
    await settle();
    expect(tapped).toEqual(['dot-3']);
  });

  it('leaves a tap on the moving screen alone', async () => {
    layout();
    const result = await hook('slide');
    await moveTo(result, 'weather');
    await settle();
    tapDuringChange(9);
    started[0].finish();
    await settle();
    expect(tapped).toEqual([]);
  });
});

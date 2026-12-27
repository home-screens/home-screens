// @vitest-environment jsdom

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { lazy, type ComponentType } from 'react';
import { makeTestSettings } from '@/test-utils';
import { render, screen as dom, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import type { DisplayRule, GlobalSettings, Screen } from '@/types/config';
import { useRotation } from '../rotation-context';

/**
 * What the browser's two pictures of a screen change show. A View Transition
 * takes the old picture at its next frame, runs the update, waits for what
 * the update returns, and then takes the new picture. Everything a change
 * does to the page must happen between the two, or the effect animates the
 * same screen over itself and the real change lands as a plain cut:
 *
 * - Going back from a screen that was opened let go of it before the
 *   transition, so the old picture was already Home and Home slid in over Home.
 * - A screen whose modules' code had not arrived (the first open, the first
 *   visit of each screen) was not drawn by the update: React kept the old
 *   screen up until the code came, after the new picture was taken.
 *
 * And nothing may wait between the two pictures: the browser paints nothing
 * then, so a change that waited there for the code froze the whole wall. The
 * change waits for the code before it starts, with the old screen live, and
 * a key or a tap meanwhile acts on where the wall is headed.
 */

const browser = vi.hoisted(() => {
  const changes: Array<{ before: string | null; after: string | null }> = [];
  const shownNow = () => document.querySelector('[data-testid="screen"]')?.getAttribute('data-screen') ?? null;
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (update: () => unknown) => {
      const change: { before: string | null; after: string | null } = { before: null, after: null };
      changes.push(change);
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      const updateCallbackDone = new Promise<void>((resolve) => {
        setTimeout(() => {
          change.before = shownNow();
          void Promise.resolve(update()).then(() => {
            change.after = shownNow();
            resolve();
            // The move itself runs until the test lets it end, when it holds it.
            if (running.held) running.finishes.push(finish); else finish();
          });
        }, 0);
      });
      return { ready: Promise.resolve(), finished, updateCallbackDone, skipTransition: () => {} };
    },
  });
  const running = { held: false, finishes: [] as Array<() => void> };
  const animate = vi.fn();
  document.documentElement.animate = animate as unknown as typeof document.documentElement.animate;
  return { changes, animate, running };
});

/**
 * The code of the opened screen's module, and of Weather's and Notes', on its
 * way to the wall: it arrives 40 ms after it is first asked for, as a
 * module's chunk does, whether the change asks first (`loadScreenCode`) or
 * React does by drawing the screen. A test about what happens meanwhile holds
 * it back with `hold` and lets it in with `arrive`, so a slow machine cannot
 * bring the code in before the test has acted.
 */
const code = vi.hoisted(() => {
  const slow = new Set(['recipes', 'weather', 'notes']);
  const arriving = new Map<string, Promise<boolean>>();
  const arrived = new Set<string>();
  const waiting = { held: false, letIn: [] as Array<() => void> };
  const ask = (id: string): Promise<boolean> | null => {
    if (!slow.has(id) || arrived.has(id)) return null;
    let on = arriving.get(id);
    if (!on) {
      on = new Promise<boolean>((resolve) => {
        const letIn = () => { arrived.add(id); resolve(true); };
        if (waiting.held) waiting.letIn.push(letIn); else setTimeout(letIn, 40);
      });
      arriving.set(id, on);
    }
    return on;
  };
  // Each module's drawing, as next/dynamic gives it: once per page.
  const drawings = new Map<string, unknown>();
  const hold = () => { waiting.held = true; };
  const arrive = () => {
    waiting.held = false;
    waiting.letIn.splice(0).forEach((letIn) => letIn());
  };
  const reset = () => { arrive(); arriving.clear(); arrived.clear(); drawings.clear(); };
  return { ask, drawings, hold, arrive, reset };
});
vi.mock('@/lib/module-components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/module-components')>()),
  loadScreenCode: (screen: Screen) => code.ask(screen.id),
}));
vi.mock('../useWarmScreenCode', () => ({ useWarmScreenCode: () => {} }));

vi.mock('../ScreenRenderer', () => {
  // As next/dynamic draws a module: the first draw asks for the code, and even
  // code that is here already is taken up a few microtasks later.
  const body = (id: string, words: string) => {
    if (!code.drawings.has(id)) {
      code.drawings.set(id, lazy(() => (code.ask(id) ?? Promise.resolve(true))
        .then(() => ({ default: (() => <span>{words}</span>) as ComponentType }))));
    }
    const Body = code.drawings.get(id) as ComponentType;
    return <Body />;
  };
  function ScreenProbe({ screen, openedBack }: { screen: Screen; openedBack?: { onBack: () => void; hidden: boolean } }) {
    const rotation = useRotation();
    return (
      <div data-testid="screen" data-screen={screen.id}>
        {screen.id === 'recipes' && body('recipes', 'the recipe book')}
        {screen.id === 'weather' && body('weather', 'the forecast')}
        {screen.id === 'notes' && body('notes', 'the notes board')}
        {openedBack && !openedBack.hidden && <button type="button" onClick={openedBack.onBack}>back</button>}
        {rotation?.allScreens.map((s) => (
          <button key={s.id} type="button" onClick={() => rotation.showScreen(s.id)}>show:{s.id}</button>
        ))}
      </div>
    );
  }
  return { default: ScreenProbe };
});
vi.mock('../SleepOverlay', () => ({ default: () => null }));
vi.mock('../BackgroundProviderLayer', () => ({ default: () => null }));
vi.mock('../PluginServiceLayer', () => ({ default: () => null }));
vi.mock('../AlertOverlay', () => ({ default: () => null }));
vi.mock('../TimerOverlay', () => ({ default: () => null }));
vi.mock('../NetworkIndicator', () => ({ default: () => null }));
vi.mock('../useLiveConfig', () => ({
  useLiveConfig: ({ initialScreens: screens, initialSettings: settings, hubTimezone, initialRules: rules }: {
    initialScreens: Screen[];
    initialSettings: GlobalSettings;
    hubTimezone: string;
    initialRules?: DisplayRule[];
  }) => ({ screens, settings: { ...settings, timezone: settings.timezone || hubTimezone }, profiles: [], rules, displays: [] }),
}));
vi.mock('../useSharedDisplayData', () => ({ useSharedDisplayData: () => ({}) }));
vi.mock('../usePrefetchNextScreen', () => ({ usePrefetchNextScreen: () => {} }));
vi.mock('../useBootWarmup', () => ({ useBootWarmup: () => {} }));
vi.mock('@/i18n', () => ({ useTranslate: () => (key: string) => key }));
vi.mock('../useBackgroundRotation', () => ({ useBackgroundRotation: () => ({}) }));
vi.mock('@/hooks/useDisplayCommands', () => ({
  useDisplayCommands: () => {},
  useStatusReporter: () => {},
}));
vi.mock('@/stores/plugin-store', () => ({
  usePluginStore: (sel: (s: { loadPlugins: () => void; plugins: Map<string, unknown> }) => unknown) =>
    sel({ loadPlugins: () => {}, plugins: new Map() }),
}));

import ScreenRotator from '../ScreenRotator';

function screenOf(id: string, extra: Partial<Screen> = {}): Screen {
  return {
    id,
    name: `${id} name`,
    backgroundImage: '',
    modules: [{
      id: `${id}-text`, type: 'text', position: { x: 0, y: 0 }, size: { w: 100, h: 100 }, zIndex: 1,
      config: { content: id }, style: {} as Screen['modules'][number]['style'],
    }],
    ...extra,
  };
}

const SCREENS: Screen[] = [
  screenOf('home'),
  screenOf('weather'),
  screenOf('notes'),
  screenOf('recipes', { rotation: 'opened', goBackAfterMs: 1_500 }),
];

function renderRotator() {
  return render(
    <ScreenRotator
      hubTimezone="UTC"
      screens={SCREENS}
      settings={makeTestSettings({ timezone: 'UTC', rotationIntervalMs: 60_000, transitionEffect: 'slide', transitionDuration: 0.6 })}
      rules={[]}
    />,
  );
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
const press = (key: string) => act(() => { fireEvent.keyDown(window, { key }); });
/** Lets in the code a test held back. */
const codeArrives = () => act(async () => { code.arrive(); });
const shownNow = () => dom.getByTestId('screen').getAttribute('data-screen');
const click = (name: string) => act(() => { fireEvent.click(dom.getByRole('button', { name })); });
/** The last change once the browser has taken its new picture. */
async function lastChange() {
  await waitFor(() => expect(browser.changes.at(-1)?.after).toBeTruthy());
  // Past the guard that swallows a second tap right after a screen change.
  await wait(600);
  return browser.changes.at(-1)!;
}
/** Which way the new screen came in: from the right for forward, from the left for backward. */
const cameIn = () => {
  const enter = browser.animate.mock.calls.filter(([, options]) => (options as { pseudoElement?: string }).pseudoElement === '::view-transition-new(root)').at(-1)?.[0] as Keyframe[] | undefined;
  return String(enter?.[0]?.transform).includes('-100%') ? 'backward' : 'forward';
};

describe('ScreenRotator: the pictures a screen change takes', () => {
  // A fresh page each time: no module's code has reached it yet.
  beforeEach(() => { code.reset(); });
  afterEach(() => {
    browser.running.held = false;
    browser.running.finishes.splice(0).forEach((finish) => finish());
    cleanup();
    browser.changes.length = 0;
    browser.animate.mockClear();
  });

  it('opens a screen by moving from the screen in front to it, even before its code has arrived', async () => {
    renderRotator();
    await wait(50);
    click('show:recipes');
    expect(await lastChange()).toEqual({ before: 'home', after: 'recipes' });
    expect(cameIn()).toBe('forward');
    expect(dom.getByText('the recipe book')).toBeTruthy();
  });

  it('goes back by the chip from the opened screen to the one it left, moving backward', async () => {
    renderRotator();
    await wait(50);
    click('show:recipes');
    await lastChange();
    click('back');
    expect(await lastChange()).toEqual({ before: 'recipes', after: 'home' });
    expect(cameIn()).toBe('backward');
  });

  it('goes back the same way by Escape and when its quiet time runs out', async () => {
    renderRotator();
    await wait(50);
    click('show:recipes');
    await lastChange();
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(await lastChange()).toEqual({ before: 'recipes', after: 'home' });
    click('show:recipes');
    await lastChange();
    const changes = browser.changes.length;
    await waitFor(() => expect(browser.changes.length).toBe(changes + 1), { timeout: 2_500 });
    expect(await lastChange()).toEqual({ before: 'recipes', after: 'home' });
    expect(cameIn()).toBe('backward');
  });

  it('moves to a screen in the rotation on its first visit, while its code is still on the way', async () => {
    renderRotator();
    await wait(50);
    click('show:weather');
    expect(await lastChange()).toEqual({ before: 'home', after: 'weather' });
    expect(dom.getByText('the forecast')).toBeTruthy();
  });

  it("starts no change while the new screen's code is on the way, and keeps the old screen up", async () => {
    renderRotator();
    await wait(50);
    code.hold();
    click('show:weather');
    await wait(10);
    // The browser paints nothing while a change's update is pending, so no
    // change may start before the code is here: the wall would stand still.
    expect(browser.changes).toHaveLength(0);
    expect(shownNow()).toBe('home');
    await codeArrives();
    expect(await lastChange()).toEqual({ before: 'home', after: 'weather' });
    expect(browser.changes).toHaveLength(1);
  });

  it("goes back by Escape pressed while the opened screen's code is on the way, without leaving Home", async () => {
    renderRotator();
    await wait(50);
    code.hold();
    click('show:recipes');
    await wait(10);
    press('Escape');
    await codeArrives();
    await wait(200);
    expect(shownNow()).toBe('home');
    expect(browser.changes).toHaveLength(0);
    expect(dom.queryByText('the recipe book')).toBeNull();
    // The way back was taken, so the quiet time has nothing to take back.
    await wait(1_700);
    expect(shownNow()).toBe('home');
    expect(browser.changes).toHaveLength(0);
  });

  it('counts every arrow pressed while the code is on the way, and moves once to where they lead', async () => {
    renderRotator();
    await wait(50);
    code.hold();
    press('ArrowRight');
    await wait(10);
    press('ArrowRight');
    await codeArrives();
    expect(await lastChange()).toEqual({ before: 'home', after: 'notes' });
    expect(browser.changes).toHaveLength(1);
    expect(cameIn()).toBe('forward');
    expect(dom.getByText('the notes board')).toBeTruthy();
  });

  it('takes a tap on a dot made while the screen moves to that screen once the move is over', async () => {
    const elementFromPoint = document.elementFromPoint;
    try {
      renderRotator();
      await wait(50);
      browser.running.held = true;
      press('ArrowRight');
      expect(await lastChange()).toEqual({ before: 'home', after: 'weather' });
      // While a view transition runs the browser hands the tap to the page
      // itself; under the finger is the dot for Notes, which holds still.
      const notesDot = dom.getByTestId('pagination-dots').querySelectorAll('button')[2];
      document.elementFromPoint = () => notesDot;
      act(() => { document.documentElement.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 540, clientY: 1880 })); });
      expect(shownNow()).toBe('weather');
      browser.running.held = false;
      act(() => { browser.running.finishes.splice(0).forEach((finish) => finish()); });
      expect(await lastChange()).toEqual({ before: 'weather', after: 'notes' });
      expect(browser.changes).toHaveLength(2);
    } finally {
      document.elementFromPoint = elementFromPoint;
    }
  });
});

// @vitest-environment jsdom

import { describe, it, expect, afterEach, vi } from 'vitest';
import { lazy } from 'react';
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
            finish();
          });
        }, 0);
      });
      return { ready: Promise.resolve(), finished, updateCallbackDone, skipTransition: () => {} };
    },
  });
  const animate = vi.fn();
  document.documentElement.animate = animate as unknown as typeof document.documentElement.animate;
  return { changes, animate };
});

vi.mock('../ScreenRenderer', () => {
  // The code of the opened screen's module, and of Weather's, arrives a
  // moment after it is first asked for, as a module's chunk does on a wall.
  const arrives = (words: string) => lazy(() => new Promise<{ default: () => React.JSX.Element }>((resolve) => {
    setTimeout(() => resolve({ default: () => <span>{words}</span> }), 40);
  }));
  const RecipesBody = arrives('the recipe book');
  const WeatherBody = arrives('the forecast');
  function ScreenProbe({ screen, openedBack }: { screen: Screen; openedBack?: { onBack: () => void; hidden: boolean } }) {
    const rotation = useRotation();
    return (
      <div data-testid="screen" data-screen={screen.id}>
        {screen.id === 'recipes' && <RecipesBody />}
        {screen.id === 'weather' && <WeatherBody />}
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
const click = (name: string) => act(() => { fireEvent.click(dom.getByRole('button', { name })); });
/** The last change once the browser has taken its new picture. */
async function lastChange() {
  await waitFor(() => expect(browser.changes.at(-1)?.after).not.toBeNull());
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
  afterEach(() => {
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
});

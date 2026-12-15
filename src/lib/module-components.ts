import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import type { BuiltinModuleType, ModuleType, Screen } from '@/types/config';
import { isModuleEnabled } from '@/lib/schedule';
import { usePluginStore } from '@/stores/plugin-store';

// Module components have heterogeneous props (each module has its own config
// type). The `satisfies` clause makes a missing or extra BuiltinModuleType key
// a compile error; the cast below widens the props because ComponentType is
// contravariant in props, preventing direct assignment of specific component
// types.
const builtinComponentEntries = {
  clock: dynamic(() => import('@/components/modules/clock/ClockModule')),
  calendar: dynamic(() => import('@/components/modules/CalendarModule')),
  weather: dynamic(() => import('@/components/modules/weather/WeatherModule')),
  countdown: dynamic(() => import('@/components/modules/countdown/CountdownModule')),
  'dad-joke': dynamic(() => import('@/components/modules/DadJokeModule')),
  text: dynamic(() => import('@/components/modules/TextModule')),
  image: dynamic(() => import('@/components/modules/ImageModule')),
  video: dynamic(() => import('@/components/modules/VideoModule')),
  quote: dynamic(() => import('@/components/modules/QuoteModule')),
  todo: dynamic(() => import('@/components/modules/TodoModule')),
  'sticky-note': dynamic(() => import('@/components/modules/StickyNoteModule')),
  notes: dynamic(() => import('@/components/modules/notes/NotesModule')),
  greeting: dynamic(() => import('@/components/modules/GreetingModule')),
  news: dynamic(() => import('@/components/modules/NewsModule')),
  'stock-ticker': dynamic(() => import('@/components/modules/StockTickerModule')),
  crypto: dynamic(() => import('@/components/modules/CryptoModule')),
  'word-of-day': dynamic(() => import('@/components/modules/WordOfDayModule')),
  history: dynamic(() => import('@/components/modules/HistoryModule')),
  'moon-phase': dynamic(() => import('@/components/modules/MoonPhaseModule')),
  'sunrise-sunset': dynamic(() => import('@/components/modules/SunriseSunsetModule')),
  'photo-slideshow': dynamic(() => import('@/components/modules/PhotoSlideshowModule')),
  'qr-code': dynamic(() => import('@/components/modules/QRCodeModule')),
  'year-progress': dynamic(() => import('@/components/modules/YearProgressModule')),
  traffic: dynamic(() => import('@/components/modules/TrafficModule')),
  sports: dynamic(() => import('@/components/modules/sports/SportsModule')),
  'air-quality': dynamic(() => import('@/components/modules/AirQualityModule')),
  todoist: dynamic(() => import('@/components/modules/TodoistModule')),
  'rain-map': dynamic(() => import('@/components/modules/RainMapModule')),
  'multi-month': dynamic(() => import('@/components/modules/MultiMonthModule')),
  'garbage-day': dynamic(() => import('@/components/modules/GarbageDayModule')),
  standings: dynamic(() => import('@/components/modules/standings/StandingsModule')),
  affirmations: dynamic(() => import('@/components/modules/AffirmationsModule')),
  date: dynamic(() => import('@/components/modules/date/DateModule')),
  'display-control': dynamic(() => import('@/components/modules/DisplayControlModule')),
  'quick-timer': dynamic(() => import('@/components/modules/QuickTimerModule')),
  'system-health': dynamic(() => import('@/components/modules/system-health/SystemHealthModule')),
  'meal-planner': dynamic(() => import('@/components/modules/meal-planner/MealPlannerModule')),
  iframe: dynamic(() => import('@/components/modules/IframeModule')),
  icon: dynamic(() => import('@/components/modules/IconModule')),
  shape: dynamic(() => import('@/components/modules/ShapeModule')),
  'chore-chart': dynamic(() => import('@/components/modules/chore-chart/ChoreChartModule')),
  timetable: dynamic(() => import('@/components/modules/timetable/TimetableModule')),
  'fullscreen-calendar': dynamic(() => import('@/components/modules/fullscreen-calendar/FullscreenCalendarModule')),
  'fullscreen-chore-chart': dynamic(() => import('@/components/modules/fullscreen-chore-chart/FullscreenChoreChartModule')),
  'fullscreen-meal-planner': dynamic(() => import('@/components/modules/fullscreen-meal-planner/FullscreenMealPlannerModule')),
  'fullscreen-photo': dynamic(() => import('@/components/modules/fullscreen-photo/FullscreenPhotoModule')),
  'fullscreen-weather': dynamic(() => import('@/components/modules/fullscreen-weather/FullscreenWeatherModule')),
  'fullscreen-news': dynamic(() => import('@/components/modules/fullscreen-news/FullscreenNewsModule')),
} satisfies Record<BuiltinModuleType, unknown>;

const builtinComponents =
  builtinComponentEntries as unknown as Record<BuiltinModuleType, ComponentType<Record<string, unknown>>>;

/** All builtin module types with a registered component (for registry-sync tests). */
export const BUILTIN_COMPONENT_TYPES = Object.keys(builtinComponents) as BuiltinModuleType[];

/** Resolve a module type to its React component. Checks built-in first, then plugins. */
export function getModuleComponent(type: ModuleType): ComponentType<Record<string, unknown>> | undefined {
  if (type in builtinComponents) {
    return builtinComponents[type as BuiltinModuleType];
  }
  if (type.startsWith('plugin:')) {
    return usePluginStore.getState().plugins.get(type)?.component;
  }
  return undefined;
}

/**
 * React's lazy component inside a module's `dynamic()` wrapper, found once
 * per type. next/dynamic's wrapper is a plain function, no hooks, that
 * returns `<Lazy {...props} />` (inside fragments); calling it outside a
 * render hands back that element. `module-components.test.ts` checks this for
 * every built-in type, so a Next.js that builds the wrapper differently fails
 * there rather than on a wall.
 *
 * Why not import the module's file a second time instead: the bundler gives
 * each `import()` written in the source its own set of files, so the code
 * fetched that way was not the code the screen then drew, and the screen
 * still waited for its own. And `dynamic` must keep its import written inside
 * its own call: that is how the server knows which files to preload for the
 * first screen.
 */
interface LazyComponent {
  $$typeof: symbol;
  _payload: unknown;
  _init: (payload: unknown) => unknown;
}

const REACT_LAZY = Symbol.for('react.lazy');
const lazyOfType = new Map<string, LazyComponent | null>();

function findLazy(node: unknown, depth: number): LazyComponent | null {
  if (depth > 6 || node === null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findLazy(child, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const element = node as { type?: { $$typeof?: symbol }; props?: { children?: unknown } };
  if (element.type?.$$typeof === REACT_LAZY) return element.type as LazyComponent;
  return findLazy(element.props?.children, depth + 1);
}

function lazyInside(type: BuiltinModuleType): LazyComponent | null {
  if (!lazyOfType.has(type)) {
    let found: LazyComponent | null = null;
    try {
      found = findLazy((builtinComponents[type] as unknown as (props: object) => unknown)({}), 0);
    } catch {
      found = null;
    }
    lazyOfType.set(type, found);
  }
  return lazyOfType.get(type) ?? null;
}

/**
 * Starts a module type's code on its way, the way drawing it would, and
 * answers null once React can draw it at once, or a promise that settles
 * when it can (true) or cannot (false: the hub did not send it, and drawing
 * the module shows the box a module that failed shows).
 */
function loadModuleCode(type: ModuleType): Promise<boolean> | null {
  if (!(type in builtinComponents)) return null;
  const lazy = lazyInside(type as BuiltinModuleType);
  if (!lazy) return null;
  try {
    // React's own first step in drawing a lazy component: it fetches the
    // code, and throws the promise of it until it has arrived.
    lazy._init(lazy._payload);
    return null;
  } catch (pending) {
    if (pending !== null && typeof (pending as PromiseLike<unknown>).then === 'function') {
      return Promise.resolve(pending as PromiseLike<unknown>).then(() => true, () => false);
    }
    return Promise.resolve(false);
  }
}

/**
 * Asks for the code of every module a screen draws that has not reached the
 * page yet. Null when all of it is here, so React draws the screen in one
 * go; otherwise a promise that settles once it has: true when it all came,
 * false when any of it could not be loaded.
 *
 * A screen change waits on this before it starts (useScreenTransition), and
 * the wall asks it ahead for the screens it may show next
 * (useWarmScreenCode). Plugins are not asked: their bundles load when the
 * wall starts, and one still loading draws its stand-in instead of holding
 * the screen. Modules shown on every screen and background providers are
 * drawn from the first frame, so theirs is here already.
 */
export function loadScreenCode(screen: Pick<Screen, 'modules'>): Promise<boolean> | null {
  const waits: Promise<boolean>[] = [];
  for (const mod of screen.modules) {
    if (mod.showOnEveryScreen || mod.backgroundProvider || !isModuleEnabled(mod)) continue;
    const wait = loadModuleCode(mod.type);
    if (wait) waits.push(wait);
  }
  if (waits.length === 0) return null;
  return Promise.all(waits).then((arrived) => arrived.every(Boolean));
}

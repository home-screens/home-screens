import type {
  ModuleInstance,
  ModuleSchedule,
  ModuleVisibility,
  Profile,
  Screen,
  VisibilityCondition,
} from '@/types/config';
import type { SharedStateEntry } from '@/lib/shared-state-types';
import { parseLooseTimeToMinutes } from '@/lib/clock-time';
import { wallClockParts, type WallClock } from '@/lib/timezone';
import { isSunTime, sunMinutesToday, sunThroughTheYear, sunToday, type SunDay, type SunTime } from '@/lib/sun-clock';

/**
 * The clock a schedule or `time` condition is judged against. Live callers pass
 * `wallClockParts(new Date(), timezone)`, read straight from Intl. A Date is
 * read through its own local getters: a synthetic calendar probe (the week
 * strip's) or a test's `new Date(y, m, d, h, min)`. A shifted Date from
 * `createTZDate` also works, except for the hour a year when the household's
 * time falls in this machine's own spring-forward gap, which is why live
 * clocks are passed as parts.
 */
export type ScheduleClock = WallClock | Date;

/** The day and minute a `ScheduleClock` reads. */
export function readScheduleClock(now: ScheduleClock): WallClock {
  return now instanceof Date ? wallClockParts(now) : now;
}

/**
 * The three AND-combined gates every module instance passes before it is
 * drawn anywhere: the on/off switch, the schedule and the visibility
 * conditions. Shared by the screen renderer and PinnedModuleLayer so a module
 * pinned to every screen obeys exactly the rules it obeyed on its home
 * screen. `now` is the display-zone minute clock, so a `time` condition
 * re-evaluates on the existing minute tick with no extra timer.
 */
export function passesModuleGates(
  mod: ModuleInstance,
  now: ScheduleClock,
  states: ReadonlyMap<string, SharedStateEntry>,
): boolean {
  return isModuleEnabled(mod) && isModuleVisible(mod.schedule, now) && evaluateVisibility(mod.visibility, states, now);
}

/**
 * Returns false only when the module has been explicitly disabled
 * (`enabled === false`). Undefined / true both mean "enabled".
 * Mirrors the `Screen.enabled` convention used by ScreenRotator and the remote view.
 */
export function isModuleEnabled(mod: Pick<ModuleInstance, 'enabled'>): boolean {
  return mod.enabled !== false;
}

/**
 * Determine whether a module should be visible right now based on its schedule.
 * Returns true if the module has no schedule (always visible).
 */
export function isModuleVisible(schedule: ModuleSchedule | undefined, now: ScheduleClock): boolean {
  if (!schedule) return true;
  const inWindow = matchesTimeWindow(
    schedule.daysOfWeek,
    schedule.startTime,
    schedule.endTime,
    now,
    schedule.endDayOffset,
  );
  return schedule.invert ? !inWindow : inWindow;
}

/**
 * Where a window's From or Until falls on today's clock, in minutes from
 * midnight: a clock time as written, `sunrise` or `sunset` as that moment
 * today at home (`sun-clock.ts`). Null for an end left empty, one that cannot
 * be read, and a sun time nobody can work out (no location, or a day with no
 * sunrise); every caller then treats the end as open, as it always has for an
 * empty one. Whether the window runs overnight is `resolveWindow`'s answer,
 * not a comparison of these two numbers.
 */
export function scheduleTimeMinutes(time: string | undefined | null): number | null {
  return isSunTime(time) ? sunMinutesToday(time) : parseLooseTimeToMinutes(time);
}

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
/** Sunday to Saturday: what a window with no days picked means. */
export const EVERY_DAY: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

/**
 * Core day/time-window match shared by module schedules (`isModuleVisible`)
 * and `time` visibility conditions, so the two can never disagree about which
 * day a post-midnight instant belongs to. No `invert`, which is a
 * schedule-only concept; the condition tree negates with a `not` group. `now`
 * is the display's wall clock (callers use `useWallClock` / `wallClockParts`
 * with the configured zone).
 *
 * Every selected day opens one window on a minutes-since-Sunday-midnight line:
 * it opens at `day * 1440 + start` and closes at `(day + span) * 1440 + end`,
 * end exclusive. `start`, `end` and `span` come from `resolveWindow` below. A
 * window that closes before it opens (a sun end that has crossed the other
 * end today) is empty that day.
 *
 * Testing `now + one week` as well as `now` is what lets a window opened late
 * on Saturday reach into Sunday: Sunday is minute 0 of the line, so it only
 * falls inside such a window once a week has been added to it.
 */
function matchesTimeWindow(
  daysOfWeek: number[] | undefined,
  startTime: string | undefined,
  endTime: string | undefined,
  now: ScheduleClock,
  endDayOffset?: number,
): boolean {
  const { start, end, span } = resolveWindow(startTime, endTime, endDayOffset);

  const days = daysOfWeek && daysOfWeek.length > 0 ? daysOfWeek : EVERY_DAY;
  const { dayOfWeek, minuteOfDay } = readScheduleClock(now);
  const nowMinutes = minuteOfDay + dayOfWeek * MINUTES_PER_DAY;

  for (const day of days) {
    const opens = day * MINUTES_PER_DAY + start;
    const closes = (day + span) * MINUTES_PER_DAY + end;
    if (nowMinutes >= opens && nowMinutes < closes) return true;
    if (nowMinutes + MINUTES_PER_WEEK >= opens && nowMinutes + MINUTES_PER_WEEK < closes) return true;
  }
  return false;
}

/**
 * A span of 0-6 whole days, or null when unset. Anything out of range or
 * non-integer is treated as unset rather than trusted, so a hand-edited
 * config.json cannot produce a window that laps itself.
 */
function clampSpan(endDayOffset: number | undefined): number | null {
  if (endDayOffset === undefined || !Number.isInteger(endDayOffset)) return null;
  if (endDayOffset < 0 || endDayOffset > 6) return null;
  return endDayOffset;
}

/**
 * One end of a window as the window math reads it: `minutes` from its day's
 * midnight, and `sun` when the end follows the sun and that day's moment is
 * known. A sun time nobody can work out reads as the empty end it counts as.
 */
interface WindowEnd {
  minutes: number;
  sun: SunTime | null;
}

function readWindowEnd(time: string | undefined, empty: number, sun: SunDay | null): WindowEnd {
  if (!isSunTime(time)) return { minutes: parseLooseTimeToMinutes(time) ?? empty, sun: null };
  const minutes = sun?.[time] ?? null;
  return minutes === null ? { minutes: empty, sun: null } : { minutes, sun: time };
}

/**
 * Midnight up to 4:00 AM: the small hours, which a household counts as the
 * end of the night before, never as a morning the sun can rise into.
 */
const SMALL_HOURS_END = 4 * 60;

/**
 * Whether a window with no usable `endDayOffset` closes the next day.
 *
 * Two clock times: when the end is at or before the start. "At" matters:
 * equal times are the only way to store a full 24-hour repeating window (the
 * strip's end drag lands there at its cap), and a zero-length window is of no
 * use to anyone.
 *
 * With a sun end, the household wrote an order that has to mean the same in
 * June as in December, so today's sun cannot decide it. The window runs
 * overnight when the clock rule would say so on every day of the year at
 * home; where the days disagree, it keeps the written order:
 * - "sunset until 12:00 AM / 1:00 AM / 6:00 AM / 12:00 PM" and "10:00 PM /
 *   1:00 PM until sunrise" run overnight: the clock time is before the
 *   year's earliest sunset, or after its latest sunrise.
 * - "sunset until 10:00 PM" in Oslo, "6:00 AM until sunrise": the sun falls
 *   on both sides of the clock time through the year, so the window does not
 *   run overnight and is empty on a day the sun passes the clock time, rather
 *   than nearly a whole day. Such a window always shows on some day.
 * - A clock time in the small hours after sunrise is that night ("sunrise
 *   until 12:00 AM / 1:00 AM"), even where the sun rises before it in the
 *   days either side of the midnight sun.
 * - Sunrise until sunset is the day and sunset until sunrise the night; the
 *   same sun word at both ends is a full day, as equal clock times are.
 * A sun end whose moment is unknown today has already been read as the empty
 * end it counts as, so the clock rule decides.
 */
function runsOvernight(start: WindowEnd, end: WindowEnd): boolean {
  if (!start.sun && !end.sun) return start.minutes >= end.minutes;
  if (start.sun && end.sun) return start.sun === end.sun || start.sun === 'sunset';
  const sun = (start.sun ?? end.sun) as SunTime;
  // Today's sun is known, so the year at home is too; today alone is the fallback.
  const today = (start.sun ? start : end).minutes;
  const stretch = sunThroughTheYear()?.[sun] ?? { earliest: today, latest: today };
  if (start.sun) {
    if (sun === 'sunrise' && end.minutes < SMALL_HOURS_END) return true;
    return end.minutes <= stretch.earliest;
  }
  return start.minutes >= stretch.latest;
}

/**
 * THE reading of a stored window, shared by the predicate above, the editor's
 * controls, the summary text and the week strip, so they cannot disagree
 * about what a stored schedule currently means: where it opens and closes in
 * minutes from its start day's midnight, and how many days after its start
 * day it closes. `sun` is the day whose sunrise and sunset stand in for the
 * sun words: today's, except when the editor asks about another day.
 *
 * An explicit `endDayOffset` above zero wins. Zero means the same as omitted:
 * the span editor's "Ends on" select writes it when the start day is picked,
 * and the type promises it is a plain window, so an overnight pair must still
 * wrap. Without a usable offset, `runsOvernight` decides.
 */
export function resolveWindow(
  startTime: string | undefined,
  endTime: string | undefined,
  endDayOffset: number | undefined,
  sun: SunDay | null = sunToday(),
): { start: number; end: number; span: number } {
  const start = readWindowEnd(startTime, 0, sun);
  const end = readWindowEnd(endTime, MINUTES_PER_DAY, sun);
  const explicit = clampSpan(endDayOffset);
  const span = explicit || (runsOvernight(start, end) ? 1 : 0);
  return { start: start.minutes, end: end.minutes, span };
}

/**
 * How many days after its start day a window closes. See `resolveWindow`.
 */
export function resolveSpanDays(schedule: ModuleSchedule | undefined): number {
  return resolveWindow(schedule?.startTime, schedule?.endTime, schedule?.endDayOffset).span;
}

/**
 * Whether a schedule leaves any time in the week with the sun where it stands
 * on `sun`'s day: the question `isModuleVisible` answers minute by minute,
 * answered from the window's length, so the editor can put it to every day of
 * the year. Shown during the window, any length will do. Hidden during it,
 * time is left unless each picked day's window reaches the next picked day's.
 */
export function scheduleLeavesTime(schedule: ModuleSchedule, sun: SunDay | null): boolean {
  const { start, end, span } = resolveWindow(schedule.startTime, schedule.endTime, schedule.endDayOffset, sun);
  const length = span * MINUTES_PER_DAY + end - start;
  if (!schedule.invert) return length > 0;
  const days = [...new Set(schedule.daysOfWeek?.length ? schedule.daysOfWeek : EVERY_DAY)].sort((a, b) => a - b);
  const longestGap = Math.max(...days.map((day, i) => ((days[(i + 1) % days.length] - day + 6) % 7) + 1));
  return length < longestGap * MINUTES_PER_DAY;
}

/**
 * Which of the two shapes a schedule is, derived rather than stored.
 *
 * `repeat` gives every picked day its own window, at most 24 hours long, so
 * two picked days can never light the same hour. `span` is one stretch from a
 * single start day, which is the only shape that can run for days.
 *
 * Keeping them apart is what makes overlap impossible: an explicit
 * `endDayOffset` above zero means a span, and a span always has exactly one
 * start day. A zero offset is a plain window either way, so it reads as
 * `repeat` and nothing is lost.
 */
export function scheduleShape(schedule: ModuleSchedule | undefined): 'repeat' | 'span' {
  const explicit = clampSpan(schedule?.endDayOffset);
  return explicit !== null && explicit > 0 ? 'span' : 'repeat';
}

/**
 * Evaluate a module's shared-state visibility conditions. Pure: takes a
 * state snapshot, never touches the store. Returns true = visible.
 *
 * Semantics (see the ModuleVisibility type for rationale):
 * - No visibility / empty conditions → visible.
 * - A condition with no key picked yet, and a group left with nothing else,
 *   is skipped (`completeConditions`): pressing "Add condition" must not take
 *   a card or a screen off the wall while the key is still being chosen.
 * - If ANY sourceKey referenced anywhere in the tree is unpublished, return
 *   the `whenUnknown` outcome (default hide) WITHOUT evaluating. Leaves are
 *   therefore always plain true/false over known values, so `not`/`or` never
 *   negate an "unknown" into a surprise "visible".
 * - Top-level conditions AND together. Met → show, unmet → hide.
 */
export function evaluateVisibility(
  visibility: ModuleVisibility | undefined,
  states: ReadonlyMap<string, SharedStateEntry>,
  now: ScheduleClock = new Date(),
): boolean {
  if (!visibility) return true;
  const conditions = completeConditions(visibility.conditions);
  if (conditions.length === 0) return true;

  if (hasUnknownKey(conditions, states)) {
    return (visibility.whenUnknown ?? 'hide') === 'show';
  }

  return conditions.every((c) => evaluateCondition(c, states, now));
}

/** A state or number condition with no key picked yet: a row still being filled in. */
function isUnpicked(c: VisibilityCondition): boolean {
  return (c.kind === 'state' || c.kind === 'numeric') && c.sourceKey === '';
}

/**
 * The visibility tree without the rows still being filled in: conditions with
 * no key picked, and any group left holding nothing else. `evaluateVisibility`
 * judges only what is left. Display rules and text looks keep such a row as
 * undecided instead, so a half-made rule never fires.
 */
export function completeConditions(conditions: VisibilityCondition[]): VisibilityCondition[] {
  let changed = false;
  const out: VisibilityCondition[] = [];
  for (const c of conditions) {
    if (c.kind === 'and' || c.kind === 'or' || c.kind === 'not') {
      const inner = completeConditions(c.conditions);
      if (inner.length === 0) {
        changed = true;
        continue;
      }
      if (inner !== c.conditions) changed = true;
      out.push(inner === c.conditions ? c : { ...c, conditions: inner });
    } else if (isUnpicked(c)) {
      changed = true;
    } else {
      out.push(c);
    }
  }
  return changed ? out : conditions;
}

/** True when the tree holds a row still being filled in (see `completeConditions`). */
export function hasUnpickedConditions(conditions: VisibilityCondition[]): boolean {
  return completeConditions(conditions) !== conditions;
}

function hasUnknownKey(
  conditions: VisibilityCondition[],
  states: ReadonlyMap<string, SharedStateEntry>,
): boolean {
  for (const c of conditions) {
    if (c.kind === 'and' || c.kind === 'or' || c.kind === 'not') {
      if (hasUnknownKey(c.conditions, states)) return true;
    } else if (c.kind === 'time') {
      // A time condition has no shared-state key; it is always decidable
      // from the clock, never unknown, so it can't trip whenUnknown.
      continue;
    } else if (!states.has(c.sourceKey)) {
      return true;
    }
  }
  return false;
}

function evaluateCondition(
  condition: VisibilityCondition,
  states: ReadonlyMap<string, SharedStateEntry>,
  now: ScheduleClock,
): boolean {
  switch (condition.kind) {
    case 'state': {
      const value = states.get(condition.sourceKey)?.value ?? '';
      if (condition.equals !== undefined && !matchesAny(value, condition.equals)) return false;
      if (condition.notEquals !== undefined && matchesAny(value, condition.notEquals)) return false;
      return true;
    }
    case 'numeric': {
      const raw = states.get(condition.sourceKey)?.value ?? '';
      const num = raw.trim() === '' ? NaN : Number(raw);
      // A published value that doesn't parse as a number fails the condition.
      if (!Number.isFinite(num)) return false;
      if (condition.above !== undefined) {
        const met = condition.aboveInclusive ? num >= condition.above : num > condition.above;
        if (!met) return false;
      }
      if (condition.below !== undefined) {
        const met = condition.belowInclusive ? num <= condition.below : num < condition.below;
        if (!met) return false;
      }
      return true;
    }
    case 'time':
      return matchesTimeWindow(
        condition.daysOfWeek,
        condition.startTime,
        condition.endTime,
        now,
        condition.endDayOffset,
      );
    case 'and':
      return condition.conditions.every((c) => evaluateCondition(c, states, now));
    case 'or':
      return condition.conditions.some((c) => evaluateCondition(c, states, now));
    case 'not':
      // HA semantics: `not` is true when NONE of its conditions are met.
      return !condition.conditions.some((c) => evaluateCondition(c, states, now));
  }
}

/**
 * Three-valued evaluation of a condition list (top-level AND): `undefined`
 * means the value cannot be determined from the published keys. Kleene
 * semantics: an `or` with one known-true branch is definitively true even
 * when a sibling key is unpublished, so "smoke OR co" resolves off the smoke
 * sensor alone. Module visibility keeps the coarser whenUnknown gate in
 * `evaluateVisibility`; the display-rule engine needs this finer result.
 *
 * Adding a condition kind means updating `evaluateCondition` AND
 * `evaluateConditionTri` below: both switches live here so neither can
 * drift out of sight of the other.
 */
export function evaluateConditionsTri(
  conditions: VisibilityCondition[],
  states: ReadonlyMap<string, SharedStateEntry>,
  now: ScheduleClock = new Date(),
): boolean | undefined {
  let unknown = false;
  for (const c of conditions) {
    const v = evaluateConditionTri(c, states, now);
    if (v === false) return false;
    if (v === undefined) unknown = true;
  }
  return unknown ? undefined : true;
}

function evaluateConditionTri(
  condition: VisibilityCondition,
  states: ReadonlyMap<string, SharedStateEntry>,
  now: ScheduleClock,
): boolean | undefined {
  switch (condition.kind) {
    case 'state':
    case 'numeric':
      // Unpublished (or still-blank) keys are unknown, never plain false:
      // `not`/`or` must not launder an unknown into a definite value.
      if (!states.has(condition.sourceKey)) return undefined;
      return evaluateCondition(condition, states, now);
    case 'time':
      // Always decidable from the clock: a definite boolean, never unknown.
      return evaluateCondition(condition, states, now);
    case 'and':
      return evaluateConditionsTri(condition.conditions, states, now);
    case 'or': {
      let unknown = false;
      for (const c of condition.conditions) {
        const v = evaluateConditionTri(c, states, now);
        if (v === true) return true;
        if (v === undefined) unknown = true;
      }
      return unknown ? undefined : false;
    }
    case 'not': {
      // `not` is true when NONE of its conditions are met (HA semantics):
      // one met → definitively false; any unknown → could be met → unknown.
      let unknown = false;
      for (const c of condition.conditions) {
        const v = evaluateConditionTri(c, states, now);
        if (v === true) return false;
        if (v === undefined) unknown = true;
      }
      return unknown ? undefined : true;
    }
  }
}

/**
 * Collect every sourceKey referenced anywhere in a condition tree into
 * `into`. The ONE walker every consumer of the closed `VisibilityCondition`
 * union shares (module subscriptions, rule subscriptions, demand
 * computation); a new condition kind added here is picked up by all of
 * them at once instead of silently missing from some.
 */
export function collectSourceKeys(conditions: VisibilityCondition[], into: Set<string>): void {
  for (const c of conditions) {
    if (c.kind === 'and' || c.kind === 'or' || c.kind === 'not') collectSourceKeys(c.conditions, into);
    else if (c.kind === 'time') continue; // no shared-state key to demand
    else into.add(c.sourceKey);
  }
}

/**
 * True when any condition in the tree is a `time` condition. Callers use this
 * to arm a wall-clock re-evaluation tick (the display re-runs condition
 * evaluation on shared-state changes only; a time boundary crossing has no
 * state change behind it). Cheap enough to run per render.
 */
export function containsTimeCondition(conditions: VisibilityCondition[]): boolean {
  for (const c of conditions) {
    if (c.kind === 'time') return true;
    if ((c.kind === 'and' || c.kind === 'or' || c.kind === 'not') && containsTimeCondition(c.conditions)) {
      return true;
    }
  }
  return false;
}

/**
 * All sourceKeys referenced by any module's visibility tree, deduped and
 * sorted (stable output for memoization). Lets the renderer subscribe to
 * only the shared-state keys the current screen actually conditions on.
 */
export function collectConditionSourceKeys(modules: ModuleInstance[]): string[] {
  const keys = new Set<string>();
  for (const mod of modules) {
    if (mod.visibility?.conditions) collectSourceKeys(mod.visibility.conditions, keys);
  }
  return Array.from(keys).sort();
}

/**
 * Whether a screen takes part in the rotation right now: on, inside its
 * schedule window, and its visibility conditions met. The one predicate the
 * rotator, the editor's screen badges and the tests share, so the three
 * screen gates can never be combined two different ways.
 */
export function isScreenInRotation(
  screen: Pick<Screen, 'enabled' | 'schedule' | 'visibility'>,
  now: ScheduleClock,
  states: ReadonlyMap<string, SharedStateEntry>,
): boolean {
  return screen.enabled !== false
    && isModuleVisible(screen.schedule, now)
    && evaluateVisibility(screen.visibility, states, now);
}

/**
 * All sourceKeys referenced by the screens' OWN visibility trees (not their
 * modules'), deduped and sorted. Disabled screens are skipped: they never
 * reach the rotation filter, so their keys would be a subscription nobody
 * reads. Lets the rotator subscribe to only the keys that can change the
 * rotation set.
 */
export function collectScreenConditionSourceKeys(screens: Screen[]): string[] {
  const keys = new Set<string>();
  for (const screen of screens) {
    if (screen.enabled === false) continue;
    if (screen.visibility?.conditions) collectSourceKeys(screen.visibility.conditions, keys);
  }
  return Array.from(keys).sort();
}

/** String equality where an array means "matches any" (HA's array semantics). */
function matchesAny(value: string, expected: string | string[]): boolean {
  return Array.isArray(expected) ? expected.includes(value) : value === expected;
}

/** The profile a display is running on, and the screens it gives. */
export interface ResolvedProfile {
  screens: Screen[];
  /** The profile whose screens these are; null when every screen rotates. */
  profileId: string | null;
  /**
   * True when a profile's schedule chose it. The manual pick then waits for
   * the schedule to end, so a phone or a status readout that showed the pick
   * would name screens the wall is not showing.
   */
  scheduled: boolean;
}

/**
 * Resolve which profile is in effect, and so which screens are displayed.
 * - If a profile with a matching schedule exists, use its screens.
 * - Otherwise fall back to the manually set activeProfile.
 * - If no profile matches, return all screens (backward compatible).
 */
export function resolveProfile(
  allScreens: Screen[],
  profiles: Profile[] | undefined,
  activeProfileId: string | undefined,
  now: ScheduleClock,
): ResolvedProfile {
  if (!profiles || profiles.length === 0) return { screens: allScreens, profileId: null, scheduled: false };

  // Check scheduled profiles first (first match wins, skip if no valid screens)
  for (const profile of profiles) {
    if (profile.schedule && isModuleVisible(profile.schedule, now)) {
      const filtered = filterScreens(allScreens, profile.screenIds);
      if (filtered.length > 0) return { screens: filtered, profileId: profile.id, scheduled: true };
      // Schedule matched but all screens are stale: fall through to next
    }
  }

  // Fall back to manually set active profile
  if (activeProfileId) {
    const active = profiles.find((p) => p.id === activeProfileId);
    if (active) {
      const filtered = filterScreens(allScreens, active.screenIds);
      if (filtered.length > 0) return { screens: filtered, profileId: active.id, scheduled: false };
    }
  }

  // No profile produced valid screens: show all
  return { screens: allScreens, profileId: null, scheduled: false };
}

/** The screens `resolveProfile` picks, for callers that only need those. */
export function resolveProfileScreens(
  allScreens: Screen[],
  profiles: Profile[] | undefined,
  activeProfileId: string | undefined,
  now: ScheduleClock,
): Screen[] {
  return resolveProfile(allScreens, profiles, activeProfileId, now).screens;
}

function filterScreens(allScreens: Screen[], screenIds: string[]): Screen[] {
  const screenMap = new Map(allScreens.map((s) => [s.id, s]));
  return screenIds.map((id) => screenMap.get(id)).filter((s): s is Screen => !!s);
}

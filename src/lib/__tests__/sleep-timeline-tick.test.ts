import { describe, it, expect } from 'vitest';
import {
  advanceSleepState,
  type SleepRung,
  type SleepTickAction,
  type SleepTickInputs,
  type SleepWindowFlags,
} from '../sleep-timeline';

// One household, read on UTC so the clock times below are the instants.
// The dim window (20:00 to 23:00) and the sleep window (22:00 to 06:00)
// overlap for an hour, which gives a time of day for every combination.
const SLEEP = {
  dimAfterMinutes: 5,
  sleepAfterMinutes: 10,
  dimBrightness: 20,
  dimSchedule: { startTime: '20:00', endTime: '23:00' },
  schedule: { startTime: '22:00', endTime: '06:00' },
};
const NEITHER = '12:00';
const DIM_ONLY = '21:00';
const BOTH = '22:30';
const SLEEP_ONLY = '02:00';

const MIN = 60_000;
const at = (clock: string) => Date.parse(`2026-09-24T${clock}:00Z`);

interface Row {
  name: string;
  clock: string;
  /** What the last tick saw. Defaults to "the same windows as now". */
  prev?: SleepWindowFlags;
  /** Minutes the hold still has to run; absent for no hold. */
  heldForMin?: number;
  idleMin?: number;
  stayAwake?: boolean;
  asleep?: boolean;
  restsOnScreen?: boolean;
  chosenLevel?: number | null;
  idleDimEnabled?: boolean;
  sleep?: Partial<SleepTickInputs['sleep']>;
  rung: SleepRung;
  action: SleepTickAction;
  /** What the tick remembers. Defaults to "the windows as they are now". */
  next?: SleepWindowFlags;
}

const WINDOWS_AT: Record<string, SleepWindowFlags> = {
  [NEITHER]: { wasInSleepWindow: false, wasInDimWindow: false },
  [DIM_ONLY]: { wasInSleepWindow: false, wasInDimWindow: true },
  [BOTH]: { wasInSleepWindow: true, wasInDimWindow: true },
  [SLEEP_ONLY]: { wasInSleepWindow: true, wasInDimWindow: false },
};

/** A tick's situation without the answer expected of it. */
type Scene = Omit<Row, 'name' | 'rung' | 'action' | 'next'>;

function run(row: Scene) {
  const now = at(row.clock);
  const inputs: SleepTickInputs = {
    sleep: { ...SLEEP, ...row.sleep },
    timezone: 'UTC',
    idleDimEnabled: row.idleDimEnabled ?? true,
    wakeHoldUntil: row.heldForMin === undefined ? 0 : now + row.heldForMin * MIN,
    chosenLevel: row.chosenLevel ?? null,
    idleMs: (row.idleMin ?? 0) * MIN,
    stayAwake: row.stayAwake ?? false,
    asleep: row.asleep ?? false,
    restsOnScreen: row.restsOnScreen ?? false,
  };
  return advanceSleepState(row.prev ?? WINDOWS_AT[row.clock], inputs, now);
}

function expectRow(row: Row) {
  expect(run(row)).toEqual({
    rung: row.rung,
    action: row.action,
    ...(row.next ?? WINDOWS_AT[row.clock]),
  });
}

const IN_SLEEP = { wasInSleepWindow: true, wasInDimWindow: false };
const IN_DIM = { wasInSleepWindow: false, wasInDimWindow: true };
const IN_BOTH = { wasInSleepWindow: true, wasInDimWindow: true };
const IN_NEITHER = { wasInSleepWindow: false, wasInDimWindow: false };

describe('advanceSleepState: each rung on its own', () => {
  const rows: Row[] = [
    { name: 'the sleep window ended: wake', clock: NEITHER, prev: IN_SLEEP, rung: 'left-sleep-window', action: 'wake' },
    { name: 'the dim window ended: wake', clock: NEITHER, prev: IN_DIM, rung: 'left-dim-window', action: 'wake' },
    { name: 'a held wake by day: nothing', clock: NEITHER, heldForMin: 1, idleMin: 60, rung: 'held', action: 'none' },
    { name: 'in the sleep window: asleep', clock: SLEEP_ONLY, rung: 'sleep-window', action: 'asleep:schedule' },
    { name: 'entering the sleep window: asleep, and remembered', clock: SLEEP_ONLY, prev: IN_NEITHER, rung: 'sleep-window', action: 'asleep:schedule' },
    { name: 'in the dim window: dimmed', clock: DIM_ONLY, rung: 'dim-window', action: 'dimmed:schedule' },
    { name: 'in the dim window with a chosen brightness below the dim level: that level stays', clock: DIM_ONLY, chosenLevel: 10, rung: 'dim-window', action: 'show-awake-level' },
    { name: 'in the dim window with a chosen brightness at the dim level: dimmed', clock: DIM_ONLY, chosenLevel: 20, rung: 'dim-window', action: 'dimmed:schedule' },
    { name: 'a recipe is open: the idle clock starts over', clock: NEITHER, stayAwake: true, rung: 'stay-awake', action: 'reset-idle' },
    { name: 'idle past dim plus sleep: asleep', clock: NEITHER, idleMin: 15, rung: 'idle-sleep', action: 'asleep:idle' },
    { name: 'idle past dim: dimmed', clock: NEITHER, idleMin: 5, rung: 'idle-dim', action: 'dimmed:idle' },
    { name: 'idle past dim with a chosen brightness below the dim level: left alone', clock: NEITHER, idleMin: 5, chosenLevel: 10, rung: 'idle-dim', action: 'none' },
    { name: 'idle past dim with a darker chosen brightness and a screen to rest on: dimmed', clock: NEITHER, idleMin: 5, chosenLevel: 10, restsOnScreen: true, rung: 'idle-dim', action: 'dimmed:idle' },
    { name: 'in the dim window with a darker chosen brightness and a screen to rest on: dimmed', clock: DIM_ONLY, chosenLevel: 10, restsOnScreen: true, rung: 'dim-window', action: 'dimmed:schedule' },
    { name: 'a screen to rest on never lifts a sleeping display', clock: NEITHER, idleMin: 5, asleep: true, restsOnScreen: true, rung: 'nothing', action: 'none' },
    { name: 'idle past dim while asleep: never lifted back to dimmed', clock: NEITHER, idleMin: 5, asleep: true, rung: 'nothing', action: 'none' },
    { name: 'not idle long enough: nothing', clock: NEITHER, idleMin: 4, rung: 'nothing', action: 'none' },
    { name: 'idle dimming off: nothing, however long idle', clock: NEITHER, idleMin: 600, idleDimEnabled: false, rung: 'nothing', action: 'none' },
    { name: 'idle dimming off with a recipe open: the idle clock is not touched', clock: NEITHER, stayAwake: true, idleDimEnabled: false, rung: 'nothing', action: 'none' },
    { name: 'idle sleep off (0 minutes): dims and never sleeps', clock: NEITHER, idleMin: 600, sleep: { sleepAfterMinutes: 0 }, rung: 'idle-dim', action: 'dimmed:idle' },
    { name: 'no dim level in the settings: 20 is the level a chosen brightness is weighed against', clock: DIM_ONLY, chosenLevel: 19, sleep: { dimBrightness: undefined }, rung: 'dim-window', action: 'show-awake-level' },
    { name: 'no schedules at all: only idle rules apply at night', clock: SLEEP_ONLY, prev: IN_NEITHER, next: IN_NEITHER, sleep: { schedule: undefined, dimSchedule: undefined }, rung: 'nothing', action: 'none' },
  ];
  it.each(rows)('$name', expectRow);
});

// For each pair of neighbouring rungs, a tick where both apply. The expected
// answer is the upper rung's; with the two swapped it would be the lower's.
describe('advanceSleepState: the order of neighbouring rungs', () => {
  const rows: Row[] = [
    {
      // Both rungs wake, so the difference is in what is remembered: the sleep
      // rung settles both flags in one tick. With the dim rung first the sleep
      // flag would still be set and the next tick would wake a second time,
      // starting the idle clock over again.
      name: 'left-sleep-window before left-dim-window: both windows ended, one wake settles both',
      clock: NEITHER, prev: IN_BOTH,
      rung: 'left-sleep-window', action: 'wake', next: IN_NEITHER,
    },
    {
      name: 'left-sleep-window records a dim window that opened meanwhile, so its end still wakes',
      clock: DIM_ONLY, prev: IN_SLEEP,
      rung: 'left-sleep-window', action: 'wake', next: IN_DIM,
    },
    {
      name: 'left-dim-window before held: a dim window ending wakes through a standing hold',
      clock: NEITHER, prev: IN_DIM, heldForMin: 60,
      rung: 'left-dim-window', action: 'wake',
    },
    {
      name: 'left-sleep-window before held: a sleep window ending wakes through a standing hold',
      clock: NEITHER, prev: IN_SLEEP, heldForMin: 60,
      rung: 'left-sleep-window', action: 'wake',
    },
    {
      name: 'held before sleep-window: a held wake keeps the sleep window off',
      clock: SLEEP_ONLY, heldForMin: 1,
      rung: 'held', action: 'none',
    },
    {
      name: 'sleep-window before dim-window: where the two overlap the display is asleep',
      clock: BOTH,
      rung: 'sleep-window', action: 'asleep:schedule',
    },
    {
      name: 'sleep-window before dim-window: a chosen brightness cannot keep the overlap lit',
      clock: BOTH, chosenLevel: 10,
      rung: 'sleep-window', action: 'asleep:schedule',
    },
    {
      name: 'dim-window before stay-awake: an open recipe does not hold off the dim window',
      clock: DIM_ONLY, stayAwake: true,
      rung: 'dim-window', action: 'dimmed:schedule',
    },
    {
      name: 'dim-window before idle-sleep: the dim window stays dimmed however long idle',
      clock: DIM_ONLY, idleMin: 600,
      rung: 'dim-window', action: 'dimmed:schedule',
    },
    {
      name: 'stay-awake before idle-sleep: an open recipe keeps a long-idle display on',
      clock: NEITHER, stayAwake: true, idleMin: 600,
      rung: 'stay-awake', action: 'reset-idle',
    },
    {
      name: 'idle-sleep before idle-dim: idle past both limits sleeps',
      clock: NEITHER, idleMin: 15,
      rung: 'idle-sleep', action: 'asleep:idle',
    },
    {
      name: 'idle-sleep before idle-dim: a chosen brightness below the dim level still sleeps',
      clock: NEITHER, idleMin: 15, chosenLevel: 10,
      rung: 'idle-sleep', action: 'asleep:idle',
    },
  ];
  it.each(rows)('$name', expectRow);
});

describe('advanceSleepState: what a tick remembers', () => {
  it('records a window that opens during a hold, so its end still wakes the display', () => {
    const entered = run({ clock: SLEEP_ONLY, prev: IN_NEITHER, heldForMin: 600 });
    expect(entered).toEqual({ rung: 'held', action: 'none', ...IN_SLEEP });
    const ended = run({ clock: '06:00', prev: entered, heldForMin: 600 });
    expect(ended).toEqual({ rung: 'left-sleep-window', action: 'wake', ...IN_NEITHER });
  });

  it('a dim window that ends inside the sleep window wakes for one tick, then the sleep window takes it back', () => {
    const first = run({ clock: '23:00', prev: IN_BOTH });
    expect(first).toEqual({ rung: 'left-dim-window', action: 'wake', ...IN_SLEEP });
    const second = run({ clock: '23:00', prev: first });
    expect(second).toEqual({ rung: 'sleep-window', action: 'asleep:schedule', ...IN_SLEEP });
  });

  it('a hold ends at its deadline, not a tick after', () => {
    expect(run({ clock: SLEEP_ONLY, heldForMin: 0 }).rung).toBe('sleep-window');
  });

  it('does not change what it is given', () => {
    const prev = Object.freeze({ ...IN_SLEEP });
    const now = at(NEITHER);
    const inputs: SleepTickInputs = Object.freeze({
      sleep: Object.freeze({ ...SLEEP }),
      timezone: 'UTC',
      idleDimEnabled: true,
      wakeHoldUntil: 0,
      chosenLevel: null,
      idleMs: 0,
      stayAwake: false,
      asleep: false,
      restsOnScreen: false,
    });
    expect(advanceSleepState(prev, inputs, now)).toEqual(advanceSleepState(prev, inputs, now));
  });
});

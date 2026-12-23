import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoutineStep, TimerSession } from '@/types/timers';
import { HOLD_AUTO_ADVANCE_MS, addMinute, advanceStep, cancelSession, materializeSession, pauseSession, resumeSession, startSession } from '../timer-logic';
import { __stopTimerEndWatchForTests, startTimerEndWatch, watchTimerSession } from '../timer-end-watch';

const tellPhones = vi.hoisted(() => vi.fn());
vi.mock('../tell-phones', () => ({ tellPhones }));

const START = Date.parse('2026-12-22T18:00:00Z');
const quick = (durationSec: number) => startSession({ kind: 'quick', durationSec, targets: 'all' }, Date.now());
const routine = (...steps: Partial<RoutineStep>[]) => startSession({
  kind: 'routine', targets: 'all',
  routine: { id: 'r', name: 'Bedtime', view: 'path', steps: steps.map((step, i) => ({ id: `s${i}`, label: `Step ${i}`, icon: '🪥', durationSec: 60, ...step })) },
}, Date.now());
/** What was told, as "<seconds after the start> <step><? when waiting>". */
const told: string[] = [];
/** A press, as the routes make it: on the session as it stands by now. */
function press(session: TimerSession, act: (s: TimerSession, now: number) => TimerSession): TimerSession {
  const { awaitingTap: _, ...live } = materializeSession(session, Date.now())!;
  const next = act(live, Date.now());
  watchTimerSession(next);
  return next;
}
const pass = (sec: number) => vi.advanceTimersByTime(sec * 1000);

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  told.length = 0;
  tellPhones.mockReset().mockImplementation(({ stepIndex, waiting }) => told.push(`${(Date.now() - START) / 1000} ${stepIndex}${waiting ? '?' : ''}`));
  startTimerEndWatch();
});
afterEach(() => { __stopTimerEndWatchForTests(); vi.useRealTimers(); });

describe('the end of a timer', () => {
  it('is told once, when it comes, with one timeout set', () => {
    watchTimerSession(quick(300));
    expect(vi.getTimerCount()).toBe(1);
    pass(299);
    expect(told).toEqual([]);
    pass(3600);
    expect(told).toEqual(['300 0']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('moves with a pause, a minute more, and going on', () => {
    let session = quick(120);
    watchTimerSession(session);
    pass(60);
    session = press(session, pauseSession);
    pass(1000);
    expect(told).toEqual([]);
    session = press(session, resumeSession);
    session = press(session, addMinute);
    expect(vi.getTimerCount()).toBe(1);
    pass(119);
    expect(told).toEqual([]);
    pass(1);
    expect(told).toEqual(['1180 0']);
  });

  it('is not told when somebody stopped it, or another timer took its place', () => {
    press(quick(60), cancelSession);
    pass(600);
    watchTimerSession(quick(60));
    pass(30);
    watchTimerSession(quick(60));
    pass(600);
    expect(told).toEqual(['690 0']);
    watchTimerSession(null);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a routine', () => {
  it('says nothing between steps that follow on by themselves', () => {
    watchTimerSession(routine({}, {}, {}));
    pass(3600);
    expect(told).toEqual(['180 2']);
  });

  it('says when a step waits for a tap, and goes on from the tap', () => {
    const session = routine({ waitForTap: true }, {});
    watchTimerSession(session);
    pass(90);
    expect(told).toEqual(['60 0?']);
    // Sound off while it waits changes nothing about the wait.
    press(session, (s) => ({ ...s, sound: false }));
    expect(told).toHaveLength(1);
    press(session, advanceStep);
    pass(3600);
    expect(told).toEqual(['60 0?', '150 1']);
  });

  it('goes on by itself when nobody taps, as the walls do, and says a last step once', () => {
    watchTimerSession(routine({ waitForTap: true }, { waitForTap: true }));
    pass(7200);
    const hold = HOLD_AUTO_ADVANCE_MS / 1000;
    expect(told).toEqual(['60 0?', `${60 + hold + 60} 1?`]);
  });
});

describe('a hub that was off', () => {
  it('keeps quiet about an end that passed long ago', () => {
    const session = quick(60);
    vi.setSystemTime(START + 60 * 60_000);
    watchTimerSession(session);
    pass(600);
    expect(told).toEqual([]);
  });

  it('still tells one that passed while it was restarting, once', () => {
    const session = quick(60);
    vi.setSystemTime(START + 90_000);
    watchTimerSession(session);
    watchTimerSession(session);
    expect(told).toEqual(['90 0']);
  });

  it('notices the clock being put right after the start', () => {
    watchTimerSession(quick(600));
    // Nine and a half minutes later by the clock, without the time having passed.
    vi.setSystemTime(START + 570_000);
    pass(61);
    expect(told).toHaveLength(1);
  });

  it('watches nothing before the hub has started', () => {
    __stopTimerEndWatchForTests();
    watchTimerSession(quick(60));
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRemaining } from '@/components/display/timer-views/shared';
import { HubClock } from '../hub-clock';
import { materializeSession, sessionProgress, startSession } from '../timer-logic';

const DEVICE = 1_800_000_000_000;

beforeEach(() => { vi.useFakeTimers({ now: DEVICE }); });
afterEach(() => { vi.useRealTimers(); });

describe('HubClock', () => {
  it.each([700, 90_000, -90_000])('begins a 30 second timer at 0:30 on a device whose clock is %i ms behind the hub', (behind) => {
    const clock = new HubClock();
    const hubNow = DEVICE + behind;
    const session = startSession({ kind: 'quick', durationSec: 30, targets: 'all' }, hubNow);
    clock.hear(hubNow);
    const shown = () => formatRemaining(sessionProgress(materializeSession(session, clock.now()), clock.now()).remainingMs);
    expect(shown()).toBe('0:30');
    vi.advanceTimersByTime(1_000);
    expect(shown()).toBe('0:29');
  });

  it('does not jump back when an answer takes long', () => {
    const clock = new HubClock();
    clock.hear(DEVICE + 700);
    clock.hear(DEVICE + 700 - 1_500);
    expect(clock.now()).toBe(DEVICE + 700);
  });

  it('believes the newest answer once a clock was set', () => {
    const clock = new HubClock();
    clock.hear(DEVICE + 3_600_000);
    clock.hear(DEVICE + 5);
    expect(clock.now()).toBe(DEVICE + 5);
  });

  it('goes by the device until the hub has answered', () => {
    const clock = new HubClock();
    clock.hear(undefined);
    expect(clock.now()).toBe(DEVICE);
  });
});

/** The household's timer as the phone app draws it: `today`'s `timer` and the answer to its buttons. */
import { serverTranslate } from '@/i18n/server-translate';
import { readConfigCached } from './config-cache';
import { timerName } from './phone-news';
import { RefusalError } from './refusal';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { addMinute, cancelSession, materializeSession, pauseSession, readSessionCached, resumeSession, updateSessionAtomic } from './timer-data';
import type { MaterializedTimerSession, TimerSession } from '@/types/timers';

interface PhoneTimer {
  id: string;
  label: string;
  /** The step being counted, for a routine. */
  stepLabel: string | null;
  /** When this step started, moved on by any pause, so it and `durationSec` always give the end. */
  startedAt: number;
  endsAt: number | null;
  durationSec: number;
  pausedAt: number | null;
  /** The step has ended and the next one starts with a tap. */
  waiting: boolean;
}

const TIMER_ACTIONS = {
  pause: pauseSession,
  resume: resumeSession,
  addMinute,
  stop: cancelSession,
} as const satisfies Record<string, (session: TimerSession, now: number) => TimerSession>;
type TimerAction = keyof typeof TIMER_ACTIONS;

export function isTimerAction(value: unknown): value is TimerAction {
  return typeof value === 'string' && Object.hasOwn(TIMER_ACTIONS, value);
}

/** The timer that is counting, or null. One that has finished is not running any more. */
async function phoneTimer(live: MaterializedTimerSession | null): Promise<PhoneTimer | null> {
  const step = live?.status === 'running' ? live.steps[live.stepIndex] : undefined;
  if (!live || !step) return null;
  const { settings } = await readConfigCached();
  const name = timerName(live, await serverTranslate(settings.locale ?? DEFAULT_LOCALE, 'core'));
  const counting = live.pausedAt === undefined && !live.awaitingTap;
  return {
    id: live.id,
    label: name,
    stepLabel: step.label || null,
    startedAt: live.stepStartedAt,
    endsAt: counting ? live.stepStartedAt + step.durationSec * 1000 : null,
    durationSec: step.durationSec,
    pausedAt: live.pausedAt ?? null,
    waiting: live.awaitingTap,
  };
}

export async function readPhoneTimer(now = Date.now()): Promise<PhoneTimer | null> {
  return phoneTimer(materializeSession((await readSessionCached()).session, now));
}

/**
 * A button on the timer the phone was looking at. With no timer left there is
 * nothing to do and the answer says so; with another one running the button
 * was not for that one.
 */
export async function pressPhoneTimer(id: string, action: TimerAction, now = Date.now()): Promise<PhoneTimer | null> {
  let other = false;
  const { session } = await updateSessionAtomic((current) => {
    const live = materializeSession(current.session, now);
    if (!live || live.status === 'cancelled') return current;
    if (live.id !== id) {
      // One that has finished is not in anybody's way.
      other = live.status === 'running';
      return current;
    }
    // Stop also ends a finished timer's "Time's up!" on the walls.
    if (live.status !== 'running' && action !== 'stop') return current;
    const { awaitingTap: _waiting, ...running } = live;
    return { session: TIMER_ACTIONS[action](running, now) };
  });
  const timer = await phoneTimer(materializeSession(session, now));
  if (other) throw new RefusalError(409, 'phone.timerChanged', 'Another timer is running now.', { extra: { timer } });
  return timer;
}

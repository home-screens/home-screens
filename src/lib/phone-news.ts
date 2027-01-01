/** What the hub tells the family's phones, in which words, and which phones hear it. Pure. */
import { formatQuickName } from '@/components/display/timer-views/shared';
import { formatList } from '@/i18n/formatters';
import type { TranslateFn } from '@/i18n/types';
import type { Note } from '@/types/notes';
import type { TimerSession } from '@/types/timers';
import type { PhoneChoices, PhoneEntry, QuietTime } from './phone-keys-file';
import type { PhoneMessage } from './phone-seal';
import { plainEmoji } from './plain-emoji';
import type { RewardRequest } from './reward-requests';
import { quickTimerLengthSec } from './timer-logic';

export type PhoneNews =
  /** Somebody asked for a reward. `balance` is everything they have, the tickets held for it included. */
  | { kind: 'reward'; request: RewardRequest; balance: number }
  /** A chore was finished or let off. Only told once nobody has any left that day. */
  | { kind: 'allDone'; date: string }
  | { kind: 'note'; note: Note }
  /** The clock ran out on a step: the timer is over, or `waiting` for a tap. */
  | { kind: 'timer'; session: TimerSession; stepIndex: number; waiting: boolean };

const CHOICE: Record<PhoneNews['kind'], keyof PhoneChoices> = { reward: 'rewards', allDone: 'allDone', note: 'notes', timer: 'timers' };

/** What a phone in kid view is never told, whatever it asked for before the switch: both are for grown-ups. */
const NOT_FOR_KIDS: ReadonlySet<PhoneNews['kind']> = new Set(['reward', 'note']);

/** The phones that asked to hear about this and can be reached. */
export function phonesListening(phones: readonly PhoneEntry[], kind: PhoneNews['kind']): PhoneEntry[] {
  return phones.filter((phone) => phone.push && phone.choices[CHOICE[kind]] && (phone.view.kind === 'grownUp' || !NOT_FOR_KIDS.has(kind)));
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Whether `minuteOfDay` is in the quiet hours. From 21:00 to 07:00 runs over midnight; at 07:00 it is over. */
export function isQuiet(quiet: QuietTime | null, minuteOfDay: number): boolean {
  if (!quiet) return false;
  const [from, to] = [minutes(quiet.from), minutes(quiet.to)];
  return from < to ? minuteOfDay >= from && minuteOfDay < to : minuteOfDay >= from || minuteOfDay < to;
}

/** Of the phones listening, those to send to now: not the one that did it, and none in its quiet hours. A timer is told all the same: somebody is waiting for it. */
export function phonesToTell(listening: readonly PhoneEntry[], kind: PhoneNews['kind'], causedBy: string | null, minuteOfDay: number): PhoneEntry[] {
  return listening.filter((phone) => phone.id !== causedBy && (kind === 'timer' || !isQuiet(phone.quiet, minuteOfDay)));
}

/** A timer that ran out five minutes ago is no news any more. */
export const TIMER_NEWS_TTL_SECONDS = 5 * 60;

/**
 * How long a piece of news is worth sending for, or null for as long as it
 * takes. A phone that was off hears "Time's up!" hours late otherwise, long
 * after anybody could do something about it. The rest is still true tomorrow.
 */
export function newsTtlSeconds(kind: PhoneNews['kind'] | 'today'): number | null {
  return kind === 'timer' ? TIMER_NEWS_TTL_SECONDS : null;
}

/** What a timer is called: its routine, or how long it was set for. */
export function timerName(session: Pick<TimerSession, 'name' | 'quickSec' | 'steps'>, t: TranslateFn): string {
  return session.name ?? formatQuickName(quickTimerLengthSec(session), t, 'timer');
}

type Words = Pick<PhoneMessage, 'title' | 'body' | 'tab' | 'requestId'>;

/**
 * The tab of the family's pages a tap on each kind of news opens. Both apps
 * drop a tab that is not a short lower-case word (`NEWS_TAB`), and the tap
 * then opens nothing in particular, so a new name is held to that by a test.
 */
export const NEWS_TABS = { reward: 'chores', allDone: 'chores', note: 'notes', timer: 'timers' } as const satisfies Record<PhoneNews['kind'], string>;
export const NEWS_TAB = /^[a-z]{1,20}$/;

export function rewardWords(t: TranslateFn, { request, balance }: { request: RewardRequest; balance: number }): Words {
  const wanted = t('phoneNews.rewardBody', { count: request.cost, reward: request.rewardName, member: request.memberName, balance });
  return {
    title: t('phoneNews.rewardTitle', { member: request.memberName }),
    body: [plainEmoji(request.emoji), wanted].filter(Boolean).join(' '),
    tab: NEWS_TABS.reward,
    requestId: request.id,
  };
}

export function allDoneWords(t: TranslateFn, locale: string, names: readonly string[]): Words {
  return { title: t('phoneNews.allDoneTitle'), body: t('phoneNews.allDoneBody', { names: formatList(names, locale) }), tab: NEWS_TABS.allDone };
}

export function noteWords(t: TranslateFn, note: Note, author: string | undefined): Words {
  return {
    title: author ? t('phoneNews.noteFrom', { name: author }) : t('phoneNews.note'),
    body: note.drawing ? t('phoneNews.drawing') : note.text,
    tab: NEWS_TABS.note,
  };
}

export function timerWords(t: TranslateFn, { session, stepIndex, waiting }: { session: TimerSession; stepIndex: number; waiting: boolean }): Words {
  const step = waiting ? session.steps[stepIndex]?.label : undefined;
  return {
    title: waiting ? t('phoneNews.timerWaiting') : t('timer.timesUp'),
    body: [timerName(session, t), step].filter(Boolean).join(' · '),
    tab: NEWS_TABS.timer,
  };
}

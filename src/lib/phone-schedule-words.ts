/**
 * The words of a daily summary and of an event reminder, as the hub sends
 * them to a phone. Pure. A phone shows about four lines until somebody opens
 * the notification, so a summary leads with the events.
 */
import { formatList } from '@/i18n/formatters';
import type { TranslateFn } from '@/i18n/types';
import type { DayOverview } from './day-overview';
import type { PhoneMessage } from './phone-seal';
import type { ReminderDue } from './phone-schedule';
import { formatTimeOfDay, isoDateInTZ, type TimeOfDayFormat } from './timezone';

type Words = Pick<PhoneMessage, 'title' | 'body' | 'tab'>;

/** How the household writes a time of day. */
export type HouseholdTimes = Pick<TimeOfDayFormat, 'timeFormat' | 'locale'> & { timezone: string };

/** The most events a summary lists. The rest are counted. */
export const MAX_SUMMARY_EVENTS = 6;
/** The most to-dos it names. */
const MAX_SUMMARY_DUE = 3;

/**
 * The tab of the family's pages a tap opens: the reminder's event is on the
 * calendar, and a summary opens Today, on Tomorrow when it is about tomorrow.
 * Held to `NEWS_TAB` by a test, as the others are.
 */
export const SCHEDULE_TABS = { summaryToday: 'today', summaryTomorrow: 'tomorrow', event: 'calendar' } as const;

/**
 * A day as one notification, or null when there is nothing at all to say:
 * no event, dinner, chore or to-do. A calendar that did not answer is said,
 * never passed off as a day with nothing on.
 */
export function summaryWords(t: TranslateFn, times: HouseholdTimes, day: Pick<DayOverview, 'day' | 'calendar' | 'dinner' | 'chores' | 'due'>): Words | null {
  const { locale } = times;
  const events = day.calendar?.events ?? [];
  const plain = events.filter((event) => event.kind === null);
  const lines = plain.slice(0, MAX_SUMMARY_EVENTS).map((event) => {
    const what = event.person ? `${event.title}, ${event.person}` : event.title;
    return event.allDay ? t('phoneNews.summaryAllDay', { title: what }) : `${formatTimeOfDay(new Date(event.start), times)} ${what}`;
  });
  if (plain.length > MAX_SUMMARY_EVENTS) lines.push(t('phoneNews.summaryMore', { count: plain.length - MAX_SUMMARY_EVENTS }));
  for (const event of events) {
    if (event.kind === 'birthday') lines.push(`🎂 ${event.title}${event.age === null ? '' : ` (${event.age})`}`);
    if (event.kind === 'holiday') lines.push(event.title);
  }

  const out = day.calendar?.out ?? [];
  const unread = day.calendar?.unread === true;
  const names = out.flatMap(({ name }) => (name ? [name] : []));
  if (unread || (out.length > 0 && names.length === 0)) lines.push(t('phoneNews.summaryUnread'));
  else if (names.length > 0) lines.push(t('phoneNews.summaryUnreadNamed', { names: formatList(names, locale) }));

  if (day.dinner?.meal) lines.push(t('phoneNews.summaryDinner', { name: day.dinner.meal.name }));
  const left = (day.chores ?? []).filter((person) => person.owed > person.done);
  if (left.length > 0) lines.push(t('phoneNews.summaryChores', { people: left.map((person) => `${person.name} ${person.owed - person.done}`).join(', ') }));
  const due = day.due.items.length + day.due.more;
  if (due > 0) {
    const items = day.due.items.slice(0, MAX_SUMMARY_DUE).map((item) => item.text).join(', ');
    lines.push(due > MAX_SUMMARY_DUE ? t('phoneNews.summaryDueMore', { items, count: due - MAX_SUMMARY_DUE }) : t('phoneNews.summaryDue', { items }));
  }
  if (lines.length === 0) return null;

  const which = day.day === 'tomorrow' ? 'Tomorrow' : 'Today';
  // With a calendar out there may be more on than is listed, and "nothing on" would be a guess.
  const title = plain.length > 0
    ? t(`phoneNews.summary${which}${out.length > 0 ? 'Maybe' : ''}`, { count: plain.length })
    : t(`phoneNews.summary${out.length > 0 || unread ? 'Just' : 'Nothing'}${which}`);
  return { title, body: lines.join('\n'), tab: day.day === 'tomorrow' ? SCHEDULE_TABS.summaryTomorrow : SCHEDULE_TABS.summaryToday };
}

/**
 * "Soccer practice in 45 minutes", with the time and the place under it. One
 * sent ahead of the phone's quiet time names the day and the time in its
 * title, and says why it comes now.
 */
export function reminderWords(t: TranslateFn, times: HouseholdTimes, reminder: ReminderDue, now: number): Words {
  const { title, place, start } = reminder;
  const time = formatTimeOfDay(new Date(start), times);
  if (reminder.shifted) {
    const sameDay = isoDateInTZ(new Date(start), times.timezone) === isoDateInTZ(new Date(now), times.timezone);
    return {
      title: t(sameDay ? 'phoneNews.eventToday' : 'phoneNews.eventTomorrow', { time, title }),
      body: [place, t('phoneNews.eventQuiet')].filter(Boolean).join(' · '),
      tab: SCHEDULE_TABS.event,
    };
  }
  const minutes = Math.max(1, Math.round((start - now) / 60_000));
  return {
    title: minutes % 60 === 0 ? t('phoneNews.eventInHours', { count: minutes / 60, title }) : t('phoneNews.eventInMinutes', { count: minutes, title }),
    body: [time, place].filter(Boolean).join(' · '),
    tab: SCHEDULE_TABS.event,
  };
}

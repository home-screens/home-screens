/**
 * How the Today page says things, apart from the page that draws them: the
 * line under a due to-do, and which events are over.
 */
import { isoDaysBetween, parseIsoDate } from './iso-date';
import type { TranslateFn } from '@/i18n/types';

/**
 * When a to-do is due, as the page says it: "Today", "Tomorrow", or for one
 * that is late "Since Tuesday" within the last week and "Since January 3"
 * before that. `today` is the household's day.
 */
export function dueWhen(dueDate: string, today: string, locale: string, t: TranslateFn): string {
  const days = isoDaysBetween(dueDate, today);
  if (days === 0) return t('today.dueToday');
  if (days === -1) return t('today.dueTomorrow');
  const date = parseIsoDate(dueDate);
  if (days === null || !date) return dueDate;
  const day = days > 0 && days < 7
    ? date.toLocaleDateString(locale, { weekday: 'long' })
    : date.toLocaleDateString(locale, { month: 'long', day: 'numeric' });
  return days > 0 ? t('today.dueSince', { day }) : day;
}

/** A timed event that has ended. An all-day one lasts the day. */
export function isOver(event: { end: number; allDay: boolean }, now: number): boolean {
  return !event.allDay && event.end <= now;
}

/** "Thursday, January 7", for the line over the page's title. */
export function longDay(date: string, locale: string): string {
  const day = parseIsoDate(date);
  return day ? day.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' }) : date;
}

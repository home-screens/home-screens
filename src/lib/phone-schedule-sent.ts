/**
 * Which summaries and reminders were already sent, so none comes twice: not
 * after a restart, and not when a wall reads the calendar again a minute
 * later. Claimed before sending and given back when it did not go out, as
 * `claimAllDone` does.
 *
 * In a file of its own that no backup takes: it is about the last two days
 * of one hub, and a restored one would only hold back what is due.
 */
import { createHash } from 'node:crypto';
import { addIsoDays } from './iso-date';
import { createJsonStore } from './json-store';
import { MAX_REMINDERS_A_DAY } from './phone-schedule';

const DAY_MS = 24 * 60 * 60_000;

interface Sent {
  /** Phone and the household's day it was asked for on. */
  summaries: { phone: string; date: string }[];
  /** Phone, what the event is (never its words) and when it starts. `at` is when it was claimed. */
  reminders: { phone: string; event: string; start: number; at: number }[];
}

const store = createJsonStore<Sent>({ path: 'data/phone-schedule.json', defaultValue: { summaries: [], reminders: [] } });

const lists = (sent: Partial<Sent>): Sent => ({
  summaries: Array.isArray(sent.summaries) ? sent.summaries : [],
  reminders: Array.isArray(sent.reminders) ? sent.reminders : [],
});

/** An event moved to another time is another event here, and reminds again. */
const eventMark = (title: string) => createHash('sha256').update(title).digest('hex').slice(0, 16);

/** True for the first ask about this phone's summary of `date`, and false from then on. */
export async function claimSummary(phone: string, date: string): Promise<boolean> {
  let first = false;
  await store.updateAtomic((saved) => {
    const sent = lists(saved);
    first = !sent.summaries.some((entry) => entry.phone === phone && entry.date === date);
    if (!first) return saved;
    const oldest = addIsoDays(date, -2);
    return { ...sent, summaries: [...sent.summaries.filter((entry) => entry.date >= oldest), { phone, date }] };
  });
  return first;
}

export async function giveBackSummary(phone: string, date: string): Promise<void> {
  await store.updateAtomic((saved) => {
    const sent = lists(saved);
    return { ...sent, summaries: sent.summaries.filter((entry) => !(entry.phone === phone && entry.date === date)) };
  });
}

/** True for the first ask about this event for this phone. False as well once the phone has had its share for a day. */
export async function claimReminder(phone: string, event: { title: string; start: number }, now: number): Promise<boolean> {
  const mark = eventMark(event.title);
  let first = false;
  await store.updateAtomic((saved) => {
    const sent = lists(saved);
    const kept = sent.reminders.filter((entry) => entry.start > now - 2 * DAY_MS);
    const own = kept.filter((entry) => entry.phone === phone);
    first = !own.some((entry) => entry.event === mark && entry.start === event.start)
      && own.filter((entry) => entry.at > now - DAY_MS).length < MAX_REMINDERS_A_DAY;
    return first ? { ...sent, reminders: [...kept, { phone, event: mark, start: event.start, at: now }] } : saved;
  });
  return first;
}

export async function giveBackReminder(phone: string, event: { title: string; start: number }): Promise<void> {
  const mark = eventMark(event.title);
  await store.updateAtomic((saved) => {
    const sent = lists(saved);
    return { ...sent, reminders: sent.reminders.filter((entry) => !(entry.phone === phone && entry.event === mark && entry.start === event.start)) };
  });
}

import { minutesToClockTime, parseTimeToMinutes } from './clock-time';
import { wallClockParts, isoDateInTZ } from './timezone';
import type { ChangeScope, EventDraft, RepeatReading, RepeatRule, TimeWasInput } from './calendar-write';

/**
 * What the phone's and the wall's event forms decide the same way: what
 * counts as a change, which days a save reaches, what is sent to the hub and
 * what a refusal does next. The markup is each surface's own; a rule written
 * in both is how one of them ends up without a branch the other has. Pure
 * and free of server imports, like calendar-write.ts beside it.
 */

/**
 * Where a new event starts until someone picks: the next whole hour today,
 * 9:00 on any other day, in minutes after midnight. "Today" and the hour are
 * both the household's, whatever clock the phone or the wall's own computer
 * keeps. The next hour after 11 PM is 1440; each form holds it to what it can
 * show.
 */
export function defaultStartMinutes(date: string, now: Date, timezone: string): number {
  if (date !== isoDateInTZ(now, timezone)) return 9 * 60;
  return (Math.floor(wallClockParts(now, timezone).minuteOfDay / 60) + 1) * 60;
}

/** The latest a new event is offered to start, so the hour is one each form can show and the end still reads on the same day's clock. */
const LATEST_DEFAULT_START = 23 * 60;

/**
 * A new event as both forms first show it: on `date`, timed, starting at
 * `defaultStartMinutes` held to 23:00, and lasting the household's usual
 * length. Also what an all-day event gets when it is switched back to timed
 * with no times of its own.
 */
export function newEventDraft(
  date: string,
  now: Date,
  entry: { timezone: string; defaultMinutes: number },
): EventDraft & { startTime: string; endTime: string } {
  const start = Math.min(LATEST_DEFAULT_START, defaultStartMinutes(date, now, entry.timezone));
  return {
    title: '',
    date,
    allDay: false,
    startTime: minutesToClockTime(start),
    endTime: minutesToClockTime(start + entry.defaultMinutes),
    lastDate: date,
    location: '',
    repeat: null,
  };
}

/**
 * The calendar a new event starts on: the one this device used last time
 * (`remembered`, each device kind keeps its own) while it still takes events,
 * else the household's default, else none picked.
 */
export function preselectedCalendar(
  entry: { calendars: readonly { id: string }[]; defaultCalendarId?: string | null },
  remembered: string | null | undefined,
): string {
  if (remembered && entry.calendars.some((c) => c.id === remembered)) return remembered;
  return entry.defaultCalendarId ?? '';
}

/** The event loaded for Change, as far as the forms' shared rules read it (the Google and iCloud shapes both fit). */
export interface LoadedEvent {
  etag: string;
  seriesId?: string;
  seriesEtag?: string;
  /** A timed series' usual start, `HH:MM` on the household clock: where "every time" moves from. */
  seriesStartTime?: string;
  /** iCloud only: the calendar object's address. */
  sourceRef?: string;
  draft: EventDraft;
  repeat: RepeatReading;
}

/**
 * Where "every time" puts a timed series after this day's start moved: every
 * later event in the series moves by the same amount, so a 9:30 series changed
 * from a day kept at 9:00 to 10:00 lands at 10:30. `HH:MM`, or null when the
 * start did not move, either side is all day, or the series would cross midnight.
 */
export function seriesStartAfterMove(loaded: Pick<LoadedEvent, 'seriesStartTime' | 'draft'>, draft: EventDraft): string | null {
  const was = loaded.draft;
  if (!loaded.seriesStartTime || draft.allDay || was.allDay || !draft.startTime || !was.startTime) return null;
  const now = parseTimeToMinutes(draft.startTime);
  const before = parseTimeToMinutes(was.startTime);
  const usual = parseTimeToMinutes(loaded.seriesStartTime);
  if (now === null || before === null || usual === null || now === before) return null;
  const next = usual + now - before;
  return next >= 0 && next < 24 * 60 ? minutesToClockTime(next) : null;
}

/** Whether the form may change how the event repeats; a repeat set up elsewhere in a way the forms cannot show is left alone. */
export function repeatEditable(loaded: Pick<LoadedEvent, 'repeat'> | null | undefined): boolean {
  return loaded?.repeat.kind !== 'other';
}

/** Whether the Repeats field itself was changed, which can only mean every time. */
export function repeatWasChanged(repeat: RepeatRule | null | undefined, loaded: Pick<LoadedEvent, 'repeat'> | null | undefined): boolean {
  if (!loaded || !repeatEditable(loaded)) return false;
  return JSON.stringify(repeat ?? null) !== JSON.stringify(loaded.repeat.kind === 'known' ? loaded.repeat.rule : null);
}

function whenOf(draft: EventDraft): string {
  return draft.allDay
    ? JSON.stringify([draft.date, true, draft.lastDate ?? draft.date])
    : JSON.stringify([draft.date, false, draft.startTime, draft.endTime]);
}

/**
 * Whether the family changed when the event happens: its day, all day or
 * not, or its times. Only then are times sent, so a new name or place can
 * never move or shorten an event.
 */
export function timesWereChanged(draft: EventDraft, loaded: EventDraft): boolean {
  return whenOf(draft) !== whenOf(loaded);
}

/**
 * Whether the name and the place were changed in the form. "Every time" from
 * a day with a name or place of its own (an away game) writes only what the
 * family changed, so that day's own words never spread to the whole series.
 */
export function wordsWereChanged(draft: EventDraft, loaded: EventDraft): { titleChanged: boolean; placeChanged: boolean } {
  return {
    titleChanged: draft.title.trim() !== loaded.title.trim(),
    placeChanged: (draft.location ?? '').trim() !== (loaded.location ?? '').trim(),
  };
}

/** The draft as the hub takes it: only the fields its shape has, and no repeat when the form could not change it. */
export function draftToSend(draft: EventDraft, opts: { repeatEditable: boolean }): EventDraft {
  const sent: EventDraft = draft.allDay
    ? { title: draft.title, date: draft.date, allDay: true, lastDate: draft.lastDate ?? draft.date, location: draft.location }
    : {
        title: draft.title, date: draft.date, allDay: false, startTime: draft.startTime, endTime: draft.endTime,
        ...(draft.endDate !== undefined ? { endDate: draft.endDate } : {}),
        location: draft.location,
      };
  // A repeat set up elsewhere is left exactly as it is.
  if (opts.repeatEditable) sent.repeat = draft.repeat ?? null;
  return sent;
}

/**
 * What saving a change does: one day of a repeating event asks which days,
 * unless its repeat was changed, which can only mean every time; anything
 * else is the one event.
 */
export function saveScope(loaded: Pick<LoadedEvent, 'seriesId'> | null | undefined, repeatChanged: boolean): 'ask' | ChangeScope {
  if (!loaded?.seriesId) return 'instance';
  return repeatChanged ? 'series' : 'ask';
}

function timeWasOf(draft: EventDraft): TimeWasInput | undefined {
  if (draft.allDay) return { allDay: true, lastDate: draft.lastDate ?? draft.date };
  // An event of a day or more has no length the two clock times can tell, and its times cannot change here anyway.
  if (draft.endDate !== undefined) return undefined;
  return { allDay: false, startTime: draft.startTime, endTime: draft.endTime };
}

/** The body of `PATCH /api/calendar/events/:id` for a change to `loaded`. */
export function changeRequestBody(
  loaded: LoadedEvent,
  change: { draft: EventDraft; scope: ChangeScope; repeatChanged: boolean },
): Record<string, unknown> {
  const timeWas = timeWasOf(loaded.draft);
  return {
    draft: change.draft,
    // The version the form loaded: the series' own for every time.
    etag: change.scope === 'series' ? loaded.seriesEtag : loaded.etag,
    scope: change.scope,
    seriesId: loaded.seriesId,
    ...(loaded.sourceRef ? { sourceRef: loaded.sourceRef } : {}),
    // Where the day stood when the form opened, which "every time" moves the series from.
    dayWas: loaded.draft.date,
    ...(timeWas ? { timeWas } : {}),
    repeatChanged: change.repeatChanged,
    timesChanged: timesWereChanged(change.draft, loaded.draft),
    ...wordsWereChanged(change.draft, loaded.draft),
  };
}

/**
 * What a form does when the hub turns a change down:
 * - `reload`: someone changed the event elsewhere. Load the newest version
 *   into the form and say so; nothing was overwritten.
 * - `close`: the event is gone, so no retry can work. Close the form, say
 *   so, and read the calendar again.
 * - `stay`: keep what was typed and show the reason.
 */
export function afterChangeRefusal(code: string | null | undefined): 'reload' | 'close' | 'stay' {
  if (code === 'calendarWrite.changedElsewhere') return 'reload';
  if (code === 'calendarWrite.gone') return 'close';
  return 'stay';
}

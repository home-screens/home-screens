import { describe, it, expect } from 'vitest';
import { addDays } from 'date-fns';
import { barOpacity, planWeek, type WeekMetrics } from '@/lib/calendar-week-bars';
import { eventsForDay } from '@/lib/calendar-utils';
import { calendarRanker } from '@/lib/calendar-order';

interface Ev { id: string; start: string; end: string; allDay?: boolean; kind?: string; sourceId?: string }

// Sunday July 11 to Saturday July 17 2027.
const days = Array.from({ length: 7 }, (_, i) => addDays(new Date(2027, 6, 11), i));
const wednesday = days[3];
const allDay = (id: string, from: number, until: number, extra: Partial<Ev> = {}): Ev =>
  ({ id, start: `2027-07-${String(from).padStart(2, '0')}`, end: `2027-07-${String(until + 1).padStart(2, '0')}`, allDay: true, ...extra });
const timed = (id: string, day: number, hour: number, extra: Partial<Ev> = {}): Ev =>
  ({ id, start: `2027-07-${day}T${hour}:00:00`, end: `2027-07-${day}T${hour}:30:00`, ...extra });

/** Lines of 20 with 1 between, 14 for "+N more", 18 a note, 6 of dots. */
const metrics = (room: number): WeekMetrics => ({ room, line: 20, gap: 1, moreHeight: 14, noteHeight: 18, dotHeight: 6 });
const plan = (events: Ev[], opts: { room?: number; max?: number; notes?: number[]; today?: Date; order?: string[] } = {}) => planWeek({
  days,
  eventsByDay: days.map((day) => eventsForDay(events, day)),
  notesByDay: opts.notes ?? days.map(() => 0),
  metrics: metrics(opts.room ?? 0),
  max: opts.max ?? 10,
  today: opts.today ?? wednesday,
  rank: opts.order && calendarRanker(opts.order),
});
const ids = (events: (Ev | null)[]) => events.map((ev) => ev?.id ?? null);

describe('planWeek: which events are bars', () => {
  const isBar = (ev: Ev) => plan([ev]).bars.length === 1;

  it('takes all-day events over two days or more', () => {
    expect(isBar(allDay('a', 12, 13))).toBe(true);
    expect(isBar(allDay('a', 12, 12))).toBe(false);
  });

  it('takes a timed event that lasts a full day, not one that only passes midnight', () => {
    expect(isBar({ id: 't', start: '2027-07-16T17:00:00', end: '2027-07-18T15:00:00' })).toBe(true);
    expect(isBar({ id: 't', start: '2027-07-16T19:00:00', end: '2027-07-17T10:00:00' })).toBe(false);
  });

  it('never takes a birthday', () => {
    expect(isBar(allDay('b', 12, 14, { kind: 'birthday' }))).toBe(false);
  });
});

describe('planWeek: placing bars', () => {
  it('draws an event once, over the days it covers', () => {
    const { bars } = plan([allDay('camp', 12, 16)]);
    expect(bars).toEqual([expect.objectContaining({ from: 1, to: 5, lane: 0, before: false, after: false })]);
  });

  it('says when a bar comes from the week before or carries on into the next', () => {
    const { bars } = plan([allDay('cabin', 9, 13), allDay('trip', 16, 20)]);
    expect(bars[0]).toMatchObject({ from: 0, to: 2, before: true, after: false });
    expect(bars[1]).toMatchObject({ from: 5, to: 6, before: false, after: true });
  });

  it('stacks bars that overlap and reuses the line of one that is over', () => {
    const { bars } = plan([allDay('cabin', 9, 13), allDay('camp', 12, 16), allDay('late', 14, 15)]);
    expect(Object.fromEntries(bars.map((b) => [b.event.id, b.lane]))).toEqual({ cabin: 0, camp: 1, late: 0 });
  });

  it('puts a timed event of several days on a line too, by the display time zone', () => {
    const { bars } = planWeek({
      days,
      eventsByDay: days.map((day) => eventsForDay([{ id: 't', start: '2027-07-16T03:00:00Z', end: '2027-07-18T03:00:00Z' }], day, 'America/Chicago')),
      notesByDay: days.map(() => 0), metrics: metrics(0), max: 10, today: wednesday, timezone: 'America/Chicago',
    });
    // 10 PM Thursday to 10 PM Saturday in Chicago.
    expect(bars[0]).toMatchObject({ from: 4, to: 6, after: false });
  });
});

describe('planWeek: what a cell draws around the bars', () => {
  it('fills a line a bar leaves free, then lists the rest underneath', () => {
    const { cells } = plan([allDay('cabin', 9, 13), allDay('camp', 12, 16), timed('piano', 14, 16), timed('club', 14, 19)]);
    // Wednesday: the cabin is over, the camp is on the second line.
    expect(ids(cells[3].lines)).toEqual(['piano', null]);
    expect(ids(cells[3].below)).toEqual(['club']);
    // Sunday has the cabin alone, Saturday nothing.
    expect(cells[0].lines).toEqual([null]);
    expect(cells[6].lines).toEqual([]);
  });

  it('counts what does not fit, a note as much as an event', () => {
    const events = [allDay('camp', 12, 16), timed('a', 14, 10), timed('b', 14, 11), timed('c', 14, 12)];
    const { cells } = plan(events, { room: 60, notes: [0, 0, 0, 1, 0, 0, 0] });
    // A bar (21), the note (18) and "+N more" (14) leave no line for an event.
    expect(cells[3]).toMatchObject({ notes: 1, more: 3, moreFits: true });
    expect(cells[3].below).toEqual([]);
  });

  it('holds to the most events a day may show', () => {
    const { cells } = plan([allDay('camp', 12, 16), timed('a', 14, 10), timed('b', 14, 11)], { max: 2 });
    expect(ids(cells[3].below)).toEqual(['a']);
    expect(cells[3].more).toBe(1);
  });

  it('keeps the calendars the household wants most, still in time order', () => {
    const events = [timed('bins', 14, 10, { sourceId: 'bins' }), timed('piano', 14, 12, { sourceId: 'kids' }), timed('club', 14, 19, { sourceId: 'kids' })];
    const { cells } = plan(events, { max: 2, order: ['kids'] });
    expect(ids(cells[3].below)).toEqual(['piano', 'club']);
  });

  it('draws dots when a cell has no room for a line beside the count', () => {
    const { cells } = plan([timed('a', 14, 10), timed('b', 14, 11)], { room: 30 });
    expect(cells[3].moreFits).toBe(false);
    expect(ids(cells[3].dots)).toEqual(['a', 'b']);
  });
});

describe('planWeek: a cell too short for a line', () => {
  it('keeps the day\'s note, with a dot for each event', () => {
    const short = plan([timed('a', 14, 10), timed('b', 14, 11)], { room: 25, notes: [0, 0, 0, 1, 0, 0, 0] });
    expect(short.cells[3]).toMatchObject({ notes: 1, moreFits: false });
    expect(ids(short.cells[3].dots)).toEqual(['a', 'b']);
  });

  it('keeps the note over a bar where only one of them fits', () => {
    const camp = [allDay('camp', 14, 16)];
    const { bars, cells } = plan(camp, { room: 25, notes: [0, 0, 0, 1, 0, 0, 0] });
    expect(bars).toHaveLength(0);
    expect(cells[3]).toMatchObject({ notes: 1, moreFits: false });
    expect(ids(cells[3].dots)).toEqual(['camp']);
    expect(ids(cells[4].dots)).toEqual(['camp']);
    // Without the note the bar has the line.
    expect(plan(camp, { room: 25 }).bars).toHaveLength(1);
  });

  it('keeps the note over the line of the count itself', () => {
    const events = [allDay('camp', 14, 16), timed('a', 14, 10)];
    const { bars, cells } = plan(events, { room: 46, notes: [0, 0, 0, 1, 0, 0, 0] });
    expect(bars).toHaveLength(1);
    expect(cells[3]).toMatchObject({ notes: 1, more: 1, moreFits: false });
    expect(ids(cells[3].dots)).toEqual(['a']);
  });

  it('draws a note that is all the day has, cut or not', () => {
    expect(plan([], { room: 12, notes: [0, 1, 0, 0, 0, 0, 0] }).cells[1].notes).toBe(1);
  });

  it('gives the count\'s line to an event in a grid that says the count elsewhere', () => {
    const { cells } = planWeek({
      days, eventsByDay: days.map((day) => eventsForDay([timed('a', 14, 10), timed('b', 14, 11)], day)),
      notesByDay: days.map(() => 0), metrics: { ...metrics(21), moreHeight: 24, dotHeight: 0 }, max: 10, today: wednesday,
    });
    expect(ids(cells[3].below)).toEqual(['a']);
    expect(cells[3]).toMatchObject({ more: 1, moreFits: false, dots: [] });
  });
});

describe('planWeek: when the bars do not all fit', () => {
  // Room for one line and the count.
  const room = 40;

  it('keeps the bar that includes today', () => {
    const events = [allDay('cabin', 9, 13), allDay('camp', 12, 16)];
    const { bars, cells } = plan(events, { room: 34 });
    expect(bars.map((b) => b.event.id)).toEqual(['camp']);
    // The one left out is counted on each of its days, and nowhere else.
    expect(cells.map((c) => c.more)).toEqual([1, 1, 1, 0, 0, 0, 0]);
  });

  it('says "+1 more" on a day whose only event is a bar left out, when the count has room', () => {
    const { cells } = plan([allDay('cabin', 9, 13), allDay('camp', 12, 16)], { room: 36 });
    expect(cells[0]).toMatchObject({ more: 1, moreFits: true, dots: [] });
  });

  it('then goes by the household order, then by what started first', () => {
    const events = [allDay('first', 11, 14, { sourceId: 'x' }), allDay('second', 12, 15, { sourceId: 'y' })];
    expect(plan(events, { room: 34 }).bars.map((b) => b.event.id)).toEqual(['first']);
    expect(plan(events, { room: 34, order: ['y'] }).bars.map((b) => b.event.id)).toEqual(['second']);
  });

  it('a bar left out does not hold its line against a shorter one', () => {
    const events = [allDay('camp', 12, 15), allDay('long', 13, 17), allDay('fair', 16, 17)];
    const { bars } = plan(events, { room: 34 });
    expect(bars.map((b) => [b.event.id, b.lane])).toEqual([['camp', 0], ['fair', 0]]);
  });

  it('never draws more than the cell has room for', () => {
    const events = [
      allDay('a', 9, 13), allDay('b', 12, 16), allDay('c', 13, 14), allDay('d', 11, 17), allDay('one', 15, 15),
      ...[10, 11, 12, 13].map((h) => timed(`t${h}`, 14, h)),
    ];
    for (const notes of [0, 1, 3]) {
      for (let height = 4; height < 260; height += 7) {
        const { bars, cells } = plan(events, { room: height, notes: days.map(() => notes) });
        cells.forEach((cell, day) => {
          const rows = cell.lines.length + cell.below.length;
          const used = rows * 21 - (cell.more > 0 && cell.moreFits ? 0 : 1) + cell.notes * 18 + (cell.more > 0 && cell.moreFits ? 14 : 0) + (cell.dots.length > 0 ? 6 : 0);
          if (rows + cell.notes > 0) expect(used, `room ${height}, notes ${notes}, day ${day}`).toBeLessThanOrEqual(height + 1);
          // Everything is either drawn or counted.
          const here = bars.filter((b) => b.from <= day && b.to >= day).length;
          const drawn = here + cell.lines.filter(Boolean).length + cell.below.length + cell.notes;
          expect(drawn + cell.more).toBe(eventsForDay(events, days[day]).length + notes);
        });
      }
    }
  });

  it('shows everything once there is room', () => {
    const { bars, cells } = plan([allDay('cabin', 9, 13), allDay('camp', 12, 16)], { room: room + 2 });
    expect(bars).toHaveLength(2);
    expect(cells.every((c) => c.more === 0)).toBe(true);
  });
});

describe('barOpacity', () => {
  it('fades a bar only when every day it covers is faded', () => {
    expect(barOpacity({ from: 1, to: 2 }, [0.4, 0.4, undefined])).toBeUndefined();
    expect(barOpacity({ from: 0, to: 1 }, [0.4, 0.4, undefined])).toBe(0.4);
  });
});

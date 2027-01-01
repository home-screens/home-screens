import { describe, expect, it } from 'vitest';
import { calendarsOut, dueOn, eventsOfDay } from '../day-overview-rules';
import { dueWhen, isOver } from '../day-overview-words';
import { ownerBySource } from '../calendar-people';
import type { CalendarEvent } from '@/types/config';
import type { TodoList } from '@/types/todos';

const ZONE = 'America/Chicago';
const at = (iso: string) => new Date(iso).getTime();
/** Thursday, January 7 2027 in Chicago (UTC-6). */
const day = { from: at('2027-01-07T06:00:00Z'), to: at('2027-01-08T06:00:00Z'), runningAt: at('2027-01-07T21:42:00Z'), year: 2027 };
const event = (id: string, start: string, end: string, more: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, start, end, allDay: false, ...more });
const owners = ownerBySource([{ id: 'noah', name: 'Noah', color: '#4ade80', sourceIds: ['noah-cal'] }]);

describe('eventsOfDay', () => {
  it('keeps the whole day, what is over included, all-day first and then by start', () => {
    const got = eventsOfDay([
      event('concert', '2027-01-07T18:30:00-06:00', '2027-01-07T20:00:00-06:00', { location: ' Lincoln Elementary ' }),
      event('dentist', '2027-01-07T08:10:00-06:00', '2027-01-07T09:00:00-06:00'),
      event('birthday', '2027-01-07', '2027-01-08', { allDay: true, kind: 'birthday', birthYear: 2019 }),
      event('yesterday', '2027-01-06T10:00:00-06:00', '2027-01-06T11:00:00-06:00'),
      event('tomorrow', '2027-01-08T09:00:00-06:00', '2027-01-08T10:00:00-06:00'),
    ], day, ZONE, owners);
    expect(got.map((e) => e.id)).toEqual(['birthday', 'dentist', 'concert']);
    expect(got[0]).toMatchObject({ allDay: true, kind: 'birthday', age: 8 });
    expect(got[2].place).toBe('Lincoln Elementary');
  });

  it('leaves out one from the evening before that ended after midnight, and keeps one still running', () => {
    const got = eventsOfDay([
      event('party', '2027-01-06T20:00:00-06:00', '2027-01-07T01:00:00-06:00'),
      event('trip', '2027-01-06T08:00:00-06:00', '2027-01-07T20:00:00-06:00'),
    ], day, ZONE, owners);
    expect(got.map((e) => e.id)).toEqual(['trip']);
  });

  it('shows an event that is on two calendars once', () => {
    const twice = { title: 'Soccer practice' };
    const got = eventsOfDay([
      event('a', '2027-01-07T16:15:00-06:00', '2027-01-07T17:15:00-06:00', twice),
      event('b', '2027-01-07T16:15:00-06:00', '2027-01-07T17:15:00-06:00', twice),
    ], day, ZONE, owners);
    expect(got).toHaveLength(1);
  });

  it('names whose calendar it is on, unless the title already does', () => {
    const got = eventsOfDay([
      event('one', '2027-01-07T16:15:00-06:00', '2027-01-07T17:15:00-06:00', { title: 'Soccer practice', sourceId: 'noah-cal' }),
      event('two', '2027-01-07T17:30:00-06:00', '2027-01-07T18:00:00-06:00', { title: "Noah's haircut", sourceId: 'noah-cal' }),
      event('three', '2027-01-07T19:00:00-06:00', '2027-01-07T20:00:00-06:00', { title: 'Family dinner', sourceId: 'shared' }),
    ], day, ZONE, owners);
    expect(got.map((e) => e.person)).toEqual(['Noah', null, null]);
  });
});

describe('calendarsOut', () => {
  it('names the calendars that did not answer, with when each last did', () => {
    expect(calendarsOut([
      { id: 'a', name: 'Family', ok: true, fetchedAt: 5 },
      { id: 'b', name: 'Lincoln Elementary', ok: false, fetchedAt: 3 },
      { id: 'c', ok: false, fetchedAt: null },
    ])).toEqual([{ name: 'Lincoln Elementary', lastReadAt: 3 }, { name: null, lastReadAt: null }]);
  });
});

describe('dueOn', () => {
  const item = (id: string, dueDate?: string, completed = false) => ({ id, text: id, completed, createdAt: '2027-01-01T00:00:00Z', ...(dueDate ? { dueDate } : {}) });
  const kept = { repeat: 'never' as const, createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z' };
  const lists: TodoList[] = [
    { ...kept, id: 'school', name: 'School', slug: 'school', items: [item('books', '2027-01-07'), item('slip', '2027-01-05'), item('done', '2027-01-07', true), item('show', '2027-01-08'), item('someday')] },
    { ...kept, id: 'home', name: 'Home', slug: 'home', items: [item('bins', '2027-01-07')] },
  ];

  it('gives today what is due today and what is late, oldest first', () => {
    const got = dueOn(lists, '2027-01-07', '2027-01-07');
    expect(got.map((d) => d.id)).toEqual(['slip', 'books', 'bins']);
    expect(got.map((d) => d.late)).toEqual([true, false, false]);
    expect(got[0]).toMatchObject({ listId: 'school', listName: 'School' });
  });

  it('gives tomorrow only its own', () => {
    expect(dueOn(lists, '2027-01-08', '2027-01-07').map((d) => d.id)).toEqual(['show']);
  });
});

describe('how the page says it', () => {
  const t = (key: string, vars?: Record<string, unknown>) => (vars ? `${key}(${Object.values(vars).join(',')})` : key);

  it('says when a to-do is due', () => {
    expect(dueWhen('2027-01-07', '2027-01-07', 'en-US', t)).toBe('today.dueToday');
    expect(dueWhen('2027-01-08', '2027-01-07', 'en-US', t)).toBe('today.dueTomorrow');
    expect(dueWhen('2027-01-05', '2027-01-07', 'en-US', t)).toBe('today.dueSince(Tuesday)');
    expect(dueWhen('2026-12-20', '2027-01-07', 'en-US', t)).toBe('today.dueSince(December 20)');
  });

  it('calls a timed event over once it has ended, and never an all-day one', () => {
    expect(isOver({ end: 10, allDay: false }, 10)).toBe(true);
    expect(isOver({ end: 11, allDay: false }, 10)).toBe(false);
    expect(isOver({ end: 5, allDay: true }, 10)).toBe(false);
  });
});

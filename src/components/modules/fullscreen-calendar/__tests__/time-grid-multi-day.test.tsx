// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { format } from 'date-fns';
import type { FullscreenCalendarConfig } from '@/types/config';
import type { CalendarEvent } from '../view-support';
import { LOCAL } from '@/lib/__tests__/helpers/calendar-fixtures';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { ScheduleView } from '../ScheduleView';
import { DayTimelineView } from '../DayTimelineView';

const scale = testScale();

const config: FullscreenCalendarConfig = {
  view: 'schedule',
  density: 'cozy',
  typographySize: 'medium',
  accentColor: '#EA580C',
  dimPastEvents: false,
  shadeWeekends: false,
  startDay: 'sunday',
  scheduleDaysToShow: 7,
  scheduleHourStart: 0,
  scheduleHourEnd: 24,
  scheduleStartAnchor: 'today',
  dayHourStart: 0,
  dayHourEnd: 24,
} as FullscreenCalendarConfig;

const at = (day: number, h: number) => format(new Date(2026, 11, day, h), LOCAL);
const today = new Date(2026, 11, 15);
const now = new Date(2026, 11, 15, 8, 0);

// Tuesday 10 AM to Wednesday 2 PM, and a three-day trip that fills Wednesday.
const camping = { id: 'camping', title: 'Camping trip', allDay: false, start: at(15, 10), end: at(16, 14) } as CalendarEvent;
const trip = { id: 'trip', title: 'Long trip', allDay: false, start: at(15, 9), end: at(17, 12) } as CalendarEvent;
const dentist = { id: 'dentist', title: 'Dentist', allDay: false, start: at(15, 15), end: at(15, 16) } as CalendarEvent;

afterEach(cleanup);

const blockTexts = (container: HTMLElement, id: string) =>
  Array.from(container.querySelectorAll(`[data-event-id="${id}"]`)).map((el) => el.textContent ?? '');

describe('a wrapped title in the schedule', () => {
  it('takes two lines where the block has them, and one in a shorter block', () => {
    const long = 'Nutcracker matinee with the whole ballet school';
    const short = { id: 'short', title: long, allDay: false, start: at(15, 10), end: format(new Date(2026, 11, 15, 10, 15), LOCAL) } as CalendarEvent;
    const tall = { id: 'tall', title: long, allDay: false, start: at(15, 12), end: at(15, 14) } as CalendarEvent;
    const { container } = render(
      <ScheduleView events={[short, tall]} config={{ ...config, wrapEventTitles: true }} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const wraps = (id: string) => container.querySelector<HTMLElement>(`[data-event-id="${id}"] [data-block-title]`)!.style.whiteSpace;
    expect(wraps('tall')).toBe('normal');
    expect(wraps('short')).toBe('nowrap');
  });
});

describe('a timed event over several days in the hour grids', () => {
  it('says when it starts on its first day and when it ends on its last, in the schedule', () => {
    const { container } = render(
      <ScheduleView events={[camping, dentist]} config={config} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(blockTexts(container, 'camping')).toEqual(['Camping tripFrom 10:00 AM', 'Camping tripUntil 2:00 PM']);
    expect(blockTexts(container, 'dentist')).toEqual(['Dentist3:00 PM']);
  });

  it('gives a day in between no time, since the block fills it, in the schedule', () => {
    const { container } = render(
      <ScheduleView events={[trip]} config={config} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(blockTexts(container, 'trip')).toEqual(['Long tripFrom 9:00 AM', 'Long trip', 'Long tripUntil 12:00 PM']);
  });

  it('says the same on each day of the day timeline', () => {
    const day = (anchor: Date, events: CalendarEvent[]) => {
      const { container } = render(
        <DayTimelineView events={events} config={{ ...config, view: 'day-timeline' }} scale={scale} today={today} anchor={anchor} now={now} timeFormat="12h" />,
        { wrapper: Wrapper },
      );
      const texts = events.flatMap((ev) => blockTexts(container, ev.id));
      cleanup();
      return texts;
    };
    expect(day(today, [camping, dentist])).toEqual(['Camping tripFrom 10:00 AM', 'Dentist3:00 PM – 4:00 PM']);
    expect(day(new Date(2026, 11, 16), [camping, trip])).toEqual(['Camping tripUntil 2:00 PM', 'Long trip']);
  });
});

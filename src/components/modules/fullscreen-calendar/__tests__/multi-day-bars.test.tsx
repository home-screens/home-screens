// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import type { FullscreenCalendarConfig } from '@/types/config';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { MonthGridView } from '../MonthGridView';
import { MultiWeekGridView } from '../MultiWeekGridView';
import { RollingWeeksView } from '../RollingWeeksView';
import type { CalendarEvent } from '../view-support';

const base = {
  density: 'cozy', typographySize: 'medium', accentColor: '', dimPastEvents: true, shadeWeekends: true,
  startDay: 'sunday', weeksToShow: 3, rollingWeeksToShow: 3, monthMaxEventsPerCell: 0,
} as unknown as FullscreenCalendarConfig;
// Wednesday July 14 2027.
const today = new Date(2027, 6, 14);
const shared = { scale: testScale({ isDark: false }), today, now: new Date(2027, 6, 14, 8), timeFormat: '12h' as const };

const events = [
  { id: 'camp', title: 'Art camp', start: '2027-07-12', end: '2027-07-17', allDay: true },
  { id: 'trip', title: 'Road trip', start: '2027-07-22', end: '2027-07-27', allDay: true },
  { id: 'cup', title: 'Soccer cup', start: '2027-07-19T17:00:00', end: '2027-07-21T15:00:00' },
  { id: 'piano', title: 'Piano', start: '2027-07-14T16:00:00', end: '2027-07-14T17:00:00' },
  { id: 'bday', title: 'Mia', kind: 'birthday', start: '2027-07-15', end: '2027-07-16', allDay: true },
] as CalendarEvent[];

const views = { month: MonthGridView, 'multi-week': MultiWeekGridView, rolling: RollingWeeksView };
const draw = (name: keyof typeof views, config: Partial<FullscreenCalendarConfig> = {}, list = events) => {
  const View = views[name];
  const { container } = render(<View events={list} config={{ ...base, multiDayEvents: 'bars', ...config }} {...shared} />, { wrapper: Wrapper });
  return container;
};
const of = (container: HTMLElement, id: string) => [...container.querySelectorAll<HTMLElement>(`[data-event-id="${id}"]`)];

afterEach(cleanup);

describe('full-screen grids with one long bar', () => {
  it.each(Object.keys(views) as (keyof typeof views)[])('%s: an event of several days is drawn once a week', (name) => {
    const container = draw(name);
    expect(of(container, 'camp')).toHaveLength(1);
    expect(of(container, 'cup').length).toBe(name === 'rolling' ? 2 : 1);
    expect(of(container, 'piano')).toHaveLength(1);
    expect(of(container, 'bday')).toHaveLength(1);
  });

  it('repeats it on each day until it is chosen', () => {
    const container = draw('month', { multiDayEvents: undefined });
    expect(of(container, 'camp')).toHaveLength(5);
    expect(container.querySelector('[data-week-bar]')).toBeNull();
  });

  it('marks the side that carries on into the next week', () => {
    expect(of(draw('month'), 'trip').map((b) => b.dataset.weekBar)).toEqual(['start-on', 'on-end']);
  });

  it('shows a timed event\'s start on its bar when times are on', () => {
    expect(of(draw('month'), 'cup')[0].textContent).toBe('Soccer cup');
    cleanup();
    expect(of(draw('month', { gridShowTimes: true }), 'cup')[0].textContent).toBe('5pSoccer cup');
  });

  it('fades a bar only when every day it covers is over', () => {
    const list = [events[0], { ...events[0], id: 'over', start: '2027-07-11', end: '2027-07-14' }] as CalendarEvent[];
    const container = draw('month', {}, list);
    expect(of(container, 'camp')[0].parentElement!.style.opacity).toBe('');
    expect(of(container, 'over')[0].parentElement!.getAttribute('style')).toContain('--cal-past-opacity');
  });

  it('holds to the family\'s number of events a day', () => {
    const container = draw('month', { monthMaxEventsPerCell: 1 });
    // Wednesday: the camp stays, Piano is counted.
    expect(of(container, 'piano')).toHaveLength(0);
    expect(container.textContent).toContain('+1 more');
  });
});

// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { format } from 'date-fns';
import type { FullscreenCalendarConfig } from '@/types/config';
import type { CalendarEvent } from '../view-support';
import { LOCAL } from '@/lib/__tests__/helpers/calendar-fixtures';
import modules from '@/translations/en-US/modules.json';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { DayTimelineView } from '../DayTimelineView';

/**
 * The Day timeline tags its morning, afternoon and evening at the top left of
 * each band. A tag sits over the event blocks, so one drawn where a block
 * starts covered the top of that block, its title; a tag under the blocks
 * was cut short instead ("ENING"). A tag is drawn only where no block sits.
 */

const scale = testScale();
const config = {
  view: 'day-timeline',
  density: 'cozy',
  typographySize: 'medium',
  accentColor: '#EA580C',
  dimPastEvents: false,
  dayHourStart: 6,
  dayHourEnd: 22,
} as FullscreenCalendarConfig;

const at = (h: number, m = 0) => format(new Date(2026, 11, 15, h, m), LOCAL);
const today = new Date(2026, 11, 15);
const now = new Date(2026, 11, 15, 5, 0);
const event = (id: string, start: string, end: string) => ({ id, title: id, allDay: false, start, end }) as CalendarEvent;

const zones = modules['fullscreen-calendar'].zones;
const tags = (events: CalendarEvent[]) => {
  const { queryAllByTestId } = render(
    <DayTimelineView events={events} config={config} scale={scale} today={today} now={now} timeFormat="12h" />,
    { wrapper: Wrapper },
  );
  return queryAllByTestId('day-zone-tag').map((el) => el.textContent);
};

afterEach(cleanup);

describe('the Day timeline zone tags', () => {
  it('tags each part of an empty day', () => {
    expect(tags([])).toEqual([zones.morning, zones.afternoon, zones.evening]);
  });

  it('leaves out the morning tag over a block that starts at the top of the grid', () => {
    expect(tags([event('Swim', at(6), at(7))])).toEqual([zones.afternoon, zones.evening]);
  });

  it('leaves out the evening tag under a block that runs into the evening', () => {
    expect(tags([event('Practice', at(16, 30), at(17, 30))])).toEqual([zones.morning, zones.afternoon]);
  });

  it('keeps a tag a block starts well below', () => {
    expect(tags([event('Lunch', at(13), at(14))])).toEqual([zones.morning, zones.afternoon, zones.evening]);
  });
});

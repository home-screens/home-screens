// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { format } from 'date-fns';
import type { FullscreenCalendarConfig } from '@/types/config';
import type { CalendarEvent } from '../view-support';
import { LOCAL } from '@/lib/__tests__/helpers/calendar-fixtures';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { AgendaView } from '../AgendaView';

const scale = testScale();

const base: FullscreenCalendarConfig = {
  view: 'agenda',
  density: 'cozy',
  typographySize: 'medium',
  accentColor: '#EA580C',
  dimPastEvents: true,
  shadeWeekends: false,
  startDay: 'sunday',
  agendaDaysAhead: 14,
  agendaHideEmptyDays: true,
} as FullscreenCalendarConfig;

const today = new Date(2026, 7, 25);
const now = new Date(2026, 7, 25, 9, 0);
const on = (d: Date, h: number) => format(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h), LOCAL);

// The feed is not empty, so the module draws the agenda; the only event is
// long after the two weeks it lists.
const farAway = { id: 'far', title: 'Far away trip', allDay: false, start: on(new Date(2099, 0, 5), 10), end: on(new Date(2099, 0, 5), 11) } as CalendarEvent;
const dentist = { id: 'dentist', title: 'Dentist', allDay: false, start: on(new Date(2026, 7, 28), 10), end: on(new Date(2026, 7, 28), 11) } as CalendarEvent;

afterEach(cleanup);

describe('fullscreen agenda with Hide empty days', () => {
  it('says there is nothing coming up when every day in the window is empty', () => {
    const { queryByText, queryByTestId } = render(
      <AgendaView events={[farAway]} config={base} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(queryByText('No upcoming events')).not.toBeNull();
    expect(queryByTestId('fsc-agenda-scroll')).toBeNull();
  });

  it('lists only the days with something on when there is one', () => {
    const { queryByText } = render(
      <AgendaView events={[farAway, dentist]} config={base} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(queryByText('Dentist')).not.toBeNull();
    expect(queryByText('No upcoming events')).toBeNull();
    expect(queryByText('No events')).toBeNull();
  });

  it('keeps every day, each saying it is empty, with the switch off', () => {
    const { queryAllByText, queryByText } = render(
      <AgendaView events={[farAway]} config={{ ...base, agendaHideEmptyDays: false }} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(queryAllByText('No events')).toHaveLength(14);
    expect(queryByText('No upcoming events')).toBeNull();
  });
});

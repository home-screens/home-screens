// @vitest-environment jsdom

/**
 * A day picture in the week list fills the inside of the day's box. Today's
 * box carries the accent bar down its left side, so the picture is rounded
 * less there than the box is; every other day's picture takes the box's own
 * rounding.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import type { FullscreenCalendarConfig } from '@/types/config';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { WeekListView } from '../WeekListView';

const today = new Date(2026, 7, 25);
const now = new Date(2026, 7, 25, 10, 0);
const ART = '/starter-day-art/birthday.svg';

const config = (todayHighlightStyle?: FullscreenCalendarConfig['todayHighlightStyle']): FullscreenCalendarConfig => ({
  view: 'week-list',
  density: 'cozy',
  typographySize: 'medium',
  accentColor: '#EA580C',
  dimPastEvents: false,
  shadeWeekends: false,
  startDay: 'sunday',
  agendaDaysAhead: 7,
  ...(todayHighlightStyle ? { todayHighlightStyle } : {}),
  dayRules: [{ id: 'r1', match: {}, backgroundImage: ART }],
} as FullscreenCalendarConfig);

afterEach(cleanup);

function layers(c: FullscreenCalendarConfig) {
  const { container } = render(
    <WeekListView events={[]} timezone="UTC" config={c} scale={testScale()} today={today} now={now} timeFormat="12h" />,
    { wrapper: Wrapper },
  );
  return [...container.querySelectorAll<HTMLElement>('[data-day-art]')];
}

describe('week list day pictures', () => {
  it('today\'s picture is rounded less on the side of the accent bar; the other days take the box\'s rounding', () => {
    const all = layers(config());
    expect(all).toHaveLength(7);
    const radii = all.map((el) => el.style.borderRadius);
    // bu 10, so the box is rounded 5px and the bar is 3px wide.
    expect(radii.filter((r) => r === '2px 5px 5px 2px / 5px 5px 5px 5px')).toHaveLength(1);
    expect(radii.filter((r) => r === 'inherit')).toHaveLength(6);
  });

  it('with no accent bar, today\'s picture takes the box\'s rounding too', () => {
    expect(layers(config('off')).every((el) => el.style.borderRadius === 'inherit')).toBe(true);
  });
});

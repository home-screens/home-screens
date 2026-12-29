// @vitest-environment jsdom

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { addDays } from 'date-fns';
import type { FullscreenCalendarConfig } from '@/types/config';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { MultiWeekGridView } from '../MultiWeekGridView';
import { VIEW_TRAITS, viewShowsWeekNumbers, viewUsesWeekStart } from '../view-traits';
import type { CalendarEvent } from '../view-support';
import { fullscreenCalendarLookAhead } from '@/lib/look-ahead';

const scale = testScale({ isDark: false });

const config = {
  view: 'multi-week', density: 'cozy', typographySize: 'medium', accentColor: '',
  dimPastEvents: true, shadeWeekends: true, startDay: 'monday',
} as FullscreenCalendarConfig;

// Wednesday Dec 23 2026: its week runs Mon Dec 21 to Sun Dec 27.
const today = new Date(2026, 11, 23);
const now = new Date(2026, 11, 23, 8, 0);

const ev = (id: string, title: string, start: string, end: string): CalendarEvent =>
  ({ id, title, start, end, allDay: false });

const cellsOf = (container: HTMLElement) => container.querySelectorAll('[role="gridcell"]');

afterEach(cleanup);

describe('MultiWeekGridView', () => {
  it('draws whole weeks from the first day of this week, not from today', () => {
    const { container, getByText } = render(
      <MultiWeekGridView events={[ev('e1', 'Soccer', '2026-12-21T10:00:00', '2026-12-21T11:00:00')]}
        config={{ ...config, weeksToShow: 4 }} scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const cells = cellsOf(container);
    expect(cells).toHaveLength(28);
    expect(cells[0].getAttribute('aria-label')).toContain('December 21');
    expect(cells[2].getAttribute('aria-label')).toContain('December 23');
    expect(cells[27].getAttribute('aria-label')).toContain('January 17');
    // Monday's event, two days gone, is still on the board.
    expect(getByText('Soccer')).toBeDefined();
    // The grid crosses a month, so the 1st says which.
    expect(cells[11].textContent).toContain('Jan');
  });

  it('follows the week start setting', () => {
    const { container } = render(
      <MultiWeekGridView events={[]} config={{ ...config, weeksToShow: 2, startDay: 'sunday' }}
        scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(cellsOf(container)[0].getAttribute('aria-label')).toContain('December 20');
  });

  it('dims the days of this week that have passed, and none once stepped', () => {
    const rest = render(
      <MultiWeekGridView events={[]} config={{ ...config, weeksToShow: 2 }}
        scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const cells = cellsOf(rest.container);
    expect(cells[0].getAttribute('style')).toContain('--cal-past-opacity');
    expect(cells[1].getAttribute('style')).toContain('--cal-past-opacity');
    expect(cells[2].getAttribute('style')).not.toContain('--cal-past-opacity');
    cleanup();

    const stepped = render(
      <MultiWeekGridView events={[]} config={{ ...config, weeksToShow: 2 }}
        scale={scale} today={today} anchor={addDays(today, -7)} stepped now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    const back = cellsOf(stepped.container);
    expect(back[0].getAttribute('aria-label')).toContain('December 14');
    expect(back[0].getAttribute('style')).not.toContain('--cal-past-opacity');
  });

  it('defaults to 6 weeks and clamps to 2-12', () => {
    const count = (weeksToShow?: number) => {
      const { container } = render(
        <MultiWeekGridView events={[]} config={{ ...config, weeksToShow }}
          scale={scale} today={today} now={now} timeFormat="12h" />,
        { wrapper: Wrapper },
      );
      const n = cellsOf(container).length;
      cleanup();
      return n;
    };
    expect(count()).toBe(42);
    expect(count(1)).toBe(14);
    expect(count(99)).toBe(84);
  });

  it('prints a week number beside each row when week numbers are on', () => {
    const { container } = render(
      <MultiWeekGridView events={[]} config={{ ...config, weeksToShow: 2, showWeekNumbers: true }}
        scale={scale} today={today} now={now} timeFormat="12h" />,
      { wrapper: Wrapper },
    );
    expect(container.textContent).toContain('52');
    expect(container.textContent).toContain('53');
  });
});

describe('the multi-week grid in the view table', () => {
  const ctx = { today, t: ((k: string) => k) as never, locale: 'en-US', scaleWidth: 1080, scaleHeight: 1920 };

  it('titles the weeks it draws and moves with the arrows', () => {
    const cfg = { ...config, weeksToShow: 2 };
    expect(VIEW_TRAITS['multi-week'].headerTitle({ ...ctx, config: cfg })).toBe('December 21, 2026 – January 3, 2027');
    expect(VIEW_TRAITS['multi-week'].headerTitle({ ...ctx, config: cfg, anchor: addDays(today, -14) })).toBe('December 7 – 20, 2026');
  });

  it('scopes its window to whole weeks from the week start', () => {
    const win = VIEW_TRAITS['multi-week'].legendWindow({ today, weekStartsOn: 1, config: { ...config, weeksToShow: 3 }, scaleWidth: 1080, scaleHeight: 1920 });
    expect(win.start).toEqual(new Date(2026, 11, 21));
    expect(win.end).toEqual(new Date(2027, 0, 11));
  });

  it('uses the week start and week number settings and steps a week', () => {
    const shape = { view: 'multi-week' as const, scheduleStartAnchor: undefined, agendaSeparators: undefined };
    expect(viewUsesWeekStart(shape)).toBe(true);
    expect(viewShowsWeekNumbers(shape)).toBe(true);
    expect(fullscreenCalendarLookAhead({ view: 'multi-week' })).toMatchObject({ unit: 'week', count: 1 });
  });
});

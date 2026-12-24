// @vitest-environment jsdom

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import type { FullscreenCalendarConfig } from '@/types/config';
import { installResizeObserverStub, I18nWrapper as Wrapper, testScale } from '../../__tests__/helpers/harness';

installResizeObserverStub();

import { GridDayCell } from '../grid-view-bits';
import type { CalendarEvent } from '../view-support';

const scale = testScale({ isDark: false });
const config = { view: 'multi-week', density: 'cozy', typographySize: 'medium', accentColor: '' } as FullscreenCalendarConfig;
const today = new Date(2026, 11, 21);
const events: CalendarEvent[] = Array.from({ length: 8 }, (_, i) => ({
  id: `e${i}`, title: `Event ${i}`, start: `2026-12-21T${String(8 + i).padStart(2, '0')}:00:00`, end: `2026-12-21T${String(9 + i).padStart(2, '0')}:00:00`, allDay: false,
}));

const bar = (i: number): CalendarEvent => ({ id: `bar${i}`, title: `Bar ${i}`, start: '2026-12-21', end: '2026-12-22', allDay: true });

/**
 * A cell `height` px tall: a 40 px day number, then 20 px for every note,
 * event and count under it. jsdom lays nothing out itself.
 */
function layOut(height: number) {
  const isRow = '[data-day-note], [data-event-id], [data-more]';
  const rowsOf = (el: Element) => {
    const cell = el.closest('[role="gridcell"]');
    if (!cell) return [];
    const count = Array.from(cell.querySelectorAll('*')).find((e) => /^\+\d+ more$/.test(e.textContent ?? '') && e.children.length === 0 && !e.matches('[data-testid="day-more-on-top"]'));
    count?.setAttribute('data-more', '');
    return Array.from(cell.querySelectorAll(isRow));
  };
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return 40 + Math.max(0, rowsOf(this).indexOf(this)) * 20;
  });
}

function shown(maxEvents: number, dayEvents = events, notes: string[] = []) {
  const { container } = render(
    <GridDayCell day={today} column={0} isWeekend={false} notes={notes} dayEvents={dayEvents} maxEvents={maxEvents}
      fontSize={16} scale={scale} config={config} today={today} now={today} timeFormat="12h" />,
    { wrapper: Wrapper },
  );
  return {
    rows: Array.from(container.querySelectorAll('[data-event-id]')).map((el) => el.getAttribute('data-event-id')),
    notes: container.querySelectorAll('[data-day-note]').length,
    more: container.textContent?.match(/\+(\d+) more/)?.[1],
    onTop: container.querySelector('[data-testid="day-more-on-top"]')?.textContent ?? null,
  };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a day cell that changes height', () => {
  const cell = () => (
    <GridDayCell day={today} column={0} isWeekend={false} notes={[]} dayEvents={events} maxEvents={5}
      fontSize={16} scale={scale} config={config} today={today} now={today} timeFormat="12h" />
  );
  const drawn = (container: HTMLElement) => container.querySelectorAll('[data-event-id]').length;

  it('takes its rows back when there is room again, and settles at every height', () => {
    layOut(400);
    const { container, rerender } = render(cell(), { wrapper: Wrapper });
    expect(drawn(container)).toBe(5);
    for (const [height, rows] of [[100, 2], [140, 4], [45, 0], [100, 2], [400, 5]]) {
      vi.restoreAllMocks();
      layOut(height);
      rerender(cell());
      expect(drawn(container), `${height} px`).toBe(rows);
      // Nothing else changed: another render leaves it alone.
      rerender(cell());
      expect(drawn(container), `${height} px again`).toBe(rows);
    }
    expect(container.querySelector('[data-testid="day-more-on-top"]')).toBeNull();
  });
});

describe('a day cell too short for all it holds', () => {
  it('gives up event rows until the count fits, and counts them', () => {
    // 100 px: the day number, two rows and the count. The budget said five.
    layOut(100);
    expect(shown(5)).toMatchObject({ rows: ['e0', 'e1'], more: '6', onTop: null });
  });

  it('keeps the budget when it all fits', () => {
    layOut(400);
    const cell = shown(5);
    expect(cell.rows).toHaveLength(5);
    expect(cell.more).toBe('3');
  });

  it('counts an all-day bar it had no room for', () => {
    layOut(100);
    expect(shown(5, [bar(0), bar(1), bar(2), bar(3), events[0]])).toMatchObject({ rows: ['bar0', 'bar1'], more: '3' });
  });

  it('counts a bar cut off on a day where nothing else was left out', () => {
    layOut(90);
    expect(shown(5, [bar(0), bar(1), bar(2)])).toMatchObject({ rows: ['bar0'], more: '2' });
  });

  it('counts the notes it had no room for too', () => {
    layOut(100);
    expect(shown(5, events, ['One', 'Two', 'Three'])).toMatchObject({ notes: 2, rows: [], more: '9' });
  });

  it('keeps an event when only the blank under the count would be cut', () => {
    // A 20 px line for 16 px words: 3 px of it under them, two past the edge.
    const lines = () => vi.spyOn(window, 'getComputedStyle').mockReturnValue({ paddingBottom: '0px', lineHeight: '25.2px', fontSize: '16px' } as CSSStyleDeclaration);
    lines();
    layOut(97);
    expect(shown(5)).toMatchObject({ rows: ['e0', 'e1'], more: '6', onTop: null });
    // Four pixels more would cut the words themselves.
    vi.restoreAllMocks();
    cleanup();
    lines();
    layOut(93);
    expect(shown(5)).toMatchObject({ rows: ['e0'], more: '7' });
  });

  it('puts the count beside the day number when no row fits above it', () => {
    layOut(60);
    expect(shown(5)).toMatchObject({ rows: ['e0'], more: '7', onTop: '+7 more' });
  });

  it('still counts everything where not one row fits', () => {
    layOut(45);
    expect(shown(5, [bar(0), events[0]], ['One'])).toMatchObject({ notes: 0, rows: [], onTop: '+3 more' });
  });
});

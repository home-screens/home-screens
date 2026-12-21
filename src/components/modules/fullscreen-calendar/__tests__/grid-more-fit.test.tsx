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

const rect = (bottom: number) => ({ bottom, top: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

/** A cell `cellBottom` px tall whose rows are 20 px under a 40 px day number; jsdom lays nothing out itself. */
function layOut(cellBottom: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.getAttribute('role') === 'gridcell') return rect(cellBottom);
    const cell = this.closest('[role="gridcell"]');
    const rows = cell ? cell.querySelectorAll('[data-event-id]').length : 0;
    return rect(40 + rows * 20 + 20);
  });
}

function shown(maxEvents: number) {
  const { container } = render(
    <GridDayCell day={today} column={0} isWeekend={false} notes={[]} dayEvents={events} maxEvents={maxEvents}
      fontSize={16} scale={scale} config={config} today={today} now={today} timeFormat="12h" />,
    { wrapper: Wrapper },
  );
  return { rows: container.querySelectorAll('[data-event-id]').length, text: container.textContent ?? '' };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a day cell too short for its "+N more"', () => {
  it('gives up event rows until the pill fits, and counts them in the pill', () => {
    // 100 px: the day number, two rows and the pill. The budget said five.
    layOut(100);
    const cell = shown(5);
    expect(cell.rows).toBe(2);
    expect(cell.text).toContain('+6 more');
  });

  it('keeps the budget when the pill fits', () => {
    layOut(400);
    const cell = shown(5);
    expect(cell.rows).toBe(5);
    expect(cell.text).toContain('+3 more');
  });

  it('never drops the last event row', () => {
    layOut(10);
    expect(shown(5).rows).toBe(1);
  });
});

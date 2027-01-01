// @vitest-environment jsdom

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/i18n/provider';
import { installResizeObserverStub } from './helpers/harness';
import enUSModules from '@/translations/en-US/modules.json';
import { DEFAULT_MODULE_STYLE, type CalendarEvent, type MultiMonthConfig, type ModuleStyle, type WeekStartDay } from '@/types/config';
import { NO_DAY_NOTES, type DayNotes } from '@/lib/day-notes';
import MultiMonthModule, { getMonthGrid, WEEKS_PER_GRID } from '../MultiMonthModule';

const START_DAYS: WeekStartDay[] = ['sunday', 'monday'];

function daysIn(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function expectedOffset(year: number, month: number, startDay: WeekStartDay) {
  const dow = new Date(year, month, 1).getDay();
  return startDay === 'monday' ? (dow === 0 ? 6 : dow - 1) : dow;
}

describe('getMonthGrid', () => {
  it('always returns a full six-week grid', () => {
    // The whole point of the fixed grid: the DOM shape cannot depend on the
    // date, or a display hydrating across a month boundary changes its child
    // count and React throws.
    for (const startDay of START_DAYS) {
      for (let year = 2024; year <= 2034; year++) {
        for (let month = 0; month < 12; month++) {
          const cells = getMonthGrid(year, month, startDay);
          expect(cells, `${year}-${month + 1} ${startDay}`).toHaveLength(WEEKS_PER_GRID * 7);
        }
      }
    }
  });

  it('keeps the leading offset and the current-month run intact', () => {
    for (const startDay of START_DAYS) {
      for (let month = 0; month < 12; month++) {
        const cells = getMonthGrid(2026, month, startDay);
        const offset = expectedOffset(2026, month, startDay);
        const firstCurrent = cells.findIndex((c) => c.current);
        const current = cells.filter((c) => c.current);

        expect(firstCurrent, `${month + 1} ${startDay} offset`).toBe(offset);
        expect(current.map((c) => c.day)).toEqual(
          Array.from({ length: daysIn(2026, month) }, (_, i) => i + 1),
        );
        // Contiguous: no current-month day appears after the padding starts.
        const lastCurrent = cells.map((c) => c.current).lastIndexOf(true);
        expect(lastCurrent - firstCurrent + 1).toBe(current.length);
      }
    }
  });

  it('numbers leading padding from the previous month and trailing padding from 1', () => {
    // December 2026 -> the trailing cells are January 2027 days, so the ISO
    // week lookup has to roll the year as well as the month.
    const dec = getMonthGrid(2026, 11, 'sunday');
    const trailing = dec.slice(dec.map((c) => c.current).lastIndexOf(true) + 1);
    expect(trailing.map((c) => c.day)).toEqual(
      Array.from({ length: trailing.length }, (_, i) => i + 1),
    );

    // March 2026 starts mid-week, so the leading cells count back from the end
    // of February.
    const mar = getMonthGrid(2026, 2, 'sunday');
    const offset = expectedOffset(2026, 2, 'sunday');
    expect(mar.slice(0, offset).map((c) => c.day)).toEqual([22, 23, 24, 25, 26, 27, 28].slice(7 - offset));
  });

  it('pads the short and long edge months to the same shape', () => {
    // February 2026 starts exactly on a Sunday: the only four-week month in a
    // decade, and the largest amount of padding the grid ever adds.
    const feb = getMonthGrid(2026, 1, 'sunday');
    expect(feb.filter((c) => c.current)).toHaveLength(28);
    expect(feb.slice(28).map((c) => c.day)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

    // May 2026 naturally spans six weeks, so it gains no padding row at all:
    // its trailing filler stays inside the sixth week.
    const may = getMonthGrid(2026, 4, 'sunday');
    const mayTrailing = may.length - (may.map((c) => c.current).lastIndexOf(true) + 1);
    expect(mayTrailing).toBeLessThan(7);
  });

  it('never pads past the following month', () => {
    // The week-number column resolves a padded row by assuming its days belong
    // to month + 1. That holds only while the padding stays under the shortest
    // possible next month (28 days).
    for (const startDay of START_DAYS) {
      for (let year = 2024; year <= 2034; year++) {
        for (let month = 0; month < 12; month++) {
          const cells = getMonthGrid(year, month, startDay);
          const trailing = cells.length - (cells.map((c) => c.current).lastIndexOf(true) + 1);
          expect(trailing, `${year}-${month + 1} ${startDay}`).toBeLessThanOrEqual(14);
        }
      }
    }
  });
});

// The module measures itself to fit its box; jsdom ships no ResizeObserver.
installResizeObserverStub();

const clock = vi.hoisted(() => ({ now: new Date(0) }));
// The day notes read; none unless a test hands some in.
const dayNotesMock = vi.fn((_enabled: boolean): DayNotes => NO_DAY_NOTES);
vi.mock('@/hooks/useDayNotes', () => ({ useDayNotes: (enabled: boolean) => dayNotesMock(enabled) }));
vi.mock('@/hooks/useTZClock', () => ({
  useTZClock: () => clock.now,
}));
// Whether this wall may add events: off unless a test turns it on.
const wallAdding = vi.hoisted(() => ({ on: false, canAdd: true, asked: [] as boolean[] }));
vi.mock('@/components/modules/shared/useWallCalendarAdding', () => ({
  useWallCalendarAdding: (moduleAllows: boolean) => {
    wallAdding.asked.push(moduleAllows);
    return wallAdding.on && moduleAllows
      ? { entry: { enabled: true, google: null, calendars: [{ id: 'family', name: 'Family', color: '#4073ff', source: 'google' }], defaultCalendarId: 'family', defaultMinutes: 60, timezone: 'UTC', wallDefault: true }, canAdd: wallAdding.canAdd, remove: async () => true }
      : null;
  },
}));

const style: ModuleStyle = { ...DEFAULT_MODULE_STYLE };

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ modules: enUSModules }}>{children}</I18nProvider>;
}

function renderModule(now: Date, overrides: Partial<MultiMonthConfig> = {}, events?: CalendarEvent[]) {
  clock.now = now;
  const config = {
    view: 'vertical',
    monthCount: 1,
    startDay: 'sunday',
    showWeekNumbers: false,
    highlightWeekends: true,
    showAdjacentDays: true,
    ...overrides,
  } as MultiMonthConfig;
  return render(<Wrapper><MultiMonthModule config={config} style={style} events={events} /></Wrapper>);
}

/** jsdom expands the `flex: 1` shorthand to its longhand triple. */
const FULL = '1 1 0%';

/** The day rows are the grid children that hold seven day cells. */
function dayRows(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>('div[style*="grid-template-columns"]'))
    .filter((el) => el.querySelector('div > div[style*="border-radius: 50%"]'));
}

describe('MultiMonthModule rows', () => {
  afterEach(cleanup);

  it('renders six day rows regardless of the month', () => {
    // Feb 2026 (4 natural weeks) and May 2026 (6) have to agree, or the
    // hydration mismatch is back.
    for (const date of [new Date(2026, 1, 15), new Date(2026, 4, 15), new Date(2026, 7, 27)]) {
      const { container, unmount } = renderModule(date);
      expect(dayRows(container), date.toDateString()).toHaveLength(WEEKS_PER_GRID);
      unmount();
    }
  });

  it('collapses all-adjacent rows when adjacent days are hidden', () => {
    const { container } = renderModule(new Date(2026, 1, 15), { showAdjacentDays: false });
    const rows = dayRows(container);
    expect(rows).toHaveLength(WEEKS_PER_GRID);
    // February 2026 fills four rows; the last two hold nothing but March days.
    expect(rows.map((r) => r.style.flex)).toEqual([FULL, FULL, FULL, FULL, '0 0 0px', '0 0 0px']);
    expect(rows.slice(4).every((r) => r.style.overflow === 'hidden')).toBe(true);
  });

  it('keeps every row full height when adjacent days are shown', () => {
    const { container } = renderModule(new Date(2026, 1, 15));
    expect(dayRows(container).map((r) => r.style.flex)).toEqual(Array(WEEKS_PER_GRID).fill(FULL));
  });

  // December 2026 pads into January 2027, where the two numberings part: the
  // rows roll over into the new year, each the way a calendar with the same
  // week start numbers it.
  const weekNumbers = (startDay: WeekStartDay) => {
    const { container } = renderModule(new Date(2026, 11, 15), { showWeekNumbers: true, startDay });
    return Array.from(container.querySelectorAll<HTMLElement>('div[style*="font-size: 0.45em"]'))
      .map((el) => Number(el.textContent));
  };

  it('numbers a Sunday grid the US way, like a Sunday calendar', () => {
    expect(weekNumbers('sunday')).toEqual([49, 50, 51, 52, 1, 2]);
  });

  it('numbers a Monday grid the ISO way, like a Monday calendar', () => {
    expect(weekNumbers('monday')).toEqual([49, 50, 51, 52, 53, 1]);
  });
});

function event(id: string, day: string, title: string, color: string, allDay = false): CalendarEvent {
  return allDay
    ? { id, title, start: day, end: day, allDay: true, calendarColor: color }
    : { id, title, start: `${day}T09:00:00`, end: `${day}T10:00:00`, allDay: false, calendarColor: color };
}

describe('MultiMonthModule day marks and taps', () => {
  afterEach(() => {
    cleanup();
    dayNotesMock.mockReset();
    dayNotesMock.mockImplementation(() => NO_DAY_NOTES);
  });

  const FEB = new Date(2026, 1, 15);
  const events = [
    event('a', '2026-02-10', 'Piano', '#4073ff'),
    event('b', '2026-02-20', 'Soccer', '#f97316'),
    event('c', '2026-02-20', 'Dentist', '#4073ff'),
    event('d', '2026-02-20', 'Swim', '#22c55e'),
    event('e', '2026-02-20', 'Book club', '#4073ff'),
  ];
  const marks = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLElement>('[data-day-marks]'));

  it('draws nothing new while marks and taps are off, even with events', () => {
    const { container } = renderModule(FEB, {}, events);
    expect(marks(container)).toHaveLength(0);
    expect(container.querySelector('[data-day-cell]')).toBeNull();
  });

  it('marks each busy day with one dot per event, three at most', () => {
    const { container } = renderModule(FEB, { showEventMarks: true }, events);
    const busy = marks(container);
    expect(busy.map((el) => el.getAttribute('data-day-marks'))).toEqual(['1', '4']);
    expect(busy[0].children).toHaveLength(1);
    expect(busy[1].children).toHaveLength(3);
    expect((busy[0].children[0] as HTMLElement).style.background).toBe('rgb(64, 115, 255)');
  });

  it('keeps marks to the calendars picked', () => {
    const picked = events.map((ev, i) => ({ ...ev, sourceId: i === 0 ? 'family' : 'sports' }));
    const { container } = renderModule(FEB, { showEventMarks: true, sourceFilter: ['family'] }, picked);
    expect(marks(container).map((el) => el.getAttribute('data-day-marks'))).toEqual(['1']);
  });

  it('opens the day sheet for a tapped busy day, and an empty day does nothing', () => {
    const { container } = renderModule(FEB, { eventTapDetails: true }, events);
    expect(container.querySelector('[data-day-cell="2026-02-11"]')).toBeNull();
    const day = container.querySelector<HTMLElement>('[data-day-cell="2026-02-20"]')!;
    expect(day).not.toBeNull();
    fireEvent.click(day);
    for (const title of ['Soccer', 'Dentist', 'Swim', 'Book club']) {
      expect(document.body.textContent).toContain(title);
    }
  });

  describe('while this wall may add events', () => {
    afterEach(() => {
      wallAdding.on = false;
      wallAdding.canAdd = true;
      wallAdding.asked.length = 0;
    });

    it('closes an open add form when the card stops showing any calendar that takes events', () => {
      wallAdding.on = true;
      const shown = renderModule(FEB, { eventTapDetails: true }, events);
      fireEvent.click(shown.container.querySelector<HTMLElement>('[data-day-cell="2026-02-11"]')!);
      fireEvent.click(document.querySelector<HTMLElement>('[data-testid="day-sheet-add-event"]')!);
      expect(document.querySelector('[data-testid="wall-event-form"]')).not.toBeNull();
      // A save in the editor leaves the card with only calendars that can be read.
      wallAdding.canAdd = false;
      const config = { view: 'vertical', monthCount: 1, startDay: 'sunday', showWeekNumbers: false, highlightWeekends: true, showAdjacentDays: true, eventTapDetails: true, sourceFilter: ['holidays'] } as MultiMonthConfig;
      shown.rerender(<Wrapper><MultiMonthModule config={config} style={style} events={events} /></Wrapper>);
      expect(document.querySelector('[data-testid="wall-event-form"]')).toBeNull();
    });

    it('opens an empty day too, with Add event, and Change and Remove on an event', () => {
      wallAdding.on = true;
      const { container } = renderModule(FEB, { eventTapDetails: true }, events.map((ev) => ({ ...ev, canEdit: true })));
      const empty = container.querySelector<HTMLElement>('[data-day-cell="2026-02-11"]');
      expect(empty).not.toBeNull();
      fireEvent.click(empty!);
      expect(document.querySelector('[data-testid="day-sheet-add-event"]')).not.toBeNull();
      cleanup();

      const again = renderModule(FEB, { eventTapDetails: true }, events.map((ev) => ({ ...ev, canEdit: true })));
      fireEvent.click(again.container.querySelector<HTMLElement>('[data-day-cell="2026-02-10"]')!);
      fireEvent.click(document.querySelector<HTMLElement>('[data-day-sheet-row="a"]')!);
      expect(document.querySelector('[data-testid="event-detail-remove"]')).not.toBeNull();
    });

    it('keeps an empty day plain when the card has "Add events from a day" off', () => {
      wallAdding.on = true;
      const { container } = renderModule(FEB, { eventTapDetails: true, addEvents: false }, events);
      expect(wallAdding.asked.at(-1)).toBe(false);
      expect(container.querySelector('[data-day-cell="2026-02-11"]')).toBeNull();
    });
  });

  it('counts a note-only day when day notes are on', () => {
    dayNotesMock.mockImplementation((enabled: boolean) => (enabled ? { '2026-02-03': ['Library books due'] } : NO_DAY_NOTES));
    const { container } = renderModule(FEB, { showEventMarks: true, eventTapDetails: true, showDayNotes: true }, events);
    expect(container.querySelector('[data-day-cell="2026-02-03"]')).not.toBeNull();
    fireEvent.click(container.querySelector<HTMLElement>('[data-day-cell="2026-02-03"]')!);
    expect(document.body.textContent).toContain('Library books due');
  });
});

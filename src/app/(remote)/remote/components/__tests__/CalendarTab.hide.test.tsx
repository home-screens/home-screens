// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as renderUI, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import core from '@/translations/en-US/core.json';
import modules from '@/translations/en-US/modules.json';
import remote from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import type { CalendarEvent } from '@/types/config';
import type { HiddenEvent } from '@/types/hidden-events';

let events: CalendarEvent[] = [];
let hidden: HiddenEvent[] = [];
const write = vi.fn();
const reload = vi.fn(async () => {});
vi.mock('../../hooks/useCalendarTab', () => ({
  useCalendarTab: () => ({ entry: null, events, hidden, loadError: false, reload, write }),
}));
vi.mock('../../household-clock', () => ({
  useHouseholdToday: () => '2026-11-21',
  useHouseholdTimezone: () => 'America/Chicago',
  useHouseholdClockFormat: () => '12h',
}));
const toast = vi.fn();
vi.mock('../../remote-toast', async (original) => ({
  ...(await original<typeof import('../../remote-toast')>()),
  showToast: (...args: unknown[]) => toast(...args),
}));
// The page of days is its own component; here it draws one day's rows and what sits under the days.
vi.mock('../DayNotesPage', () => ({
  default: ({ events: e, foot }: { events: { rows: (date: string) => ReactNode }; foot?: ReactNode }) => (
    <div><div data-testid="day-rows">{e.rows('2026-11-27')}</div>{foot}</div>
  ),
}));

import CalendarTab from '../CalendarTab';

function render(children: ReactNode) {
  return renderUI(children, {
    wrapper: ({ children }) => <I18nProvider locale="en-US" blob={{ core, modules, remote }}>{children}</I18nProvider>,
  });
}

/** An event from a calendar link: it can be read, never changed. */
const linked = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'school:pta@x:2026-11-27T23:00:00.000Z', title: 'PTA meeting', start: '2026-11-27T23:00:00.000Z', end: '2026-11-28T00:00:00.000Z',
  allDay: false, sourceId: 'school', sourceName: 'School', calendarColor: '#3b82f6', ...over,
});
const entry = (over: Partial<HiddenEvent> = {}): HiddenEvent => ({
  id: 'h1', scope: 'event', key: 'k', title: 'PTA meeting', start: '2026-11-27T23:00:00.000Z', allDay: false, lastDay: '2026-11-27',
  sourceId: 'school', sourceName: 'School', color: '#3b82f6', hiddenAt: '2026-11-21T12:00:00.000Z', ...over,
});

const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };

beforeEach(() => {
  events = [linked()];
  hidden = [];
  write.mockReset();
  reload.mockClear();
  toast.mockReset();
});
afterEach(cleanup);

describe('CalendarTab: hiding an event', () => {
  it('opens an event that cannot be changed, and hides it with one press when it happens once', async () => {
    write.mockResolvedValue({ ok: true, json: { hidden: entry() } });
    render(<CalendarTab />);
    await press(screen.getByTestId('calendar-event'));
    expect(screen.getByTestId('event-peek').textContent).toContain('It stays on the School calendar');

    await press(screen.getByTestId('event-peek-hide'));
    expect(write).toHaveBeenCalledTimes(1);
    const [url, method, body] = write.mock.calls[0];
    expect([url, method]).toEqual(['/api/calendar/hidden', 'POST']);
    expect(body).toMatchObject({ scope: 'event', event: { id: 'school:pta@x:2026-11-27T23:00:00.000Z', title: 'PTA meeting' } });
    expect(screen.queryByTestId('event-peek')).toBeNull();
    expect(reload).toHaveBeenCalled();
    expect(toast.mock.calls[0][0]).toBe('PTA meeting is hidden.');
  });

  it('says the same time as the row, for a time that is already the household clock', async () => {
    events = [linked({ start: '2026-11-27T17:00:00', end: '2026-11-27T18:15:00' })];
    render(<CalendarTab />);
    expect(screen.getByTestId('calendar-event').textContent).toContain('5:00 PM');
    await press(screen.getByTestId('calendar-event'));
    expect(screen.getByTestId('event-peek').textContent).toContain('5:00 PM – 6:15 PM');
  });

  it('offers Undo in the toast, which shows the event again', async () => {
    write.mockResolvedValue({ ok: true, json: { hidden: entry() } });
    render(<CalendarTab />);
    await press(screen.getByTestId('calendar-event'));
    await press(screen.getByTestId('event-peek-hide'));
    const action = toast.mock.calls[0][2] as { label: string; onPress: () => void };
    expect(action.label).toBe('Undo');
    await act(async () => { action.onPress(); });
    expect(write.mock.calls[1].slice(0, 2)).toEqual(['/api/calendar/hidden/h1', 'DELETE']);
  });

  it('asks a repeating event which: just this day, or every time', async () => {
    events = [linked({ repeats: true })];
    write.mockResolvedValue({ ok: true, json: { hidden: entry({ scope: 'series' }) } });
    render(<CalendarTab />);
    await press(screen.getByTestId('calendar-event'));
    await press(screen.getByTestId('event-peek-hide'));
    expect(write).not.toHaveBeenCalled();
    const ask = screen.getByTestId('event-hide-choice');
    expect(ask.textContent).toContain('Hide PTA meeting?');
    await press(within(ask).getByText('Every time'));
    expect(write.mock.calls[0][2]).toMatchObject({ scope: 'series' });
    expect(screen.queryByTestId('event-hide-choice')).toBeNull();
  });

  it('keeps the event open and says why when hiding is refused', async () => {
    write.mockResolvedValue({ ok: false, status: 409, json: { code: 'hiddenEvents.tooMany', params: { max: 300 } } });
    render(<CalendarTab />);
    await press(screen.getByTestId('calendar-event'));
    await press(screen.getByTestId('event-peek-hide'));
    expect(screen.getByTestId('event-peek')).toBeTruthy();
    expect(toast.mock.calls[0][0]).toBe('You have 300 hidden events. Show some again first.');
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('CalendarTab: the hidden events', () => {
  it('says nothing about hidden events when there are none', () => {
    render(<CalendarTab />);
    expect(screen.queryByTestId('calendar-hidden-row')).toBeNull();
  });

  it('counts them under the days, lists them, and shows one again', async () => {
    hidden = [entry(), entry({ id: 'h2', scope: 'series', key: 'school:yoga', title: 'Yoga' })];
    write.mockResolvedValue({ ok: true, json: { ok: true } });
    render(<CalendarTab />);
    const line = screen.getByTestId('calendar-hidden-row');
    expect(line.textContent).toContain('2 events are hidden.');
    await press(line.tagName === 'BUTTON' ? line : within(line).getByRole('button'));

    const sheet = screen.getByTestId('hidden-events-sheet');
    const rows = within(sheet).getAllByTestId('hidden-event');
    // Every time first: those stay until someone brings them back.
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Yoga'), expect.stringContaining('PTA meeting')]);
    await press(within(rows[0]).getByTestId('hidden-event-show'));
    expect(write.mock.calls[0].slice(0, 2)).toEqual(['/api/calendar/hidden/h2', 'DELETE']);
    expect(toast.mock.calls[0][0]).toBe('Yoga is showing again.');
    expect(reload).toHaveBeenCalled();
  });
});

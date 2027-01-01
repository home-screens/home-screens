// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as renderUI, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import core from '@/translations/en-US/core.json';
import modules from '@/translations/en-US/modules.json';
import remote from '@/translations/en-US/remote.json';
import { I18nProvider } from '@/i18n/provider';
import type { CalendarEvent } from '@/types/config';
import type { CalendarEntryInfo } from '@/lib/calendar-event-writes';

const TZ = 'America/Chicago';
const CAL = 'family@group.calendar.google.com';
const ENTRY: CalendarEntryInfo = {
  enabled: true,
  google: 'ready',
  googleIfOn: 'ready',
  calendars: [{ id: CAL, name: 'Family', color: '#10b981', source: 'google' }],
  defaultCalendarId: CAL,
  defaultMinutes: 60,
  timezone: TZ,
  wallDefault: true,
};
let entry: CalendarEntryInfo = ENTRY;

let events: CalendarEvent[] = [];
let loadError = false;
const write = vi.fn();
const reload = vi.fn(async () => {});
vi.mock('../../hooks/useCalendarTab', () => ({ useCalendarTab: () => ({ entry, events, hidden: [], loadError, reload, write }) }));
vi.mock('../../household-clock', () => ({
  useHouseholdToday: () => '2026-11-21',
  useHouseholdTimezone: () => 'America/Chicago',
  useHouseholdClockFormat: () => '12h',
}));
// The page of days is its own component; here it only has to draw the card above the days and one day's event rows.
vi.mock('../DayNotesPage', () => ({
  default: ({ events: e, card }: { events: { rows: (date: string) => ReactNode }; card?: ReactNode }) => <div>{card}<div data-testid="day-rows">{e.rows(shownDay)}</div></div>,
}));
let shownDay = '2026-11-27';

import CalendarTab from '../CalendarTab';

function render(children: ReactNode) {
  return renderUI(children, {
    wrapper: ({ children }) => <I18nProvider locale="en-US" blob={{ core, modules, remote }}>{children}</I18nProvider>,
  });
}

const row = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: `${CAL}:ev`, title: 'Event', start: '2026-11-28T00:00:00.000Z', end: '2026-11-28T01:00:00.000Z', allDay: false,
  sourceId: CAL, sourceName: 'Family', calendarColor: '#10b981', canEdit: true, ...over,
});

/** A write the test finishes by hand, so a second press can land while the first is still out. */
function pendingWrite() {
  let finish: (value: unknown) => void = () => {};
  const promise = new Promise((resolve) => { finish = resolve; });
  return { promise, finish: (value: unknown) => finish(value) };
}

async function openEvent() {
  await act(async () => { fireEvent.click(screen.getByTestId('calendar-event')); });
}

const sent = (method: string) => write.mock.calls.filter((call) => call[1] === method);

beforeEach(() => {
  entry = ENTRY;
  loadError = false;
  write.mockReset();
  reload.mockClear();
  try { localStorage.clear(); } catch { /* no storage in this run */ }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CalendarTab: switching All day', () => {
  const party = (lastDate: string) => ({
    calendarId: CAL, eventId: 'party', etag: '"p1"',
    draft: { title: 'Party', allDay: true, date: '2026-11-27', lastDate },
    repeat: { kind: 'none' },
  });

  beforeEach(() => {
    shownDay = '2026-11-27';
    events = [row({ id: `${CAL}:party`, title: 'Party', allDay: true, start: '2026-11-27', end: '2026-11-28' })];
  });

  it('gives an all-day event a start and the usual length when it is made timed, so it can be saved', async () => {
    write.mockResolvedValue({ ok: true, json: party('2026-11-27') });
    render(<CalendarTab />);
    await openEvent();
    fireEvent.click(screen.getByTestId('event-form-all-day'));
    expect((screen.getByTestId('event-form-start') as HTMLInputElement).value).toMatch(/^\d{2}:00$/);
    expect((screen.getByTestId('event-form-end') as HTMLInputElement).value).toMatch(/^\d{2}:\d{2}$/);
    expect((screen.getByTestId('event-form-save') as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps an all-day event across days all day, where switching would make it one day long', async () => {
    write.mockResolvedValue({ ok: true, json: party('2026-11-28') });
    render(<CalendarTab />);
    await openEvent();
    const allDay = () => screen.getByTestId('event-form-all-day').querySelector('button, input') ?? screen.getByTestId('event-form-all-day');
    expect(allDay().hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(remote.calendarTab.form.allDayLocked)).toBeTruthy();
    // Shortened to its first day, switching loses nothing.
    const lastDay = screen.getByTestId('event-form-last-day') as HTMLInputElement;
    fireEvent.change(lastDay, { target: { value: lastDay.min } });
    expect(allDay().hasAttribute('disabled')).toBe(false);
    expect(screen.queryByText(remote.calendarTab.form.allDayLocked)).toBeNull();
  });
});

describe('CalendarTab: an event of a day or more', () => {
  // Friday 6 PM to Sunday 4 PM.
  const weekend = {
    calendarId: CAL, eventId: 'trip', etag: '"t1"',
    draft: { title: 'Cabin trp', allDay: false, date: '2026-11-27', startTime: '18:00', endTime: '16:00', endDate: '2026-11-29' },
    repeat: { kind: 'none' },
  };

  beforeEach(() => {
    shownDay = '2026-11-27';
    events = [row({ id: `${CAL}:trip`, title: 'Cabin trp', end: '2026-11-29T22:00:00.000Z' })];
  });

  it('shows its real start and end and no fields that could change them', async () => {
    write.mockResolvedValue({ ok: true, json: weekend });
    render(<CalendarTab />);
    await openEvent();
    const locked = screen.getByTestId('event-form-locked-times');
    expect(locked.textContent).toContain('Friday, November 27');
    expect(locked.textContent).toContain('6:00 PM');
    expect(locked.textContent).toContain('Sunday, November 29');
    expect(locked.textContent).toContain('4:00 PM');
    expect(locked.textContent).toContain(core.calendarChange.longNote);
    for (const id of ['event-form-date', 'event-form-all-day', 'event-form-start', 'event-form-end']) expect(screen.queryByTestId(id)).toBeNull();
    // Remove still works for it.
    expect(screen.getByTestId('event-form-remove')).toBeTruthy();
  });

  it('saves a new name with the times marked untouched', async () => {
    write.mockImplementation(async (_url: string, method: string) => (method === 'GET' ? { ok: true, json: weekend } : { ok: true, json: { ok: true } }));
    render(<CalendarTab />);
    await openEvent();
    fireEvent.change(screen.getByTestId('event-form-title'), { target: { value: 'Cabin trip' } });
    const save = screen.getByTestId('event-form-save') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await act(async () => { fireEvent.click(save); });
    expect(sent('PATCH')).toHaveLength(1);
    expect(sent('PATCH')[0][2]).toMatchObject({
      timesChanged: false,
      scope: 'instance',
      etag: '"t1"',
      draft: { title: 'Cabin trip', date: '2026-11-27', startTime: '18:00', endTime: '16:00', endDate: '2026-11-29' },
    });
    expect(screen.queryByTestId('event-form')).toBeNull();
  });
});

describe('CalendarTab: one write at a time', () => {
  const soccer = {
    calendarId: CAL, eventId: 'soccer_20261121', etag: '"i1"', seriesId: 'soccer', seriesEtag: '"s1"',
    draft: { title: 'Soccer', allDay: false, date: '2026-11-21', startTime: '09:00', endTime: '10:00', repeat: { frequency: 'weekly' } },
    repeat: { kind: 'known', rule: { frequency: 'weekly' } },
  };
  const dentist = {
    calendarId: CAL, eventId: 'dentist', etag: '"d1"',
    draft: { title: 'Dentist', allDay: false, date: '2026-11-21', startTime: '15:00', endTime: '16:00' },
    repeat: { kind: 'none' },
  };

  beforeEach(() => {
    shownDay = '2026-11-21';
  });

  it('sends one change when "Just this day" is pressed twice, and holds the answers while it is out', async () => {
    events = [row({ id: `${CAL}:soccer_20261121`, title: 'Soccer', start: '2026-11-21T15:00:00.000Z', end: '2026-11-21T16:00:00.000Z', repeats: true })];
    const out = pendingWrite();
    write.mockImplementation((_url: string, method: string) => (method === 'GET' ? Promise.resolve({ ok: true, json: soccer }) : out.promise));
    render(<CalendarTab />);
    await openEvent();
    fireEvent.change(screen.getByTestId('event-form-title'), { target: { value: 'Soccer (away)' } });
    fireEvent.click(screen.getByTestId('event-form-save'));
    const choice = () => screen.getByTestId('event-save-choice').querySelector('[data-choice="instance"]') as HTMLButtonElement;
    // Two presses before anything has drawn: the second finds a write already out.
    await act(async () => {
      fireEvent.click(choice());
      fireEvent.click(choice());
    });
    expect(sent('PATCH')).toHaveLength(1);
    expect(choice().disabled).toBe(true);
    expect((screen.getByTestId('event-save-choice').querySelector('[data-choice="series"]') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { out.finish({ ok: true, json: { ok: true } }); });
    expect(screen.queryByTestId('event-save-choice')).toBeNull();
    expect(screen.queryByTestId('event-form')).toBeNull();
    expect(sent('PATCH')).toHaveLength(1);
  });

  it('sends one remove when the answer is pressed twice', async () => {
    events = [row({ id: `${CAL}:dentist`, title: 'Dentist', start: '2026-11-21T21:00:00.000Z', end: '2026-11-21T22:00:00.000Z' })];
    const out = pendingWrite();
    write.mockImplementation((_url: string, method: string) => (method === 'GET' ? Promise.resolve({ ok: true, json: dentist }) : out.promise));
    render(<CalendarTab />);
    await openEvent();
    fireEvent.click(screen.getByTestId('event-form-remove'));
    const confirm = () => screen.getByTestId('confirm-sheet').querySelector('button') as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(confirm());
      fireEvent.click(confirm());
    });
    expect(sent('DELETE')).toHaveLength(1);
    expect(confirm().disabled).toBe(true);
    await act(async () => { out.finish({ ok: true, json: { ok: true } }); });
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();
  });

  it('sends one new event when Add is pressed twice', async () => {
    // The form asks the real clock whether the day is today, and today's
    // events start at the next hour. Hold the clock on the day the rest of
    // this file calls today, so the day below is never today.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-21T18:00:00.000Z'));
    events = [];
    const out = pendingWrite();
    write.mockImplementation(() => out.promise);
    render(<CalendarTab openAdd={{ date: '2026-11-24' }} />);
    fireEvent.change(screen.getByTestId('event-form-title'), { target: { value: 'Piano' } });
    const save = screen.getByTestId('event-form-save');
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(sent('POST')).toHaveLength(1);
    // Any day but today starts at 9, whatever the phone's own clock says.
    expect(sent('POST')[0][2]).toMatchObject({ calendarId: CAL, draft: { title: 'Piano', date: '2026-11-24', startTime: '09:00', endTime: '10:00' } });
    await act(async () => { out.finish({ ok: true, json: { id: `${CAL}:new1` } }); });
  });
});

describe('CalendarTab: what it says it could not load or cannot offer', () => {
  it('says over the days when their events could not be loaded, and the days still show', async () => {
    loadError = true;
    shownDay = '2026-11-27';
    events = [row({ id: `${CAL}:soccer`, title: 'Soccer', start: '2026-11-27T15:00:00.000Z', end: '2026-11-27T16:00:00.000Z' })];
    render(<CalendarTab />);
    const failed = screen.getByTestId('calendar-load-error');
    expect(failed.textContent).toContain(remote.calendarTab.loadError);
    expect(screen.getByTestId('day-rows').textContent).toContain('Soccer');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: remote.loadFailed.retry })); });
    expect(reload).toHaveBeenCalled();
  });

  it('says nothing about loading when the events came', () => {
    events = [];
    render(<CalendarTab />);
    expect(screen.queryByTestId('calendar-load-error')).toBeNull();
  });

  it('says in the Add form why calendar links are not in its calendar choice', () => {
    entry = { ...ENTRY, readOnlyShown: 'links' };
    render(<CalendarTab openAdd={{ date: '2026-11-24' }} />);
    expect(screen.getByTestId('event-form-read-only').textContent).toBe(core.calendarChange.onlySome.links);
  });

  it('names both reasons when calendar links and other calendars can only be read', () => {
    entry = { ...ENTRY, readOnlyShown: 'both' };
    render(<CalendarTab openAdd={{ date: '2026-11-24' }} />);
    expect(screen.getByTestId('event-form-read-only').textContent).toBe(core.calendarChange.onlySome.both);
  });

  it('adds no line when every calendar shown can take events', () => {
    render(<CalendarTab openAdd={{ date: '2026-11-24' }} />);
    expect(screen.getByTestId('event-form')).toBeTruthy();
    expect(screen.queryByTestId('event-form-read-only')).toBeNull();
  });
});

describe("CalendarTab: a wall's code that names the module it came from", () => {
  const KIDS = 'kids@group.calendar.google.com';
  const BOTH: CalendarEntryInfo = { ...ENTRY, calendars: [...ENTRY.calendars, { id: KIDS, name: 'Kids activities', color: '#16a34a', source: 'google' }] };
  const KIDS_ONLY: CalendarEntryInfo = { ...BOTH, calendars: [BOTH.calendars[1]], defaultCalendarId: KIDS };
  const asked = () => sent('GET').map((call) => call[0]);
  const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => {}); };
  beforeEach(() => {
    entry = BOTH;
    events = [];
  });

  it('asks which calendars that module shows, and the form offers only those', async () => {
    write.mockResolvedValue({ ok: true, json: KIDS_ONLY });
    render(<CalendarTab openAdd={{ date: '2026-11-24', wall: 'Kids', from: 'mod kids' }} />);
    await settle();
    expect(asked()).toEqual(['/api/calendar/entry?module=mod%20kids']);
    expect(screen.getByTestId('event-form-one-calendar').textContent).toBe('Kids activities');
    expect(document.querySelector(`[data-calendar="${CAL}"]`)).toBeNull();
  });

  it('puts the event on that calendar and does not remember it as the last one used', async () => {
    write.mockImplementation(async (_url: string, method: string) => (method === 'GET' ? { ok: true, json: KIDS_ONLY } : { ok: true, json: { id: 'new' } }));
    const remembered = vi.spyOn(Storage.prototype, 'setItem');
    render(<CalendarTab openAdd={{ date: '2026-11-24', from: 'mod-kids' }} />);
    await settle();
    fireEvent.change(screen.getByTestId('event-form-title'), { target: { value: 'Piano' } });
    await act(async () => { fireEvent.click(screen.getByTestId('event-form-save')); });
    expect(sent('POST')[0][2]).toMatchObject({ calendarId: KIDS });
    expect(remembered.mock.calls.some(([key]) => key === 'hs.calendarTab.lastCalendar')).toBe(false);
    remembered.mockRestore();
  });

  it('leaves alone a form the person opened themselves before the answer came', async () => {
    let answer: (value: unknown) => void = () => {};
    write.mockImplementation((_url: string, method: string) => (method === 'GET' ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve({ ok: true, json: { id: 'new' } })));
    const shown = render(<CalendarTab openAdd={{ date: '2026-11-24', from: 'mod-kids' }} />);
    await settle();
    expect(screen.queryByTestId('event-form')).toBeNull();
    // Their own Add event, on a slow link, before the hub has said which calendars.
    shown.rerender(<CalendarTab openAdd={{ date: '2026-11-25' }} />);
    await settle();
    fireEvent.change(screen.getByTestId('event-form-title'), { target: { value: 'Piano' } });
    await act(async () => { answer({ ok: true, json: KIDS_ONLY }); });
    await settle();
    expect(screen.queryByTestId('event-form-one-calendar')).toBeNull();
    expect(document.querySelectorAll('[data-calendar]').length).toBe(2);
    expect((screen.getByTestId('event-form-title') as HTMLInputElement).value).toBe('Piano');
    await act(async () => { fireEvent.click(screen.getByTestId('event-form-save')); });
    expect(sent('POST')[0][2]).toMatchObject({ calendarId: CAL });
  });

  it('sends the calendar the form names when the calendars change under an open form', async () => {
    write.mockResolvedValue({ ok: true, json: { id: 'new' } });
    const shown = render(<CalendarTab openAdd={{ date: '2026-11-24' }} />);
    await settle();
    expect(document.querySelector(`[data-calendar="${CAL}"]`)?.getAttribute('aria-checked')).toBe('true');
    // A grown-up unticks Family for adding; the next read leaves one calendar.
    entry = KIDS_ONLY;
    shown.rerender(<CalendarTab />);
    await settle();
    expect(screen.getByTestId('event-form-one-calendar').textContent).toBe('Kids activities');
    fireEvent.change(screen.getByTestId('event-form-title'), { target: { value: 'Piano' } });
    await act(async () => { fireEvent.click(screen.getByTestId('event-form-save')); });
    expect(sent('POST')[0][2]).toMatchObject({ calendarId: KIDS });
  });

  it('opens nothing when the hub cannot say, rather than a form with every calendar', async () => {
    write.mockResolvedValue({ ok: false, unreachable: true });
    render(<CalendarTab openAdd={{ date: '2026-11-24', from: 'mod-kids' }} />);
    await settle();
    expect(screen.queryByTestId('event-form')).toBeNull();
  });

  it('opens nothing when that module shows no calendar that takes events', async () => {
    write.mockResolvedValue({ ok: true, json: { ...BOTH, calendars: [], defaultCalendarId: null } });
    render(<CalendarTab openAdd={{ date: '2026-11-24', from: 'mod-holidays' }} />);
    await settle();
    expect(screen.queryByTestId('event-form')).toBeNull();
  });

  it("leaves the page's own Add event with every calendar", async () => {
    render(<CalendarTab openAdd={{ date: '2026-11-24' }} />);
    await settle();
    expect(asked()).toEqual([]);
    expect(document.querySelector(`[data-calendar="${CAL}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-calendar="${KIDS}"]`)).not.toBeNull();
  });
});

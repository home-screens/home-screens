import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDAVClient } from 'tsdav';
import { silenceConsole } from '@/test-utils';
import { clearICloudCaches } from '../caldav-calendar';
import { createICloudEvent, deleteICloudEvent, getICloudEventForEdit, icloudObjectUrl, updateICloudEvent } from '../icloud-calendar-write';
import { TZ, SOURCE, ACCOUNT, OBJECT_URL, UID, read, appleSeries, changedDay, timed } from './helpers/icloud-events';

vi.mock('tsdav', () => ({ createDAVClient: vi.fn() }));
vi.mock('@/lib/google-auth', () => ({ getAuthenticatedClient: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  clearICloudCaches();
});

// ── Where a write may go ──────────────────────────────────────────────

describe('icloudObjectUrl', () => {
  it('takes an object directly inside the source calendar', () => {
    expect(icloudObjectUrl(SOURCE, OBJECT_URL)).toBe(OBJECT_URL);
    expect(icloudObjectUrl({ ...SOURCE, url: SOURCE.url.slice(0, -1) }, OBJECT_URL)).toBe(OBJECT_URL);
  });

  it.each([
    ['another host', 'https://evil.example.com/123456/calendars/home/x.ics'],
    ['another iCloud host', 'https://p01-caldav.icloud.com/123456/calendars/home/x.ics'],
    ['plain http', 'http://p52-caldav.icloud.com/123456/calendars/home/x.ics'],
    ['another calendar', 'https://p52-caldav.icloud.com/123456/calendars/work/x.ics'],
    ['a calendar whose name starts the same', 'https://p52-caldav.icloud.com/123456/calendars/homework/x.ics'],
    ['a deeper path', 'https://p52-caldav.icloud.com/123456/calendars/home/sub/x.ics'],
    ['a walk out of the calendar', 'https://p52-caldav.icloud.com/123456/calendars/home/../work/x.ics'],
    ['an encoded slash', 'https://p52-caldav.icloud.com/123456/calendars/home/..%2Fwork%2Fx.ics'],
    ['a query', `${OBJECT_URL}?x=1`],
    ['a password in the address', 'https://a:b@p52-caldav.icloud.com/123456/calendars/home/x.ics'],
    ['the calendar itself', SOURCE.url],
    ['not text', 42],
    ['not an address', 'x.ics'],
  ])('refuses %s', (_, ref) => {
    expect(() => icloudObjectUrl(SOURCE, ref)).toThrow(expect.objectContaining({ code: 'calendarWrite.notEditable', status: 403 }));
  });

  it('refuses everything for a source that is not an iCloud calendar', () => {
    expect(() => icloudObjectUrl({ ...SOURCE, url: 'https://evil.example.com/123456/calendars/home/' }, 'https://evil.example.com/123456/calendars/home/x.ics')).toThrow(
      expect.objectContaining({ code: 'calendarWrite.notEditable' }),
    );
  });
});

// ── Talking to iCloud (tsdav mocked) ──────────────────────────────────

type MockClient = {
  davRequest: ReturnType<typeof vi.fn>;
  createCalendarObject: ReturnType<typeof vi.fn>;
  updateCalendarObject: ReturnType<typeof vi.fn>;
  deleteCalendarObject: ReturnType<typeof vi.fn>;
};

/** A fresh signed-in client; the one before is forgotten, since the writer keeps it for an hour. */
function install(client: Partial<MockClient> = {}): MockClient {
  clearICloudCaches();
  const full: MockClient = {
    davRequest: vi.fn(),
    createCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status: 201 })),
    updateCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    deleteCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    ...client,
  };
  vi.mocked(createDAVClient).mockResolvedValue(full as never);
  return full;
}

/** The multiget answer for the object, as tsdav's davRequest parses it. */
function stored(text: string, etag = '"C=101@U=abc"') {
  return [{ href: new URL(OBJECT_URL).pathname, ok: true, status: 200, statusText: 'OK', props: { getetag: etag, calendarData: { _cdata: text } } }];
}

const missing = [{ href: new URL(OBJECT_URL).pathname, ok: false, status: 404, statusText: 'Not Found', props: {} }];

const SERIES_DAY = `${UID}:2026-11-21T15:00:00.000Z`;

describe('createICloudEvent', () => {
  it('puts a new object in the calendar and answers the id the wall will read back', async () => {
    const client = install();
    const event = timed('2026-11-23', '16:00', '16:45', { title: 'Piano' });
    const { id } = await createICloudEvent(SOURCE, ACCOUNT, event);
    const [{ calendar, filename, iCalString }] = client.createCalendarObject.mock.calls[0];
    expect(calendar.url).toBe(SOURCE.url);
    expect(filename).toMatch(/^[0-9a-f-]{36}\.ics$/);
    expect(iCalString).toContain(`UID:${filename.replace('.ics', '')}@homescreens.dev`);
    expect(iCalString).toContain('X-HOME-SCREENS:1');
    expect(read(iCalString).map((e) => e.id)).toEqual([id]);
  });

  it('uses a calendar address with its trailing slash, so the object lands inside it', async () => {
    const client = install();
    await createICloudEvent({ ...SOURCE, url: SOURCE.url.slice(0, -1) }, ACCOUNT, timed('2026-11-23', '16:00', '16:45'));
    expect(client.createCalendarObject.mock.calls[0][0].calendar.url).toBe(SOURCE.url);
  });

  it('refuses a birthdays source or another account without asking iCloud', async () => {
    const client = install();
    const event = timed('2026-11-23', '16:00', '16:45');
    await expect(createICloudEvent({ ...SOURCE, kind: 'birthdays', url: '' }, ACCOUNT, event)).rejects.toMatchObject({ code: 'calendarWrite.notEditable' });
    await expect(createICloudEvent(SOURCE, { ...ACCOUNT, id: 'other' }, event)).rejects.toMatchObject({ code: 'calendarWrite.notEditable' });
    expect(client.createCalendarObject).not.toHaveBeenCalled();
    expect(createDAVClient).not.toHaveBeenCalled();
  });

  it('turns a read-only calendar into "not allowed"', async () => {
    install({ createCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status: 403 })) });
    await expect(createICloudEvent(SOURCE, ACCOUNT, timed('2026-11-23', '16:00', '16:45'))).rejects.toMatchObject({ code: 'calendarWrite.notAllowed', status: 403 });
  });
});

describe('getICloudEventForEdit', () => {
  it('opens one day of a series on the household clock, with the series and its version', async () => {
    const client = install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries())) });
    const editable = await getICloudEventForEdit(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, timezone: TZ });
    expect(editable).toEqual({
      calendarId: SOURCE.id,
      eventId: SERIES_DAY,
      etag: '"C=101@U=abc"',
      sourceRef: OBJECT_URL,
      seriesId: UID,
      seriesEtag: '"C=101@U=abc"',
      // The series' usual start, where "every time" moves from.
      seriesStartTime: '09:00',
      draft: { title: 'Soccer', location: 'Lakefront Park', allDay: false, date: '2026-11-21', startTime: '09:00', endTime: '10:00', repeat: { frequency: 'weekly' } },
      repeat: { kind: 'known', rule: { frequency: 'weekly' } },
    });
    const [{ url, init }] = client.davRequest.mock.calls[0];
    expect(url).toBe(SOURCE.url);
    expect(init.method).toBe('REPORT');
    expect(init.body['calendar-multiget']['d:href']).toEqual([new URL(OBJECT_URL).pathname]);
  });

  it('opens a changed day with its own name, and a one-off with no series', async () => {
    install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries([], [changedDay('20261121T090000', '20261121T113000', '20261121T123000', 'Soccer (late)')]))) });
    const day = await getICloudEventForEdit(SOURCE, ACCOUNT, { eventId: `${UID}:2026-11-21T17:30:00.000Z`, sourceRef: OBJECT_URL, timezone: TZ });
    expect(day.draft).toMatchObject({ title: 'Soccer (late)', startTime: '11:30', endTime: '12:30' });

    const oneOff = appleSeries().replace('RRULE:FREQ=WEEKLY\r\n', '');
    install({ davRequest: vi.fn().mockResolvedValue(stored(oneOff)) });
    const single = await getICloudEventForEdit(SOURCE, ACCOUNT, { eventId: `${UID}:2026-09-05T14:00:00.000Z`, sourceRef: OBJECT_URL, timezone: TZ });
    expect(single).not.toHaveProperty('seriesId');
    expect(single.repeat).toEqual({ kind: 'none' });
  });

  it('answers gone for an object that is no longer there', async () => {
    install({ davRequest: vi.fn().mockResolvedValue(missing) });
    await expect(getICloudEventForEdit(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, timezone: TZ })).rejects.toMatchObject({ code: 'calendarWrite.gone', status: 404 });
  });
});

describe('updateICloudEvent', () => {
  const input = (overrides: Record<string, unknown> = {}) => ({
    eventId: SERIES_DAY,
    sourceRef: OBJECT_URL,
    etag: '"C=101@U=abc"',
    scope: 'instance' as const,
    dayWas: '2026-11-21',
    timesChanged: true,
    titleChanged: true,
    placeChanged: true,
    event: timed('2026-11-21', '09:30', '10:30'),
    repeatChanged: false,
    timezone: TZ,
    ...overrides,
  });

  it('writes the changed text back with the version it read', async () => {
    const client = install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries())) });
    await updateICloudEvent(SOURCE, ACCOUNT, input());
    const [{ calendarObject }] = client.updateCalendarObject.mock.calls[0];
    expect(calendarObject.url).toBe(OBJECT_URL);
    expect(calendarObject.etag).toBe('"C=101@U=abc"');
    expect(calendarObject.data).toContain('RECURRENCE-ID;TZID=America/Chicago:20261121T090000');
  });

  it('refuses when the event changed since the form opened, without writing', async () => {
    const client = install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries(), '"C=102@U=abc"')) });
    await expect(updateICloudEvent(SOURCE, ACCOUNT, input())).rejects.toMatchObject({ code: 'calendarWrite.changedElsewhere', status: 409 });
    expect(client.updateCalendarObject).not.toHaveBeenCalled();
  });

  it('refuses a sourceRef outside the calendar before asking iCloud anything', async () => {
    const client = install();
    await expect(updateICloudEvent(SOURCE, ACCOUNT, input({ sourceRef: 'https://p52-caldav.icloud.com/123456/calendars/work/x.ics' }))).rejects.toMatchObject({
      code: 'calendarWrite.notEditable',
    });
    expect(client.davRequest).not.toHaveBeenCalled();
  });

  describe('maps what iCloud answers', () => {
    silenceConsole(['warn', 'error']);

    it.each([
      [412, 'calendarWrite.changedElsewhere', 409],
      [404, 'calendarWrite.gone', 404],
      [410, 'calendarWrite.gone', 404],
      [403, 'calendarWrite.notAllowed', 403],
      [401, 'calendarWrite.signInNeeded', 403],
      [500, 'calendarWrite.unreachable', 502],
      [503, 'calendarWrite.unreachable', 502],
    ])('HTTP %i to %s', async (status, code, answer) => {
      install({
        davRequest: vi.fn().mockResolvedValue(stored(appleSeries())),
        updateCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status })),
      });
      await expect(updateICloudEvent(SOURCE, ACCOUNT, input())).rejects.toMatchObject({ code, status: answer });
    });

    it('a request that never got an answer to unreachable', async () => {
      install({ davRequest: vi.fn().mockRejectedValue(new TypeError('fetch failed')) });
      await expect(updateICloudEvent(SOURCE, ACCOUNT, input())).rejects.toMatchObject({ code: 'calendarWrite.unreachable', status: 502 });
    });

    it('a failed sign-in to unreachable', async () => {
      vi.mocked(createDAVClient).mockRejectedValue(new Error('Invalid credentials'));
      await expect(updateICloudEvent(SOURCE, ACCOUNT, input())).rejects.toMatchObject({ code: 'calendarWrite.unreachable' });
    });

    it('a refused read of the object the same way', async () => {
      install({ davRequest: vi.fn().mockResolvedValue([{ href: SOURCE.url, ok: false, status: 403, statusText: 'Forbidden' }]) });
      await expect(updateICloudEvent(SOURCE, ACCOUNT, input())).rejects.toMatchObject({ code: 'calendarWrite.notAllowed' });
    });

    it('a 401 signs in afresh on the next request', async () => {
      install({
        davRequest: vi.fn().mockResolvedValue(stored(appleSeries())),
        updateCalendarObject: vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValue(new Response(null, { status: 204 })),
      });
      await expect(updateICloudEvent(SOURCE, ACCOUNT, input())).rejects.toMatchObject({ code: 'calendarWrite.signInNeeded' });
      await updateICloudEvent(SOURCE, ACCOUNT, input());
      expect(createDAVClient).toHaveBeenCalledTimes(2);
    });
  });
});

describe('deleteICloudEvent', () => {
  it('removes the whole object for "Every time", with the version it read', async () => {
    const client = install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries())) });
    await deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'series', timezone: TZ });
    expect(client.deleteCalendarObject.mock.calls[0][0].calendarObject).toEqual({ url: OBJECT_URL, etag: '"C=101@U=abc"' });
    expect(client.updateCalendarObject).not.toHaveBeenCalled();
  });

  it('skips the one day for "Just this day"', async () => {
    const client = install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries())) });
    await deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'instance', timezone: TZ });
    expect(client.updateCalendarObject.mock.calls[0][0].calendarObject.data).toContain('EXDATE;TZID=America/Chicago:20261121T090000');
    expect(client.deleteCalendarObject).not.toHaveBeenCalled();
  });

  it('removes a one-off whatever the scope', async () => {
    const oneOff = appleSeries().replace('RRULE:FREQ=WEEKLY\r\n', '');
    const client = install({ davRequest: vi.fn().mockResolvedValue(stored(oneOff)) });
    await deleteICloudEvent(SOURCE, ACCOUNT, { eventId: `${UID}:2026-09-05T14:00:00.000Z`, sourceRef: OBJECT_URL, scope: 'instance', timezone: TZ });
    expect(client.deleteCalendarObject).toHaveBeenCalledTimes(1);
  });

  it('counts an event that is already gone as done', async () => {
    install({ davRequest: vi.fn().mockResolvedValue(missing) });
    await expect(deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'series', timezone: TZ })).resolves.toBeUndefined();
    install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries())), deleteCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status: 404 })) });
    await expect(deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'series', timezone: TZ })).resolves.toBeUndefined();
    // A day already skipped elsewhere is gone too.
    install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries(['EXDATE;TZID=America/Chicago:20261121T090000']))) });
    await expect(deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'instance', timezone: TZ })).resolves.toBeUndefined();
  });

  it('refuses with a version that is out of date, and when iCloud refuses', async () => {
    install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries(), '"C=102@U=abc"')) });
    await expect(deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'series', timezone: TZ, etag: '"C=101@U=abc"' })).rejects.toMatchObject({
      code: 'calendarWrite.changedElsewhere',
    });
    install({ davRequest: vi.fn().mockResolvedValue(stored(appleSeries())), deleteCalendarObject: vi.fn().mockResolvedValue(new Response(null, { status: 412 })) });
    await expect(deleteICloudEvent(SOURCE, ACCOUNT, { eventId: SERIES_DAY, sourceRef: OBJECT_URL, scope: 'series', timezone: TZ })).rejects.toMatchObject({
      code: 'calendarWrite.changedElsewhere',
    });
  });
});

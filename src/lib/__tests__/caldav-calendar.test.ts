import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('tsdav', () => ({
  createDAVClient: vi.fn(),
}));

import { createDAVClient } from 'tsdav';
import {
  listICloudCalendars,
  checkICloudBirthdaysAvailable,
  fetchICloudEvents,
  normalizeAppleColor,
  parseVCardBirthday,
  clearICloudCaches,
  objectRepeats,
  privilegesAllowWrite,
} from '@/lib/caldav-calendar';
import type { ICloudAccount } from '@/lib/icloud-accounts';
import type { ICloudSource } from '@/types/config';
import { silenceConsole } from '@/test-utils';

const mockCreateClient = vi.mocked(createDAVClient);

const ACCOUNT: ICloudAccount = { id: 'acct-1', appleId: 'a@icloud.com', appPassword: 'aaaa-bbbb-cccc-dddd' };

const TIME_MIN = '2026-07-01T00:00:00.000Z';
const TIME_MAX = '2026-08-01T00:00:00.000Z';

function calendarSource(overrides: Partial<ICloudSource> = {}): ICloudSource {
  return {
    id: 'src-1',
    accountId: 'acct-1',
    kind: 'calendar',
    url: 'https://caldav.icloud.com/123/calendars/home/',
    name: 'Home',
    color: '#ef4444',
    enabled: true,
    ...overrides,
  };
}

function icsEvent(uid: string, dtStart: string, dtEnd: string, summary: string): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Test//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTAMP:20260701T000000Z',
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

type MockClient = {
  fetchCalendars: ReturnType<typeof vi.fn>;
  fetchCalendarObjects: ReturnType<typeof vi.fn>;
  fetchAddressBooks: ReturnType<typeof vi.fn>;
  fetchVCards: ReturnType<typeof vi.fn>;
  propfind: ReturnType<typeof vi.fn>;
};

function mockClient(overrides: Partial<MockClient> = {}): MockClient {
  return {
    fetchCalendars: vi.fn().mockResolvedValue([]),
    fetchCalendarObjects: vi.fn().mockResolvedValue([]),
    fetchAddressBooks: vi.fn().mockResolvedValue([]),
    fetchVCards: vi.fn().mockResolvedValue([]),
    propfind: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

/** A PROPFIND answer for `current-user-privilege-set`, the way tsdav parses it. */
function privileges(...names: string[]) {
  return [{
    href: '/123/calendars/home/',
    ok: true,
    status: 207,
    statusText: 'Multi-Status',
    props: { currentUserPrivilegeSet: { privilege: names.map((name) => ({ [name]: {} })) } },
  }];
}

function installClients(caldav: MockClient, carddav: MockClient = mockClient()) {
  mockCreateClient.mockImplementation(async (opts) =>
    ((opts as { defaultAccountType?: string }).defaultAccountType === 'carddav' ? carddav : caldav) as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  clearICloudCaches();
});

describe('normalizeAppleColor', () => {
  it('strips the alpha channel from Apple #RRGGBBAA colors', () => {
    expect(normalizeAppleColor('#FF2D55FF')).toBe('#FF2D55');
  });

  it('passes through #RRGGBB and #RGB', () => {
    expect(normalizeAppleColor('#3b82f6')).toBe('#3b82f6');
    expect(normalizeAppleColor('#abc')).toBe('#abc');
  });

  it('rejects anything else', () => {
    expect(normalizeAppleColor('red')).toBeNull();
    expect(normalizeAppleColor(undefined)).toBeNull();
    expect(normalizeAppleColor({})).toBeNull();
  });
});

describe('parseVCardBirthday', () => {
  const card = (lines: string[]) =>
    ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD'].join('\r\n');

  it('parses a full date, capturing the year', () => {
    expect(parseVCardBirthday(card(['FN:Alice', 'BDAY:1985-07-20'])))
      .toEqual({ name: 'Alice', month: 7, day: 20, year: 1985 });
  });

  it('parses the compact format, capturing the year', () => {
    expect(parseVCardBirthday(card(['FN:Bob', 'BDAY:19850720'])))
      .toEqual({ name: 'Bob', month: 7, day: 20, year: 1985 });
  });

  it('parses year-omitted forms with no year', () => {
    expect(parseVCardBirthday(card(['FN:Cara', 'BDAY:--07-20'])))
      .toEqual({ name: 'Cara', month: 7, day: 20 });
    expect(parseVCardBirthday(card(['FN:Dan', 'BDAY:--0720'])))
      .toEqual({ name: 'Dan', month: 7, day: 20 });
  });

  it("discards Apple's 1604 omit-year convention as a real year", () => {
    expect(parseVCardBirthday(card(['FN:Eve', 'BDAY;X-APPLE-OMIT-YEAR=1604:1604-07-20'])))
      .toEqual({ name: 'Eve', month: 7, day: 20 });
  });

  it('unfolds wrapped lines', () => {
    const folded = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Somebody With A Very\r\n  Long Name\r\nBDAY:2000-01-02\r\nEND:VCARD';
    expect(parseVCardBirthday(folded)).toEqual({ name: 'Somebody With A Very Long Name', month: 1, day: 2, year: 2000 });
  });

  it('returns null without FN or BDAY, or with an invalid date', () => {
    expect(parseVCardBirthday(card(['FN:NoBday']))).toBeNull();
    expect(parseVCardBirthday(card(['BDAY:1985-07-20']))).toBeNull();
    expect(parseVCardBirthday(card(['FN:Bad', 'BDAY:1985-13-40']))).toBeNull();
    expect(parseVCardBirthday(card(['FN:Bad', 'BDAY:someday']))).toBeNull();
  });
});

describe('listICloudCalendars', () => {
  it('returns VEVENT calendars with normalized colors', async () => {
    installClients(mockClient({
      fetchCalendars: vi.fn().mockResolvedValue([
        { url: 'https://caldav.icloud.com/c/home/', displayName: 'Home', components: ['VEVENT'], calendarColor: '#FF2D55FF' },
        { url: 'https://caldav.icloud.com/c/reminders/', displayName: 'Reminders', components: ['VTODO'] },
        { url: 'https://caldav.icloud.com/c/unnamed/', displayName: {}, components: ['VEVENT'] },
      ]),
    }));

    const calendars = await listICloudCalendars(ACCOUNT);
    expect(calendars).toEqual([
      { url: 'https://caldav.icloud.com/c/home/', name: 'Home', color: '#FF2D55' },
      { url: 'https://caldav.icloud.com/c/unnamed/', name: 'Calendar', color: null },
    ]);
  });

  it('propagates login failures', async () => {
    mockCreateClient.mockRejectedValue(new Error('Invalid credentials'));
    await expect(listICloudCalendars(ACCOUNT)).rejects.toThrow('Invalid credentials');
  });
});

describe('checkICloudBirthdaysAvailable', () => {
  it('is true when the account has address books', async () => {
    installClients(mockClient(), mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
    }));
    expect(await checkICloudBirthdaysAvailable(ACCOUNT)).toBe(true);
  });

  it('is false when the account has no address books', async () => {
    installClients(mockClient(), mockClient());
    expect(await checkICloudBirthdaysAvailable(ACCOUNT)).toBe(false);
  });

  it('is false when contacts access fails', async () => {
    mockCreateClient.mockRejectedValue(new Error('403'));
    expect(await checkICloudBirthdaysAvailable(ACCOUNT)).toBe(false);
  });
});

describe('withTimeout', () => {
  it('rejects a hung CalDAV call at the deadline and aborts its socket', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      installClients(mockClient({
        fetchCalendars: vi.fn().mockImplementation(({ fetchOptions }: { fetchOptions?: RequestInit }) => {
          signal = fetchOptions?.signal ?? undefined;
          return new Promise(() => {}); // never settles: a wedged socket
        }),
      }));

      const promise = listICloudCalendars(ACCOUNT);
      const assertion = expect(promise).rejects.toThrow('iCloud calendar list timed out');
      await vi.advanceTimersByTimeAsync(20_000);
      await assertion;
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('fetchICloudEvents', () => {
  it('fetches and parses events within the window', async () => {
    const caldav = mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue([
        { url: 'e1.ics', etag: '"1"', data: icsEvent('evt-1', '20260715T170000Z', '20260715T180000Z', 'Dentist') },
      ]),
    });
    installClients(caldav);

    const { events } = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(caldav.fetchCalendarObjects).toHaveBeenCalledWith(expect.objectContaining({
      calendar: expect.objectContaining({ url: 'https://caldav.icloud.com/123/calendars/home/' }),
      timeRange: { start: TIME_MIN, end: TIME_MAX },
    }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      title: 'Dentist',
      allDay: false,
      calendarColor: '#ef4444',
      sourceId: 'src-1',
      sourceName: 'Home',
    });
    expect(events[0].start).toBe('2026-07-15T17:00:00.000Z');
  });

  it('drops events outside the window', async () => {
    installClients(mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue([
        { url: 'e2.ics', etag: '"1"', data: icsEvent('evt-2', '20261225T170000Z', '20261225T180000Z', 'Too far out') },
      ]),
    }));

    const { events } = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    expect(events).toEqual([]);
  });

  it('one failing calendar does not blank the others', async () => {
    const good = calendarSource();
    const bad = calendarSource({ id: 'src-2', url: 'https://caldav.icloud.com/123/calendars/broken/', name: 'Broken' });
    installClients(mockClient({
      fetchCalendarObjects: vi.fn().mockImplementation(async ({ calendar }: { calendar: { url: string } }) => {
        if (calendar.url === bad.url) throw new Error('500');
        return [{ url: 'e1.ics', etag: '"1"', data: icsEvent('evt-1', '20260715T170000Z', '20260715T180000Z', 'Dentist') }];
      }),
    }));

    const { events } = await fetchICloudEvents([good, bad], [ACCOUNT], TIME_MIN, TIME_MAX);
    expect(events.map((e) => e.title)).toEqual(['Dentist']);
  });

  it('skips calendar sources whose URL is not an iCloud https address', async () => {
    const caldav = mockClient();
    installClients(caldav);

    const { events } = await fetchICloudEvents(
      [
        calendarSource({ id: 'src-evil', url: 'https://evil.example.com/steal-credentials/' }),
        calendarSource({ id: 'src-http', url: 'http://caldav.icloud.com/123/calendars/home/' }),
        calendarSource({ id: 'src-junk', url: 'not a url' }),
      ],
      [ACCOUNT],
      TIME_MIN,
      TIME_MAX,
    );

    expect(events).toEqual([]);
    expect(caldav.fetchCalendarObjects).not.toHaveBeenCalled();
  });

  it('skips sources whose account is gone', async () => {
    installClients(mockClient());
    const { events } = await fetchICloudEvents(
      [calendarSource({ accountId: 'gone' })],
      [ACCOUNT],
      TIME_MIN,
      TIME_MAX,
    );
    expect(events).toEqual([]);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('builds all-day birthday events from contacts', async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays', color: '#a855f7' });
    installClients(mockClient(), mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-20\r\nEND:VCARD' },
        { url: 'nobday.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:No Birthday\r\nEND:VCARD' },
        { url: 'december.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:December Kid\r\nBDAY:--1225\r\nEND:VCARD' },
      ]),
    }));

    const { events } = await fetchICloudEvents([source], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      title: 'Alice',
      allDay: true,
      start: '2026-07-20',
      end: '2026-07-21',
      calendarColor: '#a855f7',
      sourceId: 'src-b',
      sourceName: 'Birthdays',
      kind: 'birthday',
      birthYear: 1985,
    });
  });

  it('reuses the parsed birthday list for the rest of the day instead of refetching contacts', async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' });
    const carddav = mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-20\r\nEND:VCARD' },
      ]),
    });
    installClients(mockClient(), carddav);

    const { events: first } = await fetchICloudEvents([source], [ACCOUNT], TIME_MIN, TIME_MAX);
    const { events: second } = await fetchICloudEvents([source], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    // The whole CardDAV pipeline (login + books + vCards) ran exactly once.
    expect(carddav.fetchVCards).toHaveBeenCalledTimes(1);
    expect(carddav.fetchAddressBooks).toHaveBeenCalledTimes(1);
  });

  it('does not cache the birthday list when the contacts fetch fails', async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' });
    const carddav = mockClient({
      fetchAddressBooks: vi.fn()
        .mockRejectedValueOnce(new Error('503'))
        .mockResolvedValueOnce([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-20\r\nEND:VCARD' },
      ]),
    });
    installClients(mockClient(), carddav);

    const { events: first } = await fetchICloudEvents([source], [ACCOUNT], TIME_MIN, TIME_MAX);
    expect(first).toEqual([]); // failed fetch degrades to no events

    const { events: second } = await fetchICloudEvents([source], [ACCOUNT], TIME_MIN, TIME_MAX);
    expect(second).toHaveLength(1); // retried, not served from a cached failure
  });

  it('emits one occurrence per year across a multi-year window', async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' });
    installClients(mockClient(), mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-20\r\nEND:VCARD' },
      ]),
    }));

    const { events } = await fetchICloudEvents(
      [source], [ACCOUNT],
      new Date(2026, 5, 1).toISOString(),
      new Date(2028, 5, 1).toISOString(),
    );

    expect(events.map((e) => e.start)).toEqual(['2026-07-20', '2027-07-20']);
  });

  it('rolls a Feb 29 birthday forward to Mar 1 in non-leap years', async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' });
    installClients(mockClient(), mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'leap.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Leap Kid\r\nBDAY:--0229\r\nEND:VCARD' },
      ]),
    }));

    const { events } = await fetchICloudEvents(
      [source], [ACCOUNT],
      new Date(2027, 1, 1).toISOString(),
      new Date(2027, 3, 1).toISOString(),
    );

    expect(events.map((e) => e.start)).toEqual(['2027-03-01']);
  });

  it('applies half-open window boundaries to birthday days', async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' });
    const carddav = () => mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-20\r\nEND:VCARD' },
      ]),
    });

    // Window starting mid-way through the birthday's local day still shows it
    installClients(mockClient(), carddav());
    const { events: overlapping } = await fetchICloudEvents(
      [source], [ACCOUNT],
      new Date(2026, 6, 20, 12, 0).toISOString(),
      new Date(2026, 6, 25).toISOString(),
    );
    expect(overlapping.map((e) => e.start)).toEqual(['2026-07-20']);

    // Window ending exactly at the birthday's local midnight excludes it
    clearICloudCaches();
    installClients(mockClient(), carddav());
    const { events: excluded } = await fetchICloudEvents(
      [source], [ACCOUNT],
      new Date(2026, 6, 15).toISOString(),
      new Date(2026, 6, 20).toISOString(),
    );
    expect(excluded).toEqual([]);
  });

  it("keeps today's birthday in the evening on the household's day", async () => {
    const source = calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' });
    const carddav = () => mockClient({
      fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
      fetchVCards: vi.fn().mockResolvedValue([
        { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-20\r\nEND:VCARD' },
      ]),
    });

    // 8 pm on Jul 20 in Chicago is 01:00Z on the 21st. The birthday used to
    // end at the hub's midnight, 7 pm in Chicago on a hub left at UTC.
    installClients(mockClient(), carddav());
    const { events: west } = await fetchICloudEvents(
      [source], [ACCOUNT], '2026-07-21T01:00:00.000Z', '2026-07-28T01:00:00.000Z', 'America/Chicago',
    );
    expect(west.map((e) => e.start)).toEqual(['2026-07-20']);

    // 1 am on Jul 21 in Auckland is 13:00Z on the 20th: the birthday is over.
    clearICloudCaches();
    installClients(mockClient(), carddav());
    const { events: east } = await fetchICloudEvents(
      [source], [ACCOUNT], '2026-07-20T13:00:00.000Z', '2026-07-27T13:00:00.000Z', 'Pacific/Auckland',
    );
    expect(east).toEqual([]);
  });

  it('mixes calendar and birthday sources for one account', async () => {
    installClients(
      mockClient({
        fetchCalendarObjects: vi.fn().mockResolvedValue([
          { url: 'e1.ics', etag: '"1"', data: icsEvent('evt-1', '20260715T170000Z', '20260715T180000Z', 'Dentist') },
        ]),
      }),
      mockClient({
        fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
        fetchVCards: vi.fn().mockResolvedValue([
          { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-10\r\nEND:VCARD' },
        ]),
      }),
    );

    const { events } = await fetchICloudEvents(
      [calendarSource(), calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' })],
      [ACCOUNT],
      TIME_MIN,
      TIME_MAX,
    );

    // Sorted by start: birthday (Jul 10) before dentist (Jul 15)
    expect(events.map((e) => e.title)).toEqual(['Alice', 'Dentist']);
  });
});

// Signing in and finding the calendar home is kept for an hour per account,
// so each fetch goes straight to the event queries.
describe('signed-in iCloud client', () => {
  const caldavLogins = () =>
    mockCreateClient.mock.calls.filter(([opts]) => (opts as { defaultAccountType?: string }).defaultAccountType === 'caldav');

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is reused by the next fetch', async () => {
    const caldav = mockClient();
    installClients(caldav);

    await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(caldavLogins()).toHaveLength(1);
    expect(caldav.fetchCalendarObjects).toHaveBeenCalledTimes(2);
  });

  it('signs in again with a new app password', async () => {
    installClients(mockClient());

    await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    await fetchICloudEvents([calendarSource()], [{ ...ACCOUNT, appPassword: 'eeee-ffff-gggg-hhhh' }], TIME_MIN, TIME_MAX);

    expect(caldavLogins()).toHaveLength(2);
    expect(caldavLogins()[1][0]).toMatchObject({ credentials: { password: 'eeee-ffff-gggg-hhhh' } });
  });

  it('signs in again after an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-10T12:00:00Z'));
    installClients(mockClient());

    await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    vi.setSystemTime(new Date('2026-07-10T13:00:01Z'));
    await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(caldavLogins()).toHaveLength(2);
  });

  it('is dropped when a calendar query fails, so the next fetch signs in again', async () => {
    installClients(mockClient({ fetchCalendarObjects: vi.fn().mockRejectedValueOnce(new Error('401')).mockResolvedValue([]) }));

    const failed = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    const recovered = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(failed.results[0]).toMatchObject({ ok: false, messageKey: 'icloudCalendarFailed' });
    expect(recovered.results[0].ok).toBe(true);
    expect(caldavLogins()).toHaveLength(2);
  });

  it('is not kept when signing in fails', async () => {
    const caldav = mockClient();
    mockCreateClient.mockRejectedValueOnce(new Error('401'));

    const failed = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    installClients(caldav);
    const recovered = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(failed.results[0]).toMatchObject({ ok: false, messageKey: 'icloudUnreachable' });
    expect(recovered.results[0].ok).toBe(true);
    expect(caldavLogins()).toHaveLength(2);
  });
});

describe('privilegesAllowWrite', () => {
  it.each([
    ['write', [{ read: {} }, { write: {} }], true],
    ['write-content alone', [{ read: {} }, { writeContent: {} }], true],
    ['all', { all: {} }, true],
    ['read only, as a shared calendar answers', [{ read: {} }, { readFreeBusy: {} }, { readCurrentUserPrivilegeSet: {} }], false],
    ['writing properties only', [{ read: {} }, { writeProperties: {} }], false],
    ['nothing', [], false],
  ])('%s', (_, privilege, expected) => {
    expect(privilegesAllowWrite({ privilege })).toBe(expected);
  });

  it('is false for an answer with no privilege set', () => {
    expect(privilegesAllowWrite(undefined)).toBe(false);
    expect(privilegesAllowWrite('')).toBe(false);
  });
});

describe('objectRepeats', () => {
  const doc = (event: string[], extra: string[] = []) =>
    ['BEGIN:VCALENDAR', ...extra, 'BEGIN:VEVENT', 'UID:a', ...event, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

  it('is true for a rule or a changed day of a series', () => {
    expect(objectRepeats(doc(['DTSTART:20260704T170000Z', 'RRULE:FREQ=WEEKLY']))).toBe(true);
    expect(objectRepeats(doc(['RECURRENCE-ID;TZID=America/Chicago:20260704T120000', 'DTSTART:20260704T190000Z']))).toBe(true);
  });

  it("is false for a one-off, even beside a time zone's own yearly rules", () => {
    const vtimezone = ['BEGIN:VTIMEZONE', 'TZID:America/Chicago', 'BEGIN:DAYLIGHT', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT', 'END:VTIMEZONE'];
    expect(objectRepeats(doc(['DTSTART:20260704T170000Z', 'DESCRIPTION:RRULE:not really'], vtimezone))).toBe(false);
  });
});

describe('writable iCloud calendars', () => {
  const OBJECT_URL = 'https://caldav.icloud.com/123/calendars/home/e1.ics';
  const dentist = () => ({ url: OBJECT_URL, etag: '"C=7@U=1"', data: icsEvent('evt-1', '20260715T170000Z', '20260715T180000Z', 'Dentist') });

  silenceConsole(['warn']);

  it('stamps writable, the object version and its address on events from a calendar the account can write', async () => {
    const caldav = mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue([dentist()]),
      propfind: vi.fn().mockResolvedValue(privileges('read', 'write')),
    });
    installClients(caldav);

    const { events } = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(caldav.propfind).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://caldav.icloud.com/123/calendars/home/',
      depth: '0',
      props: { 'd:current-user-privilege-set': {} },
    }));
    expect(events[0]).toMatchObject({ title: 'Dentist', writable: true, etag: '"C=7@U=1"', sourceRef: OBJECT_URL });
    expect(events[0]).not.toHaveProperty('repeats');
  });

  it('leaves a read-only shared calendar view-only', async () => {
    installClients(mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue([dentist()]),
      propfind: vi.fn().mockResolvedValue(privileges('read', 'readFreeBusy', 'readCurrentUserPrivilegeSet')),
    }));

    const { events } = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(events[0].title).toBe('Dentist');
    for (const key of ['writable', 'etag', 'sourceRef']) expect(events[0]).not.toHaveProperty(key);
  });

  it('marks every day of a repeating event as repeating, writable or not', async () => {
    const weekly = icsEvent('evt-w', '20260706T170000Z', '20260706T180000Z', 'Swim').replace('SUMMARY:Swim', 'SUMMARY:Swim\r\nRRULE:FREQ=WEEKLY');
    for (const privilege of ['write', 'read']) {
      clearICloudCaches();
      installClients(mockClient({
        fetchCalendarObjects: vi.fn().mockResolvedValue([{ url: OBJECT_URL, etag: '"1"', data: weekly }]),
        propfind: vi.fn().mockResolvedValue(privileges(privilege)),
      }));
      const { events } = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
      expect(events.length).toBeGreaterThan(3);
      expect(events.every((e) => e.repeats === true)).toBe(true);
      expect(events.every((e) => e.writable === (privilege === 'write' ? true : undefined))).toBe(true);
    }
  });

  it('needs both the address and the version of an object to write it', async () => {
    installClients(mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue([{ ...dentist(), etag: undefined }]),
      propfind: vi.fn().mockResolvedValue(privileges('write')),
    }));

    const { events } = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    expect(events[0]).not.toHaveProperty('writable');
  });

  it('reads as view-only when the access lookup fails, still shows the events, and asks again next time', async () => {
    const caldav = mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue([dentist()]),
      propfind: vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(privileges('write')),
    });
    installClients(caldav);

    const first = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
    const second = await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);

    expect(first.results[0].ok).toBe(true);
    expect(first.events[0]).not.toHaveProperty('writable');
    expect(second.events[0]).toMatchObject({ writable: true });
    expect(caldav.propfind).toHaveBeenCalledTimes(2);
  });

  it('asks each calendar once an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-07-10T12:00:00Z'));
      const caldav = mockClient({ propfind: vi.fn().mockResolvedValue(privileges('write')) });
      installClients(caldav);

      await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
      await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
      expect(caldav.propfind).toHaveBeenCalledTimes(1);

      vi.setSystemTime(new Date('2026-07-10T13:00:01Z'));
      await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX);
      expect(caldav.propfind).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never makes birthdays writable', async () => {
    installClients(
      mockClient({ propfind: vi.fn().mockResolvedValue(privileges('all')) }),
      mockClient({
        fetchAddressBooks: vi.fn().mockResolvedValue([{ url: 'book-1' }]),
        fetchVCards: vi.fn().mockResolvedValue([
          { url: 'alice.vcf', etag: '"1"', data: 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nBDAY:1985-07-10\r\nEND:VCARD' },
        ]),
      }),
    );

    const { events } = await fetchICloudEvents(
      [calendarSource(), calendarSource({ id: 'src-b', kind: 'birthdays', url: '', name: 'Birthdays' })],
      [ACCOUNT],
      TIME_MIN,
      TIME_MAX,
    );

    const birthday = events.find((e) => e.kind === 'birthday');
    expect(birthday?.title).toBe('Alice');
    for (const key of ['writable', 'etag', 'sourceRef']) expect(birthday).not.toHaveProperty(key);
  });
});

describe('iCloud events the account said no to', () => {
  function invited(uid: string, day: string, summary: string, attendee: string): string {
    return icsEvent(uid, `202607${day}T170000Z`, `202607${day}T180000Z`, summary).replace('END:VEVENT', `${attendee}\r\nEND:VEVENT`);
  }

  const OBJECTS = [
    { url: 'a.ics', etag: '"1"', data: invited('a', '10', 'Declined at the Apple ID', 'ATTENDEE;PARTSTAT=DECLINED:mailto:a@icloud.com') },
    { url: 'b.ics', etag: '"1"', data: invited('b', '11', 'Declined at another address', 'ATTENDEE;PARTSTAT=DECLINED;EMAIL=sam@example.com:urn:uuid:1F0C2B5A-0000-4000-8000-000000000001') },
    { url: 'c.ics', etag: '"1"', data: invited('c', '12', 'Someone else declined', 'ATTENDEE;PARTSTAT=DECLINED:mailto:alex@example.com') },
  ];

  /** A client that answers the account lookups the way tsdav parses iCloud's. */
  function clientWithAddresses(addressSet: unknown) {
    return mockClient({
      fetchCalendarObjects: vi.fn().mockResolvedValue(OBJECTS),
      propfind: vi.fn().mockImplementation(async ({ props }: { props: Record<string, unknown> }) => {
        if ('d:current-user-principal' in props) return [{ ok: true, props: { currentUserPrincipal: { href: '/123/principal/' } } }];
        if ('c:calendar-user-address-set' in props) {
          if (addressSet instanceof Error) throw addressSet;
          return [{ ok: true, props: { calendarUserAddressSet: addressSet } }];
        }
        return privileges('read');
      }),
    });
  }

  const titlesWith = async (hideDeclined: boolean) =>
    (await fetchICloudEvents([calendarSource()], [ACCOUNT], TIME_MIN, TIME_MAX, 'UTC', hideDeclined)).events.map((e) => e.title);

  it('shows everything and asks nothing about the account while the switch is off', async () => {
    const caldav = clientWithAddresses({ href: [] });
    installClients(caldav);

    expect(await titlesWith(false)).toHaveLength(3);
    expect(caldav.propfind).not.toHaveBeenCalledWith(expect.objectContaining({ props: { 'c:calendar-user-address-set': {} } }));
  });

  it('hides what any of the account\'s addresses declined', async () => {
    const caldav = clientWithAddresses({ href: ['mailto:Sam@example.com', '/123/principal/', { _text: 'mailto:a@icloud.com' }] });
    installClients(caldav);

    expect(await titlesWith(true)).toEqual(['Someone else declined']);
    expect(caldav.propfind).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://caldav.icloud.com/123/principal/',
      props: { 'c:calendar-user-address-set': {} },
    }));

    // Kept: a second fetch does not ask who the account is again.
    const asked = caldav.propfind.mock.calls.length;
    await titlesWith(true);
    expect(caldav.propfind.mock.calls.filter(([arg]) => 'c:calendar-user-address-set' in arg.props)).toHaveLength(1);
    expect(caldav.propfind.mock.calls.length).toBe(asked);
  });

  it('still matches the Apple ID when the other addresses cannot be read, and asks again next time', async () => {
    const caldav = clientWithAddresses(new Error('timeout'));
    installClients(caldav);

    expect(await titlesWith(true)).toEqual(['Declined at another address', 'Someone else declined']);
    await titlesWith(true);
    expect(caldav.propfind.mock.calls.filter(([arg]) => 'c:calendar-user-address-set' in arg.props)).toHaveLength(2);
  });
});

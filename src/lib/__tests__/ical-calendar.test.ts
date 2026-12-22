import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ical from 'node-ical';
import type { ICalSource } from '@/types/config';
import { silenceConsole } from '@/test-utils';

// Mock fetchWithTimeout
vi.mock('@/lib/api-utils', () => ({
  fetchWithTimeout: vi.fn(),
}));

// Stub the SSRF guards so tests don't depend on real DNS resolution.
// `isSafeExternalUrl` calls `dns.lookup` for every non-literal-IP host,
// which would either flake or fail outright in network-isolated CI
// sandboxes. The stub keeps the same shape (URL parse + protocol check
// + literal loopback / private / metadata block) so the fetcher's behavior
// matches what callers see in production for the cases tested here.
vi.mock('@/lib/url-safety', async () => ({
  // The host-list matching is pure, so the real one runs.
  ...(await vi.importActual<typeof import('@/lib/url-safety')>('@/lib/url-safety')),
  isSafeExternalUrl: vi.fn(async (url: string) => {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const blocked = new Set(['localhost', '127.0.0.1', '169.254.169.254', '::1']);
      if (blocked.has(u.hostname)) return false;
      return !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname);
    } catch {
      return false;
    }
  }),
  isSafeLocalOrExternalUrl: vi.fn(async (url: string) => {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      return u.hostname !== '169.254.169.254';
    } catch {
      return false;
    }
  }),
}));

import { fetchWithTimeout } from '@/lib/api-utils';
import { checkICalUrl, clearICalFeedCache, fetchICalEvents, parseICSEvents } from '@/lib/ical-calendar';

const mockFetch = vi.mocked(fetchWithTimeout);

function makeSource(overrides?: Partial<ICalSource>): ICalSource {
  return {
    id: 'src-1',
    type: 'ical',
    name: 'Test Calendar',
    url: 'https://example.com/calendar.ics',
    color: '#f97316',
    enabled: true,
    ...overrides,
  };
}

const SIMPLE_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//Test//EN
BEGIN:VEVENT
UID:evt-1
DTSTART:20250315T100000Z
DTEND:20250315T110000Z
SUMMARY:Morning Meeting
LOCATION:Room 101
DESCRIPTION:Weekly sync
END:VEVENT
BEGIN:VEVENT
UID:evt-2
DTSTART:20250316T140000Z
DTEND:20250316T150000Z
SUMMARY:Afternoon Review
END:VEVENT
END:VCALENDAR`;

/**
 * A league feed of the kind that produced the "end time shows as the start
 * time" report: the match really is 16:00-18:00 local, and the feed says so in
 * floating time, with no `Z` and no `TZID`.
 */
const FLOATING_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//League//Fixtures//EN
BEGIN:VEVENT
UID:match-1
DTSTAMP:20260901T120000Z
DTSTART:20260912T160000
DTEND:20260912T180000
SUMMARY:Turnerkreis Nippes wA - HSG Siebengebirge-Thomasberg
END:VEVENT
END:VCALENDAR`;

const ALL_DAY_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-allday
DTSTART;VALUE=DATE:20250315
DTEND;VALUE=DATE:20250316
SUMMARY:Conference Day
END:VEVENT
END:VCALENDAR`;

const NO_DTEND_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-nodtend
DTSTART;VALUE=DATE:20250315
SUMMARY:All Day (No DTEND)
END:VEVENT
END:VCALENDAR`;

const RECURRING_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-recurring
DTSTART:20250310T090000Z
DTEND:20250310T100000Z
SUMMARY:Daily Standup
RRULE:FREQ=DAILY;COUNT=10
END:VEVENT
END:VCALENDAR`;

const RECURRING_WITH_EXDATE_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-exdate
DTSTART:20250310T090000Z
DTEND:20250310T100000Z
SUMMARY:Recurring with EXDATE
RRULE:FREQ=DAILY;COUNT=5
EXDATE:20250312T090000Z
END:VEVENT
END:VCALENDAR`;

const PARAMETERIZED_SUMMARY_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-param
DTSTART:20250315T100000Z
DTEND:20250315T110000Z
SUMMARY;LANGUAGE=de:Besprechung
END:VEVENT
END:VCALENDAR`;

const EMPTY_ICS = `BEGIN:VCALENDAR
VERSION:2.0
END:VCALENDAR`;

silenceConsole(['error', 'warn']);

beforeEach(() => {
  vi.restoreAllMocks();
  clearICalFeedCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mockFetchResponse(body: string, ok = true, status = 200) {
  mockFetch.mockResolvedValueOnce(new Response(body, { status, headers: { 'Content-Type': 'text/calendar' } }));
  if (!ok) {
    mockFetch.mockResolvedValueOnce(new Response(body, { status, headers: {} }));
  }
}

describe('fetchICalEvents', () => {
  it('parses a simple ICS with 2 events', async () => {
    mockFetchResponse(SIMPLE_ICS);

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toHaveLength(2);
    expect(events[0].title).toBe('Morning Meeting');
    expect(events[0].location).toBe('Room 101');
    expect(events[0].description).toBe('Weekly sync');
    expect(events[0].allDay).toBe(false);
    expect(events[0].calendarColor).toBe('#f97316');
    expect(events[0].id).toContain('src-1:evt-1:');
    expect(events[1].title).toBe('Afternoon Review');
  });

  it('detects all-day events with date-only format (no T)', async () => {
    mockFetchResponse(ALL_DAY_ICS);

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toHaveLength(1);
    expect(events[0].allDay).toBe(true);
    expect(events[0].start).toBe('2025-03-15');
    expect(events[0].start).not.toContain('T');
  });

  it('handles missing DTEND: all-day defaults to +1 day', async () => {
    mockFetchResponse(NO_DTEND_ICS);

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toHaveLength(1);
    expect(events[0].allDay).toBe(true);
    expect(events[0].start).toBe('2025-03-15');
    expect(events[0].end).toBe('2025-03-16');
  });

  it('expands recurring events within the time window', async () => {
    mockFetchResponse(RECURRING_ICS);

    // Only look at a 5-day window starting March 10
    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-10T00:00:00Z',
      '2025-03-15T00:00:00Z',
    );

    // Should get 5 instances (Mar 10-14)
    expect(events.length).toBe(5);
    expect(events.every(e => e.title === 'Daily Standup')).toBe(true);
  });

  it('excludes EXDATE instances from recurring events', async () => {
    mockFetchResponse(RECURRING_WITH_EXDATE_ICS);

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-10T00:00:00Z',
      '2025-03-15T00:00:00Z',
    );

    // 5 occurrences minus 1 EXDATE = 4
    expect(events.length).toBe(4);
    // None should be on March 12
    const mar12Events = events.filter(e => e.start.includes('2025-03-12'));
    expect(mar12Events).toHaveLength(0);
  });

  it('applies color from source config', async () => {
    mockFetchResponse(SIMPLE_ICS);

    const { events } = await fetchICalEvents(
      [makeSource({ color: '#a855f7' })],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events.every(e => e.calendarColor === '#a855f7')).toBe(true);
  });

  it('prefixes event IDs with source ID', async () => {
    mockFetchResponse(SIMPLE_ICS);

    const { events } = await fetchICalEvents(
      [makeSource({ id: 'my-source' })],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events.every(e => e.id.startsWith('my-source:'))).toBe(true);
  });

  it('filters events by time window overlap', async () => {
    mockFetchResponse(SIMPLE_ICS);

    // Window that only includes March 15 (evt-1) but not March 16 (evt-2)
    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-15T00:00:00Z',
      '2025-03-16T00:00:00Z',
    );

    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Morning Meeting');
  });

  it('handles empty ICS data gracefully', async () => {
    mockFetchResponse(EMPTY_ICS);

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toEqual([]);
  });

  it('handles invalid ICS data gracefully', async () => {
    mockFetchResponse('not valid ics data');

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toEqual([]);
  });

  it('normalizes webcal:// URLs to https://', async () => {
    mockFetch.mockClear();
    mockFetchResponse(SIMPLE_ICS);

    const { events } = await fetchICalEvents(
      [makeSource({ url: 'webcal://example.com/calendar.ics' })],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toHaveLength(2);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://example.com/calendar.ics',
      expect.objectContaining({ timeout: 15_000 }),
    );
  });

  it('rejects non-HTTP URL schemes', async () => {
    mockFetch.mockClear();
    const { events } = await fetchICalEvents(
      [makeSource({ url: 'file:///etc/passwd' })],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects invalid URLs', async () => {
    mockFetch.mockClear();
    const { events } = await fetchICalEvents(
      [makeSource({ url: 'not-a-url' })],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  describe('links that point into the home network', () => {
    it('refuses a private address and never fetches it', async () => {
      mockFetch.mockClear();
      const { events, results } = await fetchICalEvents(
        [makeSource({ url: 'http://192.168.1.10/calendar.ics' })],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(events).toEqual([]);
      expect(results[0].ok).toBe(false);
      expect(results[0].messageKey).toBe('linkBlocked');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('refuses a public link that redirects to a private address', async () => {
      mockFetch.mockClear();
      mockFetch.mockResolvedValueOnce(
        new Response('', { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }),
      );

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(events).toEqual([]);
      expect(results[0].messageKey).toBe('linkBlocked');
      // The first hop was fetched; the redirect target never was.
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('follows a redirect that stays on a public address', async () => {
      mockFetch.mockClear();
      mockFetch.mockResolvedValueOnce(
        new Response('', { status: 302, headers: { location: 'https://cdn.example.com/calendar.ics' } }),
      );
      mockFetchResponse(SIMPLE_ICS);

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(results[0].ok).toBe(true);
      expect(events).toHaveLength(2);
      expect(mockFetch).toHaveBeenLastCalledWith(
        'https://cdn.example.com/calendar.ics',
        expect.objectContaining({ redirect: 'manual' }),
      );
    });

    it('allows a private address when the feed opted in', async () => {
      mockFetch.mockClear();
      mockFetchResponse(SIMPLE_ICS);

      const { events, results } = await fetchICalEvents(
        [makeSource({ url: 'http://192.168.1.10/calendar.ics', homeNetwork: true })],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(results[0].ok).toBe(true);
      expect(events).toHaveLength(2);
    });
  });

  describe('oversized responses', () => {
    it('rejects a body past the size cap', async () => {
      mockFetch.mockClear();
      const huge = 'x'.repeat(4 * 1024 * 1024 + 1);
      mockFetch.mockResolvedValueOnce(new Response(huge, { status: 200 }));

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(events).toEqual([]);
      expect(results[0].ok).toBe(false);
      expect(results[0].messageKey).toBe('linkUnreadable');
    });

    it('rejects a response that declares a size past the cap without reading it', async () => {
      mockFetch.mockClear();
      mockFetch.mockResolvedValueOnce(
        new Response(SIMPLE_ICS, { status: 200, headers: { 'content-length': String(50 * 1024 * 1024) } }),
      );

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(events).toEqual([]);
      expect(results[0].messageKey).toBe('linkUnreadable');
    });

    it('stops reading a feed that never ends and never declares a length', async () => {
      mockFetch.mockClear();
      let pulls = 0;
      let cancelled = false;
      const endless = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls++;
          controller.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      }, { highWaterMark: 0 });
      mockFetch.mockResolvedValueOnce(new Response(endless, { status: 200 }));

      const { results } = await fetchICalEvents([makeSource()], '2025-03-01T00:00:00Z', '2025-03-31T00:00:00Z');

      expect(results[0].messageKey).toBe('linkUnreadable');
      // The cap is 4 MB: five one-megabyte chunks pass it, and no more are asked for.
      expect(pulls).toBeLessThanOrEqual(6);
      expect(cancelled).toBe(true);
    });

    it('still names the HTTP error when an error page is the thing that is too big', async () => {
      mockFetch.mockClear();
      mockFetch.mockResolvedValueOnce(
        new Response('gone', { status: 404, headers: { 'content-length': String(50 * 1024 * 1024) } }),
      );
      const { results } = await fetchICalEvents([makeSource()], '2025-03-01T00:00:00Z', '2025-03-31T00:00:00Z');
      expect(results[0]).toMatchObject({ ok: false, messageKey: 'linkHttpError', messageParams: { status: 404 } });
    });
  });

  describe('a host that cannot be reached', () => {
    it('answers "could not reach" for that feed instead of rejecting', async () => {
      mockFetch.mockClear();
      mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'));
      const outcome = await checkICalUrl('https://example.com/down.ics');
      expect(outcome).toMatchObject({ ok: false, messageKey: 'linkUnreachable' });
    });

    it('keeps the two retries per hop the calendar has always had', async () => {
      mockFetch.mockClear();
      mockFetchResponse(SIMPLE_ICS);
      await fetchICalEvents([makeSource()], '2025-03-01T00:00:00Z', '2025-03-31T00:00:00Z');
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ retries: 2, timeout: 15_000, redirect: 'manual' }),
      );
    });
  });

  it('continues when one source fails: partial failure', async () => {
    // First source fails
    mockFetch.mockRejectedValueOnce(new Error('Network error'));
    // Second source succeeds
    mockFetchResponse(SIMPLE_ICS);

    const { events } = await fetchICalEvents(
      [
        makeSource({ id: 'failing', url: 'https://fail.example.com/cal.ics' }),
        makeSource({ id: 'working', url: 'https://ok.example.com/cal.ics' }),
      ],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    // Should get events from the working source only
    expect(events.length).toBe(2);
    expect(events.every(e => e.id.startsWith('working:'))).toBe(true);
  });

  it('handles HTTP error responses gracefully', async () => {
    mockFetch.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toEqual([]);
  });

  it('does not log raw URLs in error messages', async () => {
    const warnSpy = vi.spyOn(console, 'warn');
    mockFetch.mockResolvedValueOnce(new Response('Error', { status: 500 }));

    await fetchICalEvents(
      [makeSource({ id: 'src-secret', name: 'Secret Cal', url: 'https://secret-token.example.com/cal.ics' })],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    // Should log source name and ID but not the URL
    const loggedArgs = warnSpy.mock.calls.flat().join(' ');
    expect(loggedArgs).toContain('Secret Cal');
    expect(loggedArgs).toContain('src-secret');
    expect(loggedArgs).not.toContain('secret-token');
  });

  it('sorts results by start time', async () => {
    // Second source has earlier events
    const EARLY_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-early
DTSTART:20250301T080000Z
DTEND:20250301T090000Z
SUMMARY:Early Event
END:VEVENT
END:VCALENDAR`;

    mockFetchResponse(SIMPLE_ICS);
    mockFetchResponse(EARLY_ICS);

    const { events } = await fetchICalEvents(
      [
        makeSource({ id: 'src-a' }),
        makeSource({ id: 'src-b', url: 'https://other.example.com/cal.ics' }),
      ],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    // Early Event should be first
    expect(events[0].title).toBe('Early Event');
  });

  it('handles parameterized summary values', async () => {
    mockFetchResponse(PARAMETERIZED_SUMMARY_ICS);

    const { events } = await fetchICalEvents(
      [makeSource()],
      '2025-03-01T00:00:00Z',
      '2025-03-31T00:00:00Z',
    );

    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('Besprechung');
  });
  describe('feeds that name time zones by abbreviation', () => {
    // The shape reported in issue #42: a feed that switched from IANA zone names to
    // bare MDT/CST abbreviations. node-ical throws `Forbidden ICU TimeZone` on CST,
    // which used to discard the whole calendar.
    const ABBREVIATION_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//EN
BEGIN:VTIMEZONE
TZID:MDT
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:-0600
TZOFFSETTO:-0600
TZNAME:MDT
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:evt-mdt
DTSTAMP:20250301T120000Z
DTSTART;TZID=MDT:20250315T090000
DTEND;TZID=MDT:20250315T100000
SUMMARY:Mountain Event
END:VEVENT
BEGIN:VEVENT
UID:evt-cst
DTSTAMP:20250301T120000Z
DTSTART;TZID=CST:20250316T090000
DTEND;TZID=CST:20250316T100000
SUMMARY:Central Event
END:VEVENT
END:VCALENDAR`;

    it('loads the calendar instead of failing the whole feed', async () => {
      mockFetchResponse(ABBREVIATION_ICS);

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(results[0].ok).toBe(true);
      expect(events).toHaveLength(2);
    });

    it('puts the events at the instant the abbreviation means', async () => {
      mockFetchResponse(ABBREVIATION_ICS);

      const { events } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      // MDT and CST are both UTC-6, so 09:00 local is 15:00 UTC.
      expect(events[0].title).toBe('Mountain Event');
      expect(events[0].start).toBe('2025-03-15T15:00:00.000Z');
      expect(events[0].end).toBe('2025-03-15T16:00:00.000Z');
      expect(events[1].title).toBe('Central Event');
      expect(events[1].start).toBe('2025-03-16T15:00:00.000Z');
    });

    it('expands a recurring event in a half-hour zone', async () => {
      mockFetchResponse(`BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-nst
DTSTAMP:20250301T120000Z
DTSTART;TZID=NST:20250303T080000
DTEND;TZID=NST:20250303T090000
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:Newfoundland Standup
END:VEVENT
END:VCALENDAR`);

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(results[0].ok).toBe(true);
      expect(events.map((e) => e.start)).toEqual([
        '2025-03-03T11:30:00.000Z',
        '2025-03-10T11:30:00.000Z',
        '2025-03-17T11:30:00.000Z',
      ]);
    });

    it('still loads a calendar whose zone cannot be resolved', async () => {
      mockFetchResponse(`BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:evt-bst
DTSTAMP:20250301T120000Z
DTSTART;TZID=BST:20250315T090000
DTEND;TZID=BST:20250315T100000
SUMMARY:Ambiguous Zone
END:VEVENT
END:VCALENDAR`);

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2025-03-01T00:00:00Z',
        '2025-03-31T00:00:00Z',
      );

      expect(results[0].ok).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0].title).toBe('Ambiguous Zone');
    });
  });
  describe('feeds whose VTIMEZONE declares daylight saving under an abbreviation', () => {
    // A feed that labels the zone "CST" but supplies real DST rules. Resolving that to
    // a fixed -06:00 would put every daylight-season event an hour late.
    const DST_ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:CST
BEGIN:STANDARD
DTSTART:19701101T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZOFFSETFROM:-0500
TZOFFSETTO:-0600
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700308T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZOFFSETFROM:-0600
TZOFFSETTO:-0500
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:winter
DTSTAMP:20260101T120000Z
DTSTART;TZID=CST:20260115T090000
DTEND;TZID=CST:20260115T100000
SUMMARY:Winter
END:VEVENT
BEGIN:VEVENT
UID:summer
DTSTAMP:20260101T120000Z
DTSTART;TZID=CST:20260715T090000
DTEND;TZID=CST:20260715T100000
SUMMARY:Summer
END:VEVENT
END:VCALENDAR`;

    it('places events on both sides of the transition correctly', async () => {
      mockFetchResponse(DST_ICS);

      const { events, results } = await fetchICalEvents(
        [makeSource()],
        '2026-01-01T00:00:00Z',
        '2026-12-31T00:00:00Z',
      );

      expect(results[0].ok).toBe(true);
      expect(events).toHaveLength(2);
      // 09:00 standard time is 15:00Z; 09:00 daylight time is 14:00Z.
      expect(events[0].title).toBe('Winter');
      expect(events[0].start).toBe('2026-01-15T15:00:00.000Z');
      expect(events[1].title).toBe('Summer');
      expect(events[1].start).toBe('2026-07-15T14:00:00.000Z');
    });

    it('shifts a weekly recurrence as it crosses the spring transition', async () => {
      mockFetchResponse(DST_ICS.replace(
        'UID:winter',
        'UID:weekly\r\nRRULE:FREQ=WEEKLY;COUNT=3',
      ).replace('DTSTART;TZID=CST:20260115T090000', 'DTSTART;TZID=CST:20260226T090000')
        .replace('DTEND;TZID=CST:20260115T100000', 'DTEND;TZID=CST:20260226T100000'));

      const { events } = await fetchICalEvents(
        [makeSource()],
        '2026-02-01T00:00:00Z',
        '2026-04-01T00:00:00Z',
      );

      // US daylight time starts 2026-03-08, so the third occurrence moves an hour.
      expect(events.map((e) => e.start)).toEqual([
        '2026-02-26T15:00:00.000Z',
        '2026-03-05T15:00:00.000Z',
        '2026-03-12T14:00:00.000Z',
      ]);
    });
  });
  describe('floating times (no Z, no TZID)', () => {
    const window = ['2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z'] as const;

    it('anchors them to the display timezone, not the hub clock', async () => {
      mockFetchResponse(FLOATING_ICS);

      const { events } = await fetchICalEvents([makeSource()], ...window, 'Europe/Berlin');

      // 16:00 in Berlin during CEST is 14:00Z. Before the fix this came back as
      // the hub's own 16:00 instead, rendering on the wall as 18:00 on a UTC hub,
      // the reported symptom, with the 2h duration intact.
      expect(events).toHaveLength(1);
      expect(events[0].start).toBe('2026-09-12T14:00:00.000Z');
      expect(events[0].end).toBe('2026-09-12T16:00:00.000Z');
    });

    it('shows the kickoff at its real wall time', async () => {
      mockFetchResponse(FLOATING_ICS);

      const { events } = await fetchICalEvents([makeSource()], ...window, 'Europe/Berlin');

      const shown = new Intl.DateTimeFormat('de-DE', {
        timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(new Date(events[0].start));
      expect(shown).toBe('16:00');
    });

    it('reads the same wall time whatever zone the hub keeps', async () => {
      // The whole point of the fix: the hub's own clock stops being an input.
      mockFetchResponse(FLOATING_ICS);
      const { events: a } = await fetchICalEvents([makeSource()], ...window, 'America/Chicago');
      mockFetchResponse(FLOATING_ICS);
      const { events: b } = await fetchICalEvents([makeSource()], ...window, 'Europe/Berlin');

      expect(a[0].start).toBe('2026-09-12T21:00:00.000Z'); // 16:00 CDT
      expect(b[0].start).toBe('2026-09-12T14:00:00.000Z'); // 16:00 CEST
    });

    it('falls back to the hub clock when no timezone is configured', async () => {
      mockFetchResponse(FLOATING_ICS);

      const { events } = await fetchICalEvents([makeSource()], ...window);

      // Unchanged behaviour for a household that never set one: floating 16:00
      // resolves against whatever zone this process runs in.
      expect(events[0].start).toBe(new Date(2026, 8, 12, 16, 0, 0).toISOString());
    });

    it('leaves a feed that names its zone alone', async () => {
      mockFetchResponse(FLOATING_ICS.replace(/^DT(START|END):/gm, 'DT$1;TZID=Europe/Berlin:'));

      const { events } = await fetchICalEvents([makeSource()], ...window, 'America/Chicago');

      // An explicit TZID wins over the display's zone: the match is in Germany
      // however far away the wall showing it hangs.
      expect(events[0].start).toBe('2026-09-12T14:00:00.000Z');
    });
  });

  describe('all-day events on the household day', () => {
    const TODAY_ALL_DAY_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//Test//EN
BEGIN:VEVENT
UID:picture-day
DTSTART;VALUE=DATE:20260922
DTEND;VALUE=DATE:20260923
SUMMARY:Picture day
END:VEVENT
BEGIN:VEVENT
UID:yesterday
DTSTART;VALUE=DATE:20260921
DTEND;VALUE=DATE:20260922
SUMMARY:Yesterday
END:VEVENT
END:VCALENDAR`;

    it("keeps today's one-off all-day event in the evening west of UTC", async () => {
      // 8 pm on Sep 22 in Chicago is 01:00Z on the 23rd. node-ical ends the
      // event at the hub's midnight, which on a UTC hub is 7 pm in Chicago.
      mockFetchResponse(TODAY_ALL_DAY_ICS);
      const { events } = await fetchICalEvents(
        [makeSource()], '2026-09-23T01:00:00Z', '2026-09-30T01:00:00Z', 'America/Chicago',
      );
      expect(events.map((e) => e.title)).toEqual(['Picture day']);
    });

    it("drops yesterday's all-day event after midnight east of UTC", async () => {
      // 1 am on Sep 22 in Auckland is 13:00Z on the 21st.
      mockFetchResponse(TODAY_ALL_DAY_ICS);
      const { events } = await fetchICalEvents(
        [makeSource()], '2026-09-21T13:00:00Z', '2026-09-28T13:00:00Z', 'Pacific/Auckland',
      );
      expect(events.map((e) => e.title)).toEqual(['Picture day']);
    });

    it("counts today's all-day event when a link is checked in the evening", async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-09-23T01:00:00Z'));
        mockFetchResponse(TODAY_ALL_DAY_ICS);
        const result = await checkICalUrl('https://example.com/calendar.ics', { timezone: 'America/Chicago' });
        expect(result).toEqual({ ok: true, eventCount: 1 });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // Walls and the editor ask with different windows every few minutes; a
  // feed is downloaded at most once a minute and an unchanged one is never
  // parsed twice.
  describe('yearly rules that restate their start day without a month', () => {
    // Some older phone calendar apps write a birthday as FREQ=YEARLY;BYMONTHDAY=2
    // starting on 2 October. The standard reads that as the 2nd of every month;
    // the app that wrote it shows it once a year, and so should the wall.
    const window = ['2026-11-01T00:00:00Z', '2027-11-01T00:00:00Z'] as const;

    function feed(rule: string, start: string, extra = ''): string {
      return [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//Test//EN',
        'BEGIN:VEVENT', 'UID:rule-1', 'DTSTAMP:20231001T000000Z', start, `RRULE:${rule}`, 'SUMMARY:Ted Birthday', 'END:VEVENT',
        extra,
        'END:VCALENDAR',
      ].filter(Boolean).join('\r\n');
    }

    async function startsFor(rule: string, start: string, extra = '', timezone = 'America/Chicago'): Promise<string[]> {
      mockFetchResponse(feed(rule, start, extra));
      const { events } = await fetchICalEvents([makeSource()], ...window, timezone);
      return events.map((e) => e.start);
    }

    it('shows an all-day birthday once a year, on its own date', async () => {
      const starts = await startsFor('FREQ=YEARLY;WKST=MO;INTERVAL=1;BYMONTHDAY=2', 'DTSTART;VALUE=DATE:20231002');
      expect(starts).toEqual(['2027-10-02']);
    });

    it('does the same for a timed event, reading its day in its own zone', async () => {
      // 20:00 in Chicago on 2 October is already 3 October in UTC.
      const starts = await startsFor('FREQ=YEARLY;BYMONTHDAY=2', 'DTSTART;TZID=America/Chicago:20231002T200000', '', 'UTC');
      expect(starts).toEqual(['2027-10-03T01:00:00.000Z']);
    });

    it('keeps an occurrence the calendar moved to another month', async () => {
      const moved = [
        'BEGIN:VEVENT', 'UID:rule-1', 'DTSTAMP:20231001T000000Z', 'RECURRENCE-ID;VALUE=DATE:20271002',
        'DTSTART;VALUE=DATE:20270905', 'DTEND;VALUE=DATE:20270906', 'SUMMARY:Ted Birthday (early)', 'END:VEVENT',
      ].join('\r\n');
      const starts = await startsFor('FREQ=YEARLY;BYMONTHDAY=2', 'DTSTART;VALUE=DATE:20231002', moved);
      expect(starts).toEqual(['2027-09-05']);
    });

    it('leaves a rule with two month days repeating every month', async () => {
      const starts = await startsFor('FREQ=YEARLY;BYMONTHDAY=1,3', 'DTSTART;VALUE=DATE:20231001');
      expect(starts).toHaveLength(24);
    });

    it('leaves every Friday the 13th alone', async () => {
      const starts = await startsFor('FREQ=YEARLY;BYMONTHDAY=13;BYDAY=FR', 'DTSTART;VALUE=DATE:20231013');
      // Friday the 13ths from November 2026 to October 2027: Nov 2026 and Aug 2027.
      expect(starts).toEqual(['2026-11-13', '2027-08-13']);
    });

    it('leaves a month day that is not the start day alone', async () => {
      const starts = await startsFor('FREQ=YEARLY;BYMONTHDAY=7', 'DTSTART;VALUE=DATE:20231002');
      expect(starts).toHaveLength(12);
    });

    it('leaves a rule that names its month alone', async () => {
      const starts = await startsFor('FREQ=YEARLY;BYMONTHDAY=2;BYMONTH=10', 'DTSTART;VALUE=DATE:20231002');
      expect(starts).toEqual(['2027-10-02']);
    });

    it('leaves a plain yearly rule alone', async () => {
      const starts = await startsFor('FREQ=YEARLY', 'DTSTART;VALUE=DATE:20231002');
      expect(starts).toEqual(['2027-10-02']);
    });
  });

  describe('feed cache', () => {
    const NOW = new Date('2025-03-12T12:00:00Z');
    const MARCH = ['2025-03-01T00:00:00Z', '2025-03-31T00:00:00Z'] as const;
    const titles = (events: { title: string }[]) => events.map((e) => e.title);

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      mockFetch.mockReset();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function respond(body: string | null, init: ResponseInit = {}) {
      mockFetch.mockResolvedValueOnce(new Response(body, { status: 200, ...init }));
    }

    function later(ms: number) {
      vi.setSystemTime(new Date(NOW.getTime() + ms));
    }

    it('answers different windows within a minute from one download', async () => {
      respond(SIMPLE_ICS);
      const month = await fetchICalEvents([makeSource()], ...MARCH);
      const day = await fetchICalEvents([makeSource()], '2025-03-16T00:00:00Z', '2025-03-17T00:00:00Z');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(titles(month.events)).toEqual(['Morning Meeting', 'Afternoon Review']);
      expect(titles(day.events)).toEqual(['Afternoon Review']);
      expect(day.results).toEqual([{ id: 'src-1', name: 'Test Calendar', ok: true }]);
    });

    it('shares one download between asks that arrive together', async () => {
      respond(SIMPLE_ICS);
      const [month, day] = await Promise.all([
        fetchICalEvents([makeSource()], ...MARCH),
        fetchICalEvents([makeSource()], '2025-03-15T00:00:00Z', '2025-03-16T00:00:00Z'),
      ]);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(titles(month.events)).toEqual(['Morning Meeting', 'Afternoon Review']);
      expect(titles(day.events)).toEqual(['Morning Meeting']);
    });

    it('asks again with its validators after a minute, and does not parse a 304', async () => {
      const parse = vi.spyOn(ical.sync, 'parseICS');
      respond(SIMPLE_ICS, { headers: { ETag: '"v1"', 'Last-Modified': 'Tue, 11 Mar 2025 08:00:00 GMT' } });
      await fetchICalEvents([makeSource()], ...MARCH);

      later(61_000);
      respond(null, { status: 304 });
      const { events, results } = await fetchICalEvents([makeSource()], ...MARCH);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[1][1]).toMatchObject({
        headers: { 'If-None-Match': '"v1"', 'If-Modified-Since': 'Tue, 11 Mar 2025 08:00:00 GMT' },
      });
      expect(parse).toHaveBeenCalledTimes(1);
      expect(titles(events)).toEqual(['Morning Meeting', 'Afternoon Review']);
      expect(results[0].ok).toBe(true);
    });

    it('does not parse a body identical to the last one', async () => {
      const parse = vi.spyOn(ical.sync, 'parseICS');
      respond(SIMPLE_ICS);
      await fetchICalEvents([makeSource()], ...MARCH);

      later(61_000);
      respond(SIMPLE_ICS);
      const { events } = await fetchICalEvents([makeSource()], ...MARCH);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(parse).toHaveBeenCalledTimes(1);
      expect(events).toHaveLength(2);
    });

    it('parses a body that changed', async () => {
      respond(SIMPLE_ICS);
      await fetchICalEvents([makeSource()], ...MARCH);

      later(61_000);
      respond(ALL_DAY_ICS);
      const { events } = await fetchICalEvents([makeSource()], ...MARCH);

      expect(titles(events)).toEqual(['Conference Day']);
    });

    it('does not keep a failed download', async () => {
      respond('busy', { status: 503 });
      const failed = await fetchICalEvents([makeSource()], ...MARCH);
      respond(SIMPLE_ICS);
      const recovered = await fetchICalEvents([makeSource()], ...MARCH);

      expect(failed.results[0]).toMatchObject({ ok: false, messageKey: 'linkHttpError' });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(titles(recovered.events)).toEqual(['Morning Meeting', 'Afternoon Review']);
    });

    it('downloads the whole feed again for a window the kept events do not reach', async () => {
      const parse = vi.spyOn(ical.sync, 'parseICS');
      respond(RECURRING_ICS, { headers: { ETag: '"v1"' } });
      await fetchICalEvents([makeSource()], ...MARCH);

      // A year out is past the window kept around today, so a 304 would not
      // help: the body is asked for outright and parsed again.
      respond(RECURRING_ICS, { headers: { ETag: '"v1"' } });
      const { events } = await fetchICalEvents([makeSource()], '2025-03-01T00:00:00Z', '2026-03-01T00:00:00Z');

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[1][1]).toMatchObject({ headers: {} });
      expect(parse).toHaveBeenCalledTimes(2);
      expect(events).toHaveLength(10);
    });

    it('widens the parse to the window kept around today, but not for an ask far from it', async () => {
      const expand = vi.spyOn(ical, 'expandRecurringEvent');
      const lastSpanDays = () => {
        const { from, to } = expand.mock.calls.at(-1)![1];
        return (to.getTime() - from.getTime()) / 86_400_000;
      };
      respond(RECURRING_ICS);
      await fetchICalEvents([makeSource()], ...MARCH);
      expect(lastSpanDays()).toBeGreaterThan(100);

      // Five years back: joined to today's window it would span over 1,800
      // days, far past the 400 the route allows any window.
      respond(RECURRING_ICS);
      const { events, results } = await fetchICalEvents([makeSource()], '2020-03-01T00:00:00Z', '2020-03-02T00:00:00Z');
      expect(lastSpanDays()).toBe(1);
      expect(events).toEqual([]);
      expect(results[0].ok).toBe(true);
    });

    it('keeps the answer for a source apart from a differently labelled one', async () => {
      respond(SIMPLE_ICS);
      await fetchICalEvents([makeSource()], ...MARCH);
      respond(SIMPLE_ICS);
      const { events } = await fetchICalEvents([makeSource({ color: '#22c55e' })], ...MARCH);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(events.every((e) => e.calendarColor === '#22c55e')).toBe(true);
    });
  });
});

// A changed day of a series can be all day while the series is timed, or the
// other way round (Apple Calendar and Home Screens both write them).
// node-ical times every changed day the series' way.
describe('parseICSEvents: a changed day that is all day or timed unlike its series', () => {
  const source = { id: 'src', name: 'Home', color: '#000' };
  const doc = (master: string[], changed: string[]) => [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//EN',
    'BEGIN:VEVENT', 'UID:soccer', 'DTSTAMP:20260101T000000Z', ...master, 'RRULE:FREQ=WEEKLY', 'SUMMARY:Soccer', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:soccer', 'DTSTAMP:20260101T000000Z', ...changed, 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const window = [new Date('2026-11-13T00:00:00Z'), new Date('2026-11-30T00:00:00Z')] as const;

  it('shows an all-day day of a timed series as all day', () => {
    const text = doc(
      ['DTSTART;TZID=America/Chicago:20261107T090000', 'DTEND;TZID=America/Chicago:20261107T100000'],
      ['RECURRENCE-ID;TZID=America/Chicago:20261121T090000', 'DTSTART;VALUE=DATE:20261121', 'DTEND;VALUE=DATE:20261122', 'SUMMARY:Tournament'],
    );
    const events = parseICSEvents(text, source, ...window, 'America/Chicago');
    expect(events.map((e) => [e.title, e.allDay, e.start, e.end])).toEqual([
      ['Soccer', false, '2026-11-14T15:00:00.000Z', '2026-11-14T16:00:00.000Z'],
      ['Tournament', true, '2026-11-21', '2026-11-22'],
      ['Soccer', false, '2026-11-28T15:00:00.000Z', '2026-11-28T16:00:00.000Z'],
    ]);
    expect(events[1].id).toBe('src:soccer:2026-11-21');
  });

  it('keeps the times of a timed day of an all-day series', () => {
    const text = doc(
      ['DTSTART;VALUE=DATE:20261107', 'DTEND;VALUE=DATE:20261108'],
      ['RECURRENCE-ID;VALUE=DATE:20261121', 'DTSTART;TZID=America/Chicago:20261121T130000', 'DTEND;TZID=America/Chicago:20261121T150000', 'SUMMARY:Final'],
    );
    const events = parseICSEvents(text, source, ...window, 'America/Chicago');
    expect(events.find((e) => e.title === 'Final')).toMatchObject({ allDay: false, start: '2026-11-21T19:00:00.000Z', end: '2026-11-21T21:00:00.000Z' });
    expect(events.filter((e) => e.title === 'Soccer').map((e) => e.start)).toEqual(['2026-11-14', '2026-11-28']);
  });
});

describe('parseICSEvents: one repeating event too busy to expand', () => {
  const source = { id: 'src', name: 'Club', color: '#000' };
  const doc = (rule: string, start: string) => [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//EN',
    'BEGIN:VEVENT', 'UID:good', 'DTSTAMP:20260101T000000Z', 'DTSTART:20261210T100000Z', 'DTEND:20261210T110000Z', 'SUMMARY:Bake sale', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:busy', 'DTSTAMP:20260101T000000Z', `DTSTART:${start}T100000Z`, `DTEND:${start}T100500Z`, `RRULE:${rule}`, 'SUMMARY:Pool sensor', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  // The feed cache always reads 35 days back and 100 ahead.
  const window = [new Date('2026-11-13T06:00:00Z'), new Date('2027-03-28T05:00:00Z')] as const;

  it.each([
    ['every 15 minutes', 'FREQ=MINUTELY;INTERVAL=15', '20261201'],
    ['12,000 days from 1990', 'FREQ=DAILY;COUNT=12000', '19900101'],
  ])('keeps the rest of the feed when one series repeats %s', (_label, rule, start) => {
    const events = parseICSEvents(doc(rule, start), source, ...window, 'America/Chicago');
    expect(events.map((e) => e.title)).toEqual(['Bake sale']);
  });
});

describe('events the household said no to', () => {
  const FROM = new Date('2026-07-01T00:00:00Z');
  const TO = new Date('2026-08-01T00:00:00Z');
  const SOURCE = { id: 'src-1', name: 'Work', color: '#f97316' };
  const ME = new Set(['sam@example.com']);

  function calendar(...events: string[][]): string {
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', ...events.flat(), 'END:VCALENDAR'].join('\r\n');
  }

  function event(uid: string, start: string, summary: string, ...lines: string[]): string[] {
    return ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20260701T000000Z', `DTSTART:${start}`, `SUMMARY:${summary}`, ...lines, 'END:VEVENT'];
  }

  const titles = (ics: string, declinedBy?: ReadonlySet<string>) =>
    parseICSEvents(ics, SOURCE, FROM, TO, 'UTC', declinedBy).map((e) => `${e.title} ${e.start.slice(0, 10)}`);

  const ICS = calendar(
    event('a', '20260710T170000Z', 'Declined by me', 'ATTENDEE;CN=Sam;PARTSTAT=DECLINED:mailto:Sam@Example.com'),
    event('b', '20260711T170000Z', 'Accepted by me', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:sam@example.com', 'ATTENDEE;PARTSTAT=DECLINED:mailto:alex@example.com'),
    event('c', '20260712T170000Z', 'Nobody invited'),
    // As iCloud writes an invited person: a urn for the value, the address in EMAIL.
    event('d', '20260713T170000Z', 'Declined, Apple style', 'ATTENDEE;CN=Sam;PARTSTAT=DECLINED;EMAIL=sam@example.com:urn:uuid:1F0C2B5A-0000-4000-8000-000000000001'),
  );

  it('keeps every event when no address is given', () => {
    expect(titles(ICS)).toHaveLength(4);
    expect(titles(ICS, new Set())).toHaveLength(4);
  });

  it('leaves out what one of the addresses declined, whoever else declined', () => {
    expect(titles(ICS, ME)).toEqual(['Accepted by me 2026-07-11', 'Nobody invited 2026-07-12']);
  });

  it('hides only the one day of a series that was declined', () => {
    const series = calendar(
      event('w', '20260706T170000Z', 'Standup', 'RRULE:FREQ=WEEKLY;COUNT=3', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:sam@example.com'),
      event('w', '20260713T170000Z', 'Standup', 'RECURRENCE-ID:20260713T170000Z', 'ATTENDEE;PARTSTAT=DECLINED:mailto:sam@example.com'),
    );
    expect(titles(series, ME)).toEqual(['Standup 2026-07-06', 'Standup 2026-07-20']);
  });

  it('hides a whole series that was declined', () => {
    const series = calendar(event('w', '20260706T170000Z', 'Book club', 'RRULE:FREQ=WEEKLY;COUNT=3', 'ATTENDEE;PARTSTAT=DECLINED:mailto:sam@example.com'));
    expect(titles(series, ME)).toEqual([]);
  });

  it('reads the address from the feed, and only while the switch is on', async () => {
    const source = makeSource({ myEmail: ' Sam@example.com ' });
    mockFetch.mockImplementation(async () => new Response(ICS, { status: 200, headers: { 'Content-Type': 'text/calendar' } }));

    const off = await fetchICalEvents([source], FROM.toISOString(), TO.toISOString(), 'UTC');
    const on = await fetchICalEvents([source], FROM.toISOString(), TO.toISOString(), 'UTC', true);
    const noAddress = await fetchICalEvents([makeSource()], FROM.toISOString(), TO.toISOString(), 'UTC', true);

    expect(off.events).toHaveLength(4);
    // Asked a moment later with the switch on: the kept copy of the other answer must not be handed out.
    expect(on.events.map((e) => e.title)).toEqual(['Accepted by me', 'Nobody invited']);
    expect(noAddress.events).toHaveLength(4);
  });
});

describe('a calendar that asks for too much', () => {
  const window = ['2025-03-01T00:00:00Z', '2025-03-31T00:00:00Z'] as const;
  const repeating = (uid: string, rule: string) => `BEGIN:VEVENT
UID:${uid}
DTSTART:20250310T090000Z
DTEND:20250310T100000Z
SUMMARY:${uid}
RRULE:${rule}
END:VEVENT
`;
  const calendar = (body: string) => `BEGIN:VCALENDAR\nVERSION:2.0\n${body}END:VCALENDAR`;

  it('leaves out an event that repeats every minute or second, and keeps the rest', async () => {
    mockFetchResponse(calendar(repeating('tick', 'FREQ=SECONDLY') + repeating('tock', 'FREQ=MINUTELY') + repeating('daily', 'FREQ=DAILY;COUNT=3')));
    const { events } = await fetchICalEvents([makeSource()], ...window);
    expect(events.map((e) => e.title)).toEqual(['daily', 'daily', 'daily']);
  });

  it('stops at a fixed number of events', async () => {
    const one = (i: number) => `BEGIN:VEVENT\nUID:e${i}\nDTSTART:20250310T090000Z\nDTEND:20250310T100000Z\nSUMMARY:e${i}\nEND:VEVENT\n`;
    mockFetchResponse(calendar(Array.from({ length: 20_050 }, (_, i) => one(i)).join('')));
    const { events } = await fetchICalEvents([makeSource()], ...window);
    expect(events).toHaveLength(20_000);
  }, 30_000);
});

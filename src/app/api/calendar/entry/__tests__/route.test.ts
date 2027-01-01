import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({ requireDisplayAuth: vi.fn(), requireSession: vi.fn() }));
vi.mock('@/lib/calendar-event-writes', () => ({
  calendarEntryInfo: vi.fn(async () => ({ enabled: true, google: 'ready', googleIfOn: 'ready', calendars: [{ id: 'family', name: 'Family', color: '#4073ff', source: 'google' }], defaultCalendarId: 'family', defaultMinutes: 60, timezone: 'America/Chicago', wallDefault: true })),
  entryInfoForModule: vi.fn(async (info: { calendars: { id: string }[] }, moduleId: string) => ({ ...info, calendars: [], askedFor: moduleId })),
}));

describe('GET /api/calendar/entry', () => {
  it('answers what the forms offer', async () => {
    const { GET } = await import('@/app/api/calendar/entry/route');
    const res = await GET(new NextRequest('http://localhost/api/calendar/entry'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ enabled: true, google: 'ready', defaultCalendarId: 'family', calendars: [{ id: 'family' }] });
  });

  it('narrows to one module when the phone names it, and not otherwise', async () => {
    const { GET } = await import('@/app/api/calendar/entry/route');
    const writes = await import('@/lib/calendar-event-writes');
    const narrowed = await (await GET(new NextRequest('http://localhost/api/calendar/entry?module=mod-kids'))).json();
    expect(narrowed).toMatchObject({ askedFor: 'mod-kids', calendars: [] });
    vi.mocked(writes.entryInfoForModule).mockClear();
    await GET(new NextRequest('http://localhost/api/calendar/entry?module='));
    expect(writes.entryInfoForModule).not.toHaveBeenCalled();
  });
});

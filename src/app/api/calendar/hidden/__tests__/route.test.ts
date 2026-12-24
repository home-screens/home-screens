import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

const hasEditorSession = vi.fn(async () => true);
vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {}),
  requireDisplayAuth: vi.fn(async () => {}),
  hasEditorSession: (...a: unknown[]) => hasEditorSession(...(a as [])),
}));
let gate: Response | null = null;
const requireGrownUp = vi.fn(async () => gate);
vi.mock('@/lib/grown-up-gate', () => ({ requireGrownUp: (...a: unknown[]) => requireGrownUp(...(a as [])) }));

import { GET, POST } from '../route';
import { DELETE } from '../[id]/route';
import { requireSession } from '@/lib/auth';
import { calendarRevision } from '@/lib/calendar-revision';
import { getLatestSchemaVersion } from '@/lib/migrations';
import { readHiddenEvents } from '@/lib/hidden-events-data';
import { addIsoDays } from '@/lib/iso-date';
import { isoDateInTZ } from '@/lib/timezone';
import type { HiddenEvent } from '@/types/hidden-events';

let root: string;
const file = () => path.join(root, 'data', 'hidden-events.json');
/** The calendar links the home has, by id. */
const setLinks = (links: Record<string, string>, switchedOff: string[] = []) => fs.writeFile(path.join(root, 'data', 'config.json'), JSON.stringify({
  version: getLatestSchemaVersion(), screens: [],
  settings: { calendar: { icalSources: Object.entries(links).map(([id, url]) => ({ id, type: 'ical', name: id, url, color: '#4073ff', enabled: !switchedOff.includes(id) })) } },
}));
const list = async () => (await (await GET(new NextRequest('http://localhost/api/calendar/hidden'))).json()).hidden as HiddenEvent[];
const seed = (hidden: HiddenEvent[]) => fs.writeFile(file(), JSON.stringify({ hidden }));
const saved = async () => (JSON.parse(await fs.readFile(file(), 'utf-8')) as { hidden: HiddenEvent[] }).hidden;
const today = () => isoDateInTZ(new Date());
const event = (more: Record<string, unknown> = {}) => ({
  id: `school:pta:${today()}`, title: 'PTA board meeting', start: today(), allDay: true, sourceId: 'school', sourceName: 'School', calendarColor: '#4073ff', repeats: true, ...more,
});
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/calendar/hidden', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));
const del = (id: string) => DELETE(new NextRequest(`http://localhost/api/calendar/hidden/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) });
const entry = (more: Partial<HiddenEvent>): HiddenEvent => ({
  id: 'h1', scope: 'event', key: 'k', title: 'T', start: today(), allDay: true, lastDay: today(), sourceId: 's', hiddenAt: new Date().toISOString(), ...more,
});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-hidden-events-route-'));
  await fs.mkdir(path.join(root, 'data'));
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  await setLinks({ s: 'https://example.com/s.ics', school: 'https://example.com/secret/school.ics' });
  gate = null;
  hasEditorSession.mockResolvedValue(true);
  requireGrownUp.mockClear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe('POST /api/calendar/hidden', () => {
  it('hides one day, says what it kept, and moves the calendar revision so walls re-read', async () => {
    const before = calendarRevision();
    const res = await post({ scope: 'event', event: event() });
    expect(res.status).toBe(200);
    const { hidden } = await res.json();
    expect(hidden).toMatchObject({ scope: 'event', key: `school:pta:${today()}`, title: 'PTA board meeting', lastDay: today(), sourceName: 'School', color: '#4073ff' });
    expect(await saved()).toEqual([{ ...hidden, link: expect.any(String) }]);
    expect(calendarRevision()).not.toBe(before);
  });

  it('hides every time by the series, and the same thing twice is one entry', async () => {
    const first = await (await post({ scope: 'series', event: event() })).json();
    const again = await (await post({ scope: 'series', event: event() })).json();
    expect(first.hidden.key).toBe('school:pta');
    expect(again.hidden.id).toBe(first.hidden.id);
    expect(await saved()).toHaveLength(1);
  });

  it('answers 400 for what does not name an event, and for every time of an event that happens once', async () => {
    expect((await post({ scope: 'event' })).status).toBe(400);
    expect((await post({ scope: 'series', event: event({ repeats: false }) })).status).toBe(400);
    expect((await post('hide it')).status).toBe(400);
  });

  it('asks the grown-up gate the way removing an event does, and stops when it says no', async () => {
    gate = NextResponse.json({ needsGrownUpCode: true }, { status: 403 });
    const res = await post({ scope: 'event', event: event() });
    expect(res.status).toBe(403);
    expect(requireGrownUp).toHaveBeenCalledWith(expect.anything(), 'calendar-remove');
    await expect(fs.access(file())).rejects.toThrow();
  });
});

describe('GET /api/calendar/hidden', () => {
  it('lists what is hidden, without a hidden day from long ago', async () => {
    await seed([entry({ id: 'old', lastDay: addIsoDays(today(), -43) }), entry({ id: 'now' }), entry({ id: 'always', scope: 'series', lastDay: '2020-01-01' })]);
    const json = await (await GET(new NextRequest('http://localhost/api/calendar/hidden'))).json();
    expect(json.hidden.map((h: HiddenEvent) => h.id)).toEqual(['now', 'always']);
  });

  it('leaves out a removed calendar, and has its events still hidden once the same link is back', async () => {
    const { hidden } = await (await post({ scope: 'series', event: event() })).json();
    expect(hidden).not.toHaveProperty('link');
    expect(JSON.stringify(await saved())).not.toContain('secret');

    await setLinks({ other: 'https://example.com/other.ics' });
    expect(await list()).toEqual([]);
    expect(await saved()).toHaveLength(1);

    await setLinks({ again: 'webcal://example.com/secret/school.ics' });
    const [back] = await list();
    expect(back).toMatchObject({ id: hidden.id, sourceId: 'again', key: 'again:pta' });
    expect(back).not.toHaveProperty('link');
    expect((await readHiddenEvents()).hidden[0].key).toBe('again:pta');
    expect((await del(hidden.id)).status).toBe(200);
    expect(await saved()).toEqual([]);
  });

  it('leaves the other calendar with the same link alone when the one it was hidden on is switched off', async () => {
    const links = { twin: 'https://example.com/secret/school.ics', school: 'https://example.com/secret/school.ics' };
    await setLinks(links);
    await post({ scope: 'series', event: event() });
    expect((await saved())[0].link).toEqual(expect.any(String));

    await setLinks(links, ['school']);
    expect(await list()).toEqual([]);
    expect((await readHiddenEvents()).hidden[0]).toMatchObject({ sourceId: 'school', key: 'school:pta' });

    await setLinks(links);
    expect((await list())[0]).toMatchObject({ sourceId: 'school', key: 'school:pta' });
  });

  it('is for a signed-in phone or the editor, never a wall', async () => {
    vi.mocked(requireSession).mockRejectedValueOnce(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }));
    const res = await GET(new NextRequest('http://localhost/api/calendar/hidden'));
    expect(res.status).toBe(401);
  });
});

describe('DELETE /api/calendar/hidden/[id]', () => {
  it('shows one again and moves the revision; already showing is fine and moves nothing', async () => {
    await seed([entry({ id: 'a' }), entry({ id: 'b', key: 'k2' })]);
    const before = calendarRevision();
    expect((await del('a')).status).toBe(200);
    expect((await saved()).map((h) => h.id)).toEqual(['b']);
    const after = calendarRevision();
    expect(after).not.toBe(before);
    expect((await del('a')).status).toBe(200);
    expect(calendarRevision()).toBe(after);
  });

  it('lets a wall take back what it just hid, and nothing older', async () => {
    hasEditorSession.mockResolvedValue(false);
    await seed([entry({ id: 'fresh' }), entry({ id: 'old', key: 'k2', hiddenAt: new Date(Date.now() - 6 * 60_000).toISOString() })]);
    expect((await del('old')).status).toBe(403);
    expect((await del('fresh')).status).toBe(200);
    expect((await saved()).map((h) => h.id)).toEqual(['old']);
  });
});

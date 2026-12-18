import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';

const auth = vi.hoisted(() => ({ session: true }));
vi.mock('@/lib/auth', () => ({
  // A wall holds the display key or the wall cookie, never a session.
  requireSession: vi.fn(async () => { if (!auth.session) throw new Response(null, { status: 401 }); }),
  requireDisplayAuth: vi.fn(async () => {}),
  hasEditorSession: vi.fn(async () => auth.session),
}));
vi.mock('@/lib/config', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/config')>()),
  readConfig: vi.fn(async () => ({
    version: 21,
    settings: { timezone: 'America/Chicago', locale: 'en-US' },
    screens: [{ id: 's', name: 'S', modules: [{ id: 'm', type: 'notes', config: { view: 'board', wallDraw: true }, position: { x: 0, y: 0 }, size: { w: 1, h: 1 }, style: {} }] }],
  })),
}));
vi.mock('@/lib/auto-backup-run', () => ({
  saveCopyBeforeRemoval: vi.fn(async (_what: string, remove: () => Promise<unknown>) => remove()),
}));

import { GET as LIST, PATCH, POST as SAVE } from '../route';
import { GET as SUMMARY } from '../summary/route';
import { POST as REMOVE } from '../remove/route';
import { GET as EXPORT } from '../export/route';
import { GET as PICTURE } from '../[id]/picture/route';
import { POST as POST_NOTE } from '../../notes/route';
import { DELETE as DELETE_NOTE, PATCH as PATCH_NOTE } from '../../notes/[noteId]/route';
import { saveCopyBeforeRemoval } from '@/lib/auto-backup-run';
import { backfillSavedDrawings, readSavedNotesBackup, readSavedNotesIndex, planSavedNotesRestore, validateSavedNotesSection, sweepSavedNoteFiles } from '@/lib/saved-notes-data';
import { resetWallAdded } from '@/lib/wall-added';
import { resetMadeRoom } from '@/lib/notes-made-room';
import type { Note, NoteDrawing } from '@/types/notes';
import type { SavedNotesIndex } from '@/types/saved-notes';

const HOUSE: NoteDrawing = { lines: [{ c: 'ink', w: 0, p: [100, 600, 100, 300, 400, 300, 400, 600] }, { c: 'red', w: 1, p: [80, 310, 250, 120, 420, 310] }] };

let root: string;
const dataFile = (...parts: string[]) => path.join(root, 'data', ...parts);
const savedIndex = async () => JSON.parse(await fs.readFile(dataFile('saved-notes', 'index.json'), 'utf8')) as SavedNotesIndex;
const savedFiles = async () => (await fs.readdir(dataFile('saved-notes')).catch(() => [])).filter((n) => n !== 'index.json').sort();
const seedIndex = async (index: SavedNotesIndex) => {
  await fs.mkdir(dataFile('saved-notes'), { recursive: true });
  await fs.writeFile(dataFile('saved-notes', 'index.json'), JSON.stringify(index));
};
const member = (id: string, name: string) => ({ id, name, color: '#60a5fa', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' });

const req = (url: string, method = 'GET', body?: unknown) => new NextRequest(`http://localhost${url}`, {
  method,
  ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
});
const postNote = async (body: unknown) => {
  const res = await POST_NOTE(req('/api/notes', 'POST', body), undefined);
  return { res, json: await res.json() as { created?: Note; saved?: boolean; notes: Note[] } };
};
const draw = async (authorId?: string) => (await postNote({ drawing: HOUSE, life: '1d', ...(authorId ? { authorId } : {}) })).json;
const deleteNote = (id: string, query = '') => DELETE_NOTE(req(`/api/notes/${id}${query}`, 'DELETE'), { params: Promise.resolve({ noteId: id }) });

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-saved-routes-'));
  await fs.mkdir(path.join(root, 'data'));
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  await fs.writeFile(dataFile('family.json'), JSON.stringify({ members: [member('mia', 'Mia'), member('dad', 'Dad')], migrated: true }));
  auth.session = true;
  resetWallAdded();
  resetMadeRoom();
  vi.mocked(saveCopyBeforeRemoval).mockClear();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe('a wall never reaches Saved', () => {
  it('refuses the display key and the wall cookie on every route', async () => {
    auth.session = false;
    const id = '11111111-1111-4111-8111-111111111111';
    const answers = await Promise.all([
      LIST(req('/api/saved-notes'), undefined),
      PATCH(req('/api/saved-notes', 'PATCH', { keepDrawings: false }), undefined),
      SAVE(req('/api/saved-notes', 'POST', { noteId: id }), undefined),
      SUMMARY(req('/api/saved-notes/summary'), undefined),
      REMOVE(req('/api/saved-notes/remove', 'POST', { ids: [id] }), undefined),
      EXPORT(req('/api/saved-notes/export'), undefined),
      PICTURE(req(`/api/saved-notes/${id}/picture`), { params: Promise.resolve({ id }) }),
    ]);
    expect(answers.map((res) => res.status)).toEqual([401, 401, 401, 401, 401, 401, 401]);
  });
});

describe('a drawing posted on the wall', () => {
  it('is copied into Saved as it is posted, with its lines in their own file and the name of who drew it', async () => {
    const { created, saved } = await draw('mia');
    expect(saved).toBe(true);
    const index = await savedIndex();
    expect(index.notes).toHaveLength(1);
    expect(index.notes[0]).toMatchObject({ id: created!.id, kind: 'drawing', text: '', authorId: 'mia', authorName: 'Mia', how: 'auto', postedAt: created!.createdAt });
    expect(JSON.parse(await fs.readFile(dataFile('saved-notes', `${created!.id}.json`), 'utf8'))).toEqual(HOUSE);
    expect(index.notes[0].bytes).toBe(JSON.stringify(HOUSE).length);
  });

  it('is not copied while the switch is off, and a typed note never is', async () => {
    await PATCH(req('/api/saved-notes', 'PATCH', { keepDrawings: false }), undefined);
    expect((await draw()).saved).toBe(false);
    const typed = await postNote({ text: 'Dentist at 3' });
    expect(typed.json.saved).toBeUndefined();
    expect((await savedIndex()).notes).toEqual([]);
    expect(await savedFiles()).toEqual([]);
  });

  it('still posts when Saved is full, and says no copy was made', async () => {
    await seedIndex({ notes: [{ id: '99999999-9999-4999-8999-999999999999', kind: 'text', text: 'big', postedAt: '2026-01-01T00:00:00.000Z', savedAt: '2026-01-01T00:00:00.000Z', how: 'hand', bytes: 40 * 1024 * 1024 }] });
    const { res, json } = await postNote({ drawing: HOUSE, life: '1d' });
    expect(res.status).toBe(200);
    expect(json.saved).toBe(false);
    expect(json.notes).toHaveLength(1);
    expect((await savedIndex()).notes).toHaveLength(1);
  });

  it('loses its copy to the wall\'s Undo, and keeps it through every other delete', async () => {
    const undone = (await draw()).created!;
    expect((await deleteNote(undone.id, '?undo=1')).status).toBe(200);
    expect((await savedIndex()).notes).toEqual([]);
    expect(await savedFiles()).toEqual([]);

    const tidied = (await draw()).created!;
    expect((await deleteNote(tidied.id)).status).toBe(200);
    expect((await savedIndex()).notes.map((n) => n.id)).toEqual([tidied.id]);
    expect(await savedFiles()).toEqual([`${tidied.id}.json`]);
  });

  it('keeps a copy somebody saved by hand even through Undo', async () => {
    await PATCH(req('/api/saved-notes', 'PATCH', { keepDrawings: false }), undefined);
    const drawn = (await draw()).created!;
    await SAVE(req('/api/saved-notes', 'POST', { noteId: drawn.id }), undefined);
    await deleteNote(drawn.id, '?undo=1');
    expect((await savedIndex()).notes.map((n) => [n.id, n.how])).toEqual([[drawn.id, 'hand']]);
  });
});

describe('saving by hand', () => {
  it('copies the note from the board, and Save again takes its new words', async () => {
    const typed = (await postNote({ text: 'Dentist at 3', authorId: 'dad' })).json.created!;
    const first = await SAVE(req('/api/saved-notes', 'POST', { noteId: typed.id, text: 'not this' }), undefined);
    expect(first.status).toBe(200);
    expect((await first.json()).saved).toMatchObject({ id: typed.id, kind: 'text', text: 'Dentist at 3', authorName: 'Dad', how: 'hand' });

    let summary = await (await SUMMARY(req('/api/saved-notes/summary'), undefined)).json();
    expect(summary).toMatchObject({ keepDrawings: true, count: 1, fullness: 'ok', onBoard: [{ id: typed.id, state: 'saved' }] });

    await PATCH_NOTE(req(`/api/notes/${typed.id}`, 'PATCH', { text: 'Dentist at 4' }), { params: Promise.resolve({ noteId: typed.id }) });
    summary = await (await SUMMARY(req('/api/saved-notes/summary'), undefined)).json();
    expect(summary.onBoard).toEqual([{ id: typed.id, state: 'changed' }]);

    await SAVE(req('/api/saved-notes', 'POST', { noteId: typed.id }), undefined);
    const index = await savedIndex();
    expect(index.notes).toHaveLength(1);
    expect(index.notes[0].text).toBe('Dentist at 4');
  });

  it('refuses a note that is not on the board', async () => {
    const res = await SAVE(req('/api/saved-notes', 'POST', { noteId: '11111111-1111-4111-8111-111111111111' }), undefined);
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('savedNotes.notFound');
  });
});

describe('the list, the picture and the download', () => {
  it('pages newest first with each drawing\'s lines and says how full Saved is', async () => {
    const a = (await draw('mia')).created!;
    const b = (await postNote({ text: 'Tacos Friday?' })).json.created!;
    await SAVE(req('/api/saved-notes', 'POST', { noteId: b.id }), undefined);
    const page1 = await (await LIST(req('/api/saved-notes?limit=1'), undefined)).json();
    expect(page1).toMatchObject({ keepDrawings: true, count: 2, fullness: 'ok', next: 1 });
    expect(page1.months).toHaveLength(1);
    expect(page1.months[0].count).toBe(2);
    expect(page1.notes).toHaveLength(1);
    const page2 = await (await LIST(req('/api/saved-notes?limit=1&cursor=1'), undefined)).json();
    expect(page2.next).toBeUndefined();
    const all = [...page1.notes, ...page2.notes];
    expect(all.map((n: { id: string }) => n.id).sort()).toEqual([a.id, b.id].sort());
    expect(all.find((n: { id: string }) => n.id === a.id).drawing).toEqual(HOUSE);
  });

  it('draws one drawing as a PNG that a browser may keep for good, and names it for a download', async () => {
    const drawn = (await draw('mia')).created!;
    const ctx = { params: Promise.resolve({ id: drawn.id }) };
    const res = await PICTURE(req(`/api/saved-notes/${drawn.id}/picture?look=chalk&download=1`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="\d{4}-\d\d-\d\d \d{4} Mia\.png"/);
    expect(Buffer.from(await res.arrayBuffer()).subarray(1, 4).toString()).toBe('PNG');
    const again = await PICTURE(new NextRequest(`http://localhost/api/saved-notes/${drawn.id}/picture?look=chalk`, { headers: { 'if-none-match': res.headers.get('etag')! } }), ctx);
    expect(again.status).toBe(304);
    const typed = (await postNote({ text: 'words' })).json.created!;
    await SAVE(req('/api/saved-notes', 'POST', { noteId: typed.id }), undefined);
    expect((await PICTURE(req(`/api/saved-notes/${typed.id}/picture`), { params: Promise.resolve({ id: typed.id }) })).status).toBe(404);
  });

  it('estimates first, then answers a zip', async () => {
    await draw('mia');
    const estimate = await (await EXPORT(req('/api/saved-notes/export?estimate=1'), undefined)).json();
    expect(estimate).toMatchObject({ notes: 1, drawings: 1, name: 'saved-notes-all.zip' });
    const res = await EXPORT(req('/api/saved-notes/export?look=paper'), undefined);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('saved-notes-all.zip');
    const zip = Buffer.from(await res.arrayBuffer());
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    expect((await EXPORT(req('/api/saved-notes/export?what=year&year=1999'), undefined)).status).toBe(404);
    expect((await EXPORT(req('/api/saved-notes/export?what=nope'), undefined)).status).toBe(400);
  });
});

describe('deleting', () => {
  it('deletes one without a copy first, and its lines file with it', async () => {
    const drawn = (await draw()).created!;
    const res = await REMOVE(req('/api/saved-notes/remove', 'POST', { ids: [drawn.id] }), undefined);
    expect(await res.json()).toMatchObject({ removed: 1, count: 0 });
    expect(saveCopyBeforeRemoval).not.toHaveBeenCalled();
    expect(await savedFiles()).toEqual([]);
  });

  it('saves a copy of the hub\'s data before several go', async () => {
    const a = (await draw()).created!;
    const b = (await draw()).created!;
    const res = await REMOVE(req('/api/saved-notes/remove', 'POST', { ids: [a.id, b.id] }), undefined);
    expect((await res.json()).removed).toBe(2);
    expect(saveCopyBeforeRemoval).toHaveBeenCalledWith('notes', expect.any(Function));
  });

  it('clears out everything before a household month', async () => {
    const at = (iso: string, id: string) => ({ id, kind: 'text' as const, text: 'x', postedAt: iso, savedAt: iso, how: 'hand' as const, bytes: 1 });
    await seedIndex({ notes: [
      at('2026-10-03T15:00:00.000Z', '11111111-1111-4111-8111-111111111111'),
      // Still November in Chicago.
      at('2026-12-01T04:30:00.000Z', '22222222-2222-4222-8222-222222222222'),
      at('2026-12-12T21:32:00.000Z', '33333333-3333-4333-8333-333333333333'),
    ] });
    const res = await REMOVE(req('/api/saved-notes/remove', 'POST', { before: '2026-12' }), undefined);
    expect(await res.json()).toMatchObject({ removed: 2, count: 1 });
    expect((await savedIndex()).notes.map((n) => n.id)).toEqual(['33333333-3333-4333-8333-333333333333']);
    for (const bad of [{ before: 'soon' }, { ids: [] }, { ids: 'all' }, { ids: ['a'], before: '2026-12' }, {}]) {
      expect((await REMOVE(req('/api/saved-notes/remove', 'POST', bad), undefined)).status).toBe(400);
    }
  });
});

describe('the first start after the update', () => {
  it('keeps the drawings already on the board, once', async () => {
    await PATCH(req('/api/saved-notes', 'PATCH', { keepDrawings: false }), undefined);
    const live = (await draw('mia')).created!;
    await postNote({ text: 'typed' });
    await fs.rm(dataFile('saved-notes'), { recursive: true });

    expect(await backfillSavedDrawings()).toBe(1);
    const index = await readSavedNotesIndex();
    expect(index.notes.map((n) => [n.id, n.how, n.authorName])).toEqual([[live.id, 'auto', 'Mia']]);
    expect(index.backfilledAt).toBeTruthy();

    // A drawing deleted from Saved is not copied back on the next start.
    await REMOVE(req('/api/saved-notes/remove', 'POST', { ids: [live.id] }), undefined);
    expect(await backfillSavedDrawings()).toBe(0);
    expect((await readSavedNotesIndex()).notes).toEqual([]);
  });

  it('does nothing while the switch is off', async () => {
    await PATCH(req('/api/saved-notes', 'PATCH', { keepDrawings: false }), undefined);
    await draw();
    expect(await backfillSavedDrawings()).toBe(0);
    expect((await readSavedNotesIndex()).backfilledAt).toBeUndefined();
  });
});

describe('backups', () => {
  it('carry every saved note with its lines, and a restore adds them without taking any away', async () => {
    const old = (await draw('mia')).created!;
    const section = JSON.parse(JSON.stringify(await readSavedNotesBackup()));
    expect(section.index.notes).toHaveLength(1);
    expect(JSON.parse(section.lines[old.id])).toEqual(HOUSE);

    // Since the backup: the old drawing was cleared out and a new one drawn.
    await REMOVE(req('/api/saved-notes/remove', 'POST', { ids: [old.id] }), undefined);
    const recent = (await draw()).created!;

    const verified = validateSavedNotesSection(section);
    if (typeof verified === 'string') throw new Error(verified);
    const merged = await planSavedNotesRestore(verified);
    expect(merged.notes.map((n) => n.id).sort()).toEqual([old.id, recent.id].sort());
    expect(await savedFiles()).toEqual([`${old.id}.json`, `${recent.id}.json`].sort());
    // The index was not committed here, so the sweep takes the unnamed file back.
    await sweepSavedNoteFiles();
    expect(await savedFiles()).toEqual([`${recent.id}.json`]);
  });

  it('are left out until something is saved or the switch is touched', async () => {
    expect(await readSavedNotesBackup()).toBeNull();
    await PATCH(req('/api/saved-notes', 'PATCH', { keepDrawings: false }), undefined);
    expect(await readSavedNotesBackup()).toEqual({ index: { keepDrawings: false, notes: [] }, lines: {} });
  });

  it('refuse a hand-edited section with a bad drawing or a bad id', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const note = { id, kind: 'drawing', text: '', postedAt: '2026-10-03T15:00:00.000Z', savedAt: '2026-10-03T15:00:00.000Z', how: 'auto', bytes: 1 };
    expect(validateSavedNotesSection({ index: { notes: [note] }, lines: {} })).toMatch(/missing its lines/);
    expect(validateSavedNotesSection({ index: { notes: [note] }, lines: { [id]: '{"lines":[{"c":"ink","w":0,"p":[5000,0]}]}' } })).toMatch(/off the page/);
    expect(validateSavedNotesSection({ index: { notes: [{ ...note, id: '../../config' }] }, lines: {} })).toMatch(/missing its id/);
    expect(validateSavedNotesSection({ index: { notes: [note] } })).toMatch(/their list and their drawings/);
    const good = validateSavedNotesSection({ index: { notes: [note] }, lines: { [id]: JSON.stringify(HOUSE) } });
    // The size is counted again from what is really there.
    expect(typeof good === 'string' ? good : good.index.notes[0].bytes).toBe(JSON.stringify(HOUSE).length);
  });
});

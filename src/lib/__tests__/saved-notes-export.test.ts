import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import yauzl from 'yauzl';

vi.mock('@/lib/config', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/config')>()),
  readConfig: vi.fn(async () => ({ settings: { timezone: 'America/Chicago', locale: 'en-US' }, screens: [] })),
}));

import { drawingSvg } from '@/lib/note-drawing-svg';
import { NOTE_PAGE_LOOKS, pageInkColor } from '@/lib/note-drawing';
import { exifDateTime, renderDrawingPng } from '@/lib/saved-notes-picture';
import { buildScrapbook } from '@/lib/saved-notes-scrapbook';
import { chooseNotes, composeSavedNotesExport, estimateExport, exportZipName, parseExportChoice } from '@/lib/saved-notes-export';
import { saveBoardNote, savedNoteLinesPath } from '@/lib/saved-notes-data';
import { SavedNotesError } from '@/lib/saved-notes-errors';
import { SAVED_NOTE_LOOKS, type SavedNote } from '@/types/saved-notes';
import type { NoteDrawing } from '@/types/notes';

const HOUSE: NoteDrawing = { lines: [
  { c: 'ink', w: 0, p: [100, 600, 100, 300, 400, 300, 400, 600] },
  { c: 'red', w: 1, p: [80, 310, 250, 120, 420, 310] },
  { c: 'blue', w: 1, p: [0, 0] },
] };
const AT = '2026-12-12T21:32:07.000Z';
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ID3 = '33333333-3333-4333-8333-333333333333';

describe('drawingSvg', () => {
  it('draws every line in the ink its look gives that pen, on that look\'s ground', () => {
    for (const look of SAVED_NOTE_LOOKS) {
      const svg = drawingSvg(HOUSE, look);
      expect(svg).toContain(`fill="${NOTE_PAGE_LOOKS[look].background}"`);
      expect(svg).toContain(`stroke="${pageInkColor(look, 'ink')}" stroke-width="12"`);
      expect(svg).toContain(`stroke="${pageInkColor(look, 'red')}" stroke-width="30"`);
      expect(svg).not.toContain('currentColor');
    }
    expect(drawingSvg(HOUSE, 'chalk')).toContain('stroke="#f1ede2"');
  });

  it('leaves a margin so a thick line on the edge is whole, and draws one point as a dot', () => {
    const svg = drawingSvg(HOUSE, 'paper', { scale: 2 });
    expect(svg).toContain('viewBox="-60 -60 1120 870"');
    expect(svg).toContain('width="2240" height="1740"');
    expect(svg).toContain('d="M0 0h0.01"');
    expect(drawingSvg(HOUSE, 'paper', { background: false })).not.toContain('<rect');
  });
});

describe('renderDrawingPng', () => {
  it('makes a palette PNG at twice the page with the day it was drawn as its date taken', async () => {
    const png = await renderDrawingPng(HOUSE, { look: 'paper', postedAt: AT, authorName: 'Mia', timezone: 'America/Chicago' });
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe('png');
    expect([meta.width, meta.height]).toEqual([2240, 1740]);
    expect(meta.isPalette).toBe(true);
    expect(meta.exif).toBeTruthy();
    expect(meta.exif!.toString('latin1')).toContain('2026:12:12 15:32:07');
  });

  it('writes the household clock, not the hub\'s', () => {
    expect(exifDateTime(AT, 'America/Chicago')).toBe('2026:12:12 15:32:07');
    expect(exifDateTime(AT, 'Pacific/Kiritimati')).toBe('2026:12:13 11:32:07');
  });
});

const savedNote = (id: string, over: Partial<SavedNote> = {}): SavedNote => ({
  id, kind: 'text', text: 'Dentist at 3', postedAt: AT, savedAt: AT, how: 'hand', bytes: 12, ...over,
});

const WORDS = { locale: 'en-US', title: 'Our notes', hint: 'Open this page in any browser.', someone: 'Someone', drawing: 'Drawing', count: '2 notes' };

describe('buildScrapbook', () => {
  const page = (notes: SavedNote[], extra: Partial<Parameters<typeof buildScrapbook>[0]> = {}) => buildScrapbook({
    notes, drawings: new Map([[ID2, HOUSE]]), colors: new Map([['mia', '#60a5fa']]), names: new Map([['mia', 'Mia']]),
    look: 'chalk', words: WORDS, formattingLocale: 'en-US', timezone: 'America/Chicago', ...extra,
  });

  it('never lets typed words or a name become markup', () => {
    const html = page([savedNote(ID1, { text: '<script>alert(1)</script> & "x"', authorName: '<img src=x onerror=alert(2)>' })]);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(page([savedNote(ID1, { text: `it's` })])).toContain('it&#39;s');
  });

  it('uses a person\'s colour only when it is a plain hex colour', () => {
    const html = page([savedNote(ID1, { authorId: 'mia' })], { colors: new Map([['mia', 'red;background:url(//evil)']]) });
    expect(html).not.toContain('evil');
    expect(html).toContain('#fef08a');
    expect(page([savedNote(ID1, { authorId: 'mia' })])).toContain('color-mix(in srgb,#60a5fa 55%,#fff)');
  });

  it('groups by month, draws drawings in the chosen look, and shows today\'s name while the person is still here', () => {
    const html = page([
      savedNote(ID1, { authorId: 'mia', authorName: 'Mimi', postedAt: '2026-10-03T15:00:00.000Z' }),
      savedNote(ID2, { kind: 'drawing', text: '', authorName: 'Leo' }),
    ]);
    expect(html.indexOf('December 2026')).toBeGreaterThan(-1);
    expect(html.indexOf('December 2026')).toBeLessThan(html.indexOf('October 2026'));
    expect(html).toContain(`fill="${NOTE_PAGE_LOOKS.chalk.background}"`);
    expect(html).toContain('>Mia<');
    expect(html).not.toContain('Mimi');
    expect(html).toContain('>Leo<');
    expect(html).toContain('Dec 12, 2026');
    expect(html).not.toMatch(/<script|https?:\/\/(?!www\.w3\.org)/);
  });

  it('carries the Polish letters of its font only when the page has some', () => {
    const fonts = { font: Buffer.from('plain'), fontExtra: Buffer.from('extra') };
    const extra = `base64,${fonts.fontExtra.toString('base64')}`;
    expect(page([savedNote(ID1, { text: 'Où est le bœuf ? Größe, Ærø, mañana' })], fonts)).not.toContain(extra);
    const polish = page([savedNote(ID1, { text: 'Książka na środę' })], fonts);
    expect(polish).toContain(extra);
    expect(polish).toContain(`base64,${fonts.font.toString('base64')}`);
  });

  it('leaves out a drawing with no lines, carries the font, and hides the hint in print', () => {
    const html = page([savedNote(ID3, { kind: 'drawing', text: '' })], { font: Buffer.from('font-bytes'), words: { ...WORDS, missing: '1 drawing could not be found and was left out.' } });
    expect(html).not.toContain('<svg');
    expect(html).toContain('1 drawing could not be found');
    expect(html).toContain(`base64,${Buffer.from('font-bytes').toString('base64')}`);
    expect(html).toMatch(/@media print\{[^]*\.hint\{display:none\}/);
    expect(html).toContain('break-inside:avoid');
  });
});

describe('choosing what to download', () => {
  const notes = [
    savedNote('a', { postedAt: '2025-06-01T12:00:00.000Z' }),
    savedNote('b', { postedAt: '2026-01-01T03:00:00.000Z' }),
    savedNote('c', { postedAt: '2026-12-12T21:32:00.000Z' }),
  ];

  it('reads the choice from the query and refuses what it cannot', () => {
    expect(parseExportChoice(new URLSearchParams(''))).toEqual({ what: 'all' });
    expect(parseExportChoice(new URLSearchParams('what=year&year=2026'))).toEqual({ what: 'year', year: 2026 });
    expect(parseExportChoice(new URLSearchParams('what=before&month=2026-03'))).toEqual({ what: 'before', month: '2026-03' });
    expect(parseExportChoice(new URLSearchParams('what=ids&ids=a,b'))).toEqual({ what: 'ids', ids: ['a', 'b'] });
    for (const bad of ['what=year', 'what=year&year=x', 'what=before&month=2026-3', 'what=ids', 'what=everything']) {
      expect(() => parseExportChoice(new URLSearchParams(bad))).toThrow(SavedNotesError);
    }
  });

  it('takes a household year, a range or the ones picked, oldest first', () => {
    expect(chooseNotes(notes, { what: 'all' }, 'UTC').map((n) => n.id)).toEqual(['a', 'b', 'c']);
    // 03:00 UTC on New Year's Day is still 2025 in Chicago.
    expect(chooseNotes(notes, { what: 'year', year: 2026 }, 'America/Chicago').map((n) => n.id)).toEqual(['c']);
    expect(chooseNotes(notes, { what: 'year', year: 2026 }, 'UTC').map((n) => n.id)).toEqual(['b', 'c']);
    expect(chooseNotes(notes, { what: 'before', month: '2026-01' }, 'UTC').map((n) => n.id)).toEqual(['a']);
    expect(chooseNotes(notes, { what: 'ids', ids: ['c', 'a', 'zz'] }, 'UTC').map((n) => n.id)).toEqual(['a', 'c']);
  });

  it('names the zip for what is in it and guesses its size', () => {
    expect(exportZipName({ what: 'all' })).toBe('saved-notes-all.zip');
    expect(exportZipName({ what: 'year', year: 2026 })).toBe('saved-notes-2026.zip');
    expect(exportZipName({ what: 'ids', ids: ['a'] })).toBe('saved-notes-picked.zip');
    const estimate = estimateExport([savedNote('d', { kind: 'drawing', text: '', bytes: 16_500 }), savedNote('t')], { what: 'all' });
    expect(estimate).toMatchObject({ notes: 2, drawings: 1, name: 'saved-notes-all.zip' });
    expect(estimate.bytes).toBeGreaterThan(100_000);
  });
});

describe('the zip', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-saved-export-'));
    await fs.mkdir(path.join(root, 'data'));
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    await fs.writeFile(path.join(root, 'data', 'family.json'), JSON.stringify({ members: [{ id: 'mia', name: 'Mia', color: '#60a5fa', createdAt: AT, updatedAt: AT }], migrated: true }));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });

  async function entries(zip: Buffer): Promise<{ name: string; date: Date; method: number; data: Buffer }[]> {
    const zipfile = await yauzl.fromBufferPromise(zip, { lazyEntries: true });
    const out: { name: string; date: Date; method: number; data: Buffer }[] = [];
    await new Promise<void>((resolve, reject) => {
      zipfile.on('entry', (entry: yauzl.Entry) => {
        zipfile.openReadStream(entry, (err, stream) => {
          if (err) return reject(err);
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('end', () => {
            out.push({ name: entry.fileName, date: entry.getLastModDate(), method: entry.compressionMethod, data: Buffer.concat(chunks) });
            zipfile.readEntry();
          });
        });
      });
      zipfile.on('end', resolve);
      zipfile.on('error', reject);
      zipfile.readEntry();
    });
    return out;
  }

  it('holds the page first, then a stored picture of every drawing dated when it was drawn; a missing one is left out and counted', async () => {
    const board = (id: string, createdAt: string, authorId?: string) => ({ id, text: '', drawing: HOUSE, createdAt, ...(authorId ? { authorId } : {}) });
    const first = await saveBoardNote(board(ID1, '2026-10-03T15:00:00.000Z', 'mia'), 'auto');
    const second = await saveBoardNote(board(ID2, AT), 'auto');
    const lost = await saveBoardNote(board(ID3, AT), 'auto');
    const typed = await saveBoardNote({ id: '44444444-4444-4444-8444-444444444444', text: 'Tacos <b>Friday</b>?', createdAt: AT }, 'hand');
    await fs.rm(savedNoteLinesPath(ID3)!);

    const stream = composeSavedNotesExport([first, second, lost, typed], 'paper', 'America/Chicago');
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const files = await entries(Buffer.concat(chunks));

    expect(files.map((f) => f.name)).toEqual(['Our notes.html', 'drawings/2026-10-03 1000 Mia.png', 'drawings/2026-12-12 1532 Someone.png']);
    const page = files[0].data.toString('utf8');
    expect(page).toContain('Tacos &lt;b&gt;Friday&lt;/b&gt;?');
    expect(page).toContain('3 notes');
    expect(page).toContain('1 drawing could not be found and was left out.');
    // Pictures are stored as they are; the page is deflated.
    expect(files[0].method).toBe(8);
    expect(files[1].method).toBe(0);
    expect((await sharp(files[1].data).metadata()).format).toBe('png');
    // The file's own date is the household's clock, the same reading as its name.
    expect(files[1].date).toEqual(new Date(2026, 9, 3, 10, 0, 0));
    expect(files[2].date).toEqual(new Date(2026, 11, 12, 15, 32, 6));
  }, 30_000);
});

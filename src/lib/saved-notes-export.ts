import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { ZipArchive } from 'archiver';
import { readConfig } from './config';
import { readFamilyData } from './family-data';
import { householdWords } from './household-words';
import { readSavedNoteDrawing, readSavedNotesIndex } from './saved-notes-data';
import { SavedNotesError } from './saved-notes-errors';
import { renderDrawingPng } from './saved-notes-picture';
import { beforeMonth, exportFileName, sortSaved, yearOf } from './saved-notes-rules';
import { buildScrapbook } from './saved-notes-scrapbook';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { logger } from './logger';
import { wallClockMinutes } from './timezone';
import type { NoteDrawing } from '@/types/notes';
import { DEFAULT_SAVED_NOTE_LOOK, SAVED_NOTE_LOOKS, type SavedNote, type SavedNoteLook } from '@/types/saved-notes';

/**
 * The download: one zip with a picture of every drawing and one page of all
 * the notes.
 *
 *   Our notes.html                     every note, by month, ready to print
 *   drawings/2026-12-12 1532 Mia.png   each drawing, named by when and who
 *
 * Streamed, one picture at a time: a Pi is also drawing its own wall, and a
 * thousand pictures must never sit in memory together.
 */

const log = logger('saved-notes');

/** What a download takes: everything, one household year, or the notes picked. */
export type ExportChoice =
  | { what: 'all' }
  | { what: 'year'; year: number }
  | { what: 'before'; month: string }
  | { what: 'ids'; ids: string[] };

const MAX_EXPORT_IDS = 500;

/** The choice a request's query names, or a refusal. */
export function parseExportChoice(params: URLSearchParams): ExportChoice {
  const bad = () => new SavedNotesError(400, 'savedNotes.badRequest', 'Pick what to download.');
  const what = params.get('what') ?? 'all';
  if (what === 'all') return { what };
  if (what === 'year') {
    const year = Number(params.get('year'));
    if (!Number.isInteger(year) || year < 1970 || year > 9999) throw bad();
    return { what, year };
  }
  if (what === 'before') {
    const month = params.get('month') ?? '';
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad();
    return { what, month };
  }
  if (what === 'ids') {
    const ids = (params.get('ids') ?? '').split(',').filter(Boolean);
    if (ids.length === 0 || ids.length > MAX_EXPORT_IDS) throw bad();
    return { what, ids };
  }
  throw bad();
}

export function parseLook(raw: string | null): SavedNoteLook {
  return SAVED_NOTE_LOOKS.includes(raw as SavedNoteLook) ? (raw as SavedNoteLook) : DEFAULT_SAVED_NOTE_LOOK;
}

/** The saved notes a choice names, oldest first: the order a folder of pictures reads in. */
export function chooseNotes(notes: readonly SavedNote[], choice: ExportChoice, timezone?: string): SavedNote[] {
  const oldestFirst = sortSaved(notes).reverse();
  if (choice.what === 'year') return oldestFirst.filter((n) => yearOf(n, timezone) === choice.year);
  if (choice.what === 'before') return beforeMonth(oldestFirst, choice.month, timezone);
  if (choice.what === 'ids') {
    const picked = new Set(choice.ids);
    return oldestFirst.filter((n) => picked.has(n.id));
  }
  return oldestFirst;
}

export function exportZipName(choice: ExportChoice): string {
  if (choice.what === 'year') return `saved-notes-${choice.year}.zip`;
  if (choice.what === 'before') return `saved-notes-before-${choice.month}.zip`;
  return choice.what === 'ids' ? 'saved-notes-picked.zip' : 'saved-notes-all.zip';
}

/** About what a drawing's picture weighs, from the bytes of its lines (measured: 16.5 KB of lines made a 107 KB picture). */
const pictureBytesFor = (lineBytes: number) => 20_000 + lineBytes * 5.5;

export interface ExportEstimate {
  notes: number;
  drawings: number;
  /** A guess at the zip's size, for "about 45 MB". */
  bytes: number;
  name: string;
}

export function estimateExport(notes: readonly SavedNote[], choice: ExportChoice): ExportEstimate {
  const drawings = notes.filter((n) => n.kind === 'drawing');
  const lines = drawings.reduce((sum, n) => sum + n.bytes, 0);
  const pictures = drawings.reduce((sum, n) => sum + pictureBytesFor(n.bytes), 0);
  // The page carries the font, each drawing's lines once more (deflated to about a third) and the words.
  const page = 110_000 + lines * 0.4 + notes.length * 300;
  return { notes: notes.length, drawings: drawings.length, bytes: Math.round(pictures + page), name: exportZipName(choice) };
}

/** What a request for the download or its estimate resolves to. */
export async function planExport(choice: ExportChoice): Promise<{ notes: SavedNote[]; timezone?: string; estimate: ExportEstimate }> {
  const [index, config] = await Promise.all([readSavedNotesIndex(), readConfig()]);
  const timezone = config.settings?.timezone;
  const notes = chooseNotes(index.notes, choice, timezone);
  return { notes, timezone, estimate: estimateExport(notes, choice) };
}

/**
 * The handwriting font the page carries. Read from the source tree at run
 * time, so the release has to ship its two files (the tarball and the
 * Docker image each copy them into `src/app/fonts`). Missing, the page still
 * opens, in the reader's own cursive.
 */
async function readHandwritingFont(file: 'caveat-variable.woff2' | 'caveat-variable-latin-ext.woff2'): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(path.join(process.cwd(), 'src', 'app', 'fonts', file));
  } catch (error) {
    log.warn('The handwriting font for the notes page is missing', error);
    return undefined;
  }
}

/**
 * An instant as the zip has to be given it, to come out as the household's
 * own day and time. A zip keeps a clock reading and no zone, and the archiver
 * writes the UTC one, so the household's reading is handed over dressed as
 * UTC; the plain instant dated an evening drawing the next day.
 */
function zipDate(instant: Date, timezone?: string): Date {
  return new Date(wallClockMinutes(instant, timezone) * 60_000 + instant.getUTCSeconds() * 1000);
}

/** Stop adding to the zip while this much of it is waiting to be read. */
const BACKLOG_BYTES = 4 * 1024 * 1024;

function entryWritten(archive: ZipArchive): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { archive.off('entry', done); archive.off('error', failed); resolve(); };
    const failed = (err: Error) => { archive.off('entry', done); archive.off('error', failed); reject(err); };
    archive.once('entry', done);
    archive.once('error', failed);
  });
}

async function drained(archive: ZipArchive): Promise<void> {
  while (archive.readableLength > BACKLOG_BYTES && !archive.destroyed) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/**
 * The zip, as a stream that fills while it is read. The page goes first, so
 * it is at the top of the folder; then the drawings, oldest first. A drawing
 * whose lines are missing is left out and counted on the page, never a
 * failed download.
 */
export function composeSavedNotesExport(notes: readonly SavedNote[], look: SavedNoteLook, timezone?: string): Readable {
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', (err) => { archive.destroy(err); });
  archive.on('warning', (err) => { log.warn('The notes download skipped a file', err.message); });

  const fill = async () => {
    const [config, family, words, font, fontExtra] = await Promise.all([
      readConfig(),
      readFamilyData(),
      householdWords('remote'),
      readHandwritingFont('caveat-variable.woff2'),
      readHandwritingFont('caveat-variable-latin-ext.woff2'),
    ]);
    const formattingLocale = config.settings?.formattingLocale || config.settings?.locale || DEFAULT_LOCALE;

    // The page needs every drawing's lines; they are small (a few KB each)
    // next to the pictures, which are made and let go one at a time below.
    const drawings = new Map<string, NoteDrawing>();
    for (const note of notes) {
      if (note.kind !== 'drawing') continue;
      const drawing = await readSavedNoteDrawing(note.id);
      if (drawing) drawings.set(note.id, drawing);
    }
    const missing = notes.filter((n) => n.kind === 'drawing' && !drawings.has(n.id)).length;
    const shown = notes.length - missing;
    const page = buildScrapbook({
      notes,
      drawings,
      colors: new Map(family.members.map((m) => [m.id, m.color])),
      names: new Map(family.members.map((m) => [m.id, m.name])),
      look,
      formattingLocale,
      timezone,
      font,
      fontExtra,
      words: {
        locale: words.locale,
        title: words.t('savedNotes.scrapbook.title'),
        hint: words.t('savedNotes.scrapbook.hint'),
        someone: words.t('notes.someone'),
        drawing: words.t('notes.drawing'),
        count: words.t('savedNotes.scrapbook.count', { count: shown }),
        ...(missing > 0 ? { missing: words.t('savedNotes.scrapbook.missing', { count: missing }) } : {}),
      },
    });
    const pageWritten = entryWritten(archive);
    archive.append(page, { name: `${words.t('savedNotes.scrapbook.fileName')}.html`, date: zipDate(new Date(), timezone) });
    await pageWritten;

    const taken = new Set<string>();
    const someone = words.t('notes.someone');
    for (const note of notes) {
      const drawing = drawings.get(note.id);
      if (!drawing) continue;
      if (archive.destroyed) return;
      const authorName = (note.authorId && family.members.find((m) => m.id === note.authorId)?.name) || note.authorName;
      const png = await renderDrawingPng(drawing, { look, postedAt: note.postedAt, authorName, timezone });
      drawings.delete(note.id);
      const written = entryWritten(archive);
      // Stored, not deflated: a PNG does not shrink. Dated when it was drawn.
      archive.append(png, {
        name: `drawings/${exportFileName({ postedAt: note.postedAt, authorName }, timezone, someone, taken)}`,
        date: zipDate(new Date(Date.parse(note.postedAt) || Date.now()), timezone),
        store: true,
      });
      await written;
      await drained(archive);
    }
    await archive.finalize();
  };
  fill().catch((err) => {
    log.warn('The notes download stopped', err);
    archive.destroy(err instanceof Error ? err : new Error(String(err)));
  });
  return archive;
}

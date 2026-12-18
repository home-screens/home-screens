import { wallClockParts } from './timezone';
import { clampText } from './text-length';
import { SAVED_NOTES_LIMITS, type SavedNote, type SavedNotesIndex } from '@/types/saved-notes';
import type { Note } from '@/types/notes';

/**
 * What Saved means, as pure functions: whether drawings are kept, how full
 * the store is, how the notes group by month, which ones a clear-out takes
 * and what a downloaded picture is called. The hub, the phone and the editor
 * all read these, so a rule cannot hold on one surface and not another.
 */

/** Keep every drawing made on the wall. Absent means on. */
export function keepsDrawings(index: Pick<SavedNotesIndex, 'keepDrawings'>): boolean {
  return index.keepDrawings !== false;
}

/** Bytes of UTF-8 a piece of text takes, the same on the hub and on the phone. */
export function textBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function usedBytes(notes: readonly Pick<SavedNote, 'bytes'>[]): number {
  let total = 0;
  for (const note of notes) total += note.bytes;
  return total;
}

export type SavedFullness = 'ok' | 'nearly' | 'full';

/** How full a store with this many notes and bytes is, against either limit. */
function fullnessOf(count: number, bytes: number): SavedFullness {
  const share = Math.max(bytes / SAVED_NOTES_LIMITS.maxBytes, count / SAVED_NOTES_LIMITS.maxNotes);
  if (share >= 1) return 'full';
  return share >= SAVED_NOTES_LIMITS.nearlyFull ? 'nearly' : 'ok';
}

export function fullness(index: Pick<SavedNotesIndex, 'notes'>): SavedFullness {
  return fullnessOf(index.notes.length, usedBytes(index.notes));
}

/** What a drawing is taken to cost before any has been saved. */
const TYPICAL_DRAWING_BYTES = 8 * 1024;

/**
 * About how many more drawings fit ("room for about 2,000 more"), from the
 * average size of the ones already saved, rounded down to a number a person
 * would say: nearest hundred above a thousand, nearest ten above a hundred.
 */
export function roomFor(index: Pick<SavedNotesIndex, 'notes'>): number {
  const drawings = index.notes.filter((n) => n.kind === 'drawing');
  const average = drawings.length > 0 ? usedBytes(drawings) / drawings.length : TYPICAL_DRAWING_BYTES;
  const byBytes = Math.floor((SAVED_NOTES_LIMITS.maxBytes - usedBytes(index.notes)) / Math.max(1, average));
  const room = Math.max(0, Math.min(byBytes, SAVED_NOTES_LIMITS.maxNotes - index.notes.length));
  if (room >= 1000) return Math.floor(room / 100) * 100;
  if (room >= 100) return Math.floor(room / 10) * 10;
  return room;
}

function postedMs(note: Pick<SavedNote, 'postedAt'>): number {
  const at = Date.parse(note.postedAt);
  return Number.isNaN(at) ? 0 : at;
}

/** Newest first, by when each went up on the board. */
export function sortSaved<T extends Pick<SavedNote, 'postedAt'>>(notes: readonly T[]): T[] {
  return [...notes].sort((a, b) => postedMs(b) - postedMs(a));
}

/** The household month a note went up in, as `YYYY-MM`. */
function monthOf(note: Pick<SavedNote, 'postedAt'>, timezone?: string): string {
  return wallClockParts(new Date(postedMs(note)), timezone).isoDate.slice(0, 7);
}

export interface SavedMonthGroup<T> {
  /** `YYYY-MM` in the household's zone. */
  month: string;
  notes: T[];
}

/** Saved notes by the household month they were posted in: newest month first, newest note first inside it. */
export function groupByMonth<T extends Pick<SavedNote, 'postedAt'>>(notes: readonly T[], timezone?: string): SavedMonthGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const note of sortSaved(notes)) {
    const month = monthOf(note, timezone);
    const list = groups.get(month);
    if (list) list.push(note);
    else groups.set(month, [note]);
  }
  return [...groups.entries()].map(([month, list]) => ({ month, notes: list }));
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonth(value: unknown): value is string {
  return typeof value === 'string' && MONTH_RE.test(value);
}

/** What "Clear out older notes" takes: everything posted before the first day of `month` (`YYYY-MM`). */
export function beforeMonth<T extends Pick<SavedNote, 'postedAt'>>(notes: readonly T[], month: string, timezone?: string): T[] {
  return notes.filter((note) => monthOf(note, timezone) < month);
}

/** The household year a note went up in. */
export function yearOf(note: Pick<SavedNote, 'postedAt'>, timezone?: string): number {
  return Number(monthOf(note, timezone).slice(0, 4));
}

/**
 * How a board note stands against Saved: no copy, a copy that matches, or a
 * copy of the words as they were before an edit ("Save again").
 */
export type SavedState = 'none' | 'saved' | 'changed';

export function savedState(note: Pick<Note, 'text' | 'drawing'>, saved: Pick<SavedNote, 'kind' | 'text'> | undefined): SavedState {
  if (!saved) return 'none';
  if (note.drawing) return 'saved';
  return saved.text === note.text ? 'saved' : 'changed';
}

/** The drawings on the board (live or gone) that have no copy yet: what the first start after the update copies in. */
export function drawingsToBackfill<T extends Pick<Note, 'id' | 'drawing'>>(boardNotes: readonly T[], index: Pick<SavedNotesIndex, 'notes'>): T[] {
  const have = new Set(index.notes.map((n) => n.id));
  return boardNotes.filter((n) => n.drawing && !have.has(n.id));
}

/** Characters no computer's folder takes in a file name, and the control characters. */
const UNSAFE_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

const MAX_FILE_NAME_PERSON = 40;

/** A person's name as part of a file name: nothing a folder refuses, no leading dots, 40 characters at most. */
function fileNamePerson(name: string): string {
  const cleaned = name.replace(UNSAFE_NAME_CHARS, ' ').replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '');
  return clampText(cleaned, MAX_FILE_NAME_PERSON).trim();
}

/** `2026-12-12 1532`: the household's day and clock, so a folder of pictures sorts by when they were drawn. */
function fileNameStamp(postedAt: string, timezone?: string): string {
  const clock = wallClockParts(new Date(Date.parse(postedAt) || 0), timezone);
  const hh = String(Math.floor(clock.minuteOfDay / 60)).padStart(2, '0');
  const mm = String(clock.minuteOfDay % 60).padStart(2, '0');
  return `${clock.isoDate} ${hh}${mm}`;
}

/**
 * The file name of one downloaded drawing: `2026-12-12 1532 Mia.png`.
 * `someone` stands in when nobody is named. `taken` holds the names already
 * given out in this download (lower case); a clash gets " (2)", " (3)".
 */
export function exportFileName(
  note: Pick<SavedNote, 'postedAt' | 'authorName'>,
  timezone: string | undefined,
  someone: string,
  taken: Set<string>,
): string {
  const who = fileNamePerson(note.authorName ?? '') || fileNamePerson(someone) || 'note';
  const base = `${fileNameStamp(note.postedAt, timezone)} ${who}`;
  let name = `${base}.png`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).png`;
  taken.add(name.toLowerCase());
  return name;
}

/** One month a clear-out can stop at: everything saved before it goes. */
export interface ClearOutChoice {
  /** `YYYY-MM`: notes from before this month are deleted. */
  month: string;
  /** How many notes that deletes. */
  count: number;
  /** The oldest and newest months that lose notes, for "from June 2025 to February 2026". */
  from: string;
  to: string;
}

/**
 * The months a clear-out can stop at, newest first, from the per-month
 * counts the hub sends. The oldest month is never one: nothing was saved
 * before it. Both the phone's sheet and the editor's dialog offer exactly
 * these, so the count each shows is the count the hub deletes.
 */
export function clearOutChoices(months: readonly { month: string; count: number }[]): ClearOutChoice[] {
  const oldestFirst = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const choices: ClearOutChoice[] = [];
  let count = 0;
  for (let i = 1; i < oldestFirst.length; i++) {
    count += oldestFirst[i - 1].count;
    choices.push({ month: oldestFirst[i].month, count, from: oldestFirst[0].month, to: oldestFirst[i - 1].month });
  }
  return choices.reverse();
}

/** The years that hold saved notes, newest first, for the download's "2026" choice. */
export function savedYears(months: readonly { month: string }[]): number[] {
  return [...new Set(months.map((m) => Number(m.month.slice(0, 4))))].sort((a, b) => b - a);
}

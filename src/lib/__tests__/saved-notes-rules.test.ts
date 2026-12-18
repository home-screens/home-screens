import { describe, expect, it } from 'vitest';
import {
  clearOutChoices,
  savedYears,
  beforeMonth, drawingsToBackfill, exportFileName, fullness, groupByMonth, keepsDrawings,
  roomFor, savedState,
} from '@/lib/saved-notes-rules';
import { mergeRestore, removeBefore, removeIds, saveFromBoard, setKeepDrawings } from '@/lib/saved-notes-actions';
import { SavedNotesError } from '@/lib/saved-notes-errors';
import { SAVED_NOTES_LIMITS, type SavedNote, type SavedNotesIndex } from '@/types/saved-notes';
import type { Note } from '@/types/notes';

const saved = (id: string, postedAt: string, over: Partial<SavedNote> = {}): SavedNote => ({
  id, kind: 'drawing', text: '', postedAt, savedAt: postedAt, how: 'auto', bytes: 8000, ...over,
});
const boardNote = (id: string, over: Partial<Note> = {}): Note => ({
  id, text: 'Dentist at 3', pinned: false, important: false, life: '1d',
  createdAt: '2026-12-12T21:32:00.000Z', updatedAt: '2026-12-12T21:32:00.000Z', expiresAt: null, ...over,
});
const HOUSE = { lines: [{ c: 'ink' as const, w: 0 as const, p: [100, 600, 100, 300, 400, 300] }] };
const NOW = new Date('2026-12-13T10:00:00.000Z');

describe('keepsDrawings', () => {
  it('is on unless switched off', () => {
    expect(keepsDrawings({})).toBe(true);
    expect(keepsDrawings({ keepDrawings: true })).toBe(true);
    expect(keepsDrawings({ keepDrawings: false })).toBe(false);
  });
});

describe('fullness and room', () => {
  it('goes nearly full at 80% of either limit and full at all of it', () => {
    const many = (n: number) => ({ notes: Array.from({ length: n }, (_, i) => saved(`n${i}`, NOW.toISOString(), { bytes: 0 })) });
    const big = (bytes: number) => ({ notes: [saved('a', NOW.toISOString(), { bytes })] });
    expect(fullness(big(1000))).toBe('ok');
    expect(fullness(many(SAVED_NOTES_LIMITS.maxNotes * 0.8))).toBe('nearly');
    expect(fullness(big(SAVED_NOTES_LIMITS.maxBytes * 0.8))).toBe('nearly');
    expect(fullness(many(SAVED_NOTES_LIMITS.maxNotes))).toBe('full');
    expect(fullness(big(SAVED_NOTES_LIMITS.maxBytes))).toBe('full');
  });

  it('says about how many more drawings fit, from the average of the ones saved, as a round number', () => {
    // 40 MB of room at 16 KB a drawing is 2,559 more: said as 2,500.
    const notes = [saved('a', NOW.toISOString(), { bytes: 16 * 1024 })];
    expect(roomFor({ notes })).toBe(2500);
    // Never more than the count limit leaves.
    expect(roomFor({ notes: [saved('a', NOW.toISOString(), { bytes: 10 })] })).toBe(9900);
    expect(roomFor({ notes: [saved('a', NOW.toISOString(), { bytes: SAVED_NOTES_LIMITS.maxBytes })] })).toBe(0);
  });
});

describe('months in the household zone', () => {
  // 04:30 UTC on 1 December is still 30 November in Chicago.
  const late = saved('late', '2026-12-01T04:30:00.000Z');
  const dec = saved('dec', '2026-12-12T21:32:00.000Z');
  const oct = saved('oct', '2026-10-03T15:00:00.000Z');

  it('groups by the household month, newest first', () => {
    const groups = groupByMonth([oct, late, dec], 'America/Chicago');
    expect(groups.map((g) => [g.month, g.notes.map((n) => n.id)])).toEqual([
      ['2026-12', ['dec']], ['2026-11', ['late']], ['2026-10', ['oct']],
    ]);
    expect(groupByMonth([late], 'UTC')[0].month).toBe('2026-12');
  });

  it('clears out everything before the first day of the month, and nothing in it', () => {
    expect(beforeMonth([oct, late, dec], '2026-12', 'America/Chicago').map((n) => n.id)).toEqual(['oct', 'late']);
    expect(beforeMonth([oct, late, dec], '2026-12', 'UTC').map((n) => n.id)).toEqual(['oct']);
    expect(beforeMonth([oct, late, dec], '2026-10', 'UTC')).toEqual([]);
  });
});

describe('savedState', () => {
  it('tells a copy that matches from one whose words were edited since', () => {
    expect(savedState(boardNote('a'), undefined)).toBe('none');
    expect(savedState(boardNote('a'), { kind: 'text', text: 'Dentist at 3' })).toBe('saved');
    expect(savedState(boardNote('a', { text: 'Dentist at 4' }), { kind: 'text', text: 'Dentist at 3' })).toBe('changed');
    expect(savedState(boardNote('a', { text: '', drawing: HOUSE }), { kind: 'drawing', text: '' })).toBe('saved');
  });
});

describe('drawingsToBackfill', () => {
  it('names the drawings on the board with no copy yet', () => {
    const board = [boardNote('typed'), boardNote('kept', { text: '', drawing: HOUSE }), boardNote('new', { text: '', drawing: HOUSE })];
    expect(drawingsToBackfill(board, { notes: [saved('kept', NOW.toISOString())] }).map((n) => n.id)).toEqual(['new']);
  });
});

describe('exportFileName', () => {
  const at = '2026-12-12T21:32:00.000Z';
  it('is the household day and clock, then who', () => {
    expect(exportFileName({ postedAt: at, authorName: 'Mia' }, 'America/Chicago', 'Someone', new Set())).toBe('2026-12-12 1532 Mia.png');
    expect(exportFileName({ postedAt: at }, 'UTC', 'Someone', new Set())).toBe('2026-12-12 2132 Someone.png');
  });

  it('numbers a clash, whatever the case', () => {
    const taken = new Set<string>();
    expect(exportFileName({ postedAt: at, authorName: 'Mia' }, 'UTC', 'Someone', taken)).toBe('2026-12-12 2132 Mia.png');
    expect(exportFileName({ postedAt: at, authorName: 'MIA' }, 'UTC', 'Someone', taken)).toBe('2026-12-12 2132 MIA (2).png');
    expect(exportFileName({ postedAt: at, authorName: 'Mia' }, 'UTC', 'Someone', taken)).toBe('2026-12-12 2132 Mia (3).png');
  });

  it('keeps a name from reaching outside its folder', () => {
    const named = (authorName: string) => exportFileName({ postedAt: at, authorName }, 'UTC', 'Someone', new Set());
    expect(named('../../etc/passwd')).toBe('2026-12-12 2132 etc passwd.png');
    expect(named('A/B\\C:D*E?F"G<H>I|J')).toBe('2026-12-12 2132 A B C D E F G H I J.png');
    expect(named('x'.repeat(80))).toBe(`2026-12-12 2132 ${'x'.repeat(40)}.png`);
    expect(exportFileName({ postedAt: at, authorName: '..' }, 'UTC', 'Someone', new Set())).toBe('2026-12-12 2132 Someone.png');
  });
});

describe('saveFromBoard', () => {
  const empty: SavedNotesIndex = { notes: [] };

  it('copies a drawing with its author, the name of the day and its size', () => {
    const { index, saved: copy } = saveFromBoard(empty, boardNote('d', { text: '', drawing: HOUSE, authorId: 'mia' }), 'Mia', 'auto', NOW);
    expect(copy).toEqual({
      id: 'd', kind: 'drawing', text: '', authorId: 'mia', authorName: 'Mia',
      postedAt: '2026-12-12T21:32:00.000Z', savedAt: NOW.toISOString(), how: 'auto', bytes: JSON.stringify(HOUSE).length,
    });
    expect(index.notes).toEqual([copy]);
  });

  it('replaces the copy when a note is saved again, in place', () => {
    const first = saveFromBoard({ notes: [saved('x', NOW.toISOString())] }, boardNote('t'), undefined, 'hand', NOW).index;
    const again = saveFromBoard({ notes: [...first.notes, saved('y', NOW.toISOString())] }, boardNote('t', { text: 'Dentist at 4' }), undefined, 'hand', NOW).index;
    expect(again.notes.map((n) => n.id)).toEqual(['x', 't', 'y']);
    expect(again.notes[1].text).toBe('Dentist at 4');
  });

  it('refuses when full, and never drops a saved note to make room', () => {
    const fullByBytes: SavedNotesIndex = { notes: [saved('big', NOW.toISOString(), { bytes: SAVED_NOTES_LIMITS.maxBytes })] };
    expect(() => saveFromBoard(fullByBytes, boardNote('t'), undefined, 'hand', NOW)).toThrow(SavedNotesError);
    const fullByCount: SavedNotesIndex = { notes: Array.from({ length: SAVED_NOTES_LIMITS.maxNotes }, (_, i) => saved(`n${i}`, NOW.toISOString(), { bytes: 1 })) };
    try {
      saveFromBoard(fullByCount, boardNote('t'), undefined, 'hand', NOW);
      expect.unreachable();
    } catch (error) {
      expect((error as SavedNotesError).code).toBe('savedNotes.full');
    }
    // Saving again a note already there takes no new place.
    expect(saveFromBoard(fullByCount, boardNote('n3'), undefined, 'hand', NOW).index.notes).toHaveLength(SAVED_NOTES_LIMITS.maxNotes);
  });
});

describe('removing and the switch', () => {
  const index: SavedNotesIndex = { notes: [saved('oct', '2026-10-03T15:00:00.000Z'), saved('dec', '2026-12-12T21:32:00.000Z')] };

  it('deletes by id and hands back the same index when nothing went', () => {
    expect(removeIds(index, ['oct', 'nope']).notes.map((n) => n.id)).toEqual(['dec']);
    expect(removeIds(index, ['nope'])).toBe(index);
  });

  it('clears out before a month and refuses anything that is not one', () => {
    expect(removeBefore(index, '2026-11', 'UTC').notes.map((n) => n.id)).toEqual(['dec']);
    expect(() => removeBefore(index, '2026-13', 'UTC')).toThrow(SavedNotesError);
    expect(() => removeBefore(index, 'last year', 'UTC')).toThrow(SavedNotesError);
  });

  it('writes the switch down the first time and skips a change that is none', () => {
    expect(setKeepDrawings(index, false).keepDrawings).toBe(false);
    expect(setKeepDrawings(index, true).keepDrawings).toBe(true);
    const off = { ...index, keepDrawings: false };
    expect(setKeepDrawings(off, false)).toBe(off);
    expect(() => setKeepDrawings(index, 'yes')).toThrow(SavedNotesError);
  });
});

describe('mergeRestore', () => {
  it('adds what the backup carries and keeps what the hub has that the backup lacks', () => {
    const hub: SavedNotesIndex = { backfilledAt: 'then', notes: [saved('both', '2026-10-03T15:00:00.000Z', { authorName: 'Old' }), saved('mine', '2026-12-12T21:32:00.000Z')] };
    const backup: SavedNotesIndex = { keepDrawings: false, notes: [saved('both', '2026-10-03T15:00:00.000Z', { authorName: 'New' }), saved('theirs', '2026-09-01T10:00:00.000Z')] };
    const merged = mergeRestore(hub, backup);
    expect(merged.notes.map((n) => n.id)).toEqual(['both', 'mine', 'theirs']);
    // Where both hold a note, the backup's copy wins.
    expect(merged.notes[0].authorName).toBe('New');
    expect(merged.keepDrawings).toBe(false);
    expect(merged.backfilledAt).toBe('then');
  });

  it('leaves the switch alone when the backup says nothing about it', () => {
    expect(mergeRestore({ keepDrawings: false, notes: [] }, { notes: [] })).toEqual({ keepDrawings: false, notes: [] });
    expect(mergeRestore({ notes: [] }, { notes: [] })).toEqual({ notes: [] });
  });
});

describe('clearOutChoices', () => {
  const months = [
    { month: '2026-12', count: 4 },
    { month: '2026-10', count: 10 },
    { month: '2026-02', count: 6 },
    { month: '2025-06', count: 5 },
  ];

  it('offers every month but the oldest, newest first, with what each would delete', () => {
    expect(clearOutChoices(months)).toEqual([
      { month: '2026-12', count: 21, from: '2025-06', to: '2026-10' },
      { month: '2026-10', count: 11, from: '2025-06', to: '2026-02' },
      { month: '2026-02', count: 5, from: '2025-06', to: '2025-06' },
    ]);
  });

  it('counts what removeBefore then removes', () => {
    const notes = months.flatMap(({ month, count }) => Array.from({ length: count }, (_, i) => ({ id: `${month}-${i}`, postedAt: `${month}-15T12:00:00.000Z` })));
    for (const choice of clearOutChoices(months)) {
      expect(beforeMonth(notes, choice.month, 'UTC')).toHaveLength(choice.count);
    }
  });

  it('has nothing to offer when everything is from one month, or nothing is saved', () => {
    expect(clearOutChoices([{ month: '2026-12', count: 9 }])).toEqual([]);
    expect(clearOutChoices([])).toEqual([]);
  });
});

describe('savedYears', () => {
  it('lists each year once, newest first', () => {
    expect(savedYears([{ month: '2025-06' }, { month: '2026-12' }, { month: '2026-02' }])).toEqual([2026, 2025]);
  });
});

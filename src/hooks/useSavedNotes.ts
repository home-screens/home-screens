'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { removeBefore, removeIds } from '@/lib/saved-notes-actions';
import type { SavedNotesSummary } from '@/lib/saved-notes-api';
import { loadSavedNotesPage, sendKeepDrawings, sendRemoveSaved } from '@/lib/saved-notes-client';
import type { SavedNoteWithDrawing } from '@/types/saved-notes';

/**
 * Data and actions behind a Saved page, on the phone and in the editor: the
 * saved notes a page at a time, how full Saved is, the switch, and deleting.
 *
 * The switch and a delete show at once, through the store's own actions
 * (`saved-notes-actions.ts`), and are put right from the hub's answer. A
 * change the hub turns down is undone and `onError` hears why.
 */
export function useSavedNotes({ timezone, fallback, onError }: {
  /** The household's zone, for clearing out by month before the hub answers. */
  timezone?: string;
  /** The sentence for a failure the hub gave no reason for. */
  fallback: string;
  onError: (error: unknown) => void;
}) {
  const [summary, setSummary] = useState<SavedNotesSummary | null>(null);
  const [notes, setNotes] = useState<SavedNoteWithDrawing[]>([]);
  const [next, setNext] = useState<number | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // A reload that starts while an older one is still out wins.
  const generation = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const reload = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const page = await loadSavedNotesPage(0, fallback);
      if (mine !== generation.current) return;
      const { notes: first, next: after, ...rest } = page;
      setSummary(rest);
      setNotes(first);
      setNext(after);
      setLoaded(true);
      setLoadError(false);
    } catch {
      if (mine === generation.current) setLoadError(true);
    }
  }, [fallback]);

  useEffect(() => { void reload(); }, [reload]);

  const loadMore = useCallback(async () => {
    if (next === undefined || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    try {
      const page = await loadSavedNotesPage(next, fallback);
      if (mine !== generation.current) return;
      const { notes: more, next: after, ...rest } = page;
      setSummary(rest);
      setNotes((current) => {
        const have = new Set(current.map((n) => n.id));
        return [...current, ...more.filter((n) => !have.has(n.id))];
      });
      setNext(after);
    } catch (error) {
      onErrorRef.current(error);
    } finally {
      setLoadingMore(false);
    }
  }, [next, loadingMore, fallback]);

  const setKeepDrawings = useCallback(async (on: boolean) => {
    setSummary((current) => (current ? { ...current, keepDrawings: on } : current));
    try {
      setSummary(await sendKeepDrawings(on, fallback));
    } catch (error) {
      setSummary((current) => (current ? { ...current, keepDrawings: !on } : current));
      onErrorRef.current(error);
    }
  }, [fallback]);

  /** Resolves to how many went, or null when the hub turned it down. */
  const remove = useCallback(async (what: { ids: string[] } | { before: string }): Promise<number | null> => {
    const before = notes;
    setNotes((current) => {
      const index = { notes: current };
      return ('ids' in what ? removeIds(index, what.ids) : removeBefore(index, what.before, timezone)).notes as SavedNoteWithDrawing[];
    });
    try {
      const { removed, ...rest } = await sendRemoveSaved(what, fallback);
      setSummary(rest);
      // A clear-out can empty the pages already loaded while older ones wait on the hub.
      if ('before' in what || notes.length - removed < 12) void reload();
      return removed;
    } catch (error) {
      setNotes(before);
      onErrorRef.current(error);
      return null;
    }
  }, [notes, timezone, fallback, reload]);

  return { summary, notes, loaded, loadError, retry: reload, hasMore: next !== undefined, loadingMore, loadMore, setKeepDrawings, remove };
}

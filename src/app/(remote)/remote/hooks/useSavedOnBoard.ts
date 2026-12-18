'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslate } from '@/i18n';
import { refusalText } from '@/lib/hub-request';
import { loadSavedBoardSummary, sendSaveBoardNote } from '@/lib/saved-notes-client';
import type { SavedState } from '@/lib/saved-notes-rules';
import { showToast } from '../remote-toast';

/**
 * Which notes on the board have a copy in Saved, for the Board page's
 * buttons: `saved` when the copy matches, `changed` when the words were
 * edited since. Asked again whenever `signature` changes (a note posted,
 * edited or gone), since a drawing posted on the wall is saved by the hub
 * itself. `keep` saves one by hand.
 */
export function useSavedOnBoard(signature: string) {
  const t = useTranslate('core');
  const [states, setStates] = useState<ReadonlyMap<string, SavedState>>(new Map());
  const fallback = t('refusals.saveFailed');
  const asked = useRef(0);

  useEffect(() => {
    const mine = ++asked.current;
    loadSavedBoardSummary(fallback).then(
      (summary) => { if (mine === asked.current) setStates(new Map(summary.onBoard.map((row) => [row.id, row.state]))); },
      () => { /* the buttons read as not saved; saving again is harmless */ },
    );
  }, [signature, fallback]);

  const keep = useCallback(async (noteId: string) => {
    try {
      await sendSaveBoardNote(noteId, fallback);
      asked.current++;
      setStates((current) => new Map(current).set(noteId, 'saved'));
      showToast(t('savedNotes.board.kept'));
    } catch (error) {
      showToast(refusalText(error, t, 'refusals.saveFailed', 'refusals.hubUnreachable'), 'error');
    }
  }, [fallback, t]);

  const stateOf = useCallback((noteId: string): SavedState => states.get(noteId) ?? 'none', [states]);
  return { stateOf, keep };
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import type { TodoList } from '@/types/todos';
import { editorFetch } from '@/lib/editor-fetch';
import { phoneTodoListsUrl } from '@/lib/fetch-keys';

/**
 * The family's lists, read once for a place that only offers them as a
 * choice (Meal settings' "Other things to buy"), not the Lists tab's polled
 * session. `null` until the hub has answered; a read that fails leaves what
 * was there. `reload` asks again, for a sheet opened later.
 */
export function useTodoListChoices(enabled: boolean): { lists: TodoList[] | null; reload: () => void } {
  const [lists, setLists] = useState<TodoList[] | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void (async () => {
      try {
        const res = await editorFetch(phoneTodoListsUrl());
        if (!res.ok) return;
        const json = (await res.json()) as { lists?: TodoList[] };
        if (live && Array.isArray(json.lists)) setLists(json.lists);
      } catch {
        // Offline: the choice is simply not offered yet.
      }
    })();
    return () => { live = false; };
  }, [enabled, asked]);
  const reload = useCallback(() => setAsked((n) => n + 1), []);
  return { lists, reload };
}

'use client';

import { useCallback } from 'react';
import { isCalendarReadUrl } from '@/lib/calendar-sources';
import { displayCache } from '@/lib/display-cache';
import { displayFetch } from '@/lib/display-fetch';
import { grownUpFetch, isGrownUpCancelled } from '@/lib/grown-up-client';
import { hideRequestBody } from '@/lib/hidden-events';
import type { CalendarEvent } from '@/types/config';
import type { HiddenEvent, HiddenEventScope } from '@/types/hidden-events';
import type { WallRemoveResult } from './useWallCalendarAdding';

/** How a Hide pressed on the wall ended: `id` names what was hidden, for its Undo. */
export type WallHideResult = { ok: true; id: string } | Exclude<WallRemoveResult, { ok: true }>;

/**
 * Hiding an event from the wall's event sheet, and taking that back. The
 * calendar the event is on is never touched: the hub just leaves it out of
 * every calendar answer. `why` is what the grown-up pad says, in a home that
 * asks for the code before an event is removed.
 */
export function useWallHideEvent(): {
  hide: (event: CalendarEvent, scope: HiddenEventScope, why: string) => Promise<WallHideResult>;
  showAgain: (id: string) => Promise<boolean>;
} {
  const hide = useCallback(async (event: CalendarEvent, scope: HiddenEventScope, why: string): Promise<WallHideResult> => {
    try {
      const res = await grownUpFetch(displayFetch, why)('/api/calendar/hidden', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(hideRequestBody(event, scope)),
      });
      const body = await res.json().catch(() => null) as { hidden?: HiddenEvent } | null;
      if (!res.ok || !body?.hidden) return { ok: false, body };
      // The hub moved the calendar revision; read now rather than at the next beat.
      displayCache.refreshWhere(isCalendarReadUrl);
      return { ok: true, id: body.hidden.id };
    } catch (err) {
      return isGrownUpCancelled(err) ? { ok: false, cancelled: true } : { ok: false, unreachable: true };
    }
  }, []);

  const showAgain = useCallback(async (id: string): Promise<boolean> => {
    try {
      const res = await displayFetch(`/api/calendar/hidden/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) displayCache.refreshWhere(isCalendarReadUrl);
      return res.ok;
    } catch {
      return false;
    }
  }, []);

  return { hide, showAgain };
}

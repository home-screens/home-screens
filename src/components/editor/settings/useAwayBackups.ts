'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { useEditorStore } from '@/stores/editor-store';
import type { AwayOverviewAnswer } from '@/lib/away-backup';

const URL = '/api/remote-access/backups';

/** What asking to get ready or to switch on answered: the code to show, or the hub's refusal code. */
export type AwayTurnOn = { ok: true; recoveryCode: string | null } | { ok: false; code: string };

export interface AwayBackups {
  /** Null until the hub has answered, and on a hub that does not offer Home Screens Plus. */
  overview: AwayOverviewAnswer | null;
  /** The first ask is over, answered or not, so a page can wait for it and draw once. */
  settled: boolean;
  refresh: () => Promise<void>;
  /** Run the checks and fetch the recovery code to show. Switches nothing on. */
  prepare: () => Promise<AwayTurnOn>;
  turnOn: () => Promise<AwayTurnOn>;
  /** Null when it is off, else the hub's refusal code. */
  turnOff: () => Promise<string | null>;
}

async function put(body: Record<string, boolean>): Promise<AwayTurnOn> {
  try {
    const res = await editorFetch(URL, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, code: typeof data?.code === 'string' ? data.code : 'failed' };
    return { ok: true, recoveryCode: typeof data?.recoveryCode === 'string' ? data.recoveryCode : null };
  } catch (err) {
    return { ok: false, code: isSessionExpired(err) ? 'signedOut' : 'awayBackup.unreachable' };
  }
}

/**
 * Backups kept with Home Screens Plus, for Settings > Backups & data. A hub
 * that does not offer Plus is never asked, so nothing of it shows there.
 */
export function useAwayBackups(): AwayBackups {
  const offered = useEditorStore((s) => s.remoteAccessOffered);
  const [overview, setOverview] = useState<AwayOverviewAnswer | null>(null);
  const [settled, setSettled] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!offered) return;
    try {
      const res = await editorFetch(URL);
      if (!res.ok) return;
      const next = (await res.json()) as AwayOverviewAnswer;
      if (mounted.current) setOverview(next);
    } catch {
      // Left as it was: the tile says when Plus could not be reached, from the hub's own answer.
    } finally {
      if (mounted.current) setSettled(true);
    }
  }, [offered]);

  useEffect(() => { void refresh(); }, [refresh]);

  const prepare = useCallback(() => put({ prepare: true }), []);
  const turnOn = useCallback(async () => {
    const answer = await put({ on: true });
    if (answer.ok) await refresh();
    return answer;
  }, [refresh]);
  const turnOff = useCallback(async () => {
    const answer = await put({ on: false });
    if (answer.ok) await refresh();
    return answer.ok ? null : answer.code;
  }, [refresh]);

  return { overview: offered ? overview : null, settled: settled || !offered, refresh, prepare, turnOn, turnOff };
}

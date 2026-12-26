'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { sharedStateStore } from '@/lib/shared-state-store';
import { providerHealthStore, type ProviderHealthEntry } from '@/lib/provider-health-store';
import { useDisplaySharedState, type DisplaySharedState } from '@/hooks/useDisplaySharedState';
import type { SharedStateEntry } from '@/lib/shared-state-types';
import { FAMILY_STATE_KEY_LIST } from '@/lib/family-state';
import { NOTES_STATE_KEYS } from '@/lib/notes-state';
import { SYSTEM_STATE_KEY_LIST } from '@/lib/system-state';

/** Where the live values came from: drives source-aware copy (the bus
 *  inspector's banner) and nothing else; verdict math is source-agnostic. */
export type SharedStateSource = 'display' | 'editor';

export interface EditorSharedState extends DisplaySharedState {
  /** null when neither source has anything trustworthy (neutral verdicts). */
  source: SharedStateSource | null;
}

/**
 * Live shared-state values for the editor's verdict chips, value hints, and
 * bus inspector: the selected display's last-reported snapshot when it is
 * fresh, otherwise the editor tab's OWN bus.
 *
 * The local fallback exists because `EditorStateProviderLayer` mounts every
 * plugin's `stateProvider` in the editor itself, so with zero displays
 * running (a dev server, or a fresh install being configured), authoring a
 * condition still produces live values in-tab and the whole loop is visible
 * immediately. A fresh display snapshot wins because the wall display is
 * ground truth for "why is my module hidden right now"; the editor bus is a
 * stand-in, not a second authority.
 *
 * The local view mirrors what display heartbeats report, tombstones included:
 * an entry with `staleAt` set is KEPT, because the display's own evaluation
 * still sees it for the 15s grace window. Consumers distinguish it by
 * `staleAt` and badge the value as no longer updating.
 *
 * An EMPTY local bus (or one holding only the notes board's counts, the
 * family's birthdays and the computer's own readings, which every editor
 * publishes) still never counts as a source: `states` stays null so
 * an offline display keeps rendering neutral verdicts, never a confident
 * "unmet" conjured from a bus nothing publishes to (a verdict is never
 * confident on state nobody is sending). A bus holding only tombstones is not that
 * case: those are the values the display is evaluating against right now, and
 * they drop out on their own once the TTL reaps them.
 */
export function useEditorSharedState(
  displayId: string | null,
  enabled = true,
): EditorSharedState {
  const display = useDisplaySharedState(displayId, enabled);

  const subscribe = useCallback(
    (onStoreChange: () => void) => (enabled ? sharedStateStore.subscribe(onStoreChange) : () => {}),
    [enabled],
  );
  const getSnapshot = useCallback(
    () => (enabled ? sharedStateStore.snapshot() : EMPTY_BUS),
    [enabled],
  );
  const localRaw = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);

  // The editor tab's own provider-health store, fed by editor-mounted
  // providers (EditorStateProviderLayer). Same subscribe/snapshot posture as
  // the local bus above; disabled polling short-circuits to an empty map.
  const healthSubscribe = useCallback(
    (onStoreChange: () => void) => (enabled ? providerHealthStore.subscribe(onStoreChange) : () => {}),
    [enabled],
  );
  const healthGetSnapshot = useCallback(
    () => (enabled ? providerHealthStore.snapshot() : EMPTY_HEALTH),
    [enabled],
  );
  const localHealthRaw = useSyncExternalStore(healthSubscribe, healthGetSnapshot, serverHealthSnapshot);
  const localHealth = useMemo(() => {
    const out: Record<string, ProviderHealthEntry> = {};
    for (const [id, entry] of localHealthRaw) out[id] = entry;
    return out;
  }, [localHealthRaw]);

  // `snapshot()` is referentially stable between bus changes, so this memo
  // recomputes only when something actually published/cleared.
  const local = useMemo(() => {
    const entries: Record<string, SharedStateEntry> = {};
    const states = new Map<string, SharedStateEntry>();
    let reportedAt: number | null = null;
    for (const [key, entry] of localRaw) {
      // Tombstoned entries are kept, not skipped. The display's own evaluation
      // path (useSharedStateKeys → evaluateVisibility) still sees them for the
      // 15s grace window, so dropping them here made the editor's verdict
      // disagree with the screen the user is looking at. Consumers distinguish
      // them via `staleAt` and badge the value instead.
      entries[key] = entry;
      states.set(key, entry);
      if (reportedAt === null || entry.updatedAt > reportedAt) reportedAt = entry.updatedAt;
    }
    // The notes board's counts, the family's birthdays and the computer's own
    // readings are on every editor's bus, set up or not, so they say nothing about whether anything
    // is sending state here. A bus holding only those is still no source: the
    // verdicts stay neutral.
    let sending = false;
    for (const key of states.keys()) {
      if (!ALWAYS_PUBLISHED_KEYS.has(key)) {
        sending = true;
        break;
      }
    }
    return sending ? { entries, reportedAt, states } : null;
  }, [localRaw]);

  return useMemo<EditorSharedState>(() => {
    // Provider health follows the same authority as the values: a fresh
    // display report wins; otherwise the editor tab's own health store (its
    // editor-mounted providers report locally).
    if (display.states !== null) return { ...display, source: 'display' };
    if (local) return { ...local, providerHealth: localHealth, source: 'editor' };
    return { ...display, providerHealth: localHealth, source: null };
  }, [display, local, localHealth]);
}

const ALWAYS_PUBLISHED_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(NOTES_STATE_KEYS),
  ...FAMILY_STATE_KEY_LIST,
  ...SYSTEM_STATE_KEY_LIST,
]);
const EMPTY_BUS: ReadonlyMap<string, SharedStateEntry> = new Map();
const serverSnapshot = () => EMPTY_BUS;
const EMPTY_HEALTH: ReadonlyMap<string, ProviderHealthEntry> = new Map();
const serverHealthSnapshot = () => EMPTY_HEALTH;

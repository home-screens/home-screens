'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { validateAllSchedules, validateDisplays } from '@/lib/display-filter';
import { cannotSave, fetchStorageProblem } from '@/hooks/useStorageProblem';

const AUTO_SAVE_DELAY = 800;
/** How often a hub that cannot save is asked whether it can again: as often as its notice asks. */
const STORAGE_RECHECK_MS = 60_000;
/** The longest wait before asking again, for a hub that says it can save and then refuses. */
const STORAGE_RECHECK_MAX_MS = 15 * 60_000;
/** Settings saved by a newer version: only another version of the hub changes that. */
const NEWER_DATA = 'storage.newerData';

/**
 * Saves the editor store's draft 800ms after the last edit, and asks before
 * the tab is closed or reloaded with edits the hub does not have yet.
 *
 * Mounted once, from the (editor) layout (`EditorAutoSave`), not from the
 * /editor page. The draft lives in the store, which outlives every
 * client-side move inside the editor (the Settings button, a config
 * section's link to a Settings page, browser Back, "Add display"), so the
 * timer has to outlive them too. Mounted on the page, each of those moves
 * cleared the timer and left a dirty store with nothing arming a save, and
 * Settings had no leave-page guard at all. A full exit (closing the tab, a
 * reload) is what the prompt is for.
 */
export function useAutoSave(): void {
  const config = useEditorStore((s) => s.config);
  const isDirty = useEditorStore((s) => s.isDirty);
  const isSaving = useEditorStore((s) => s.isSaving);
  const saveConfig = useEditorStore((s) => s.saveConfig);
  const saveConflict = useEditorStore((s) => s.saveConflict);
  const saveHeld = useEditorStore((s) => s.saveHeld);
  const saveError = useEditorStore((s) => s.saveError);
  const saveErrorKind = useEditorStore((s) => s.saveErrorKind);
  // How long to wait before first asking a hub that refused for storage. It
  // doubles each time the hub refuses again after saying it could save, and
  // starts over with the person's next change.
  const storageWait = useRef(STORAGE_RECHECK_MS);

  // A transiently invalid config (e.g. a just-added visibility condition
  // whose key hasn't been typed yet) is an expected editing state, not a
  // failure: don't attempt a save at all; the property panel is already
  // showing the matching inline error. Same validators, same order as the
  // config route, so this can never block a config the server would accept.
  const isInvalid = useMemo(
    () => config != null && (validateDisplays(config) ?? validateAllSchedules(config)) != null,
    [config],
  );

  // Auto-save: debounce 800ms after the last change. Held while a save
  // conflict is waiting on the user (retrying would just be refused again)
  // and while a crashed draft waits for the reload that discards it.
  //
  // Also held after the hub refused because it cannot save at all (its data
  // folder refuses, its disk is full, or newer settings are there): sending
  // the same draft again is refused the same way. The edits stay, and so do
  // the toolbar's reason and the hub's notice. Every edit clears the refusal
  // (`applyMutation`), so the person's next change tries once more. Until
  // then a folder or disk that is fixed is noticed by asking the hub what
  // its notice asks, and the draft goes the moment it says it can save.
  // Newer settings are not asked about: they stay until the hub runs another
  // version.
  useEffect(() => {
    if (!isDirty || isSaving || isInvalid || saveConflict || saveHeld) return;
    if (saveErrorKind === 'storage') {
      if (saveError === NEWER_DATA) return;
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout>;
      const ask = async () => {
        const found = await fetchStorageProblem();
        if (cancelled) return;
        if (found === undefined || cannotSave(found)) {
          timer = setTimeout(ask, STORAGE_RECHECK_MS);
          return;
        }
        void saveConfig().catch(() => {});
      };
      const wait = storageWait.current;
      storageWait.current = Math.min(wait * 2, STORAGE_RECHECK_MAX_MS);
      timer = setTimeout(ask, wait);
      return () => { cancelled = true; clearTimeout(timer); };
    }
    storageWait.current = STORAGE_RECHECK_MS;
    const timer = setTimeout(() => saveConfig().catch(() => {}), AUTO_SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [config, isDirty, isSaving, isInvalid, saveConflict, saveHeld, saveError, saveErrorKind, saveConfig]);

  // Ask before leaving the page with unsaved changes. Only a real exit
  // raises this; moves inside the editor keep the store and the timer.
  useEffect(() => {
    if (!isDirty || saveHeld) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty, saveHeld]);
}

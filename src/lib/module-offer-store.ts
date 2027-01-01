/**
 * What this hub offers, as the page in this tab was told it.
 *
 * The hub reads its modules file once (`module-manifest-file.ts`) and tells
 * each surface: the wall with its page and every config answer, the editor
 * with its config read, the phone with its page. They all keep it here, so a
 * module, the editor's store and a settings page ask the same place. Until a
 * surface has been told, there is no manifest and nothing is hidden.
 *
 * No React here, so the rules the hub also runs can read it; the hooks are
 * in `src/hooks/useModuleOffer.ts`.
 */
import { moduleOffered, type ModuleManifest } from './module-manifest';

let current: ModuleManifest | null = null;
let currentJson = 'null';
const listeners = new Set<() => void>();

/** Keep what the hub said. Telling it the same thing again changes nothing. */
export function setModuleOffer(manifest: ModuleManifest | null): void {
  const json = JSON.stringify(manifest);
  if (json === currentJson) return;
  current = manifest;
  currentJson = json;
  listeners.forEach((listener) => listener());
}

/** The manifest in force on this page, or null when everything is offered. */
export function getModuleOffer(): ModuleManifest | null {
  return current;
}

/** Whether a module type is offered here, for code that is not a component (the editor's store). */
export function isModuleOfferedHere(type: string): boolean {
  return moduleOffered(current, type);
}

/** Be told when what the hub offers changes. Returns the way to stop. */
export function subscribeModuleOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

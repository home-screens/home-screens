/**
 * Finds and reads the file that says which modules and services this hub
 * offers (`module-manifest.ts` has the rules). Server only.
 *
 * Two places, and the first one named wins:
 *
 * - `HS_MODULES_FILE=/path`: for whoever runs the hub for somebody else. The
 *   file in `data/` is then ignored, so a customer who can restore a backup
 *   cannot loosen the list. Like `HS_INSTALL_TYPE`, it stays out of `data/`.
 * - `data/modules.json`: for somebody running their own hub.
 *
 * Read once, when the hub starts; changing the file takes a restart. It is
 * in no backup and no restore writes it.
 *
 * A file that cannot be read is treated by where it came from. The operator's
 * file stops the hub from starting (`startModuleManifest`), since offering
 * everything could break an agreement; until it exits, nothing is offered.
 * The one in `data/` offers everything and says so on the Status page, since
 * a typo should not darken a family's wall.
 */
import { readFileSync } from 'fs';
import path from 'path';
import { createHash } from 'crypto';
// The file is read outside any data transaction, so the pinned root is the root.
import { getDataRoot } from './data-root';
import { logger } from './logger';
import { parseManifest, type ModuleManifest } from './module-manifest';

const log = logger('modules');

/** `operator`: the file `HS_MODULES_FILE` names. `data`: `data/modules.json`. */
export type ManifestPlace = 'operator' | 'data';

export interface ManifestState {
  /** The lists in force, or null when everything is offered. */
  manifest: ModuleManifest | null;
  /** Where a file was found, or null when there is none. */
  from: ManifestPlace | null;
  /** Names in the file that this release does not know. */
  unknown: string[];
  /** Why the file could not be used, or null. */
  error: string | null;
  /** A short mark that changes when the lists do, or '' with no lists. */
  hash: string;
}

const NOTHING_OFFERED: ModuleManifest = { modules: { mode: 'only', names: [] }, sources: { mode: 'only', names: [] } };

const NO_FILE: ManifestState = { manifest: null, from: null, unknown: [], error: null, hash: '' };

function withHash(state: Omit<ManifestState, 'hash'>): ManifestState {
  const hash = state.manifest ? createHash('sha256').update(JSON.stringify(state.manifest)).digest('hex').slice(0, 8) : '';
  return { ...state, hash };
}

function readFrom(file: string, from: ManifestPlace): ManifestState {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    // No file in `data/` is the usual case and means everything is offered.
    if (from === 'data' && (error as NodeJS.ErrnoException).code === 'ENOENT') return NO_FILE;
    return unusable(from, `It could not be opened (${(error as NodeJS.ErrnoException).code ?? 'unknown reason'}).`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return unusable(from, 'It is not valid JSON. Look for a missing comma, quote or bracket.');
  }
  const parsed = parseManifest(raw);
  if (!parsed.ok) return unusable(from, parsed.error);
  return withHash({ manifest: parsed.manifest, from, unknown: parsed.unknown, error: null });
}

function unusable(from: ManifestPlace, error: string): ManifestState {
  return withHash({ manifest: from === 'operator' ? NOTHING_OFFERED : null, from, unknown: [], error });
}

/** Where the file is looked for, given the environment. */
function manifestFilePath(env: Record<string, string | undefined> = process.env): { file: string; from: ManifestPlace } {
  const named = env.HS_MODULES_FILE?.trim();
  if (named) return { file: path.resolve(named), from: 'operator' };
  return { file: path.join(getDataRoot(), 'data', 'modules.json'), from: 'data' };
}

/** Reads the file now, whatever was read before. */
export function readManifestState(env: Record<string, string | undefined> = process.env): ManifestState {
  const { file, from } = manifestFilePath(env);
  return readFrom(file, from);
}

// The instrumentation hook and the routes can be separate copies of this
// module, so what was read is kept where both can find it.
const key = Symbol.for('home-screens.module-manifest');
const globals = globalThis as typeof globalThis & { [key]?: ManifestState };

/** What the hub read when it started (read now, if nothing has asked yet). */
export function moduleManifestState(): ManifestState {
  return (globals[key] ??= readManifestState());
}

/** The lists in force, or null when everything is offered. */
export function moduleManifest(): ModuleManifest | null {
  return moduleManifestState().manifest;
}

/**
 * Reads the file as the hub starts and says what it found. A hub whose
 * operator's file cannot be used does not start.
 */
export function startModuleManifest(): void {
  const state = (globals[key] = readManifestState());
  if (!state.from) return;
  const { file } = manifestFilePath();
  if (state.error) {
    if (state.from === 'operator') {
      log.error(`The modules file ${file} cannot be used, so Home Screens will not start. ${state.error}`);
      process.exit(1);
    }
    log.error(`The modules file ${file} cannot be used, so every module is offered. ${state.error}`);
    return;
  }
  log.info(`Modules and services are limited by ${file}.`);
  if (state.unknown.length) log.warn(`The modules file names things this version does not know: ${state.unknown.join(', ')}.`);
}

/** @internal For tests: put lists in force (or none) without a file. */
export function setModuleManifestForTests(manifest: ModuleManifest | null): void {
  globals[key] = manifest ? withHash({ manifest, from: 'data', unknown: [], error: null }) : NO_FILE;
}

/** @internal For tests: forget what was read, so the next ask reads again. */
export function forgetModuleManifestForTests(): void {
  delete globals[key];
}

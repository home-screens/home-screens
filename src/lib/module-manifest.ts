/**
 * Which modules and outside services a hub offers.
 *
 * Whoever runs a hub can write one file saying so (`module-manifest-file.ts`
 * finds and reads it). A module left out cannot be added, is not drawn, its
 * code is never fetched by a wall, and the hub does not call a service that
 * is left out. With no file there is no manifest, and everything here answers
 * as it always has.
 *
 * The file has two lists that choose separately:
 *
 *   { "version": 1,
 *     "modules": { "except": ["chore-chart", "dad-joke"] },
 *     "sources": { "only": ["librewxr"] } }
 *
 * Each list is `only` (these and nothing else, so a module a later release
 * adds stays out) or `except` (everything but these, so it comes in), never
 * both. A list left out means everything. A module is offered when its own
 * list allows it and the services it cannot work without are allowed
 * (`MODULE_SOURCE_NEEDS`).
 *
 * Every surface asks "is this offered", never "is this a business" or "is
 * this hosted". Pure: no React and no server imports.
 */
import { BUILTIN_MODULE_TYPES } from './builtin-module-types';
import { MODULE_SOURCE_NEEDS, isModuleSourceId, type ModuleSourceId } from './module-sources';
import { DEFAULT_WEATHER_PROVIDER, WEATHER_PROVIDER_IDS, WEATHER_PROVIDER_SECRET, type WeatherProviderId } from './weather-providers';
import type { BuiltinModuleType } from '@/types/config';

/** One list: the names, and whether they are the only ones or the ones left out. */
export interface ManifestList {
  mode: 'only' | 'except';
  names: readonly string[];
}

export interface ModuleManifest {
  modules?: ManifestList;
  sources?: ManifestList;
}

/** The version this release reads and writes in the file's `version`. */
const MANIFEST_VERSION = 1;

/** In `modules`: every plugin at once. */
const ALL_PLUGINS = 'plugin:*';

export type ParsedManifest =
  | { ok: true; manifest: ModuleManifest; unknown: string[] }
  | { ok: false; error: string };

function parseList(raw: unknown, field: string): { list?: ManifestList; error?: string } {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `"${field}" must be an object holding "only" or "except".` };
  const keys = Object.keys(raw);
  const extra = keys.find((key) => key !== 'only' && key !== 'except');
  if (extra) return { error: `"${field}" holds "${extra}", and only "only" or "except" can go there.` };
  if (keys.length === 2) return { error: `"${field}" holds both "only" and "except". Use one of them.` };
  if (keys.length === 0) return { error: `"${field}" is empty. Give it "only" or "except", or leave "${field}" out.` };
  const mode = keys[0] as 'only' | 'except';
  const names = (raw as Record<string, unknown>)[mode];
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string' || !name.trim())) {
    return { error: `"${field}.${mode}" must be a list of names in quotes.` };
  }
  return { list: { mode, names: [...new Set((names as string[]).map((name) => name.trim()))] } };
}

function knownModuleName(name: string): boolean {
  if (BUILTIN_MODULE_TYPES.has(name)) return true;
  // A plugin can be named before it is installed, so any plugin name is taken.
  return name.startsWith('plugin:') && name.length > 'plugin:'.length;
}

/**
 * Reads what the file held. A wrong shape is an error, since guessing at a
 * list could offer what was meant to be off. A name this release does not
 * know is not: a file outlives versions, so it is handed back in `unknown`
 * for the log and the Status page.
 */
export function parseManifest(raw: unknown): ParsedManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'The file must hold one object, in curly brackets.' };
  const file = raw as Record<string, unknown>;
  const extra = Object.keys(file).find((key) => key !== 'version' && key !== 'modules' && key !== 'sources');
  if (extra) return { ok: false, error: `The file holds "${extra}", and only "version", "modules" and "sources" can go there.` };
  if (file.version !== MANIFEST_VERSION) return { ok: false, error: `"version" must be ${MANIFEST_VERSION}.` };
  const modules = parseList(file.modules, 'modules');
  if (modules.error) return { ok: false, error: modules.error };
  const sources = parseList(file.sources, 'sources');
  if (sources.error) return { ok: false, error: sources.error };
  const unknown = [
    ...(modules.list?.names.filter((name) => !knownModuleName(name)) ?? []),
    ...(sources.list?.names.filter((name) => !isModuleSourceId(name)) ?? []),
  ];
  return {
    ok: true,
    manifest: { ...(modules.list ? { modules: modules.list } : {}), ...(sources.list ? { sources: sources.list } : {}) },
    unknown,
  };
}

function listAllows(list: ManifestList | undefined, name: string, alsoMatches?: string): boolean {
  if (!list) return true;
  const named = list.names.includes(name) || (alsoMatches !== undefined && list.names.includes(alsoMatches));
  return list.mode === 'only' ? named : !named;
}

/** Whether the hub may call this outside service. No manifest means yes. */
export function sourceOffered(manifest: ModuleManifest | null | undefined, id: ModuleSourceId): boolean {
  return !manifest || listAllows(manifest.sources, id);
}

/**
 * Whether a module can be added and drawn. `type` is a module's type as
 * saved: a built-in name, or `plugin:<type>` for a plugin's. No manifest
 * means yes.
 */
export function moduleOffered(manifest: ModuleManifest | null | undefined, type: string): boolean {
  if (!manifest) return true;
  if (!listAllows(manifest.modules, type, type.startsWith('plugin:') ? ALL_PLUGINS : undefined)) return false;
  const needs = MODULE_SOURCE_NEEDS[type as BuiltinModuleType];
  if (!needs) return true;
  if (needs.all && !needs.all.every((id) => sourceOffered(manifest, id))) return false;
  if (needs.any && !needs.any.some((id) => sourceOffered(manifest, id))) return false;
  return true;
}

/**
 * The weather source a household gets before it picks one: the usual default
 * when it is offered, else the first offered source that needs no key. With
 * every keyless source off it is still the usual default, which then shows
 * the "pick a source" state and never a source nobody chose.
 */
export function defaultWeatherSource(manifest: ModuleManifest | null | undefined): WeatherProviderId {
  if (sourceOffered(manifest, DEFAULT_WEATHER_PROVIDER)) return DEFAULT_WEATHER_PROVIDER;
  return WEATHER_PROVIDER_IDS.find((id) => WEATHER_PROVIDER_SECRET[id] === null && sourceOffered(manifest, id)) ?? DEFAULT_WEATHER_PROVIDER;
}

/** True when any of these module types is offered. For a page that serves several (Chores, Meals). */
export function anyModuleOffered(manifest: ModuleManifest | null | undefined, types: readonly string[]): boolean {
  return !manifest || types.some((type) => moduleOffered(manifest, type));
}

/**
 * The modules that put a family page's data on a wall. When every one of a
 * page's modules is off, the phone's tab for it goes, and so do the parts of
 * other modules that show the same data (Full-screen Calendar's meals and
 * chores). The data itself stays, and its routes keep working.
 */
const FAMILY_PAGE_MODULES = {
  chores: ['chore-chart', 'fullscreen-chore-chart'],
  meals: ['meal-planner', 'fullscreen-meal-planner'],
  notes: ['notes'],
  lists: ['todo'],
} as const satisfies Record<string, readonly BuiltinModuleType[]>;

export type FamilyPage = keyof typeof FAMILY_PAGE_MODULES;

/** Whether any module of a family page is offered. No manifest means yes. */
export function familyPageOffered(manifest: ModuleManifest | null | undefined, page: FamilyPage): boolean {
  return anyModuleOffered(manifest, FAMILY_PAGE_MODULES[page]);
}

/** The header a config answer carries the manifest in, when one is in force. */
export const MODULE_OFFER_HEADER = 'X-Hub-Offer';

/** The manifest as a header value, or null when there is none to send. */
export function manifestHeaderValue(manifest: ModuleManifest | null | undefined): string | null {
  // Names are plain ASCII by the time they match anything, but a file can
  // hold any text, and a header cannot.
  return manifest ? encodeURIComponent(JSON.stringify(manifest)) : null;
}

function readList(raw: unknown): ManifestList | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { mode, names } = raw as { mode?: unknown; names?: unknown };
  if ((mode !== 'only' && mode !== 'except') || !Array.isArray(names)) return undefined;
  return { mode, names: names.filter((name): name is string => typeof name === 'string') };
}

/** Reads the header back. Missing means no manifest, which hides nothing. */
export function parseManifestHeader(raw: string | null | undefined): ModuleManifest | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(raw));
    if (!parsed || typeof parsed !== 'object') return null;
    const { modules, sources } = parsed as { modules?: unknown; sources?: unknown };
    const m = readList(modules);
    const s = readList(sources);
    return { ...(m ? { modules: m } : {}), ...(s ? { sources: s } : {}) };
  } catch {
    return null;
  }
}

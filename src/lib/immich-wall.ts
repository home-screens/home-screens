import { hasEditorSession } from './auth';
import { readConfigCached } from './config-cache';
import { clearedWithImmich, immichFetch } from './immich';
import { normalizePhotoSource, parsePhotoSourceParams, photoSourceParams, sourceCacheKey } from './photo-source';
import type { PhotoSource, ScreenConfiguration } from '@/types/config';

/**
 * What of Immich a wall may read: the sources the household put on a screen,
 * and the pictures that belong to them. The Immich key can see the whole
 * library, and a wall's cookie or the display key must not be a way to browse
 * it. Someone signed in to the editor is held to nothing: they are choosing
 * a source that is not saved yet.
 */

type ImmichSource = Extract<PhotoSource, { kind: 'immich' }>;

/** A source as the wall's request names it, so a saved source and a request compare equal. */
function requestKey(source: ImmichSource): string | null {
  const sent = parsePhotoSourceParams(photoSourceParams(source));
  return sent ? sourceCacheKey(sent) : null;
}

interface SavedSources { keys: ReadonlySet<string>; sources: ImmichSource[] }
const sourcesByConfig = new WeakMap<ScreenConfiguration, SavedSources>();

/**
 * Every Immich source anywhere in the config. Found by shape and not by
 * place: sources sit in modules, backgrounds, rotations and the screensaver,
 * and one missed here would be a wall with no pictures.
 */
function immichSourcesIn(config: ScreenConfiguration): SavedSources {
  const kept = sourcesByConfig.get(config);
  if (kept) return kept;
  const keys = new Set<string>();
  const sources: ImmichSource[] = [];
  const look = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(look);
      return;
    }
    if ((value as { kind?: unknown }).kind === 'immich') {
      const source = normalizePhotoSource(value);
      const key = source?.kind === 'immich' ? requestKey(source) : null;
      if (source?.kind === 'immich' && key && !keys.has(key)) {
        keys.add(key);
        sources.push(source);
      }
    }
    Object.values(value).forEach(look);
  };
  look(config);
  const found = { keys, sources };
  sourcesByConfig.set(config, found);
  return found;
}

/** Whether this caller may list `source`: anyone signed in, or a wall asking for a source that is on a screen. */
export async function mayListImmichSource(request: Request, source: ImmichSource): Promise<boolean> {
  if (await hasEditorSession(request)) return true;
  const key = requestKey(source);
  return key !== null && immichSourcesIn(await readConfigCached()).keys.has(key);
}

/** The most picture ids remembered as handed to a wall; the oldest go first. */
const HANDED_OUT_MAX = 50_000;

/**
 * Pictures a list answer named, so serving them needs no second question to
 * Immich. Emptied with the Immich address or key, and by a restart: a picture
 * asked for after either is checked against the saved sources instead.
 */
const handedOut = clearedWithImmich(new Set<string>());

/** Remember pictures a list answer is about to name. */
export function rememberImmichPictures(ids: Iterable<string>): void {
  for (const id of ids) {
    handedOut.delete(id);
    handedOut.add(id);
  }
  while (handedOut.size > HANDED_OUT_MAX) {
    const oldest = handedOut.values().next().value;
    if (oldest === undefined) break;
    handedOut.delete(oldest);
  }
}

const idsOf = (list: unknown): string[] => (Array.isArray(list)
  ? list.map((entry) => (entry as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === 'string')
  : []);

/** Whether a picture belongs to one of the saved sources, asking Immich only for what a source's filters need. */
async function belongsToSavedSource(assetId: string, sources: ImmichSource[]): Promise<boolean> {
  if (sources.some((source) => source.assetIds?.includes(assetId))) return true;
  const filtered = sources.filter((source) => !source.assetIds);
  if (filtered.length === 0) return false;
  const narrows = (source: ImmichSource) => Boolean(source.albumIds?.length || source.personIds?.length || source.favoritesOnly);
  // A source with no filter plays the whole library.
  if (filtered.some((source) => !narrows(source))) return true;

  const read = async (path: string): Promise<unknown> => {
    const res = await immichFetch(path).catch(() => null);
    return res?.ok ? res.json().catch(() => null) : null;
  };
  const detail = await read(`/api/assets/${assetId}`) as { isFavorite?: unknown; people?: unknown } | null;
  // A picture Immich will not describe cannot be shown to belong anywhere.
  if (!detail) return false;
  const people = new Set(idsOf(detail.people));
  let albums: Set<string> | null = null;
  for (const source of filtered) {
    if (source.favoritesOnly && detail.isFavorite !== true) continue;
    if (source.personIds?.length && !source.personIds.some((id) => people.has(id))) continue;
    if (source.albumIds?.length) {
      albums ??= new Set(idsOf(await read(`/api/albums?assetId=${assetId}`)));
      if (!source.albumIds.some((id) => albums!.has(id))) continue;
    }
    return true;
  }
  return false;
}

/**
 * Whether this caller may be served the picture or video `assetId`: anyone
 * signed in, or a wall asking for one a list handed out or one that belongs
 * to a source on a screen.
 */
export async function mayServeImmichPicture(request: Request, assetId: string): Promise<boolean> {
  if (await hasEditorSession(request)) return true;
  if (handedOut.has(assetId)) return true;
  if (!(await belongsToSavedSource(assetId, immichSourcesIn(await readConfigCached()).sources))) return false;
  rememberImmichPictures([assetId]);
  return true;
}

/**
 * Browser-side namespace loader.
 *
 * Pulls translation dictionaries from `/api/i18n/{locale}?ns={namespace}`,
 * caches them in a module-level `Map`, and de-duplicates concurrent requests
 * for the same `(locale, namespace)` pair.
 *
 * The server can also pre-seed the cache via `hydrateFromBlob`: this is how
 * the display route avoids a roundtrip on first paint.
 */

import type { Dictionary } from './types';
import { FALLBACK_LOCALE } from './manifest';
import { logger } from '@/lib/logger';
import { PLUGIN_ID_PATTERN } from '@/lib/plugin-id';
import { HubUnreachableError, publicFetch } from '@/lib/hub-request';

const log = logger('i18n');

type CacheKey = string; // `${locale}:${namespace}`
const CACHE = new Map<CacheKey, Dictionary>();
const PENDING = new Map<CacheKey, Promise<Dictionary>>();

const cacheKey = (locale: string, namespace: string): CacheKey => `${locale}:${namespace}`;

/**
 * Fetch (and cache) a single namespace dictionary for `locale`.
 *
 * Resolves with an empty object on network/parse failure rather than
 * rejecting: the caller's existing fallback chain handles missing data.
 * Every read has a deadline, so one the hub never answers ends and leaves
 * the in-flight map instead of every later load joining it.
 *
 * An error answer (the hub in trouble, or a proxy in front of it) is not
 * stored either. The caller gets the en-US words for now, and the next load
 * asks again: a wall that is changing language would otherwise keep English
 * under the new language's name until somebody reloaded it.
 *
 * **Fallback caching is intentional.** When a non-fallback locale 404s,
 * we cache the en-US fallback dictionary under the *original* `(locale,
 * namespace)` key. Subsequent calls for the same pair short-circuit with
 * the cached value rather than re-issuing the doomed network request and
 * walking the fallback chain again. There is no public "force reload"
 * path; if a test (or the runtime) needs to re-issue the load, e.g. after
 * the underlying file was added, call `__resetLoaderForTests()` to drop
 * the cache.
 */
export async function loadNamespace(locale: string, namespace: string): Promise<Dictionary> {
  const key = cacheKey(locale, namespace);
  const cached = CACHE.get(key);
  if (cached) return cached;

  const inFlight = PENDING.get(key);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const url = `/api/i18n/${encodeURIComponent(locale)}?ns=${encodeURIComponent(namespace)}`;
      const res = await publicFetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) {
        // Fall back to en-US if a non-fallback locale 404'd. The server
        // already does its own fallback, so this is mostly a safety net for
        // when the user's locale resolves to a tag the server doesn't know.
        const standIn: Dictionary = locale !== FALLBACK_LOCALE
          ? await loadNamespace(FALLBACK_LOCALE, namespace)
          : {};
        // Only "there is no such dictionary" is an answer worth keeping.
        if (res.status === 404) CACHE.set(key, standIn);
        return standIn;
      }
      const json = await res.json();
      // Defensive guard before the cast: a malformed response (string,
      // number, null, array) shouldn't sneak through as a Record. The
      // outer try/catch routes us into the empty-dictionary path, and
      // the `finally` below cleans up the in-flight Promise so a future
      // call can retry.
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        throw new Error(`Invalid namespace response for ${locale}/${namespace}`);
      }
      const dict = (json as Record<string, Dictionary>)[namespace] ?? {};
      CACHE.set(key, dict);
      return dict;
    } catch (err) {
      const empty: Dictionary = {};
      // A hub that did not answer (no connection, or the deadline passed) is
      // not remembered as "no words": the next load asks again. Anything else
      // is an answer, and asking again would get the same one.
      if (!(err instanceof HubUnreachableError)) CACHE.set(key, empty);
      return empty;
    } finally {
      PENDING.delete(key);
    }
  })();

  PENDING.set(key, promise);
  return promise;
}

/**
 * Seed the cache from a server-rendered blob (one entry per namespace).
 *
 * The display route inlines this blob into the HTML so the first render
 * has every namespace available without a network roundtrip. Subsequent
 * `loadNamespace` calls hit the warm cache.
 */
export function hydrateFromBlob(locale: string, blob: Record<string, Dictionary>): void {
  for (const [namespace, dict] of Object.entries(blob)) {
    CACHE.set(cacheKey(locale, namespace), dict);
  }
}

/**
 * Return the cached dictionary for `(locale, namespace)` if one is loaded,
 * otherwise `undefined`. Used by the provider to do synchronous lookups
 * without re-triggering a load.
 */
export function getCachedNamespace(locale: string, namespace: string): Dictionary | undefined {
  return CACHE.get(cacheKey(locale, namespace));
}

/**
 * Inject a plugin-supplied dictionary into the namespace cache. Called by
 * `plugin-loader.ts` after fetching the manifest's translations file. The
 * resulting entry is keyed under `plugin:<pluginId>` so it cannot collide
 * with the built-in namespaces (`core`, `modules`, `editor`, `remote`,
 * `weather`).
 *
 * Plugin IDs must match the canonical `PLUGIN_ID_PATTERN` (alphanumeric,
 * underscore, hyphen, case-insensitive). Anything else throws so bugs in
 * the loader surface loudly rather than silently corrupting the namespace
 * cache (a `.` or `/` in a plugin ID would, for example, masquerade as a
 * sub-namespace or path segment).
 */
export function registerPluginNamespace(
  pluginId: string,
  locale: string,
  dictionary: Dictionary,
): void {
  if (typeof pluginId !== 'string' || !PLUGIN_ID_PATTERN.test(pluginId)) {
    throw new Error(
      `registerPluginNamespace: invalid pluginId "${pluginId}": `
      + 'must match /^[a-z0-9_-]+$/i (no dots, slashes, or whitespace).',
    );
  }
  if (typeof locale !== 'string' || !locale) {
    throw new Error(`registerPluginNamespace: invalid locale "${locale}".`);
  }
  const key = cacheKey(locale, `plugin:${pluginId}`);
  if (process.env.NODE_ENV !== 'production' && CACHE.has(key)) {
    // Two manifests registering the same plugin id under the same locale
    // is almost always a bug (duplicate install, stale dev plugin, etc.).
    // Last-write wins, but warn loudly in development so the cause is
    // visible.
    log.warn(
      `Plugin "${pluginId}" registered translations for "${locale}" twice; `
      + 'later registration overrides earlier.',
    );
  }
  CACHE.set(key, dictionary);
}

/**
 * Drop cache entries so the next `loadNamespace(locale, namespace)` call
 * re-issues the network request. Useful when a dictionary file appears
 * after the kiosk has been running long enough to have negative-cached
 * the en-US fallback under the original locale key (a fresh `fr-FR/*.json`
 * dropped into `src/translations/` won't take effect on a long-running
 * Pi without a hard reload otherwise).
 *
 * - No arg: clears every cached and pending entry (use sparingly).
 * - `locale` only: clears all `(locale, *)` entries.
 *
 * The Language picker calls this after a locale change so any negatively-
 * cached dictionaries for the previously-active tag are flushed.
 *
 * **Caveat:** the in-memory provider state is NOT reset. Callers that need
 * the UI to immediately reflect new strings must combine this with a
 * `router.refresh()` or equivalent provider re-mount.
 */
export function revalidateLoaderCache(locale?: string): void {
  if (!locale) {
    CACHE.clear();
    PENDING.clear();
    return;
  }
  const prefix = `${locale}:`;
  for (const key of CACHE.keys()) {
    if (key.startsWith(prefix)) CACHE.delete(key);
  }
  for (const key of PENDING.keys()) {
    if (key.startsWith(prefix)) PENDING.delete(key);
  }
}

/** @internal, for tests only. Drops every cached and pending request. */
export function __resetLoaderForTests(): void {
  CACHE.clear();
  PENDING.clear();
}

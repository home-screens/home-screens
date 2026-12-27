/** Shared URL builders for module data fetching + prefetch registry.
 *
 * Both module components and the prefetch system import from here,
 * ensuring the prefetched URL always matches what the module requests.
 */

import { RECENT_CHORE_DAYS } from '@/components/modules/chore-chart/types';
import { DEFAULT_SPORTS_LEAGUES, MAX_FAVORITE_TEAMS, enabledFavorites } from './sports-order';
import { isCompleteTrafficRoute } from './traffic-routes';
import { photoMode } from './fullscreen-photo-mode';
import { PHOTO_SOURCE_MEDIA_PATH, canPlayVideo, clampPhotoCount, normalizePhotoSource, photoSourceParams, usesCount } from './photo-source';
import type { TrafficRoute } from '@/types/config';

// Typed config interfaces lack index signatures, making Record<string, unknown>
// incompatible; `any` is an intentional variance escape for structural compatibility.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyConfig = Record<string, any>;

export function stocksUrl(config: AnyConfig): string | null {
  const configured = (config.symbols as string | undefined)?.trim();
  if (!configured) return null;
  const view = (config.view as string | undefined) ?? 'cards';
  // The single view shows the first symbol only, so it fetches only that one:
  // the rest would cost upstream calls (and rate-limit budget) for nothing,
  // and a failure on the first symbol must surface as empty, not as the next
  // symbol quietly taking its place.
  const single = view === 'single';
  const symbols = single ? configured.split(',')[0].trim() : configured;
  // The single tile always draws its chart(s); cards draw them only with the
  // trend line on. Every other view still needs the day leg for the price and
  // change, but must not drag the week leg along for nothing.
  const chartsShown = single || (view === 'cards' && config.showSparkline !== false);
  const mode = chartsShown ? (config.sparklineMode as string | undefined) : undefined;
  const charts = mode === 'week' ? 'week' : mode === 'both' ? 'day,week' : 'day';
  return `/api/stocks?symbols=${encodeURIComponent(symbols)}&charts=${charts}`;
}

export function cryptoUrl(config: AnyConfig): string | null {
  const ids = config.ids as string | undefined;
  return ids ? `/api/crypto?ids=${encodeURIComponent(ids)}` : null;
}

/**
 * One request for every feed a news module follows, in config order, so the
 * server answers one result per feed and the prefetch key matches the
 * module's own fetch exactly. An empty list yields no URL (nothing to fetch).
 */
export function newsUrl(config: AnyConfig): string | null {
  const feeds = config.feeds as Array<{ url?: string }> | undefined;
  const urls = (Array.isArray(feeds) ? feeds : [])
    .map((f) => (typeof f?.url === 'string' ? f.url.trim() : ''))
    .filter((u, i, all) => u.length > 0 && all.indexOf(u) === i);
  if (urls.length === 0) return null;
  return `/api/news?${urls.map((u) => `feed=${encodeURIComponent(u)}`).join('&')}`;
}

/**
 * Editor-only variant of `newsUrl` that also names the feeds marked
 * "home network", so Check and the preview can reach a self-hosted reader
 * the user has not saved yet. `/api/news` honours `lan` only for an editor
 * session; the display's own polling uses `newsUrl` and cannot ask for it.
 */
export function newsEditorUrl(feeds: Array<{ url?: string; homeNetwork?: boolean }> | undefined): string | null {
  const seen = new Set<string>();
  const params: string[] = [];
  const lan: string[] = [];
  for (const feed of feeds ?? []) {
    const url = typeof feed?.url === 'string' ? feed.url.trim() : '';
    if (url.length === 0 || seen.has(url)) continue;
    seen.add(url);
    params.push(`feed=${encodeURIComponent(url)}`);
    if (feed.homeNetwork === true) lan.push(`lan=${encodeURIComponent(url)}`);
  }
  if (params.length === 0) return null;
  return `/api/news?${[...params, ...lan].join('&')}`;
}

export function airQualityUrl(): string {
  return '/api/air-quality';
}

export function sportsUrl(config: AnyConfig): string {
  const leagues = (config.leagues as string[] | undefined) ?? DEFAULT_SPORTS_LEAGUES;
  return `/api/sports?leagues=${encodeURIComponent(leagues.join(','))}`;
}

/**
 * The Team view's cards, one per favorite in an enabled league; null when no
 * such team is picked so nothing is fetched.
 */
export function sportsTeamUrl(config: AnyConfig): string | null {
  const favorites = (config.favoriteTeams as string[] | undefined) ?? [];
  const leagues = (config.leagues as string[] | undefined) ?? DEFAULT_SPORTS_LEAGUES;
  const teams = enabledFavorites(favorites, leagues).slice(0, MAX_FAVORITE_TEAMS);
  return teams.length ? `/api/sports/team?teams=${encodeURIComponent(teams.join(','))}` : null;
}

export function standingsUrl(config: AnyConfig): string {
  // These must match the registry's defaultConfig and the module's own render
  // fallback. A URL built with a different default than the module renders with
  // fetches one grouping and labels it as another.
  const league = (config.league as string | undefined) ?? 'nba';
  const grouping = (config.grouping as string | undefined) ?? 'conference';
  return `/api/standings?league=${encodeURIComponent(league)}&grouping=${encodeURIComponent(grouping)}`;
}

/** Only complete routes are asked for: one still being typed has no address to look up. */
export function trafficUrl(config: AnyConfig): string | null {
  const routes = Array.isArray(config.routes) ? (config.routes as TrafficRoute[]).filter(isCompleteTrafficRoute) : [];
  return routes.length
    ? `/api/traffic?routes=${encodeURIComponent(JSON.stringify(routes))}`
    : null;
}

export function todoistUrl(): string {
  return '/api/todoist';
}

export function rainMapUrl(): string {
  return '/api/rain-map';
}

/**
 * `today` is the household's `YYYY-MM-DD`. It puts the day in the URL, so a
 * display refetches when the household's day turns instead of showing
 * yesterday's events until its next hourly poll.
 */
export function historyUrl(config: AnyConfig, context?: FetchKeyContext): string {
  const sources: string[] = [];
  if (config.sourceMuffinLabs !== false) sources.push('muffinlabs');
  if (config.sourceWikipedia !== false) sources.push('wikipedia');
  return `/api/history?sources=${sources.join(',')}${context?.today ? `&day=${context.today}` : ''}`;
}

export function quoteUrl(): string {
  return '/api/quote';
}

export function dadJokeUrl(): string {
  return '/api/jokes';
}

/**
 * The list a Photo Slideshow or Full-screen Photo plays: its `photoSource`
 * through the one media route. `count` goes along only for sources that
 * have one, and `media` only for sources that can play video, so the URL
 * (the fetch key) changes exactly when what the wall would get changes.
 */
export function photoSlideshowUrl(config: AnyConfig): string {
  const source = normalizePhotoSource(config.photoSource) ?? { kind: 'library', folder: '' };
  const params = photoSourceParams(source);
  if (usesCount(source.kind) && config.count != null) params.set('count', String(clampPhotoCount(config.count, source.kind)));
  // A collage is stills only, whatever the slideshow was set to play.
  const media = photoMode(config) === 'collage' ? 'photos' : config.mediaTypes;
  if (canPlayVideo(source.kind) && (media === 'videos' || media === 'both')) params.set('media', media);
  return `${PHOTO_SOURCE_MEDIA_PATH}?${params}`;
}

/**
 * Whether a data URL is a slideshow's list of a library folder (what
 * `photoSlideshowUrl` builds for a library source), as opposed to the video
 * module's single-file lookup or another source's list. These are the reads
 * a wall re-does when the library changes.
 */
export function isLibraryListUrl(url: string): boolean {
  const [path, query = ''] = url.split('?');
  return path === PHOTO_SOURCE_MEDIA_PATH && new URLSearchParams(query).get('kind') === 'library';
}

/**
 * The standalone video module resolves its library file through the media
 * API's `file=` point lookup (not a direct serve URL) because that's where
 * `mt` auth tokens are minted; a bare <video src> cannot send the display
 * Bearer header. URL-sourced videos need no fetch.
 */
export function videoModuleUrl(config: AnyConfig): string | null {
  if (config.source === 'url') return null;
  const file = config.file as string | undefined;
  if (!file) return null;
  return `/api/backgrounds?media=videos&file=${encodeURIComponent(file)}`;
}

/** The chore history a wall, card or kids' page reads: the recent days only (see RECENT_CHORE_DAYS). */
export function choresUrl(): string {
  return `/api/chores?days=${RECENT_CHORE_DAYS}`;
}

/** Ticks and un-ticks a chore. A write, so it is never cached or prefetched. */
export function choreToggleUrl(): string {
  return '/api/chores';
}

/** Grabs and lets go of up-for-grabs bonus chores. A write, so it is never cached or prefetched. */
export function choreGrabUrl(): string {
  return '/api/chores/grab';
}

/**
 * Append `?display=<id>` (or `&display=<id>`) when a display is named.
 * Single-display mode (no id) uses the bare URL.
 */
export function withDisplayParam(url: string, displayId: string | null | undefined): string {
  if (!displayId) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}display=${encodeURIComponent(displayId)}`;
}

export function choresDataUrl(): string {
  return '/api/chores/data';
}

export function familyUrl(): string {
  return '/api/family';
}

export function rewardsUrl(): string {
  return '/api/rewards';
}

export function mealsDataUrl(): string {
  return '/api/meals/data';
}

export function todoListsUrl(): string {
  return '/api/todo/lists';
}

/** The phone's read of the lists, which also says which of them a wall shows. */
export function phoneTodoListsUrl(): string {
  return `${todoListsUrl()}?onWall=1`;
}

export function timetablesUrl(): string {
  return '/api/timetables';
}

/** The wall's read of the notes board: live notes only (the phone asks without `live`). */
export function notesUrl(): string {
  return '/api/notes?live=1';
}

/** Every calendar's read of the day notes (`data/day-notes.json`). */
export function dayNotesUrl(): string {
  return '/api/day-notes';
}

/**
 * A System Health card's readings. `display` is the wall asking, for a card
 * set to its own computer; `history` the hours of trend it draws; `all` adds
 * every display for the Every display view. Not in the prefetch registry: the
 * wall asking is not in the module's config.
 */
export function systemHealthUrl({ computer, id, display, history, all }: {
  computer: 'self' | 'hub' | 'display';
  id?: string;
  display?: string;
  history: 0 | 6 | 24;
  all: boolean;
}): string {
  const params = new URLSearchParams();
  if (computer !== 'self') params.set('computer', computer);
  if (computer === 'display' && id) params.set('id', id);
  if (computer === 'self' && display) params.set('display', display);
  if (history > 0) params.set('history', String(history));
  if (all) params.set('all', '1');
  const query = params.toString();
  return query ? `/api/display/health?${query}` : '/api/display/health';
}

/** What a URL builder may know beyond the module's config. */
export interface FetchKeyContext {
  /** The household's calendar day, `YYYY-MM-DD`. */
  today: string;
}

/** Registry of URL builders + TTLs for prefetching.
 *  TTLs are aligned with the corresponding server-side cache durations
 *  so the client doesn't consider data fresh when the server has newer data,
 *  or refetch needlessly when the server will return the same cached response.
 */
export const FETCH_KEY_REGISTRY: Record<string, {
  buildUrl: (config: AnyConfig, context?: FetchKeyContext) => string | null;
  ttlMs: number;
}> = {
  family:         { buildUrl: familyUrl, ttlMs: 60_000 },
  'stock-ticker': { buildUrl: stocksUrl, ttlMs: 30_000 },        // server: 30s
  crypto:         { buildUrl: cryptoUrl, ttlMs: 30_000 },         // server: 30s
  news:           { buildUrl: newsUrl, ttlMs: 300_000 },           // server: 5min
  'fullscreen-news': { buildUrl: newsUrl, ttlMs: 300_000 },        // same feeds API as news
  'air-quality':  { buildUrl: airQualityUrl, ttlMs: 300_000 },    // server: 5min
  sports:         { buildUrl: sportsUrl, ttlMs: 60_000 },          // no server cache
  'sports-team':  { buildUrl: sportsTeamUrl, ttlMs: 60_000 },      // the sports module's team view
  standings:      { buildUrl: standingsUrl, ttlMs: 300_000 },      // no server cache
  traffic:        { buildUrl: trafficUrl, ttlMs: 300_000 },        // no server cache
  todoist:        { buildUrl: todoistUrl, ttlMs: 60_000 },         // server: 1min
  'rain-map':     { buildUrl: rainMapUrl, ttlMs: 600_000 },        // no server cache
  history:        { buildUrl: historyUrl, ttlMs: 3_600_000 },      // no server cache
  quote:          { buildUrl: quoteUrl, ttlMs: 3_600_000 },        // server: 1hr
  'dad-joke':     { buildUrl: dadJokeUrl, ttlMs: 60_000 },         // server: 1min
  // Server: Immich and OneDrive lists 5min, Unsplash and NASA 1hr, iCloud
  // albums 5min per album; a library folder is read fresh and re-read early
  // when the library revision moves.
  'photo-slideshow': { buildUrl: photoSlideshowUrl, ttlMs: 600_000 },
  'fullscreen-photo': { buildUrl: photoSlideshowUrl, ttlMs: 600_000 }, // same media route
  video:              { buildUrl: videoModuleUrl, ttlMs: 600_000 },    // media-token refresh cadence
  // A wall reads the chores when its heartbeat names a new revision, so a
  // check-off on a phone's /chores page shows within a beat. The 5s poll is
  // for surfaces without a heartbeat (the editor's canvas). The same-device
  // case is already instant because useChoreData publishes the POST response.
  'chore-chart':             { buildUrl: choresUrl, ttlMs: 5_000 },             // server: ETag, 304 when unchanged
  'fullscreen-chore-chart':  { buildUrl: choresUrl, ttlMs: 5_000 },             // shared useChoreData hook
  'meal-planner':            { buildUrl: mealsDataUrl, ttlMs: 60_000 },         // server: no cache
  'fullscreen-meal-planner': { buildUrl: mealsDataUrl, ttlMs: 60_000 },         // server: no cache
  // Lists are shared family data (data/todos.json); every todo instance polls
  // the store. 5s poll (like chores) so a check-off from a phone or another
  // display surfaces within ~5s; the same-device tap is instant via the PATCH
  // response.
  todo:                      { buildUrl: todoListsUrl, ttlMs: 5_000 },
  // The notes board is family data like lists: the same 5s poll for surfaces
  // without a heartbeat, and the heartbeat's `notes` revision on a wall.
  notes:                     { buildUrl: notesUrl, ttlMs: 5_000 },           // server: ETag, 304 when unchanged
  // Day notes are read by every calendar, never by a module of their own:
  // the same 5s poll without a heartbeat, the `dayNotes` revision on a wall.
  'day-notes':               { buildUrl: dayNotesUrl, ttlMs: 5_000 },        // server: ETag, 304 when unchanged
  // Timetables change about twice a school year, so the poll only has to be
  // quick enough that an edit in the editor reaches the wall while somebody is
  // still standing in front of it.
  timetable:                 { buildUrl: timetablesUrl, ttlMs: 60_000 },      // server: no cache
};

/** Allow plugins to register their own fetch key entries for prefetching. */
export function registerFetchKey(
  type: string,
  entry: { buildUrl: (config: AnyConfig) => string | null; ttlMs: number },
): void {
  FETCH_KEY_REGISTRY[type] = entry;
}

/** Remove a dynamically registered fetch key (used when unloading plugins). */
export function deregisterFetchKey(type: string): void {
  delete FETCH_KEY_REGISTRY[type];
}

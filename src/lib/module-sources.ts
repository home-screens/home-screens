/**
 * The one table of outside services the hub or a wall calls for a module.
 *
 * Whoever runs a hub can say which of these it may use (`module-manifest.ts`),
 * and the limit is on the service, not on the module: ESPN serves Sports and
 * Standings, OpenWeatherMap serves weather and air quality, and the place
 * search is reached by no module at all. So a module names the services it
 * cannot work without, and goes away by itself when they are all off.
 *
 * A module that calls a new service adds it here: `outside-hosts-guard.test.ts`
 * walks the source for hosts and fails for one that is in neither this table
 * nor its own short list of hosts that are not a module's service.
 *
 * Data only: no React and no server imports, safe in the browser.
 */
import type { BuiltinModuleType } from '@/types/config';
import { WEATHER_PROVIDER_IDS, type WeatherProviderId } from './weather-providers';

export interface ModuleSource {
  id: string;
  /** What the service is called, for the Status page and the log. */
  name: string;
  /** The hosts it is reached at. A leading `*.` covers every name under it. */
  hosts: readonly string[];
}

const WEATHER_SOURCES: Record<WeatherProviderId, Omit<ModuleSource, 'id'>> = {
  openweathermap: { name: 'OpenWeatherMap', hosts: ['api.openweathermap.org'] },
  weatherapi: { name: 'WeatherAPI', hosts: ['api.weatherapi.com'] },
  pirateweather: { name: 'Pirate Weather', hosts: ['api.pirateweather.net'] },
  noaa: { name: 'NOAA', hosts: ['api.weather.gov'] },
  'open-meteo': { name: 'Open-Meteo', hosts: ['api.open-meteo.com'] },
  yr: { name: 'Yr', hosts: ['api.met.no'] },
  smhi: { name: 'SMHI', hosts: ['opendata-download-metfcst.smhi.se'] },
  metoffice: { name: 'Met Office', hosts: ['data.hub.api.metoffice.gov.uk'] },
  envcanada: { name: 'Environment Canada', hosts: ['dd.weather.gc.ca'] },
};

/**
 * Every service, weather first in the picker's order. The photo ids are the
 * photo source kinds that reach outside the hub (`PHOTO_SOURCE_KINDS` without
 * the hub's own library and the pictures sent from phones).
 */
export const MODULE_SOURCES = [
  ...WEATHER_PROVIDER_IDS.map((id) => ({ id, ...WEATHER_SOURCES[id] })),
  { id: 'librewxr', name: 'LibreWXR rain radar', hosts: ['api.librewxr.net'] },
  { id: 'osm-tiles', name: 'OpenStreetMap map tiles', hosts: ['tile.openstreetmap.org'] },
  { id: 'nominatim', name: 'OpenStreetMap place search', hosts: ['nominatim.openstreetmap.org'] },
  { id: 'ip-api', name: 'ip-api (finds roughly where the hub is)', hosts: ['ip-api.com'] },
  { id: 'espn', name: 'ESPN', hosts: ['site.api.espn.com', 'site.web.api.espn.com'] },
  { id: 'yahoo-finance', name: 'Yahoo Finance', hosts: ['query1.finance.yahoo.com'] },
  { id: 'coingecko', name: 'CoinGecko', hosts: ['api.coingecko.com'] },
  { id: 'zenquotes', name: 'ZenQuotes', hosts: ['zenquotes.io'] },
  { id: 'icanhazdadjoke', name: 'icanhazdadjoke', hosts: ['icanhazdadjoke.com'] },
  { id: 'muffinlabs', name: 'Muffin Labs (Today in History)', hosts: ['history.muffinlabs.com'] },
  { id: 'wikipedia', name: 'Wikipedia (Today in History)', hosts: ['api.wikimedia.org'] },
  { id: 'google-routes', name: 'Google Routes', hosts: ['routes.googleapis.com'] },
  { id: 'tomtom', name: 'TomTom', hosts: ['api.tomtom.com'] },
  { id: 'todoist', name: 'Todoist', hosts: ['api.todoist.com'] },
  { id: 'nager-date', name: 'Nager.Date public holidays', hosts: ['date.nager.at'] },
  { id: 'openholidays', name: 'OpenHolidays school holidays', hosts: ['openholidaysapi.org'] },
  { id: 'youtube', name: 'YouTube', hosts: ['www.youtube-nocookie.com', 'i.ytimg.com'] },
  { id: 'unsplash', name: 'Unsplash', hosts: ['api.unsplash.com'] },
  { id: 'nasa', name: 'NASA pictures', hosts: ['science.nasa.gov', 'images-api.nasa.gov'] },
  { id: 'art', name: 'Wikimedia paintings', hosts: ['query.wikidata.org', 'www.wikidata.org', 'commons.wikimedia.org'] },
  { id: 'icloud', name: 'iCloud shared albums', hosts: ['*.icloud.com'] },
  { id: 'onedrive', name: 'OneDrive pictures', hosts: ['graph.microsoft.com'] },
  { id: 'immich', name: 'Immich', hosts: [] },
] as const satisfies readonly ModuleSource[];

export type ModuleSourceId = (typeof MODULE_SOURCES)[number]['id'];

const SOURCE_IDS: ReadonlySet<string> = new Set(MODULE_SOURCES.map((source) => source.id));

export function isModuleSourceId(id: unknown): id is ModuleSourceId {
  return typeof id === 'string' && SOURCE_IDS.has(id);
}

/** A service's plain name, or the id itself for one the table does not know. */
export function moduleSourceName(id: string): string {
  return MODULE_SOURCES.find((source) => source.id === id)?.name ?? id;
}

/**
 * What a module cannot work without. `any`: one of these is enough (a weather
 * card needs some weather source). `all`: every one of them (the rain map is
 * a radar picture drawn over map tiles). A module not listed needs no
 * outside service, or only ones the people using it choose themselves (a news
 * feed's address, a web page, a calendar they sign in to).
 */
export interface ModuleSourceNeed {
  any?: readonly ModuleSourceId[];
  all?: readonly ModuleSourceId[];
}

export const MODULE_SOURCE_NEEDS: Partial<Record<BuiltinModuleType, ModuleSourceNeed>> = {
  weather: { any: WEATHER_PROVIDER_IDS },
  'fullscreen-weather': { any: WEATHER_PROVIDER_IDS },
  'air-quality': { all: ['openweathermap'] },
  'rain-map': { all: ['librewxr', 'osm-tiles'] },
  sports: { all: ['espn'] },
  standings: { all: ['espn'] },
  'stock-ticker': { all: ['yahoo-finance'] },
  crypto: { all: ['coingecko'] },
  quote: { all: ['zenquotes'] },
  'dad-joke': { all: ['icanhazdadjoke'] },
  history: { any: ['muffinlabs', 'wikipedia'] },
  traffic: { any: ['google-routes', 'tomtom'] },
  todoist: { all: ['todoist'] },
};

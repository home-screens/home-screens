import { describe, it, expect } from 'vitest';
import {
  anyModuleOffered, defaultWeatherSource, familyPageOffered, manifestHeaderValue, moduleOffered, parseManifest,
  parseManifestHeader, sourceOffered, type ModuleManifest,
} from '../module-manifest';
import { MODULE_SOURCES, MODULE_SOURCE_NEEDS, isModuleSourceId } from '../module-sources';
import { BUILTIN_MODULE_TYPES } from '../builtin-module-types';
import { PHOTO_SOURCE_KINDS } from '../photo-source';
import { WEATHER_PROVIDER_IDS } from '../weather-providers';

function manifestOf(raw: unknown): ModuleManifest {
  const parsed = parseManifest(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.manifest;
}

describe('parseManifest', () => {
  it('reads an except list and an only list', () => {
    const parsed = parseManifest({ version: 1, modules: { except: ['dad-joke'] }, sources: { only: ['librewxr'] } });
    expect(parsed).toEqual({
      ok: true,
      manifest: { modules: { mode: 'except', names: ['dad-joke'] }, sources: { mode: 'only', names: ['librewxr'] } },
      unknown: [],
    });
  });

  it('takes a file with neither list as offering everything', () => {
    const manifest = manifestOf({ version: 1 });
    expect(manifest).toEqual({});
    expect(moduleOffered(manifest, 'sports')).toBe(true);
    expect(sourceOffered(manifest, 'espn')).toBe(true);
  });

  it('hands back names it does not know without failing', () => {
    const parsed = parseManifest({ version: 1, modules: { except: ['dad-joke', 'hologram'] }, sources: { except: ['espn', 'teletext'] } });
    expect(parsed.ok && parsed.unknown).toEqual(['hologram', 'teletext']);
  });

  it('takes any plugin name, installed or not', () => {
    const parsed = parseManifest({ version: 1, modules: { only: ['clock', 'plugin:strava', 'plugin:*'] } });
    expect(parsed.ok && parsed.unknown).toEqual([]);
  });

  it.each([
    ['not an object', []],
    ['nothing', null],
    ['no version', { modules: { except: [] } }],
    ['another version', { version: 2 }],
    ['a key it does not know', { version: 1, module: { except: ['clock'] } }],
    ['a list with both', { version: 1, modules: { only: ['clock'], except: ['text'] } }],
    ['a list with neither', { version: 1, modules: {} }],
    ['a list that is an array', { version: 1, modules: ['clock'] }],
    ['names that are not text', { version: 1, sources: { only: ['espn', 3] } }],
    ['an empty name', { version: 1, sources: { only: [' '] } }],
    ['another word in a list', { version: 1, sources: { allow: ['espn'] } }],
  ])('refuses %s', (_what, raw) => {
    expect(parseManifest(raw).ok).toBe(false);
  });
});

describe('moduleOffered', () => {
  it('offers everything with no manifest', () => {
    expect(moduleOffered(null, 'sports')).toBe(true);
    expect(moduleOffered(undefined, 'plugin:anything')).toBe(true);
    expect(sourceOffered(null, 'espn')).toBe(true);
  });

  it('leaves out what except names and keeps the rest', () => {
    const manifest = manifestOf({ version: 1, modules: { except: ['chore-chart'] } });
    expect(moduleOffered(manifest, 'chore-chart')).toBe(false);
    // A full-screen module is a type of its own.
    expect(moduleOffered(manifest, 'fullscreen-chore-chart')).toBe(true);
    expect(moduleOffered(manifest, 'clock')).toBe(true);
  });

  it('keeps only what only names', () => {
    const manifest = manifestOf({ version: 1, modules: { only: ['clock', 'text'] } });
    expect(moduleOffered(manifest, 'clock')).toBe(true);
    expect(moduleOffered(manifest, 'weather')).toBe(false);
    expect(moduleOffered(manifest, 'plugin:strava')).toBe(false);
  });

  it('names one plugin or all of them', () => {
    const one = manifestOf({ version: 1, modules: { except: ['plugin:strava'] } });
    expect(moduleOffered(one, 'plugin:strava')).toBe(false);
    expect(moduleOffered(one, 'plugin:ha')).toBe(true);
    const all = manifestOf({ version: 1, modules: { except: ['plugin:*'] } });
    expect(moduleOffered(all, 'plugin:ha')).toBe(false);
    expect(moduleOffered(all, 'clock')).toBe(true);
    const only = manifestOf({ version: 1, modules: { only: ['plugin:*'] } });
    expect(moduleOffered(only, 'plugin:ha')).toBe(true);
    expect(moduleOffered(only, 'clock')).toBe(false);
  });

  it('takes a module away when the one service it needs is off', () => {
    const manifest = manifestOf({ version: 1, sources: { except: ['espn'] } });
    expect(moduleOffered(manifest, 'sports')).toBe(false);
    expect(moduleOffered(manifest, 'standings')).toBe(false);
    expect(moduleOffered(manifest, 'crypto')).toBe(true);
  });

  it('keeps a module that can use another service until the last one is off', () => {
    const one = manifestOf({ version: 1, sources: { except: ['muffinlabs'] } });
    expect(moduleOffered(one, 'history')).toBe(true);
    const both = manifestOf({ version: 1, sources: { except: ['muffinlabs', 'wikipedia'] } });
    expect(moduleOffered(both, 'history')).toBe(false);
  });

  it('needs both halves of the rain map', () => {
    expect(moduleOffered(manifestOf({ version: 1, sources: { except: ['osm-tiles'] } }), 'rain-map')).toBe(false);
    expect(moduleOffered(manifestOf({ version: 1, sources: { except: ['librewxr'] } }), 'rain-map')).toBe(false);
  });

  it('keeps weather while any weather source is left', () => {
    const hosted = manifestOf({ version: 1, sources: { only: ['librewxr', 'noaa'] } });
    expect(moduleOffered(hosted, 'weather')).toBe(true);
    expect(moduleOffered(hosted, 'fullscreen-weather')).toBe(true);
    expect(moduleOffered(manifestOf({ version: 1, sources: { only: ['librewxr'] } }), 'weather')).toBe(false);
  });

  it('lets the two lists choose separately', () => {
    const manifest = manifestOf({ version: 1, modules: { except: ['sports'] }, sources: { only: ['espn'] } });
    expect(moduleOffered(manifest, 'sports')).toBe(false);
    expect(moduleOffered(manifest, 'standings')).toBe(true);
    // Needs no service, so the source list does not touch it.
    expect(moduleOffered(manifest, 'clock')).toBe(true);
  });
});

describe('what follows from the lists', () => {
  it('offers a family page while one of its modules is', () => {
    const one = manifestOf({ version: 1, modules: { except: ['chore-chart'] } });
    expect(familyPageOffered(one, 'chores')).toBe(true);
    const both = manifestOf({ version: 1, modules: { except: ['chore-chart', 'fullscreen-chore-chart'] } });
    expect(familyPageOffered(both, 'chores')).toBe(false);
    expect(familyPageOffered(both, 'meals')).toBe(true);
    expect(anyModuleOffered(both, ['chore-chart', 'clock'])).toBe(true);
  });

  it('picks the first keyless weather source that is offered', () => {
    expect(defaultWeatherSource(null)).toBe('open-meteo');
    expect(defaultWeatherSource(manifestOf({ version: 1, sources: { except: ['open-meteo'] } }))).toBe('noaa');
    // Nothing keyless left: the usual one, which then asks for a source to be picked.
    expect(defaultWeatherSource(manifestOf({ version: 1, sources: { only: ['openweathermap'] } }))).toBe('open-meteo');
  });

  it('survives the trip through a header', () => {
    const manifest = manifestOf({ version: 1, modules: { except: ['plugin:*', 'dad-joke'] }, sources: { only: ['librewxr'] } });
    expect(parseManifestHeader(manifestHeaderValue(manifest))).toEqual(manifest);
    expect(manifestHeaderValue(null)).toBeNull();
    expect(parseManifestHeader(null)).toBeNull();
    expect(parseManifestHeader('not json')).toBeNull();
  });
});

describe('the table of outside services', () => {
  it('has one row per id', () => {
    const ids = MODULE_SOURCES.map((source) => source.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lists every weather source and every photo source that reaches outside the hub', () => {
    for (const id of WEATHER_PROVIDER_IDS) expect(isModuleSourceId(id), id).toBe(true);
    for (const kind of PHOTO_SOURCE_KINDS) {
      if (kind === 'library' || kind === 'wall') expect(isModuleSourceId(kind), kind).toBe(false);
      else expect(isModuleSourceId(kind), kind).toBe(true);
    }
  });

  it('names only real modules and real services in what a module needs', () => {
    for (const [type, need] of Object.entries(MODULE_SOURCE_NEEDS)) {
      expect(BUILTIN_MODULE_TYPES.has(type), type).toBe(true);
      for (const id of [...(need.any ?? []), ...(need.all ?? [])]) expect(isModuleSourceId(id), `${type}: ${id}`).toBe(true);
    }
  });
});

describe('the docs', () => {
  it('name every service a modules file can turn off', async () => {
    const { readFileSync } = await import('node:fs');
    const { MODULE_SOURCES } = await import('../module-sources');
    const page = readFileSync('website/content/docs/configuration.md', 'utf8');
    const missing = MODULE_SOURCES.map((source) => source.id).filter((id) => !page.includes(`\`${id}\``));
    expect(missing, 'add these to the sources table in website/content/docs/configuration.md').toEqual([]);
  });
});

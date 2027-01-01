/**
 * What the hub's modules file does, for the Status page and the downloaded
 * report. Nothing at all on a hub without one. Server only.
 */
import { BUILTIN_MODULE_TYPES } from './builtin-module-types';
import { moduleOffered, sourceOffered } from './module-manifest';
import { moduleManifestState } from './module-manifest-file';
import { MODULE_SOURCES } from './module-sources';
import type { SystemStats } from './system-stats-types';

export function moduleOfferFacts(): Pick<SystemStats['app'], 'moduleOffer'> {
  const { manifest, from, unknown, error } = moduleManifestState();
  if (!from) return {};
  return {
    moduleOffer: {
      from,
      modulesOff: [...BUILTIN_MODULE_TYPES].filter((type) => !moduleOffered(manifest, type)),
      sourcesOff: MODULE_SOURCES.filter((source) => !sourceOffered(manifest, source.id)).map((source) => source.name),
      unknown,
      error,
    },
  };
}

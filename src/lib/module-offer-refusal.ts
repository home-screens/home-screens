/**
 * The hub's refusal for something its modules file leaves out
 * (`module-manifest.ts`). Hiding a module is not enough: an old tab, a plugin
 * or a script can still call a route, so the route says no itself. Server only.
 */
import { RefusalError } from './refusal';
import { moduleOffered, sourceOffered } from './module-manifest';
import { moduleManifest } from './module-manifest-file';
import { moduleSourceName, type ModuleSourceId } from './module-sources';

/** The code every such refusal carries. */
const NOT_OFFERED_CODE = 'module.notOffered';

export function notOfferedError(what: string): RefusalError {
  return new RefusalError(403, NOT_OFFERED_CODE, `${what} is turned off on this Home Screens.`, { params: { what } });
}

export function isSourceOffered(id: ModuleSourceId): boolean {
  return sourceOffered(moduleManifest(), id);
}

function isModuleOffered(type: string): boolean {
  return moduleOffered(moduleManifest(), type);
}

/** Throws the refusal unless the hub may call this outside service. */
export function requireSource(id: ModuleSourceId): void {
  if (!isSourceOffered(id)) throw notOfferedError(moduleSourceName(id));
}

/** Throws the refusal unless at least one of these module types is offered. */
export function requireAnyModule(types: readonly string[], what: string): void {
  if (!types.some(isModuleOffered)) throw notOfferedError(what);
}

/** Whether a plugin, by the raw type its manifest names, is offered. */
export function isPluginOffered(moduleType: string): boolean {
  return isModuleOffered(`plugin:${moduleType}`);
}

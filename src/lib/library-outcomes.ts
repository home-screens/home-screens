import { blockedRemovals, rewriteMediaRefs, type MediaUsageMap, type MediaUse } from '@/lib/media-usage';

/**
 * What a surface does with the hub's answer to a library change: which
 * config references follow a move or a rename, why a file stayed behind, and
 * which photo is shown once one has gone. Pure and free of Node modules, so
 * the hub's move code, the editor and the phone all read the same rules.
 */

/** Where a library path went: the new spelling, or null to leave a value alone. */
export interface LibraryPathMap {
  file: (path: string) => string | null;
  folder: (folder: string) => string | null;
}

/** Files that moved or were renamed one by one; no folder changed its name. */
export function movedFilesMap(moved: ReadonlyArray<{ from: string; to: string }>): LibraryPathMap {
  const byFrom = new Map(moved.map((m) => [m.from, m.to]));
  return { file: (path) => byFrom.get(path) ?? null, folder: () => null };
}

/**
 * A folder renamed from `from` to `to`: every file under it follows, and so
 * does a slideshow playing the folder or one inside it. A folder that only
 * starts with the same letters (`trips` beside `trips-2024`) is left alone.
 */
export function renamedFolderMap(from: string, to: string): LibraryPathMap {
  const prefix = `${from}/`;
  const under = (value: string) => (value.startsWith(prefix) ? to + value.slice(from.length) : null);
  return { file: under, folder: (folder) => (folder === from ? to : under(folder)) };
}

/**
 * The config with every reference following `map`, for a copy of the config
 * the hub has already rewritten on disk (the open editor's). Returns the same
 * object when nothing in it named a path that moved.
 */
export function applyLibraryRewrite<T>(config: T, map: LibraryPathMap): T {
  return rewriteMediaRefs(config, map.file, map.folder).config;
}

/**
 * Of the uses that kept a file from being deleted or moved, the slideshow
 * whose last picture it is. Nothing else about a slideshow blocks, so a
 * slideshow among the blocking uses always means "its last picture"; with
 * none, a screen uses the file on its own.
 */
export function lastPictureUse(blocking: readonly MediaUse[]): MediaUse | undefined {
  return blocking.find((use) => use.kind === 'slideshow');
}

export interface KeptReasons {
  /** One slideshow use per file kept as a slideshow's last picture. */
  lastUses: MediaUse[];
  /** How many files were kept because a screen uses them on their own. */
  alone: number;
}

/** Why each kept file stayed, from one list of blocking uses per file. */
export function keptReasons(kept: ReadonlyArray<readonly MediaUse[]>): KeptReasons {
  const lastUses: MediaUse[] = [];
  let alone = 0;
  for (const uses of kept) {
    const last = lastPictureUse(uses);
    if (last) lastUses.push(last);
    else alone += 1;
  }
  return { lastUses, alone };
}

export interface LibraryDeletePlan {
  /** The files that will go, in the order asked for. */
  going: string[];
  /** The blocking uses of each file the hub would keep. */
  blocked: MediaUse[][];
}

/** A delete of `paths` judged by the hub's own rule before asking. */
export function planLibraryDelete(usage: MediaUsageMap, paths: readonly string[]): LibraryDeletePlan {
  const blocked = blockedRemovals(usage, paths, 'delete');
  return {
    going: paths.filter((path) => !blocked.has(path)),
    blocked: [...blocked.values()],
  };
}

/**
 * The photo to show once `path` leaves the list on view: the next one, else
 * the one before, else nothing (it was the only one, or was not on view).
 */
export function neighbourAfterRemoval(visible: ReadonlyArray<{ path: string }>, path: string): string | null {
  const at = visible.findIndex((item) => item.path === path);
  if (at === -1) return null;
  return visible[at + 1]?.path ?? visible[at - 1]?.path ?? null;
}

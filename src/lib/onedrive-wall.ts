import { hasEditorSession } from './auth';
import { readConfigCached } from './config-cache';
import type { ScreenConfiguration } from '@/types/config';

/**
 * Which OneDrive folders a wall may read: the ones the household put on a
 * screen. The Microsoft sign-in can see the whole drive, and a wall's cookie
 * or the display key must not be a way to browse it. Someone signed in to
 * the editor may look at a folder that is chosen but not saved yet.
 */

const foldersByConfig = new WeakMap<ScreenConfiguration, ReadonlySet<string>>();

/**
 * Every folder a photo source anywhere in the config names. Found by shape
 * and not by place: sources sit in modules, backgrounds, rotations and the
 * screensaver, and one missed here would be a wall with no pictures.
 */
function oneDriveFoldersIn(config: ScreenConfiguration): ReadonlySet<string> {
  const kept = foldersByConfig.get(config);
  if (kept) return kept;
  const folders = new Set<string>();
  const look = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(look);
      return;
    }
    const { kind, folderId } = value as { kind?: unknown; folderId?: unknown };
    if (kind === 'onedrive' && typeof folderId === 'string' && folderId) folders.add(folderId);
    Object.values(value).forEach(look);
  };
  look(config);
  foldersByConfig.set(config, folders);
  return folders;
}

/** The folders this caller is held to, or null for someone signed in, who is held to none. */
export async function oneDriveFoldersFor(request: Request): Promise<ReadonlySet<string> | null> {
  if (await hasEditorSession(request)) return null;
  return oneDriveFoldersIn(await readConfigCached());
}

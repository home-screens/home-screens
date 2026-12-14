/**
 * Earlier saves: the screens and settings as they were before each of the
 * last few stretches of editing, kept in `data/earlier-saves/` so a change
 * someone regrets can be undone days later (Settings > Backups & data).
 *
 * One file per save, the whole config as it was. The file's name carries
 * when that config was last saved and how much is in it, so the list is read
 * from the folder alone and never opens a file. Only the editor's whole-config
 * save adds one, and only the first save of a stretch of editing
 * (`startsEditingStretch`): the editor saves a moment after every change, and
 * the small changes the app makes by itself (a calendar's colour from the
 * wall, a display being added) would push every real save out in a day. Kept
 * out of backups, which already hold the current settings.
 */

import { promises as fs } from 'fs';
import path from 'path';
import { durableWriteFile, getDataRoot } from '@/lib/data-transaction';
import { getAllScreens } from '@/lib/display-filter';
import { CONFIG_FILE_PATH } from '@/lib/constants';
import type { ScreenConfiguration } from '@/types/config';
import {
  earlierSaveId, earlierSavesToDrop, parseEarlierSaveId, startsEditingStretch, type EarlierSave,
} from '@/lib/earlier-saves-list';

const EARLIER_SAVES_DIR = 'data/earlier-saves';
/**
 * When the editor last saved a change, as an ISO time. Its own file and not
 * the config's modified time, which the app's own small changes move too.
 * Not a `.json` name, so the list never takes it for a save.
 */
const LAST_EDITOR_SAVE_FILE = 'last-editor-save';
/** How much is in a config, for telling one save from another in the list. */
export function countScreensAndModules(config: ScreenConfiguration): { screens: number; modules: number } {
  const screens = getAllScreens(config);
  return { screens: screens.length, modules: screens.reduce((sum, screen) => sum + (screen.modules?.length ?? 0), 0) };
}

const dir = () => path.join(getDataRoot(), EARLIER_SAVES_DIR);
const fileOf = (id: string) => path.join(dir(), `${id}.json`);

async function savedIds(): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .filter((id) => parseEarlierSaveId(id) !== null);
}

/** Every earlier save, newest first. */
export async function listEarlierSaves(): Promise<EarlierSave[]> {
  return (await savedIds()).sort().reverse().map((id) => parseEarlierSaveId(id)!);
}

/** When the config now in use was last saved, or null before there is one. */
export async function currentConfigSavedAt(): Promise<Date | null> {
  try {
    return (await fs.stat(path.join(getDataRoot(), CONFIG_FILE_PATH))).mtime;
  } catch {
    return null;
  }
}

/**
 * Keep `config`, which was last saved at `at`, and drop what no longer fits.
 * Returns its id. Called from inside the data transaction that replaces the
 * config, so two saves cannot interleave.
 */
async function keepEarlierSave(config: ScreenConfiguration, at: Date): Promise<string> {
  const id = earlierSaveId(at, countScreensAndModules(config));
  await durableWriteFile(fileOf(id), JSON.stringify(config));
  for (const old of earlierSavesToDrop(await savedIds())) await fs.rm(fileOf(old), { force: true });
  return id;
}

const lastEditorSaveFile = () => path.join(dir(), LAST_EDITOR_SAVE_FILE);

/** Null when there is none or it cannot be read: a save then keeps, which is the safe way to be wrong. */
async function lastEditorSave(): Promise<Date | null> {
  try {
    const at = new Date((await fs.readFile(lastEditorSaveFile(), 'utf8')).trim());
    return isNaN(at.getTime()) ? null : at;
  } catch {
    return null;
  }
}

/**
 * The editor saved a change at `now` that replaced `config`, last saved at
 * `at`. Keeps `config` when this save starts a stretch of editing and returns
 * its id, or null when the stretch already has its earlier save. Notes the
 * save either way, so the stretch runs on while the editor keeps saving. Call
 * it from inside the data transaction that replaced the config.
 */
export async function keepWhatTheEditorReplaced(config: ScreenConfiguration, at: Date, now: Date): Promise<string | null> {
  const id = startsEditingStretch(await lastEditorSave(), now) ? await keepEarlierSave(config, at) : null;
  await fs.mkdir(dir(), { recursive: true });
  await fs.writeFile(lastEditorSaveFile(), now.toISOString());
  return id;
}

/**
 * Going back to an earlier save keeps the config it leaves, `config`, last
 * saved at `at`, whatever the stretch of editing says, so going back can be
 * undone. It also ends the stretch: the save gone back to leaves the list
 * while it is in use, so the editor's next change has to keep it again.
 */
export async function keepWhatGoingBackLeaves(config: ScreenConfiguration, at: Date): Promise<string> {
  const id = await keepEarlierSave(config, at);
  await fs.rm(lastEditorSaveFile(), { force: true });
  return id;
}

/** The config an earlier save holds, as saved; null when there is no such save. */
export async function readEarlierSave(id: string): Promise<unknown | null> {
  if (!parseEarlierSaveId(id)) return null;
  try {
    return JSON.parse(await fs.readFile(fileOf(id), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function removeEarlierSave(id: string): Promise<void> {
  if (parseEarlierSaveId(id)) await fs.rm(fileOf(id), { force: true });
}

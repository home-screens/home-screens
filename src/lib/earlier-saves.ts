/**
 * Earlier saves: the screens and settings as they were before each of the
 * last few saves made in the editor, kept in `data/earlier-saves/` so a
 * change someone regrets can be undone days later (Settings > Backups & data).
 *
 * One file per save, the whole config as it was. The file's name carries
 * when that config was last saved and how much is in it, so the list is read
 * from the folder alone and never opens a file. Only the editor's whole-config
 * save adds one: the small changes the app makes by itself (a calendar's
 * colour from the wall, a display being added) would push every real save out
 * in a day. Kept out of backups, which already hold the current settings.
 */

import { promises as fs } from 'fs';
import path from 'path';
import { durableWriteFile, getDataRoot } from '@/lib/data-transaction';
import { getAllScreens } from '@/lib/display-filter';
import { CONFIG_FILE_PATH } from '@/lib/constants';
import type { ScreenConfiguration } from '@/types/config';
import { earlierSaveId, earlierSavesToDrop, parseEarlierSaveId, type EarlierSave } from '@/lib/earlier-saves-list';

const EARLIER_SAVES_DIR = 'data/earlier-saves';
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
 * Returns its id. Call it from inside the data transaction that replaces the
 * config, so two saves cannot interleave.
 */
export async function keepEarlierSave(config: ScreenConfiguration, at: Date): Promise<string> {
  const id = earlierSaveId(at, countScreensAndModules(config));
  await durableWriteFile(fileOf(id), JSON.stringify(config));
  for (const old of earlierSavesToDrop(await savedIds())) await fs.rm(fileOf(old), { force: true });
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

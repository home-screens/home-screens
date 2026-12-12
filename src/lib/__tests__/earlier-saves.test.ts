import { beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { DEFAULT_CONFIG } from '@/lib/config';
import { getDataRoot } from '@/lib/data-transaction';
import {
  countScreensAndModules, keepEarlierSave, listEarlierSaves, readEarlierSave, removeEarlierSave,
} from '@/lib/earlier-saves';
import {
  EARLIER_SAVES_KEPT, earlierSaveDayGap, earlierSaveId, earlierSavesToDrop, parseEarlierSaveId,
} from '@/lib/earlier-saves-list';
import type { ScreenConfiguration } from '@/types/config';

const EARLIER_SAVES_DIR = 'data/earlier-saves';

const config = (name: string): ScreenConfiguration => ({
  ...DEFAULT_CONFIG,
  screens: [{ ...DEFAULT_CONFIG.screens[0]!, name, modules: [] }],
});
const at = (minute: number) => new Date(Date.UTC(2026, 11, 12, 22, minute, 0, 123));

describe('an earlier save\'s name', () => {
  it('carries when it was saved and how much is in it, and reads back', () => {
    const id = earlierSaveId(at(12), { screens: 3, modules: 21 });
    expect(id).toBe('20261212T221200123Z-s3-m21');
    expect(parseEarlierSaveId(id)).toEqual({ id, at: '2026-12-12T22:12:00.123Z', screens: 3, modules: 21 });
  });

  it('is the only thing accepted back: nothing that could name another file', () => {
    for (const bad of ['', '../config', '20261212T221200123Z-s3-m21.json', '20261212T221200123Z-s3-m21/../x', 'config', '20261312T221200123Z-s3-m21']) {
      expect(parseEarlierSaveId(bad)).toBeNull();
    }
  });

  it('sorts by time as text, so the oldest are the ones dropped', () => {
    const ids = Array.from({ length: 23 }, (_, i) => earlierSaveId(at(i), { screens: 1, modules: i }));
    const dropped = earlierSavesToDrop([...ids].reverse());
    expect(dropped.sort()).toEqual(ids.slice(0, 23 - EARLIER_SAVES_KEPT));
  });

  it('counts whole days between two dates', () => {
    expect(earlierSaveDayGap('2026-12-12', '2026-12-12')).toBe(0);
    expect(earlierSaveDayGap('2026-12-11', '2026-12-12')).toBe(1);
    expect(earlierSaveDayGap('2026-11-30', '2026-12-02')).toBe(2);
  });
});

describe('the earlier saves folder', () => {
  beforeEach(async () => {
    await fs.rm(path.join(getDataRoot(), EARLIER_SAVES_DIR), { recursive: true, force: true });
  });

  it('is empty before the first save', async () => {
    expect(await listEarlierSaves()).toEqual([]);
    expect(await readEarlierSave(earlierSaveId(at(1), { screens: 1, modules: 0 }))).toBeNull();
  });

  it('keeps a config whole and lists the newest first', async () => {
    const first = await keepEarlierSave(config('Morning'), at(1));
    const second = await keepEarlierSave(config('Evening'), at(2));
    expect((await listEarlierSaves()).map((s) => s.id)).toEqual([second, first]);
    expect(await readEarlierSave(first)).toEqual(config('Morning'));
    expect((await listEarlierSaves())[0]).toMatchObject({ at: at(2).toISOString(), ...countScreensAndModules(config('Evening')) });
  });

  it(`keeps the newest ${EARLIER_SAVES_KEPT} and lets the oldest go`, async () => {
    for (let i = 0; i < EARLIER_SAVES_KEPT + 3; i += 1) await keepEarlierSave(config(`Save ${i}`), at(i));
    const saves = await listEarlierSaves();
    expect(saves).toHaveLength(EARLIER_SAVES_KEPT);
    expect(await readEarlierSave(saves.at(-1)!.id)).toEqual(config('Save 3'));
  });

  it('ignores files that are not saves, and removes one by id only', async () => {
    const id = await keepEarlierSave(config('Morning'), at(1));
    await fs.writeFile(path.join(getDataRoot(), EARLIER_SAVES_DIR, 'notes.json'), '{}');
    expect((await listEarlierSaves()).map((s) => s.id)).toEqual([id]);
    await removeEarlierSave('notes');
    await removeEarlierSave(id);
    expect(await listEarlierSaves()).toEqual([]);
    expect(await fs.readdir(path.join(getDataRoot(), EARLIER_SAVES_DIR))).toEqual(['notes.json']);
  });
});

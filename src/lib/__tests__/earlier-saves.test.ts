import { beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { DEFAULT_CONFIG } from '@/lib/config';
import { getDataRoot } from '@/lib/data-transaction';
import {
  countScreensAndModules, keepWhatGoingBackLeaves, keepWhatTheEditorReplaced, listEarlierSaves,
  readEarlierSave, removeEarlierSave,
} from '@/lib/earlier-saves';
import {
  EARLIER_SAVES_KEPT, EARLIER_SAVES_STRETCH_GAP_MS, earlierSaveDayGap, earlierSaveId, earlierSavesToDrop,
  parseEarlierSaveId, startsEditingStretch,
} from '@/lib/earlier-saves-list';
import type { ScreenConfiguration } from '@/types/config';

const EARLIER_SAVES_DIR = 'data/earlier-saves';

const config = (name: string): ScreenConfiguration => ({
  ...DEFAULT_CONFIG,
  screens: [{ ...DEFAULT_CONFIG.screens[0]!, name, modules: [] }],
});
const at = (minute: number) => new Date(Date.UTC(2026, 11, 12, 22, minute, 0, 123));
/** A save kept whatever the stretch of editing says: what going back leaves. */
const keep = keepWhatGoingBackLeaves;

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

describe('which editor saves keep an earlier save', () => {
  const now = at(30);
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it('the first save of a stretch of editing does', () => {
    expect(startsEditingStretch(null, now)).toBe(true);
    expect(startsEditingStretch(ago(EARLIER_SAVES_STRETCH_GAP_MS), now)).toBe(true);
    expect(startsEditingStretch(ago(3 * 86_400_000), now)).toBe(true);
  });

  it('a save less than the gap after the editor last saved does not', () => {
    expect(startsEditingStretch(now, now)).toBe(false);
    expect(startsEditingStretch(ago(800), now)).toBe(false);
    expect(startsEditingStretch(ago(EARLIER_SAVES_STRETCH_GAP_MS - 1), now)).toBe(false);
  });

  it('a last save that reads as later than now (the clock was set back) does, so a wrong clock cannot stop the list', () => {
    expect(startsEditingStretch(new Date(now.getTime() + 86_400_000), now)).toBe(true);
    expect(startsEditingStretch(new Date(NaN), now)).toBe(true);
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
    const first = await keep(config('Morning'), at(1));
    const second = await keep(config('Evening'), at(2));
    expect((await listEarlierSaves()).map((s) => s.id)).toEqual([second, first]);
    expect(await readEarlierSave(first)).toEqual(config('Morning'));
    expect((await listEarlierSaves())[0]).toMatchObject({ at: at(2).toISOString(), ...countScreensAndModules(config('Evening')) });
  });

  it(`keeps the newest ${EARLIER_SAVES_KEPT} and lets the oldest go`, async () => {
    for (let i = 0; i < EARLIER_SAVES_KEPT + 3; i += 1) await keep(config(`Save ${i}`), at(i));
    const saves = await listEarlierSaves();
    expect(saves).toHaveLength(EARLIER_SAVES_KEPT);
    expect(await readEarlierSave(saves.at(-1)!.id)).toEqual(config('Save 3'));
  });

  it('keeps what the first editor save of a stretch replaced, and again only after a pause', async () => {
    const before = await keepWhatTheEditorReplaced(config('Before'), at(0), at(10));
    expect(before).not.toBeNull();
    expect(await keepWhatTheEditorReplaced(config('Step 1'), at(10), at(11))).toBeNull();
    // Eight minutes after the last save: still the same stretch.
    expect(await keepWhatTheEditorReplaced(config('Step 2'), at(11), at(19))).toBeNull();
    // The gap counts from the editor's last save, not from the kept one.
    expect(await keepWhatTheEditorReplaced(config('Step 3'), at(19), at(28))).toBeNull();
    const paused = await keepWhatTheEditorReplaced(config('Step 4'), at(28), at(38));
    expect(paused).not.toBeNull();
    expect((await listEarlierSaves()).map((s) => s.id)).toEqual([paused, before]);
    expect(await readEarlierSave(paused!)).toEqual(config('Step 4'));
  });

  it('going back keeps what it leaves inside a stretch, and the next change keeps the save gone back to', async () => {
    await keepWhatTheEditorReplaced(config('Before'), at(0), at(1));
    const left = await keepWhatGoingBackLeaves(config('Wrecked'), at(2));
    expect(await readEarlierSave(left)).toEqual(config('Wrecked'));
    // A minute later, well inside the stretch the editor was in.
    const goneBackTo = await keepWhatTheEditorReplaced(config('Before'), at(3), at(4));
    expect(goneBackTo).not.toBeNull();
    expect(await readEarlierSave(goneBackTo!)).toEqual(config('Before'));
    expect(await keepWhatTheEditorReplaced(config('Tweaked'), at(4), at(5))).toBeNull();
    expect(await listEarlierSaves()).toHaveLength(3);
  });

  it('ignores files that are not saves, and removes one by id only', async () => {
    const id = await keep(config('Morning'), at(1));
    await fs.writeFile(path.join(getDataRoot(), EARLIER_SAVES_DIR, 'notes.json'), '{}');
    expect((await listEarlierSaves()).map((s) => s.id)).toEqual([id]);
    await removeEarlierSave('notes');
    await removeEarlierSave(id);
    expect(await listEarlierSaves()).toEqual([]);
    expect(await fs.readdir(path.join(getDataRoot(), EARLIER_SAVES_DIR))).toEqual(['notes.json']);
  });
});

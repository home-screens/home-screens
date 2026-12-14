/**
 * Earlier saves end to end on the sandboxed data folder: the editor's save
 * (`PUT /api/config`) adds what it replaced, the list names it, and going
 * back puts it in use and keeps what it replaced in turn. Only sign-in and
 * the hub's own screen are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {}),
  requireDisplayAuth: vi.fn(async () => {}),
}));
const putHubPanelOnScreen = vi.fn();
vi.mock('@/lib/hub-panel-sync', () => ({ putHubPanelOnScreen: (...args: unknown[]) => putHubPanelOnScreen(...args) }));
vi.mock('@/lib/telemetry', () => ({ maybeSendBeacon: vi.fn(async () => {}) }));

import { NextRequest } from 'next/server';
import { PUT } from '../../route';
import { GET, POST } from '../route';
import { DEFAULT_CONFIG, readConfig, writeConfig } from '@/lib/config';
import { getDataRoot } from '@/lib/data-transaction';
import { readEarlierSave } from '@/lib/earlier-saves';
import { EARLIER_SAVES_STRETCH_GAP_MS, type EarlierSave } from '@/lib/earlier-saves-list';
import type { ScreenConfiguration } from '@/types/config';

const EARLIER_SAVES_DIR = 'data/earlier-saves';

const named = (config: ScreenConfiguration, name: string): ScreenConfiguration => ({
  ...config,
  screens: config.screens.map((screen, i) => (i === 0 ? { ...screen, name } : screen)),
});
const save = (config: ScreenConfiguration) =>
  PUT(new NextRequest('http://localhost/api/config', { method: 'PUT', body: JSON.stringify(config), headers: { 'Content-Type': 'application/json' } }));
const list = async () => (await (await GET(new NextRequest('http://localhost/api/config/saves'))).json()) as {
  saves: EarlierSave[]; current: { at: string | null; screens: number; modules: number };
};
const goBack = (id: unknown) =>
  POST(new NextRequest('http://localhost/api/config/saves', { method: 'POST', body: JSON.stringify({ id }), headers: { 'Content-Type': 'application/json' } }));

describe('earlier saves', () => {
  let start: ScreenConfiguration;

  beforeEach(async () => {
    vi.clearAllMocks();
    await fs.rm(path.join(getDataRoot(), EARLIER_SAVES_DIR), { recursive: true, force: true });
    await writeConfig(named(DEFAULT_CONFIG, 'Start'));
    start = await readConfig();
  });

  it('starts empty, with the config in use as the first row', async () => {
    const body = await list();
    expect(body.saves).toEqual([]);
    expect(body.current).toMatchObject({ screens: start.screens.length });
    expect(body.current.at).not.toBeNull();
  });

  it('keeps what the first save of a stretch of editing replaced, and nothing for the rest of it', async () => {
    expect((await save(named(start, 'Second'))).status).toBe(200);
    expect((await list()).saves).toHaveLength(1);
    expect((await save(await readConfig())).status).toBe(200);
    for (const name of ['Third', 'Fourth', 'Fifth']) expect((await save(named(start, name))).status).toBe(200);
    const saves = (await list()).saves;
    expect(saves).toHaveLength(1);
    expect(((await readEarlierSave(saves[0]!.id)) as ScreenConfiguration).screens[0]!.name).toBe('Start');
  });

  it('starts a new stretch once the editor has saved nothing for the gap', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-12T20:00:00Z'));
      await save(named(start, 'Second'));
      vi.setSystemTime(new Date('2026-12-12T20:09:00Z'));
      await save(named(start, 'Third'));
      expect((await list()).saves).toHaveLength(1);
      vi.setSystemTime(new Date(Date.parse('2026-12-12T20:09:00Z') + EARLIER_SAVES_STRETCH_GAP_MS));
      await save(named(start, 'Fourth'));
      const saves = (await list()).saves;
      expect(saves).toHaveLength(2);
      expect(((await readEarlierSave(saves[0]!.id)) as ScreenConfiguration).screens[0]!.name).toBe('Third');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the save gone back to once it is changed again, however soon', async () => {
    await save(named(start, 'Second'));
    const [kept] = (await list()).saves;
    const { undoId } = (await (await goBack(kept!.id)).json()) as { undoId: string };

    await save(named(start, 'Tweaked'));
    const saves = (await list()).saves;
    expect(saves).toHaveLength(2);
    expect(saves[1]!.id).toBe(undoId);
    expect(((await readEarlierSave(saves[0]!.id)) as ScreenConfiguration).screens[0]!.name).toBe('Start');

    await save(named(start, 'Tweaked again'));
    expect((await list()).saves).toHaveLength(2);
  });

  it('goes back, keeps what it replaced for Undo, and drops the row gone back to', async () => {
    await save(named(start, 'Second'));
    const [kept] = (await list()).saves;

    const res = await goBack(kept!.id);
    expect(res.status).toBe(200);
    const { undoId } = (await res.json()) as { undoId: string };
    expect((await readConfig()).screens[0]!.name).toBe('Start');
    expect(putHubPanelOnScreen).toHaveBeenCalledTimes(2);

    const after = (await list()).saves;
    expect(after.map((s) => s.id)).toEqual([undoId]);

    expect((await goBack(undoId)).status).toBe(200);
    expect((await readConfig()).screens[0]!.name).toBe('Second');
  });

  it('refuses a name that is not a save, and a save that is gone', async () => {
    for (const id of ['../config', 'config', 7, undefined]) expect((await goBack(id)).status).toBe(404);
    expect((await goBack('20200101T000000000Z-s1-m0')).status).toBe(404);
    expect((await readConfig()).screens[0]!.name).toBe('Start');
  });

  it('refuses a save a newer Home Screens wrote', async () => {
    const id = '20200101T000000000Z-s1-m0';
    await fs.mkdir(path.join(getDataRoot(), EARLIER_SAVES_DIR), { recursive: true });
    await fs.writeFile(path.join(getDataRoot(), EARLIER_SAVES_DIR, `${id}.json`), JSON.stringify({ ...start, version: 9999 }));
    expect((await goBack(id)).status).toBe(400);
    expect((await readConfig()).screens[0]!.name).toBe('Start');
  });
});

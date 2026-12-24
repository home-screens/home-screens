import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { flatten, loadDict } from '@/i18n/__tests__/helpers/dict';

/**
 * Restoring a backup replaces config, family, chores, chore history, meals,
 * rewards, routines, to-dos and timetables in one commit. The hub saves a copy
 * of all of it first, and the question the user answers promises that copy.
 *
 * This test is the pair: the behaviour and the sentence that describes it,
 * asserted together, so neither can drift on its own.
 */

// Auth is the only stub. The rest runs for real against the per-worker
// sandbox `data/` (see vitest.setup.ts), which is what makes "a copy was
// saved" a real observation rather than a mock assertion.
vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

import { POST } from '@/app/api/backup/route';
import { autoBackupRoot, listAutoBackups } from '@/lib/auto-backup-files';
import { readConfig, writeConfig } from '@/lib/config';
import { seedDataFile } from '@/test-utils';
import { getLatestSchemaVersion } from '@/lib/migrations';
import type { ScreenConfiguration } from '@/types/config';

function config(name: string): ScreenConfiguration {
  return {
    version: getLatestSchemaVersion(),
    screens: [{ id: 'default', name, modules: [] }],
    settings: { rotationIntervalMs: 30000, displayWidth: 1080, displayHeight: 1920 },
  } as unknown as ScreenConfiguration;
}

async function readCopy(name: string) {
  return JSON.parse(await fs.readFile(path.join(autoBackupRoot(), name), 'utf8'));
}

function restoreRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await writeConfig(config('Today'));
  await seedDataFile('data/chores.json', { chores: [] });
  await seedDataFile('data/family.json', { members: [], migrated: true });
  await fs.rm(autoBackupRoot(), { recursive: true, force: true });
});

describe('restoring a backup', () => {
  const backup = { _type: 'home-screens-backup', _version: 2, config: config('From the file'), chores: { chores: [] } };

  it('saves a copy of the setup it replaces, and that copy brings it back', async () => {
    const res = await POST(restoreRequest(backup));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ restored: { config: true }, copySaved: true });
    const [copy, ...others] = await listAutoBackups();
    expect(others).toEqual([]);
    expect(copy).toMatchObject({ beforeRemoval: true, beforeRestore: true });
    expect((await readCopy(copy.name)).config.screens[0].name).toBe('Today');

    expect((await POST(restoreRequest({ _auto: copy.name }))).status).toBe(200);
    expect((await readConfig()).screens[0].name).toBe('Today');
  });

  it('saves one for the settings-only file of early versions too', async () => {
    expect(await (await POST(restoreRequest(config('Old file')))).json()).toMatchObject({ copySaved: true });
    expect((await readCopy((await listAutoBackups())[0].name)).config.screens[0].name).toBe('Today');
  });

  it('never deletes the kept copy it is restoring to make room for its own', async () => {
    await writeConfig({ ...config('Today'), settings: { ...config('Today').settings, autoBackup: { enabled: true, keep: 1 } } } as ScreenConfiguration);
    await fs.mkdir(autoBackupRoot(), { recursive: true });
    const name = 'home-screens-auto-backup-before-removal-2026-01-05-0300.json';
    await fs.writeFile(path.join(autoBackupRoot(), name), JSON.stringify(backup));
    await fs.utimes(path.join(autoBackupRoot(), name), new Date('2026-01-05'), new Date('2026-01-05'));

    expect((await POST(restoreRequest({ _auto: name }))).status).toBe(200);
    expect((await readConfig()).screens[0].name).toBe('From the file');
    expect((await listAutoBackups()).map((copy) => copy.name)).toContain(name);
  });

  it.each([
    ['a backup', backup],
    ['the settings-only file of early versions', config('From the file')],
  ])('asks before it replaces anything with %s when the copy cannot be saved, and goes on when told to', async (_what, posted) => {
    // A file where the folder belongs: every write into it fails, like a broken card.
    await fs.mkdir(path.dirname(autoBackupRoot()), { recursive: true });
    await fs.writeFile(autoBackupRoot(), 'in the way');

    const asked = await POST(restoreRequest(posted));

    expect(asked.status).toBe(409);
    expect((await asked.json()).code).toBe('backup.noCopyBefore');
    expect((await readConfig()).screens[0].name).toBe('Today');

    const res = await POST(restoreRequest({ ...posted, _withoutCopy: true }));

    expect(res.status).toBe(200);
    expect((await res.json()).copySaved).toBe(false);
    expect((await readConfig()).screens[0].name).toBe('From the file');
    expect(await readConfig()).not.toHaveProperty('_withoutCopy');
  });

  it('saves nothing for a file it refuses', async () => {
    expect((await POST(restoreRequest({ _type: 'home-screens-backup', _version: 2, chores: 'nonsense' }))).status).toBe(400);
    expect(await listAutoBackups()).toEqual([]);
  });

  it('promises that copy in the question', () => {
    const words = flatten(loadDict('en-US', 'editor')!) as Record<string, string>;
    const at = 'settings.dataPage.autoBackup.copies';
    expect(words[`${at}.restoreConfirm.copyFirst`]).toMatch(/saved first/i);
    // And names the mark it carries in the list.
    expect(words[`${at}.restoreConfirm.copyFirst`]).toContain(words[`${at}.beforeRestore`]);
  });
});

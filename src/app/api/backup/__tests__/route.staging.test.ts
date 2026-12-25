import { describe, it, expect, beforeEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';

// Auth is stubbed, and four calls are wrapped so one test can make each
// fail once. Everything else, the stores, the zip, the plugin checks and the
// commit, runs for real against the sandbox data/.
vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));
vi.mock('@/lib/custom-icon-data', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/custom-icon-data')>();
  return { ...actual, readCustomIcons: vi.fn(actual.readCustomIcons) };
});
vi.mock('@/lib/backup-plugins', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/backup-plugins')>();
  return { ...actual, parsePluginBackup: vi.fn(actual.parsePluginBackup) };
});
vi.mock('@/lib/plugins', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/plugins')>();
  return { ...actual, stagePluginRestore: vi.fn(actual.stagePluginRestore) };
});

// Small limits for what is uploaded and imported, so files past them need not be huge here.
vi.mock('@/lib/media-formats', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/media-formats')>()),
  MAX_VIDEO_BYTES: 20,
  MAX_IMPORT_IMAGE_BYTES: 20,
}));
vi.mock('@/lib/auto-backup-run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/auto-backup-run')>();
  return { ...actual, saveCopyBeforeRestore: vi.fn(actual.saveCopyBeforeRestore) };
});

import { GET, POST } from '@/app/api/backup/route';
import { readConfig, writeConfig } from '@/lib/config';
import { getLatestSchemaVersion } from '@/lib/migrations';
import { readCustomIcons } from '@/lib/custom-icon-data';
import { parsePluginBackup } from '@/lib/backup-plugins';
import { installPluginFromFile, stagePluginRestore } from '@/lib/plugins';
import { runAutoBackup, saveCopyBeforeRestore } from '@/lib/auto-backup-run';
import { autoBackupRoot, listAutoBackups } from '@/lib/auto-backup-files';
import { updateAutoBackupState, EMPTY_AUTO_BACKUP_STATE } from '@/lib/auto-backup-state';
import { composeBackupArchive, stageRestoreArchive, stagedArchivePath } from '@/lib/backup-archive';
import { encryptCredentials } from '@/lib/backup-crypto';
import { readSecrets, writeSecrets } from '@/lib/secrets';
import { Readable } from 'node:stream';
import { seedDataFile } from '@/test-utils';
import type { ScreenConfiguration } from '@/types/config';

const BACKGROUNDS = path.join(process.cwd(), 'public', 'backgrounds');
const BEACH = path.join(BACKGROUNDS, 'beach.jpg');
const pluginsRoot = () => path.join(process.cwd(), 'data', 'plugins');

function config(name: string, extra: Partial<ScreenConfiguration['settings']> = {}): ScreenConfiguration {
  return {
    version: getLatestSchemaVersion(),
    screens: [{ id: 's1', name, modules: [], backgroundImage: '/backgrounds/beach.jpg' }],
    settings: { rotationIntervalMs: 30000, displayWidth: 1080, displayHeight: 1920, timezone: 'America/Chicago', ...extra },
  } as unknown as ScreenConfiguration;
}

function post(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A plugin folder as an install leaves it. */
async function install(id: string): Promise<void> {
  const src = path.join(process.cwd(), 'data', `.src-${id}`, id);
  await fs.mkdir(path.join(src, 'dist'), { recursive: true });
  await fs.writeFile(path.join(src, 'manifest.json'), JSON.stringify({
    id,
    name: `${id} name`,
    version: '1.0.0',
    description: 'A test plugin',
    author: 'Test',
    license: 'MIT',
    minAppVersion: '0.1.0',
    moduleType: id,
    category: 'general',
    icon: 'puzzle',
    defaultConfig: {},
    defaultSize: { w: 300, h: 200 },
    exports: { component: 'default' },
  }));
  await fs.writeFile(path.join(src, 'dist', 'bundle.js'), `// ${id}`);
  const tarball = path.join(process.cwd(), 'data', `.src-${id}.tar.gz`);
  execFileSync('tar', ['-czf', tarball, '-C', path.dirname(src), id]);
  await installPluginFromFile(await fs.readFile(tarball));
  await fs.rm(path.dirname(src), { recursive: true, force: true });
  await fs.rm(tarball, { force: true });
}

async function names(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

beforeEach(async () => {
  vi.clearAllMocks();
  // Back to the real call, with any failure a test queued and never reached gone.
  vi.mocked(readCustomIcons).mockReset();
  vi.mocked(parsePluginBackup).mockReset();
  vi.mocked(stagePluginRestore).mockReset();
  vi.mocked(saveCopyBeforeRestore).mockReset();
  await fs.rm(autoBackupRoot(), { recursive: true, force: true });
  await fs.rm(BACKGROUNDS, { recursive: true, force: true });
  await fs.mkdir(BACKGROUNDS, { recursive: true });
  await fs.rm(pluginsRoot(), { recursive: true, force: true });
  await updateAutoBackupState(() => structuredClone(EMPTY_AUTO_BACKUP_STATE));
  await seedDataFile('data/chores.json', { chores: [] });
  await seedDataFile('data/family.json', { members: [], migrated: true });
});

describe('a restore that fails after its commit', () => {
  it('still answers 200 with what came back, and names the step that failed', async () => {
    await writeConfig(config('Kitchen'));
    const bundle = await (await GET(new NextRequest('http://localhost/api/backup'))).json();
    await writeConfig(config('Changed since'));
    vi.mocked(readCustomIcons).mockRejectedValueOnce(new Error('the icon list could not be read'));

    const res = await POST(post(bundle));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.restored).toMatchObject({ config: true, customIcons: false });
    expect(body.missingIcons).toBe(0);
    expect(body.warnings).toEqual(['missingIcons']);
    expect((await readConfig()).screens[0].name).toBe('Kitchen');
  });

  it('says nothing about warnings when every step worked', async () => {
    await writeConfig(config('Kitchen'));
    const bundle = await (await GET(new NextRequest('http://localhost/api/backup'))).json();

    const body = await (await POST(post(bundle))).json();

    expect(body.restored).toMatchObject({ config: true });
    expect(body).not.toHaveProperty('warnings');
  });
});

describe('a restore that fails before its commit', () => {
  it('leaves no picture behind under a temporary name', async () => {
    await fs.writeFile(BEACH, Buffer.alloc(4096, 3));
    await writeConfig(config('Kitchen', { autoBackup: { enabled: true, pictures: 'used' } }));
    // A backup lists its plugins only when the hub has some.
    await install('radar');
    await runAutoBackup({ reason: 'manual' });
    const [copy] = await listAutoBackups();
    expect(copy.withPictures).toBe(true);
    await fs.rm(BEACH);
    await writeConfig(config('Changed since'));
    // The pictures are staged first; the plugin list is read after them.
    vi.mocked(parsePluginBackup).mockImplementationOnce(() => { throw new Error('the plugin list could not be read'); });

    const res = await POST(post({ _auto: copy.name }));

    expect(res.status).toBe(500);
    expect(vi.mocked(parsePluginBackup)).toHaveBeenCalledTimes(1);
    expect(await names(BACKGROUNDS)).toEqual([]);
    expect((await readConfig()).screens[0].name).toBe('Changed since');
  });

  it('leaves no plugin folder behind when a later plugin cannot be staged', async () => {
    await writeConfig(config('Kitchen'));
    await install('radar');
    await install('tides');
    const bundle = await (await GET(new NextRequest('http://localhost/api/backup'))).json();
    await fs.rm(pluginsRoot(), { recursive: true, force: true });
    await writeConfig(config('Changed since'));
    const real = vi.mocked(stagePluginRestore).getMockImplementation()!;
    vi.mocked(stagePluginRestore)
      .mockImplementationOnce(real)
      .mockRejectedValueOnce(new Error('the disk went away'));

    const res = await POST(post(bundle));

    expect(res.status).toBe(500);
    expect(vi.mocked(stagePluginRestore)).toHaveBeenCalledTimes(2);
    expect((await names(pluginsRoot())).filter((name) => name.startsWith('.tmp-restore-'))).toEqual([]);
    expect((await readConfig()).screens[0].name).toBe('Changed since');
  });
});

describe('a zip with locked keys, staged from a computer', () => {
  const PASSWORD = 'a good long password';

  /** Stage a zip of today's backup with its keys locked, as `POST /api/backup/upload` does; answers its id. */
  async function stageLockedZip(extra: Record<string, unknown> = {}): Promise<string> {
    const bundle = await (await GET(new NextRequest('http://localhost/api/backup'))).json();
    bundle.credentials = await encryptCredentials({ secrets: { openweathermap_key: 'from-backup' } }, PASSWORD);
    Object.assign(bundle, extra);
    const zip = composeBackupArchive(bundle, []);
    return stageRestoreArchive(Readable.toWeb(zip) as ReadableStream<Uint8Array>, 64 * 1024 * 1024);
  }

  const staged = async (id: string) => fs.access(stagedArchivePath(id)!).then(() => true, () => false);

  beforeEach(async () => {
    await writeSecrets({ openweathermap_key: 'on-the-hub' });
    await writeConfig(config('Kitchen'));
  });

  it('keeps the zip after a wrong password, and restores it with the right one', async () => {
    const id = await stageLockedZip();
    await writeConfig(config('Changed since'));

    const wrong = await POST(post({ _archive: id, _passphrase: 'not the password' }));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).code).toBe('bad_passphrase');
    expect(await staged(id)).toBe(true);
    expect((await readConfig()).screens[0].name).toBe('Changed since');

    const right = await POST(post({ _archive: id, _passphrase: PASSWORD }));
    expect(right.status).toBe(200);
    expect((await right.json()).credentials.applied).toContain('secrets');
    expect((await readConfig()).screens[0].name).toBe('Kitchen');
    expect(await readSecrets()).toMatchObject({ openweathermap_key: 'from-backup' });
    expect(await staged(id)).toBe(false);
  });

  it('keeps the zip after a wrong password, and restores the rest without the keys', async () => {
    const id = await stageLockedZip();
    await writeConfig(config('Changed since'));

    expect((await POST(post({ _archive: id, _passphrase: 'not the password' }))).status).toBe(400);
    const without = await POST(post({ _archive: id, _withoutKeys: true }));

    expect(without.status).toBe(200);
    expect(await without.json()).not.toHaveProperty('credentials');
    expect((await readConfig()).screens[0].name).toBe('Kitchen');
    expect(await readSecrets()).toMatchObject({ openweathermap_key: 'on-the-hub' });
    expect(await staged(id)).toBe(false);
  });

  it('keeps the zip when the password was not given yet', async () => {
    const id = await stageLockedZip();
    const res = await POST(post({ _archive: id }));
    expect((await res.json()).code).toBe('passphrase_required');
    expect(await staged(id)).toBe(true);
  });

  it('removes the zip after a refusal that is not about the keys', async () => {
    const id = await stageLockedZip({ family: 'not a family' });
    const res = await POST(post({ _archive: id, _passphrase: PASSWORD }));
    expect(res.status).toBe(400);
    expect(await staged(id)).toBe(false);
  });
});

describe('a restore with pictures, onto a hub that has newer ones', () => {
  const read = async (folder = '') => {
    const dir = path.join(BACKGROUNDS, folder);
    const files = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
    return Object.fromEntries(await Promise.all(files.map(async (name) => [name, await fs.readFile(path.join(dir, name), 'utf8')])));
  };
  const fill = async (files: Record<string, string>) => {
    for (const [file, contents] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(BACKGROUNDS, file)), { recursive: true });
      await fs.writeFile(path.join(BACKGROUNDS, file), contents);
    }
  };

  /** Both ways a zip restore starts: a copy the hub kept, and one staged from elsewhere. */
  async function backUp(how: 'kept' | 'staged'): Promise<Record<string, string>> {
    if (how === 'kept') {
      await runAutoBackup({ reason: 'manual' });
      return { _auto: (await listAutoBackups())[0].name };
    }
    const bundle = await (await GET(new NextRequest('http://localhost/api/backup'))).json();
    const pictures = ['beach.jpg', 'same.jpg', 'size.jpg', 'trip/a.jpg', 'trip/a.live.mov', 'trip/film.mp4'].map((file) => ({ path: file }));
    const zip = composeBackupArchive(bundle, pictures as Parameters<typeof composeBackupArchive>[1]);
    return { _archive: await stageRestoreArchive(Readable.toWeb(zip) as ReadableStream<Uint8Array>, 64 * 1024 * 1024) };
  }

  const OLD = { 'beach.jpg': 'old beach', 'same.jpg': 'the same', 'size.jpg': 'one', 'trip/a.jpg': 'old a', 'trip/a.live.mov': 'old clip', 'trip/film.mp4': 'old film' };
  const NEW = { 'beach.jpg': 'a newer beach', 'size.jpg': 'two', 'trip/a.jpg': 'a newer a', 'trip/a.live.mov': 'a newer clip', 'trip/film.mp4': 'a newer film' };

  beforeEach(async () => {
    await writeConfig(config('Kitchen', { autoBackup: { enabled: true, pictures: 'all' } }));
    await fill(OLD);
  });

  it.each(['kept', 'staged'] as const)('keeps every one of them beside the restored one (%s)', async (how) => {
    const source = await backUp(how);
    await fill(NEW);

    const res = await POST(post(source));

    expect(res.status).toBe(200);
    expect((await res.json()).pictures).toEqual({ added: 0, replaced: 5, kept: 1, keptBeside: 4, skipped: 0, failed: 0 });
    expect(await read()).toEqual({
      'beach.jpg': 'old beach', 'beach-2.jpg': 'a newer beach', 'same.jpg': 'the same', 'size.jpg': 'one', 'size-2.jpg': 'two',
    });
    expect(await read('trip')).toEqual({
      'a.jpg': 'old a', 'a.live.mov': 'old clip', 'a-2.jpg': 'a newer a', 'a-2.live.mov': 'a newer clip',
      'film.mp4': 'old film', 'film-2.mp4': 'a newer film',
    });
  });

  it.each(['kept', 'staged'] as const)('brings back a film and a photo bigger than an upload may be (%s)', async (how) => {
    const film = 'a film somebody copied onto the hub by hand';
    const photo = 'a photo somebody copied onto the hub by hand';
    await fill({ 'trip/film.mp4': film, 'trip/a.jpg': photo });
    const source = await backUp(how);
    await fs.rm(path.join(BACKGROUNDS, 'trip', 'film.mp4'));
    await fs.rm(path.join(BACKGROUNDS, 'trip', 'a.jpg'));

    const res = await POST(post(source));

    expect(res.status).toBe(200);
    expect(await read('trip')).toMatchObject({ 'film.mp4': film, 'a.jpg': photo });
  });

  it('only says to try again when another backup was still being written', async () => {
    const source = await backUp('staged');
    await fill(NEW);
    vi.mocked(saveCopyBeforeRestore).mockResolvedValueOnce('busy');

    const res = await POST(post(source));

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('backup.stillSaving');
    expect(await read()).toEqual({ 'beach.jpg': 'a newer beach', 'same.jpg': 'the same', 'size.jpg': 'two' });
  });

  it.each([['no-room', true], ['failed', false]] as const)('names a lack of room only when that was the reason (%s)', async (outcome, noRoom) => {
    const source = await backUp('kept');
    vi.mocked(saveCopyBeforeRestore).mockResolvedValueOnce(outcome);
    expect(await (await POST(post(source))).json()).toMatchObject({ code: 'backup.noCopyBefore', noRoom });
  });

  it('says that the copy from before a restore brought no pictures, while the screens show some', async () => {
    const source = await backUp('kept');
    await fill(NEW);
    expect(await (await POST(post(source))).json()).not.toHaveProperty('picturesNotInBackup');

    const copy = (await listAutoBackups()).find((c) => c.beforeRestore)!;
    expect(await (await POST(post({ _auto: copy.name }))).json()).toMatchObject({ picturesNotInBackup: true });

    // Screens with no picture from the library: nothing to explain.
    const plain = { _type: 'home-screens-backup', _version: 2, config: { ...config('Plain'), screens: [{ id: 's1', name: 'Plain', modules: [] }] } };
    expect(await (await POST(post(plain))).json()).not.toHaveProperty('picturesNotInBackup');
  });

  it('keeps the zip and drops the staged pictures when no copy could be saved, then goes on when told to', async () => {
    const source = await backUp('staged');
    await fill(NEW);
    await fs.rm(autoBackupRoot(), { recursive: true, force: true });
    await fs.writeFile(autoBackupRoot(), 'in the way');

    expect((await POST(post(source))).status).toBe(409);
    expect(await read()).toEqual({ 'beach.jpg': 'a newer beach', 'same.jpg': 'the same', 'size.jpg': 'two' });

    expect((await POST(post({ ...source, _withoutCopy: true }))).status).toBe(200);
    expect(await read()).toMatchObject({ 'beach.jpg': 'old beach', 'beach-2.jpg': 'a newer beach' });
  });
});

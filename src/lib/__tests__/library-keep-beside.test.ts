import { beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { isSameAsZipped, keepBeside } from '../library-keep-beside';

const LIBRARY = path.join(process.cwd(), 'public', 'backgrounds');
const at = (file: string) => path.join(LIBRARY, file);
const NONE = new Set<string>();

async function put(files: Record<string, string>): Promise<void> {
  for (const [file, contents] of Object.entries(files)) {
    await fs.mkdir(path.dirname(at(file)), { recursive: true });
    await fs.writeFile(at(file), contents);
  }
}

/** Every file in a library folder with what is in it. */
async function holds(folder = ''): Promise<Record<string, string>> {
  const names = (await fs.readdir(at(folder))).sort();
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await fs.readFile(path.join(at(folder), name), 'utf8')])));
}

/** What a restore does next: the backup's file takes the name in one step. */
async function restored(file: string, contents: string): Promise<void> {
  await fs.writeFile(`${at(file)}.tmp`, contents);
  await fs.rename(`${at(file)}.tmp`, at(file));
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(LIBRARY, { recursive: true, force: true });
  await fs.mkdir(LIBRARY, { recursive: true });
});

describe('isSameAsZipped', () => {
  it('goes by the contents, not only the size', async () => {
    await put({ 'beach.jpg': 'sunny' });
    const zipped = (contents: string) => ({ bytes: contents.length, crc32: crc32(contents) });
    expect(await isSameAsZipped(at('beach.jpg'), zipped('sunny'))).toBe(true);
    expect(await isSameAsZipped(at('beach.jpg'), zipped('rainy'))).toBe(false);
    expect(await isSameAsZipped(at('beach.jpg'), zipped('sunny day'))).toBe(false);
    expect(await isSameAsZipped(at('gone.jpg'), zipped('sunny'))).toBe(false);
  });
});

describe('keepBeside', () => {
  it('keeps the file under the next free name, in its own folder', async () => {
    await put({ 'trip/beach.jpg': 'new', 'trip/beach-2.jpg': 'somebody else' });
    expect(await keepBeside('trip/beach.jpg', NONE)).not.toBeNull();
    await restored('trip/beach.jpg', 'old');
    expect(await holds('trip')).toEqual({ 'beach.jpg': 'old', 'beach-2.jpg': 'somebody else', 'beach-3.jpg': 'new' });
  });

  it('never leaves a moment without the file', async () => {
    await put({ 'beach.jpg': 'new' });
    await keepBeside('beach.jpg', NONE);
    // The power goes here, before the restored file has the name.
    expect(await holds()).toEqual({ 'beach.jpg': 'new', 'beach-2.jpg': 'new' });
    // The same restore again does not keep it a second time.
    await keepBeside('beach.jpg', NONE);
    await restored('beach.jpg', 'old');
    expect(await holds()).toEqual({ 'beach.jpg': 'old', 'beach-2.jpg': 'new' });
  });

  it('has nothing to keep where there is no file', async () => {
    expect(await keepBeside('beach.jpg', NONE)).toBeNull();
    expect(await holds()).toEqual({});
  });

  it('puts everything back when the restored file cannot take the name', async () => {
    await put({ 'a.jpg': 'new', 'a.live.mov': 'new clip' });
    await (await keepBeside('a.jpg', NONE))!.undo();
    expect(await holds()).toEqual({ 'a.jpg': 'new', 'a.live.mov': 'new clip' });
  });

  it('takes a Live Photo\'s clip along, under a number free for both', async () => {
    await put({ 'a.jpg': 'new', 'a.live.mov': 'new clip', 'a-2.live.mov': 'another' });
    const kept = (await keepBeside('a.jpg', NONE))!;
    expect(kept.clip).toBe('a.live.mov');
    await restored('a.jpg', 'old');
    await kept.settle();
    // The restored picture came without a clip, so none is left to play over it.
    expect(await holds()).toEqual({ 'a.jpg': 'old', 'a-2.live.mov': 'another', 'a-3.jpg': 'new', 'a-3.live.mov': 'new clip' });
  });

  it('leaves the clip its name too when the backup has one of that name', async () => {
    await put({ 'a.jpg': 'new', 'a.live.mov': 'clip' });
    const kept = (await keepBeside('a.jpg', new Set(['a.jpg', 'a.live.mov'])))!;
    await restored('a.jpg', 'old');
    await kept.settle();
    expect(await holds()).toEqual({ 'a.jpg': 'old', 'a.live.mov': 'clip', 'a-2.jpg': 'new', 'a-2.live.mov': 'clip' });
  });

  it('keeps it on a disk that cannot give a file a second name', async () => {
    vi.spyOn(fs, 'link').mockRejectedValue(Object.assign(new Error('no links here'), { code: 'EPERM' }));
    await put({ 'a.jpg': 'new', 'a.live.mov': 'clip' });
    const kept = (await keepBeside('a.jpg', new Set(['a.jpg', 'a.live.mov'])))!;
    await restored('a.jpg', 'old');
    await kept.settle();
    expect(await holds()).toEqual({ 'a.jpg': 'old', 'a.live.mov': 'clip', 'a-2.jpg': 'new', 'a-2.live.mov': 'clip' });
  });
});

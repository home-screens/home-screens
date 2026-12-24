import { describe, expect, it } from 'vitest';
import { promises as fs } from 'fs';
import { call, inHub, install, put, setUpStorageHub } from '../../../__tests__/storage-harness';

setUpStorageHub();
const dataFile = () => inHub('data/plugin-data/photos/data.json');

describe('plugin data', () => {
  it('keeps a value for every display, and tells nothing saved from null', async () => {
    expect((await call('data', 'GET', { query: '?key=msg:1' })).body).toEqual({ entry: null });
    const saved = await put('msg:1', { from: 'Mia' });
    expect(saved.status).toBe(200);
    expect((await call('data', 'GET', { query: '?key=msg:1' })).body.entry).toEqual({ value: { from: 'Mia' }, revision: saved.body.revision });
    await put('empty', null);
    expect((await call('data', 'GET', { query: '?key=empty' })).body.entry.value).toBeNull();
  });

  it('lists by prefix and removes', async () => {
    await put('msg:1', 1); await put('msg:2', 2); await put('seen', true);
    const list = async () => (await call('data', 'GET', { query: '?prefix=msg:' })).body.entries.map((e: { key: string }) => e.key);
    expect(await list()).toEqual(['msg:1', 'msg:2']);
    await call('data', 'DELETE', { query: '?key=msg:1' });
    expect(await list()).toEqual(['msg:2']);
  });

  it('refuses a save built on a value another display has replaced', async () => {
    const first = await put('n', 1);
    const second = await put('n', 2, { ifRevision: first.body.revision });
    const late = await put('n', 3, { ifRevision: first.body.revision });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: 'conflict', current: { value: 2, revision: second.body.revision } });
    expect((await put('n', 9, { ifRevision: null })).body.code).toBe('conflict');
    expect((await put('new', 1, { ifRevision: null })).status).toBe(200);
  });

  it('loses nothing when displays save different keys at once', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => put(`k${i}`, i)));
    expect((await call('data', 'GET')).body.entries).toHaveLength(20);
  });

  it('writes nothing when the value is the same', async () => {
    await put('n', { a: 1 });
    const before = (await fs.stat(dataFile())).ino;
    await put('n', { a: 1 });
    expect((await fs.stat(dataFile())).ino).toBe(before);
  });

  it('answers 304 until something changes', async () => {
    await put('n', 1);
    const etag = (await call('data', 'GET')).headers.get('etag')!;
    expect((await call('data', 'GET', { headers: { 'if-none-match': etag } })).status).toBe(304);
    await put('n', 2);
    expect((await call('data', 'GET', { headers: { 'if-none-match': etag } })).status).toBe(200);
  });

  it('refuses a file it cannot read instead of starting again from empty', async () => {
    await put('n', 1);
    for (const broken of ['{"version":1,"ent', '{"version":1}']) {
      await fs.writeFile(dataFile(), broken);
      expect((await call('data', 'GET', { query: '?key=n' })).status).toBe(500);
      expect((await put('n', 2)).status).toBe(500);
      expect(await fs.readFile(dataFile(), 'utf8')).toBe(broken);
    }
  });

  it.each(['', 'a b', '../x', '__proto__', 'constructor', 'x'.repeat(129)])('refuses the key %j', async (key) => {
    expect((await put(key, 1)).body.code).toBe('bad-key');
  });

  it('refuses what does not fit, and too many saves in a minute', async () => {
    expect((await put('big', 'x'.repeat(1024 * 1024))).body.code).toBe('full');
    for (let i = 0; i < 29; i++) await put('n', i);
    expect((await put('n', 'last')).body.code).toBe('rate-limited');
  });

  // Every display runs the same card and saves the same things when it opens.
  it('does not count a save or a removal that changes nothing', async () => {
    const save = async () => Promise.all(Array.from({ length: 12 }, (_, i) => put(`msg:${i}`, `Message ${i}`)));
    for (let display = 0; display < 5; display++) {
      expect((await save()).map((r) => r.status)).toEqual(Array(12).fill(200));
    }
    for (let i = 0; i < 40; i++) expect((await call('data', 'DELETE', { query: '?key=nothing' })).status).toBe(200);
    // 12 real saves so far, so 18 are left in this minute.
    for (let i = 0; i < 18; i++) expect((await put('n', i)).status).toBe(200);
    expect((await put('n', 'last')).body.code).toBe('rate-limited');
    expect((await call('data', 'DELETE', { query: '?key=n' })).body.code).toBe('rate-limited');
    expect((await put('n', 17)).status).toBe(200);
  });

  it('is only for an installed, switched on plugin that asks for it', async () => {
    await install('plain', { permissions: [] });
    await install('off', { enabled: false });
    const code = async (id: string) => (await call('data', 'GET', { id })).body.code;
    expect(await code('plain')).toBe('no-permission');
    expect(await code('off')).toBe('not-installed');
    expect(await code('nobody')).toBe('not-installed');
  });
});

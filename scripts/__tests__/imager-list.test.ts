import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { imagerList, makeFromFolder, problemWith } from '../imager-list.mjs';

const repo = path.resolve(__dirname, '../..');
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const FACTS = {
  tag: 'v1.19.0', releaseDate: '2027-02-01',
  downloadSize: 8, downloadSha256: A, extractSize: 6442450944, extractSha256: B,
};

describe('imagerList', () => {
  const list = imagerList(FACTS);
  const [entry] = list.os_list;

  it('has every field Raspberry Pi Imager requires of a system', () => {
    for (const field of ['name', 'description', 'icon', 'url', 'extract_size', 'extract_sha256', 'image_download_size', 'release_date', 'devices']) {
      expect(entry, field).toHaveProperty(field);
    }
    for (const device of list.imager.devices) {
      for (const field of ['name', 'description', 'tags']) expect(device, field).toHaveProperty(field);
    }
  });

  it('names the image of the same release, and lets Imager ask its questions', () => {
    expect(entry.url).toBe('https://github.com/home-screens/home-screens/releases/download/v1.19.0/home-screens-v1.19.0.img.xz');
    expect(entry.description).toContain('1.19.0');
    expect(entry.init_format).toBe('cloudinit');
  });

  it('offers a model for every kind of Pi the image is for', () => {
    const offered = list.imager.devices.flatMap(({ tags }) => tags);
    expect(entry.devices.filter((tag) => !offered.includes(tag))).toEqual([]);
  });

  it('points at an icon that is in the repo', () => {
    const file = entry.icon.split('/v1.19.0/')[1];
    expect(existsSync(path.join(repo, file))).toBe(true);
  });

  it.each([
    ['a tag with no v', { tag: '1.19.0' }],
    ['no size', { extractSize: 0 }],
    ['half a checksum', { extractSha256: 'abc' }],
    ['no date', { releaseDate: '' }],
  ])('refuses %s', (_name, wrong) => {
    expect(() => imagerList({ ...FACTS, ...wrong })).toThrow();
  });
});

describe('makeFromFolder', () => {
  let folder: string;
  beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'hs-imager-list-')); });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('reads what the image build leaves behind', () => {
    const image = path.join(folder, 'home-screens-v1.19.0.img');
    writeFileSync(`${image}.xz`, '12345678');
    writeFileSync(`${image}.xz.sha256`, `${A}  home-screens-v1.19.0.img.xz\n`);
    writeFileSync(`${image}.json`, `{ "extractSize": 6442450944, "extractSha256": "${B}" }\n`);
    expect(makeFromFolder('v1.19.0', folder, '2027-02-01')).toEqual(imagerList(FACTS));
  });
});

describe('problemWith', () => {
  const answers = (list: unknown, size = 8, status = 200) => async (_url: string, init?: RequestInit) =>
    init?.method === 'HEAD'
      ? new Response(null, { status, headers: { 'content-length': String(size) } })
      : new Response(typeof list === 'string' ? list : JSON.stringify(list));
  const ask = (fetcher: ReturnType<typeof answers>) => problemWith('v1.19.0', 'https://homescreens.dev/imager.json', fetcher as typeof fetch);

  it('is content with a list for this release', async () => {
    expect(await ask(answers(imagerList(FACTS)))).toBeNull();
  });
  it('notices a list still on the version before', async () => {
    expect(await ask(answers(imagerList({ ...FACTS, tag: 'v1.18.0' })))).toContain('not v1.19.0');
  });
  it('notices an image that is not the size the list says', async () => {
    expect(await ask(answers(imagerList(FACTS), 9))).toContain('9 bytes');
  });
  it('notices an image that is not there', async () => {
    expect(await ask(answers(imagerList(FACTS), 8, 404))).toContain('404');
  });
  it('notices a page in place of the list', async () => {
    expect(await ask(answers('<!doctype html>'))).toContain('is not a list');
  });
});

describe('the address families use', () => {
  it('leads to the list on the latest release, and is the one the button opens', () => {
    const redirects = readFileSync(path.join(repo, 'website/public/_redirects'), 'utf8');
    expect(redirects).toContain('/imager.json https://github.com/home-screens/home-screens/releases/latest/download/imager.json 302');
    const button = readFileSync(path.join(repo, 'website/src/components/docs/ImagerLink.tsx'), 'utf8');
    expect(button).toContain('rpi-imager://open?repo=https://homescreens.dev/imager.json');
  });
});

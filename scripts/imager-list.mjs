#!/usr/bin/env node
/**
 * The list Raspberry Pi Imager reads to offer Home Screens by name. The release
 * run makes one for every image and puts it on the release beside it, and
 * https://homescreens.dev/imager.json forwards to the one on the latest stable
 * release, so nobody has to remember to update it.
 *
 *   node scripts/imager-list.mjs make <tag> <folder> [release date]
 *   node scripts/imager-list.mjs check <tag> <address>
 *
 * `make` reads the image, its .sha256 and the .img.json that build-image-ci.sh
 * left in the folder, and writes imager.json there. `check` reads a published
 * list the way Imager would and fails unless it offers that version and the
 * image it names is there, at the size it says.
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'home-screens/home-screens';
const ICONS = 'https://downloads.raspberrypi.com/imager/icons';

/**
 * The models Imager offers once it reads our list, copied from Raspberry Pi's
 * own (os_list_imagingutility_v4.json). Without these it offers none.
 */
const DEVICES = [
  {
    name: 'Raspberry Pi 5',
    description: 'Raspberry Pi 5, 500 / 500+, and Compute Module 5',
    icon: `${ICONS}/RPi_5.png`,
    tags: ['pi5-64bit'],
    matching_type: 'exclusive',
    capabilities: [],
  },
  {
    name: 'Raspberry Pi 4',
    description: 'Raspberry Pi 4 Model B, 400, and Compute Module 4 / 4S',
    icon: `${ICONS}/RPi_4.png`,
    tags: ['pi4-64bit'],
    matching_type: 'inclusive',
    capabilities: [],
  },
];

const SHA256 = /^[0-9a-f]{64}$/;

export function imagerList({ tag, releaseDate, downloadSize, downloadSha256, extractSize, extractSha256 }) {
  if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(tag)) throw new Error(`"${tag}" is not a release tag`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) throw new Error(`"${releaseDate}" is not a date`);
  for (const size of [downloadSize, extractSize]) {
    if (!Number.isInteger(size) || size <= 0) throw new Error(`"${size}" is not the size of an image`);
  }
  for (const sum of [downloadSha256, extractSha256]) {
    if (!SHA256.test(sum)) throw new Error(`"${sum}" is not a SHA-256`);
  }
  return {
    imager: { devices: DEVICES },
    os_list: [
      {
        name: 'Home Screens',
        description: `A smart display for your family, version ${tag.slice(1)}`,
        icon: `https://raw.githubusercontent.com/${REPO}/${tag}/public/icons/icon-192.png`,
        website: 'https://homescreens.dev',
        url: `https://github.com/${REPO}/releases/download/${tag}/home-screens-${tag}.img.xz`,
        release_date: releaseDate,
        extract_size: extractSize,
        extract_sha256: extractSha256,
        image_download_size: downloadSize,
        image_download_sha256: downloadSha256,
        // What makes Imager ask for the name, WiFi and password.
        init_format: 'cloudinit',
        architecture: 'armv8',
        devices: DEVICES.flatMap(({ tags }) => tags),
      },
    ],
  };
}

export function makeFromFolder(tag, folder, releaseDate) {
  const image = path.join(folder, `home-screens-${tag}.img`);
  const { extractSize, extractSha256 } = JSON.parse(readFileSync(`${image}.json`, 'utf8'));
  return imagerList({
    tag,
    releaseDate,
    extractSize,
    extractSha256,
    downloadSize: statSync(`${image}.xz`).size,
    downloadSha256: readFileSync(`${image}.xz.sha256`, 'utf8').split(/\s/)[0],
  });
}

/** What is wrong with the list at `address`, or null when a family would get `tag` from it. */
export async function problemWith(tag, address, fetcher = fetch) {
  const answer = await fetcher(address, { cache: 'no-store' });
  if (!answer.ok) return `${address} answered ${answer.status}`;
  const list = await answer.json().catch(() => null);
  const entry = list?.os_list?.[0];
  if (!entry) return `${address} is not a list`;
  if (!entry.url?.endsWith(`/${tag}/home-screens-${tag}.img.xz`)) return `${address} offers ${entry.url}, not ${tag}`;
  const image = await fetcher(entry.url, { method: 'HEAD' });
  if (!image.ok) return `The image it names answered ${image.status}`;
  const size = Number(image.headers.get('content-length'));
  if (size !== entry.image_download_size) return `The image is ${size} bytes and the list says ${entry.image_download_size}`;
  return null;
}

async function main([command, tag, where, date]) {
  if (command === 'make' && tag && where) {
    const list = makeFromFolder(tag, where, date || new Date().toISOString().slice(0, 10));
    writeFileSync(path.join(where, 'imager.json'), `${JSON.stringify(list, null, 2)}\n`);
    return;
  }
  if (command === 'check' && tag && where) {
    // GitHub can take a moment to serve a file that was just replaced.
    for (let attempt = 1; ; attempt += 1) {
      const problem = await problemWith(tag, where).catch((error) => String(error));
      if (!problem) break;
      if (attempt === 6) throw new Error(problem);
      console.log(`${problem}; asking again in 20 seconds`);
      await new Promise((resolve) => setTimeout(resolve, 20_000));
    }
    console.log(`${where} offers ${tag}`);
    return;
  }
  throw new Error('Usage: imager-list.mjs make <tag> <folder> [release date] | check <tag> <address>');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}

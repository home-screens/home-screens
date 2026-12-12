// Draws the phone home-screen icons in public/icons/ from src/app/icon.svg.
// Run after changing the icon: node scripts/generate/build-app-icons.mjs
//
// A phone cuts its own shape out of an icon (a rounded square on an iPhone, a
// circle on many Androids), so the "full" pictures fill the whole square with
// the icon's background and leave the rounding to the phone.
import { readFile, mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const svg = await readFile(new URL('../../src/app/icon.svg', import.meta.url), 'utf8');
const full = svg.replace('<rect width="256" height="256" rx="64"', '<rect width="256" height="256" rx="0"');
if (full === svg) throw new Error('icon.svg no longer has the rounded background this script squares off');
// Android's circle keeps only the middle 80%, so the drawing is shrunk into it.
const maskable = full
  .replace(/(<rect width="256" height="256" rx="0"[^>]*\/>)/, '$1<g transform="translate(25.6 25.6) scale(0.8)">')
  .replace('<defs>', '</g><defs>');

const out = new URL('../../public/icons/', import.meta.url);
await mkdir(out, { recursive: true });
const draw = (source, size, name) =>
  sharp(Buffer.from(source), { density: 72 * (size / 256) * 4 }).resize(size, size).png().toFile(new URL(name, out).pathname);

await draw(svg, 192, 'icon-192.png');
await draw(svg, 512, 'icon-512.png');
await draw(maskable, 512, 'icon-maskable-512.png');
await draw(full, 180, 'apple-touch-icon.png');
console.log('Wrote 4 icons to public/icons/');

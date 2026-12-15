// Stops a deploy that would publish the home page without its tour video.
//
// The video is kept out of git because of its size, so a fresh clone does not
// have it and a build from one exports a player that cannot play. wrangler runs
// this before every deploy (the "build" entry in wrangler.jsonc).
//
// It also writes out/videos/sizes.json. worker/video-ranges.js needs each
// video's size to answer a browser that asks for part of one, and Cloudflare
// does not tell it.
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'videos/home-screens-tour.mp4';
// Cloudflare refuses a single static file over 25 MiB.
const MAX_BYTES = 25 * 1024 * 1024;
// Anything this small is not the video.
const MIN_BYTES = 1024 * 1024;

const root = path.resolve(import.meta.dirname, '..');
const built = path.join(root, 'out', FILE);
const source = path.join(root, 'public', FILE);

function fail(message) {
  console.error(`\nTour video check failed: ${message}\n`);
  process.exit(1);
}

if (!fs.existsSync(built)) {
  fail(
    fs.existsSync(source)
      ? `out/${FILE} is missing. Run "npm run build" again, then deploy.`
      : `public/${FILE} is missing. It is not in git: copy it into public/videos, run "npm run build", then deploy.`,
  );
}

const size = fs.statSync(built).size;
const mib = (size / 1024 / 1024).toFixed(1);
if (size < MIN_BYTES) fail(`out/${FILE} is only ${mib} MiB, so it is not the real video.`);
if (size > MAX_BYTES) fail(`out/${FILE} is ${mib} MiB. Cloudflare takes at most 25 MiB per file.`);

const videos = path.dirname(built);
const sizes = {};
for (const name of fs.readdirSync(videos)) {
  if (name.endsWith('.mp4')) sizes[name] = fs.statSync(path.join(videos, name)).size;
}
fs.writeFileSync(path.join(videos, 'sizes.json'), `${JSON.stringify(sizes)}\n`);

console.log(`Tour video is in the build (${mib} MiB).`);

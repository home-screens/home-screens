import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { needsSetup } from '@/lib/setup-wizard';
import { migrateUp } from '@/lib/migrations';

/**
 * The config a fresh install starts from is written by the install script
 * and, on the pre-built image, by the image build. Each marks a config it
 * makes from nothing for first-time setup, and must never mark one that was
 * already there: running the installer again over a home in use would send
 * the family back to the setup pages.
 *
 * Neither script runs off a Pi, so the node program each one holds is lifted
 * out and run as written.
 */

const SEEDS = [
  { name: 'install.sh', file: path.join('scripts', 'install.sh'), args: (config: string) => [config, '90', '', 'lite'] },
  { name: 'the Pi image', file: path.join('image-creation', 'scripts', '04-install-app.sh'), args: (config: string) => [config] },
];

/** The `node -e "..."` program that writes config.json, as the script holds it. */
function seedProgram(file: string): string {
  const source = readFileSync(path.join(process.cwd(), file), 'utf-8');
  const mark = source.indexOf('setupPending: true');
  if (mark < 0) throw new Error(`${file} does not mark a new config for setup`);
  const start = source.lastIndexOf('node -e "', mark);
  const end = source.indexOf('\n"', mark);
  if (start < 0 || end < 0) throw new Error(`no node program around the mark in ${file}`);
  // Inside the shell's double quotes a backslash-escaped character is the character itself.
  return source.slice(start + 'node -e "'.length, end).replace(/\\([\\"$`])/g, '$1');
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'hs-setup-seed-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe.each(SEEDS)('the config $name seeds', ({ file, args }) => {
  const run = (config: string) => execFileSync('node', ['-e', seedProgram(file), ...args(config)], { encoding: 'utf-8' });

  it('marks a config made from nothing for first-time setup, and the mark survives being read', () => {
    const config = path.join(root, 'config.json');
    run(config);
    const written = JSON.parse(readFileSync(config, 'utf-8'));
    expect(written.setupPending).toBe(true);
    expect(needsSetup(migrateUp(written).config)).toBe(true);
  });

  it('never marks a config that was already there', () => {
    const config = path.join(root, 'config.json');
    writeFileSync(config, JSON.stringify({ version: 1, settings: { displayWidth: 1080, displayHeight: 1920 }, screens: [{ id: 'default', name: 'Kitchen', backgroundImage: '', modules: [] }] }));
    run(config);
    const written = JSON.parse(readFileSync(config, 'utf-8'));
    expect(written.setupPending).toBeUndefined();
    expect(written.screens[0].name).toBe('Kitchen');
  });
});

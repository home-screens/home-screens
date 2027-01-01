import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { KIOSK_BUNDLE_ENTRIES } from '@/lib/kiosk-bundle';

/**
 * The Wi-Fi files of a hub and of a display-only Pi.
 *
 * A hub gets them from setup-system, a display-only Pi from the hub's package
 * through a helper that takes no input and so has its own list. A file added
 * to one and not the other would leave half the household's Pis without it.
 */

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf-8');

interface Placed { file: string; destination: string }
const sorted = (list: Placed[]) => [...list].sort((a, b) => a.file.localeCompare(b.file));

/** What the Wi-Fi steps of setup-system put where. */
function onAHub(): Placed[] {
  const source = read('scripts/lib/setup-system.sh');
  const steps = [...source.matchAll(/^hs_step_wifi_\w+\(\) \{\n([\s\S]*?)^\}/gm)].map((m) => m[1].replace(/\\\n\s*/g, ''));
  if (steps.length === 0) throw new Error('no Wi-Fi steps in setup-system.sh');
  return steps.flatMap((step) =>
    step.split('\n').flatMap((line) => {
      const file = line.match(/< "\$\{HS_SYSTEM_FILES\}\/([^"]+)"/)?.[1];
      if (!file) return [];
      const direct = line.match(/hs_install_file (\S+)/)?.[1];
      const named = line.match(/tee "\$\{(\w+)\}"/)?.[1];
      const destination = direct ?? step.match(new RegExp(`\\b${named}="([^"]+)"`))?.[1];
      if (!destination) throw new Error(`cannot tell where setup-system.sh puts ${file}`);
      return [{ file, destination }];
    }),
  );
}

function onADisplay(): Placed[] {
  const list = read('scripts/kiosk-update-privileged.sh').match(/^WIFI_FILES=\(\n([\s\S]*?)^\)/m);
  if (!list) throw new Error('no WIFI_FILES in kiosk-update-privileged.sh');
  return [...list[1].matchAll(/"([^|"]+)\|([^|"]+)\|/g)].map(([, file, destination]) => ({ file, destination }));
}

/** The sleep targets a script masks. */
function masked(rel: string): string[] {
  const match = read(rel).match(/for target in ((?:\S+\.target ?)+); do/);
  if (!match) throw new Error(`no sleep targets in ${rel}`);
  return match[1].split(' ');
}

describe('Wi-Fi files', () => {
  it('a display-only Pi gets the same ones as a hub, in the same places', () => {
    expect(onAHub()).toHaveLength(7);
    expect(sorted(onADisplay())).toEqual(sorted(onAHub()));
  });

  it('the hub sends every one of them', () => {
    const sent = new Map(KIOSK_BUNDLE_ENTRIES.map((entry) => [entry.path, entry.source]));
    for (const { file } of onADisplay()) {
      expect(sent.get(`system/${file}`)).toBe(`scripts/system-files/${file}`);
      expect(existsSync(path.join(ROOT, 'scripts/system-files', file))).toBe(true);
    }
  });

  it('the timer is installed last, as the sign that the rest is there', () => {
    expect(onADisplay().at(-1)?.file).toBe('wifi-watchdog.timer');
  });

  it('neither goes to sleep', () => {
    expect(masked('scripts/kiosk-update-privileged.sh')).toEqual(masked('scripts/lib/setup-system.sh'));
  });
});

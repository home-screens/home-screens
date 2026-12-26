import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { execFileSync, spawnSync } from 'child_process';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { hubLabel } from '@/lib/remote-access-view';

/**
 * The avahi service file that lets the phone app find a Home Screens on the
 * home network (`_home-screens._tcp`, with the port and the household's name
 * for it).
 *
 * setup-system writes it with scripts/lib/announce-service.cjs, which runs
 * with no built app beside it, so the rule for the name is a copy of the
 * app's (hubLabel). This file holds the two to the same answer.
 */

const GENERATOR = path.join(process.cwd(), 'scripts', 'lib', 'announce-service.cjs');
const { buildAnnounceService, wallName, SERVICE_TYPE } = createRequire(import.meta.url)(GENERATOR) as {
  buildAnnounceService: (config: unknown, port: unknown) => string;
  wallName: (config: unknown) => string;
  SERVICE_TYPE: string;
};

const dir = mkdtempSync(path.join(os.tmpdir(), 'announce-service-'));
const nameIn = (file: string) => file.match(/<name[^>]*>(.*)<\/name>/)?.[1];

describe('the service file for the home network', () => {
  it('says the kind of service the app looks for, the port, and the main wall\'s name', () => {
    const file = buildAnnounceService({ displays: [{ id: 'hall', name: 'Hall' }, { id: 'main', name: 'Kitchen' }] }, '3210');
    expect(SERVICE_TYPE).toBe('_home-screens._tcp');
    expect(file).toContain('<type>_home-screens._tcp</type>');
    expect(file).toContain('<port>3210</port>');
    expect(file).toContain('  <name>Kitchen</name>');
    expect(file.endsWith('</service-group>\n')).toBe(true);
    // The address is what the phone asks; a name or a note about the household is not for the whole network to read.
    expect(file).not.toContain('txt-record');
  });

  it.each([
    [{ displays: [{ id: 'main', name: 'Kitchen' }] }],
    [{ displays: [{ id: 'hall', name: '  The\u0000 hall\n wall ' }] }],
    [{ displays: [{ id: 'main', name: 'Mum <3 & "Dad"' }] }],
    [{ displays: [{ id: 'main', name: 'A very long name for a wall that goes on and on and on' }] }],
    [{ displays: [{ id: 'main', name: 'Køkken 🍳' }] }],
  ])('names it as the app is told it is called: %j', (config) => {
    const called = hubLabel(config.displays, 'raspberrypi');
    expect(wallName(config)).toBe(called);
    const written = nameIn(buildAnnounceService(config, 3000))!;
    expect(written.replaceAll('&amp;', '&').replaceAll('&quot;', '"')).toBe(called);
    expect(written).not.toMatch(/[<>"]/);
  });

  it.each([[{}], [{ displays: [] }], [{ displays: [{ id: 'main', name: '   ' }] }], [{ displays: 'no' }], [null]])(
    'leaves the name to the computer\'s own when no wall has one: %j', (config) => {
      expect(buildAnnounceService(config, 3000)).toContain('  <name replace-wildcards="yes">%h</name>');
    });

  it('never lets a wall\'s name be read as one of avahi\'s wildcards', () => {
    expect(buildAnnounceService({ displays: [{ id: 'main', name: '100%h' }] }, 3000)).toContain('  <name>100%h</name>');
  });

  it('keeps a name to the 63 bytes a name on the network may be, and never cuts a letter in two', () => {
    const name = nameIn(buildAnnounceService({ displays: [{ id: 'main', name: '🍳'.repeat(20) }] }, 3000))!;
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(63);
    expect(name).toBe('🍳'.repeat(15));
  });

  it.each(['', 'abc', '0', '70000', '30.5', undefined])('refuses %j as a port', (port) => {
    expect(() => buildAnnounceService({}, port)).toThrow(/not a port/);
  });

  it('runs as a program over config.json, and over none', () => {
    const config = path.join(dir, 'config.json');
    writeFileSync(config, JSON.stringify({ displays: [{ id: 'main', name: 'Kitchen' }] }));
    expect(execFileSync('node', [GENERATOR, config, '3000'], { encoding: 'utf8' })).toBe(buildAnnounceService({ displays: [{ id: 'main', name: 'Kitchen' }] }, 3000));
    expect(execFileSync('node', [GENERATOR, path.join(dir, 'missing.json'), '3000'], { encoding: 'utf8' })).toContain('%h');
    expect(spawnSync('node', [GENERATOR, config, 'no'], { encoding: 'utf8' }).status).not.toBe(0);
  });

  it('is written by a step of setup-system that leaves a computer without avahi alone', () => {
    const steps = readFileSync(path.join(process.cwd(), 'scripts', 'lib', 'setup-system.sh'), 'utf-8');
    expect(steps).toMatch(/hs_step_announce\(\) \{\n {2}local desired\n {2}command -v avahi-daemon > \/dev\/null 2>&1 \|\| \[ -d \/etc\/avahi\/services \] \|\| return 0\n/);
    expect(steps).toMatch(/\n {2}hs_step_announce\n/);
  });
});

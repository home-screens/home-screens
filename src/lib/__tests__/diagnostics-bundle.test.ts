import { describe, it, expect } from 'vitest';
import { Readable } from 'stream';
import { inflateRawSync } from 'zlib';
import { composeDiagnosticsBundle, type BundleInput } from '@/lib/diagnostics-bundle';

async function collectZipEntries(stream: Readable): Promise<Set<string>> {
  // Minimal ZIP-central-directory parse: we look for 0x02014b50 markers
  // and read the file-name length + name that follows. This avoids adding
  // unzip as a test dependency.
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const buf = Buffer.concat(chunks);
  const entries = new Set<string>();
  const SIG = 0x02014b50;
  for (let i = 0; i < buf.length - 4; i++) {
    if (buf.readUInt32LE(i) === SIG) {
      const nameLen = buf.readUInt16LE(i + 28);
      const name = buf.slice(i + 46, i + 46 + nameLen).toString('utf8');
      entries.add(name);
      i += 45 + nameLen;
    }
  }
  return entries;
}

/** One file's text out of the archive, through the central directory (sizes in local headers may be zero). */
async function readZipEntry(stream: Readable, wanted: string): Promise<string | null> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const buf = Buffer.concat(chunks);
  for (let i = 0; i < buf.length - 4; i++) {
    if (buf.readUInt32LE(i) !== 0x02014b50) continue;
    const method = buf.readUInt16LE(i + 10);
    const compressed = buf.readUInt32LE(i + 20);
    const nameLen = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 46, i + 46 + nameLen).toString('utf8');
    if (name === wanted) {
      const local = buf.readUInt32LE(i + 42);
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.slice(start, start + compressed);
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    }
    i += 45 + nameLen;
  }
  return null;
}

function minimalInput(): BundleInput {
  return {
    meta: { version: '1.2.0', buildChannel: 'stable', updateChannel: 'stable', install: 'device', selfUpdate: true, build: null, generatedAt: '2026-04-17T12:00:00Z', node: 'v22.0.0', timeZoneData: '2026e', platform: 'darwin' },
    redactedConfig: { version: 1, settings: {}, screens: [] } as never,
    secretsStatus: { openweathermap_key: true, weatherapi_key: false },
    systemStats: { disk: {}, os: {}, memory: {}, app: {} } as never,
    displays: [
      {
        id: 'main',
        status: null,
        hwStats: null,
        browserStats: null,
        consoleLog: null,
        consoleLogNote: '[timeout] Display did not respond within 5s',
      },
      {
        id: 'kitchen',
        status: { currentScreen: { index: 0, id: 's1', name: 'S1' }, screenCount: 1,
                  activeProfile: null, displayState: 'active', timestamp: Date.now() },
        hwStats: null, browserStats: null,
        consoleLog: [{ level: 'error', message: 'boom', timestamp: Date.now() }],
        consoleLogNote: null,
      },
    ],
    journalctlText: 'Apr 17 12:00:00 myhost home-screens[1]: started',
    kioskCheckText: 'result: ok\nThe screen\'s browser is running.\n',
    kioskJournalText: 'Apr 17 12:00:00 myhost home-screens-kiosk-check[9]: ok: The screen\'s browser is running.',
    plugins: [{ id: 'standings', version: '0.1.0', manifestExcerpt: { id: 'standings' } }],
    telemetryRecent: { installId: 'abc...', lastBeaconAt: '2026-04-16T00:00:00Z' },
    updates: {
      autoUpdate: { runDate: '2026-04-17', at: '2026-04-17T09:07:00Z', result: 'skipped', reason: 'up-to-date' },
      failedUpdate: null,
    },
    errorsSummary: 'No ERROR lines in last 500 journal entries.\n',
    remoteAccess: null,
  };
}

describe('composeDiagnosticsBundle', () => {
  it('includes every top-level file listed in the spec', async () => {
    const stream = composeDiagnosticsBundle(minimalInput());
    const entries = await collectZipEntries(stream);
    expect(entries).toContain('meta.json');
    expect(entries).toContain('config-redacted.json');
    expect(entries).toContain('secrets-status.json');
    expect(entries).toContain('system-stats.json');
    expect(entries).toContain('logs/journalctl-home-screens.log');
    expect(entries).toContain('logs/kiosk-check.txt');
    expect(entries).toContain('logs/journalctl-kiosk.log');
    expect(entries).toContain('plugins.json');
    expect(entries).toContain('telemetry-recent.json');
    expect(entries).toContain('updates.json');
    expect(entries).toContain('errors-summary.txt');
    expect(entries).toContain('README.md');
  });

  it('has how remote access is doing on a hub that uses it, and not a word of it on one that does not', async () => {
    const without = minimalInput();
    expect(await collectZipEntries(composeDiagnosticsBundle(without))).not.toContain('remote-access.json');
    expect(await readZipEntry(composeDiagnosticsBundle(without), 'README.md')).not.toContain('remote-access');
    const used = { ...without, remoteAccess: { report: '{"wanted":true}', history: 'what happened\n' } };
    expect(await readZipEntry(composeDiagnosticsBundle(used), 'remote-access.json')).toBe('{"wanted":true}');
    expect(await readZipEntry(composeDiagnosticsBundle(used), 'logs/remote-access-history.log')).toBe('what happened\n');
    expect(await readZipEntry(composeDiagnosticsBundle(used), 'README.md')).toContain('`remote-access.json`');
  });

  it('emits one subdirectory per display with status/hw/browser/console files', async () => {
    const stream = composeDiagnosticsBundle(minimalInput());
    const entries = await collectZipEntries(stream);
    expect(entries).toContain('displays/main/status.json');
    expect(entries).toContain('displays/main/hw-stats.json');
    expect(entries).toContain('displays/main/browser-stats.json');
    expect(entries).toContain('displays/main/console.log');
    expect(entries).toContain('displays/kitchen/status.json');
    expect(entries).toContain('displays/kitchen/console.log');
  });

  it('names the channel a self-updating install follows, and its journal', async () => {
    const readme = await readZipEntry(composeDiagnosticsBundle(minimalInput()), 'README.md');
    expect(readme).toContain('Version:   1.2.0 (stable build, updates from the stable channel)');
    expect(readme).toContain('`logs/journalctl-home-screens.log`: last 500 systemd journal lines');
  });

  it('says a Docker image does not update itself, which channel it checks, and where its log comes from', async () => {
    const input = minimalInput();
    input.meta = { ...input.meta, version: '1.17.0-beta.0', buildChannel: 'beta', updateChannel: 'beta', install: 'docker', selfUpdate: false };
    const readme = await readZipEntry(composeDiagnosticsBundle(input), 'README.md');
    expect(readme).toContain('Version:   1.17.0-beta.0 (beta build, does not update itself, checks the beta channel)');
    expect(readme).not.toContain('updates from the');
    expect(readme).toContain('Docker keeps no journal');
    expect(readme).not.toContain('systemd journal lines');
  });
});

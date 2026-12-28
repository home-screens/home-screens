import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askService } from '../remote-service-fetch';
import { relayHelperVersion, remoteHelperVersion } from '../remote-helper-version';

let folder: string;

beforeEach(async () => { folder = await fs.mkdtemp(path.join(os.tmpdir(), 'helper-version-')); });
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await fs.rm(folder, { recursive: true, force: true });
});

/** A program that prints `words`, and notes each time it is run. */
async function program(name: string, words: string): Promise<string> {
  const file = path.join(folder, name);
  await fs.writeFile(file, `#!/bin/sh\necho "$1" >> '${file}.runs'\necho '${words}'\n`, { mode: 0o755 });
  return file;
}
const runs = async (file: string) => (await fs.readFile(`${file}.runs`, 'utf8')).trim().split('\n');

describe('the versions of the helpers on this computer', () => {
  it('are what the programs themselves say, asked once, and what the service is told', async () => {
    const cloudflared = await program('cloudflared', 'cloudflared version 2025.4.1 (built 2025-04-30-1234 UTC)');
    const frpc = await program('frpc', '0.61.0');
    vi.stubEnv('HS_REMOTE_HELPER_PATH', cloudflared);
    vi.stubEnv('HS_RELAY_HELPER_PATH', frpc);
    expect([await remoteHelperVersion(), await relayHelperVersion()]).toEqual(['2025.4.1', '0.61.0']);

    const fetched = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetched);
    await askService('https://service.example/v1/hub', { method: 'GET', headers: {} }, 5000);
    expect(new Headers(fetched.mock.calls[0][1]!.headers).get('User-Agent')).toMatch(/^HomeScreensHub\/\S+ cloudflared\/2025\.4\.1 frpc\/0\.61\.0$/);
    expect(await runs(cloudflared)).toEqual(['--version']);
    expect(await runs(frpc)).toEqual(['--version']);
  });

  it('are not made up for a program that is missing or says something else, which is asked again later', async () => {
    const file = path.join(folder, 'late');
    vi.stubEnv('HS_REMOTE_HELPER_PATH', file);
    vi.stubEnv('HS_RELAY_HELPER_PATH', await program('odd', 'hello'));
    expect([await remoteHelperVersion(), await relayHelperVersion()]).toEqual([null, null]);
    await program('late', 'cloudflared version 2026.1.2');
    expect(await remoteHelperVersion()).toBeNull();
    const later = Date.now() + 11 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    expect(await remoteHelperVersion()).toBe('2026.1.2');
  });
});

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { inflateRawSync } from 'zlib';
import { writeConfig } from '@/lib/config';
import { setConsoleLog, setDisplayStatus } from '@/lib/display-commands';
import { getLatestSchemaVersion } from '@/lib/migrations';
import { forgetHubLink, saveHubLink } from '@/lib/remote-access-data';
import { silenceConsole } from '@/test-utils';
import type { ScreenConfiguration } from '@/types/config';
import { STAND_IN_HUB_KEY, STAND_IN_URL } from '@/lib/__tests__/helpers/stand-in-backup-service';

// The computer's log, repeating the family's private calendar address.
const CALENDAR = 'https://calendar.example/private-abc123/basic.ics';
vi.mock('child_process', async (original) => {
  const { EventEmitter } = await import('events');
  return {
    ...(await original<typeof import('child_process')>()),
    spawn: vi.fn(() => {
      const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      setImmediate(() => {
        proc.stdout.emit('data', Buffer.from(`ERROR could not read ${CALENDAR} today\n`));
        proc.emit('close', 0);
      });
      return proc;
    }),
  };
});
vi.mock('@/lib/remote-access-collect', () => ({ collectRemoteAccess: async () => null }));

/** Every file in a zip, as text. */
function unzip(buf: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  for (let i = 0; i < buf.length - 4; i++) {
    if (buf.readUInt32LE(i) !== 0x02014b50) continue;
    const nameLen = buf.readUInt16LE(i + 28);
    const local = buf.readUInt32LE(i + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + buf.readUInt32LE(i + 20));
    files[buf.subarray(i + 46, i + 46 + nameLen).toString()] = (buf.readUInt16LE(i + 10) === 8 ? inflateRawSync(data) : data).toString();
    i += 45 + nameLen;
  }
  return files;
}

describe('POST /api/remote-access/support', () => {
  silenceConsole();
  const service = vi.fn<typeof fetch>();
  const answers = (status: number, body: unknown) => service.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
  const press = async () => {
    const { POST } = await import('../route');
    // The wall answers the call for its console log.
    const wall = setInterval(() => setConsoleLog('main', [{ timestamp: 1, level: 'error', message: `Failed: ${CALENDAR}` }] as never), 50);
    const res = await POST(new NextRequest('http://localhost/api/remote-access/support', { method: 'POST' }));
    clearInterval(wall);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };

  beforeAll(() => {
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    vi.stubEnv('HS_REMOTE_SERVICE_URL', STAND_IN_URL);
  });
  afterAll(() => vi.unstubAllEnvs());
  beforeEach(async () => {
    vi.stubGlobal('fetch', service);
    service.mockReset();
    await saveHubLink({ hubKey: STAND_IN_HUB_KEY, label: 'Kitchen', linkedAt: 1 });
    await writeConfig({
      version: getLatestSchemaVersion(),
      screens: [{ id: 's1', name: 'Grandma visits', modules: [{ id: 'm1', type: 'calendar', config: { icalUrl: CALENDAR } }], backgroundImage: '' }],
      settings: { rotationIntervalMs: 30000, displayWidth: 1080, displayHeight: 1920, timezone: 'America/Chicago' },
    } as unknown as ScreenConfiguration);
    setDisplayStatus({ currentScreen: { index: 0, id: 's1', name: 'Grandma visits' }, screenCount: 1, activeProfile: 'Holiday', displayState: 'active', timestamp: 1 }, 'main');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends how things are running on this hub\'s key, and leaves the family\'s setup and private addresses at home', async () => {
    answers(200, { id: 'x', keptUntil: 99 });
    expect(await press()).toEqual({ status: 200, body: { keptUntil: 99 } });
    const [url, init] = service.mock.calls[0];
    expect(url).toBe(`${STAND_IN_URL}/v1/hub/support-files`);
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: `Bearer ${STAND_IN_HUB_KEY}` } });

    const files = unzip(Buffer.from(init?.body as Uint8Array));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['meta.json', 'system-stats.json', 'logs/journalctl-home-screens.log', 'displays/main/console.log', 'errors-summary.txt', 'README.md']));
    for (const left of ['config-redacted.json', 'secrets-status.json', 'telemetry-recent.json']) {
      expect(Object.keys(files)).not.toContain(left);
      expect(files['README.md']).not.toContain(left);
    }
    expect(files['logs/journalctl-home-screens.log']).toBe('ERROR could not read [hidden] today\n');
    expect(files['displays/main/console.log']).toContain('Failed: [hidden]');
    const everything = Object.values(files).join('\n');
    for (const theirs of ['private-abc123', 'Grandma visits', 'Holiday', STAND_IN_HUB_KEY]) expect(everything).not.toContain(theirs);
    expect(JSON.parse(files['system-stats.json'])).not.toHaveProperty('app');
  }, 15_000);

  it.each([
    [429, 429, 'supportFile.tooMany'], [503, 503, 'supportFile.unreachable'], [404, 502, 'supportFile.notTaken'], [413, 502, 'supportFile.notTaken'],
  ])('says so when the service answers %i', async (said, status, code) => {
    answers(said, { error: { code: 'x' } });
    expect(await press()).toMatchObject({ status, body: { code } });
  }, 15_000);

  it('says so when the service cannot be reached', async () => {
    service.mockRejectedValue(new TypeError('fetch failed'));
    expect(await press()).toMatchObject({ status: 503, body: { code: 'supportFile.unreachable' } });
  }, 15_000);

  it('gathers and sends nothing on a hub that is not linked, and is not there where remote access is not offered', async () => {
    await forgetHubLink(STAND_IN_HUB_KEY, null);
    expect(await press()).toMatchObject({ status: 409, body: { code: 'supportFile.notLinked' } });
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    expect((await press()).status).toBe(404);
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    expect(service).not.toHaveBeenCalled();
  });
});

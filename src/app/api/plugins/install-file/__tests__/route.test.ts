import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/api-utils', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-utils')>('@/lib/api-utils');
  return { ...actual, withAuth: (handler: unknown) => handler };
});

vi.mock('@/lib/plugins', async () => {
  const actual = await vi.importActual<typeof import('@/lib/plugins')>('@/lib/plugins');
  return { ...actual, installPluginFromFile: vi.fn(), inspectPluginTarball: vi.fn() };
});

vi.mock('@/lib/audit', () => ({ audit: vi.fn() }));

import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { DifferentPluginError, inspectPluginTarball, installPluginFromFile, MAX_PLUGIN_TARBALL_BYTES, NotAPluginArchiveError } from '@/lib/plugins';
import { audit } from '@/lib/audit';

const mockInstall = vi.mocked(installPluginFromFile);
const mockInspect = vi.mocked(inspectPluginTarball);

/** Starts like a gzip file; the library is mocked, so the rest is never read. */
const GZIP = new Uint8Array([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0]);
const GZIP_SHA = crypto.createHash('sha256').update(GZIP).digest('hex');

const manifest = {
  id: 'weather-radar',
  name: 'Weather Radar',
  moduleType: 'weather-radar',
  version: '1.2.0',
  description: 'Rain radar',
  author: 'Someone',
  license: 'MIT',
  permissions: ['network'],
  secrets: [{ key: 'k', label: 'Radar API key', required: true }],
} as unknown as Awaited<ReturnType<typeof inspectPluginTarball>>['manifest'];

function upload(query: string, body: Uint8Array | null = GZIP, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/plugins/install-file${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/gzip', ...headers },
    body: body as BodyInit | null,
  });
}

describe('POST /api/plugins/install-file', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInstall.mockResolvedValue({ pluginId: 'weather-radar', version: '1.2.0' });
    mockInspect.mockResolvedValue({ manifest, installed: undefined });
  });

  it('check=1 describes the plugin and installs nothing', async () => {
    const res = await POST(upload('?check=1'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({
      sha256: GZIP_SHA,
      installedVersion: null,
      plugin: { id: 'weather-radar', name: 'Weather Radar', version: '1.2.0', permissions: ['network'], requiresConnection: false },
    });
    expect(data.plugin.secrets).toHaveLength(1);
    expect(mockInstall).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('check=1 names the version installed now', async () => {
    mockInspect.mockResolvedValue({
      manifest,
      installed: { id: 'weather-radar', version: '1.1.0', installedAt: '', enabled: true, moduleType: 'x', source: 'external' },
    });
    const data = await (await POST(upload('?check=1'))).json();
    expect(data.installedVersion).toBe('1.1.0');
  });

  it('check=1 refuses a file whose plugin is installed from the marketplace', async () => {
    mockInspect.mockResolvedValue({
      manifest,
      installed: { id: 'weather-radar', version: '1.1.0', installedAt: '', enabled: true, moduleType: 'x' },
    });
    const res = await POST(upload('?check=1'));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('plugins.alreadyInstalled');
  });

  it('check=1 for an update refuses a different plugin', async () => {
    const res = await POST(upload('?check=1&expect=pool-temp'));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'plugins.differentPlugin', params: { found: 'Weather Radar', expected: 'pool-temp' } });
  });

  it('installs and records it', async () => {
    const res = await POST(upload(`?sha256=${GZIP_SHA}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, pluginId: 'weather-radar', version: '1.2.0', sha256: GZIP_SHA });
    expect(mockInstall).toHaveBeenCalledWith(expect.any(Buffer), { expectId: undefined });
    expect(audit).toHaveBeenCalledWith({ action: 'plugin_install_file', pluginId: 'weather-radar', version: '1.2.0', sha256: GZIP_SHA }, expect.anything());
  });

  it('passes the plugin an update is for', async () => {
    await POST(upload('?expect=weather-radar'));
    expect(mockInstall).toHaveBeenCalledWith(expect.any(Buffer), { expectId: 'weather-radar' });
  });

  it('refuses to install a file other than the one that was checked', async () => {
    const res = await POST(upload(`?sha256=${'0'.repeat(64)}`));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('plugins.fileChanged');
    expect(mockInstall).not.toHaveBeenCalled();
  });

  it('refuses a file that is not gzip before the library sees it', async () => {
    for (const body of [new TextEncoder().encode('PK\u0003\u0004 a zip'), new Uint8Array(0), null]) {
      const res = await POST(upload('?check=1', body));
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('plugins.notAPluginFile');
    }
    expect(mockInspect).not.toHaveBeenCalled();
  });

  it('refuses a file over the size cap, by stated length and by count', async () => {
    const stated = await POST(upload('', GZIP, { 'Content-Length': String(MAX_PLUGIN_TARBALL_BYTES + 1) }));
    expect(stated.status).toBe(413);
    expect((await stated.json()).code).toBe('plugins.tooBig');

    const big = new Uint8Array(MAX_PLUGIN_TARBALL_BYTES + 1);
    big.set(GZIP);
    const counted = await POST(upload('', big));
    expect(counted.status).toBe(413);
    expect(mockInstall).not.toHaveBeenCalled();
  });

  it('refuses an expect that is not a plugin id', async () => {
    const res = await POST(upload('?expect=../etc'));
    expect(res.status).toBe(400);
    expect(mockInstall).not.toHaveBeenCalled();
  });

  it('maps what the library refuses', async () => {
    mockInstall.mockRejectedValueOnce(new DifferentPluginError('pool-temp', 'Pool Temperature', 'weather-radar'));
    expect((await (await POST(upload('?expect=weather-radar'))).json()).code).toBe('plugins.differentPlugin');

    mockInstall.mockRejectedValueOnce(new Error("A marketplace plugin with ID 'x' is already installed. Uninstall it first"));
    const clash = await POST(upload(''));
    expect(clash.status).toBe(409);

    mockInstall.mockRejectedValueOnce(new Error('This plugin needs Home Screens 9.0.0 or newer. Update Home Screens first.'));
    expect((await (await POST(upload(''))).json()).code).toBe('plugins.needsNewerHost');

    mockInstall.mockRejectedValueOnce(new Error('dist/bundle.js is missing.'));
    const broken = await POST(upload(''));
    expect(broken.status).toBe(400);
    expect(await broken.json()).toMatchObject({ code: 'plugins.notAPluginFile', detail: 'dist/bundle.js is missing.' });
    expect(audit).not.toHaveBeenCalled();
  });

  it('refuses gzip that holds no archive like any other file that is not a plugin, with no detail', async () => {
    mockInspect.mockRejectedValueOnce(new NotAPluginArchiveError());
    const res = await POST(upload('?check=1'));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe('plugins.notAPluginFile');
    expect(data).not.toHaveProperty('detail');
  });

  it('check=1 names the card type, so the editor can tell whether its cards are already on a screen', async () => {
    const data = await (await POST(upload('?check=1'))).json();
    expect(data.plugin.moduleType).toBe('weather-radar');
  });
});

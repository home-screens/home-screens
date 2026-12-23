import { afterEach, beforeEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';

let dir: string;
let cwd: () => string;

export async function install(id: string, { permissions = ['storage'], enabled = true } = {}) {
  const root = path.join(dir, 'data', 'plugins');
  await fs.mkdir(path.join(root, id), { recursive: true });
  await fs.writeFile(path.join(root, id, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', moduleType: id, permissions, allowedDomains: ['pics.example.com'] }));
  const file = path.join(root, 'installed.json');
  const current = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{"schemaVersion":1,"plugins":[]}'));
  current.plugins = [...current.plugins.filter((p: { id: string }) => p.id !== id), { id, version: '1.0.0', installedAt: new Date().toISOString(), enabled, moduleType: id }];
  await fs.writeFile(file, JSON.stringify(current));
}

/** A hub of its own for each test, with the `photos` plugin installed. */
export function setUpStorageHub() {
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hs-plugin-storage-')));
    cwd = process.cwd;
    process.cwd = () => dir;
    vi.resetModules();
    await install('photos');
  });
  afterEach(async () => {
    process.cwd = cwd;
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
}

type Handler = (request: NextRequest, context: { params: Promise<{ pluginId: string }> }) => Promise<Response>;
export async function call(kind: 'data' | 'images', method: 'GET' | 'PUT' | 'POST' | 'DELETE', { id = 'photos', query = '', body, headers }: { id?: string; query?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const route = (kind === 'data' ? await import('../data/[pluginId]/route') : await import('../images/[pluginId]/route')) as unknown as Record<string, Handler>;
  const request = new NextRequest(`http://hub/api/plugins/${kind}/${id}${query}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const res = await route[method](request, { params: Promise.resolve({ pluginId: id }) });
  return { status: res.status, headers: res.headers, body: res.status === 304 ? null : await res.json() };
}
export const put = (key: string, value: unknown, extra: object = {}) => call('data', 'PUT', { body: { key, value, ...extra } });
/** A path inside the test's own data folder. */
export const inHub = (relative: string) => path.join(dir, relative);

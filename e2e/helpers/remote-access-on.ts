import { execFileSync } from 'child_process';
import { existsSync, readFileSync, rmSync } from 'fs';
import { createServer } from 'net';
import path from 'path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { baseConfig } from './config-fixtures';
import type { FakeRemoteService } from './fake-remote-service';
import { launchServer, type HsServer } from './server';

/**
 * A hub that can really turn remote access on, for the specs: the service is
 * the local stand-in, the helper is `stand-in-remote-helper.mjs` named by
 * HS_REMOTE_HELPER_PATH, and the family's "address" is the hub's own remote
 * door, so the hub's check of its address goes out and comes back in through
 * the door as it would from the internet.
 */

export const REMOTE_ACCESS_PAGE = '/editor/settings?section=defaults&page=remoteAccess';
export const REMOTE_ACCESS_PASSWORD = 'the kettle is blue';
const STAND_IN = path.join(__dirname, 'stand-in-remote-helper.mjs');

export interface OnHub {
  server: HsServer;
  /** Where the door is, and so what the service says the family's address is. */
  door: string;
  doorPort: number;
}

const isFree = (port: number) => new Promise<boolean>((resolve) => {
  const probe = createServer();
  probe.once('error', () => resolve(false));
  probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});

/**
 * A port for a hub's door. The hub only takes it when remote access is
 * turned on, long after it was picked, so it must be one nothing else will
 * be handed meanwhile: each worker has a few of its own, well below the
 * numbers a computer hands out by itself to every other server the specs start.
 */
async function doorPortFor(nth: number): Promise<number> {
  const first = 21_000 + (Number(process.env.TEST_PARALLEL_INDEX ?? 0) * 4 + nth) * 10;
  for (let port = first; port < first + 10; port++) {
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port for a remote door from ${first}`);
}

/** `nth` tells apart the hubs one spec runs at the same time. */
export async function launchOnHub(service: FakeRemoteService, nth = 0): Promise<OnHub> {
  const doorPort = await doorPortFor(nth);
  const server = await launchServer(
    { 'config.json': baseConfig() },
    { HS_REMOTE_ACCESS: '1', HS_REMOTE_SERVICE_URL: service.url, HS_REMOTE_HELPER_PATH: STAND_IN, HS_RELAY_HELPER_PATH: STAND_IN, HS_REMOTE_PORT: String(doorPort), HS_REMOTE_SERVICE_PORT: String(doorPort) },
  );
  return { server, door: `http://127.0.0.1:${doorPort}`, doorPort };
}

const dataFile = (hub: OnHub, ...parts: string[]) => path.join(hub.server.sandboxDir, 'data', ...parts);
export const linkFile = (hub: OnHub) => dataFile(hub, 'remote-access.json');
export const helperDir = (hub: OnHub) => dataFile(hub, 'remote-helper');

interface HelperNote { event: 'started' | 'stopped' | 'orphaned'; pid: number; args?: string[]; env?: Record<string, string>; signal?: string }

/** What the stand-in helper noted about each start and stop, oldest first. */
export function helperNotes(hub: OnHub): HelperNote[] {
  const file = path.join(helperDir(hub), 'stand-in-helper.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as HelperNote);
}

/**
 * The stand-in helpers this hub started that are still running, by what `ps` shows of them.
 * The whole list is read, and on a busy computer it is longer than Node's default megabyte.
 */
export function helpersRunning(hub: OnHub): string[] {
  const all = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return all.split('\n').filter((line) => line.includes(STAND_IN) && line.includes(helperDir(hub)));
}

export async function doorIsOpen(hub: OnHub): Promise<boolean> {
  try {
    await fetch(`${hub.door}/api/health`, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

export async function signIn(request: APIRequestContext, password = REMOTE_ACCESS_PASSWORD): Promise<void> {
  const first = await request.post('/api/auth/password', { data: { newPassword: password } });
  if (first.ok()) return;
  const res = await request.post('/api/auth/login', { data: { password } });
  expect(res.ok(), await res.text()).toBe(true);
}

interface Status { linked: { step: string; access: { state: string; step: string | null; problem: string | null; stopped: string | null; link: string } } | null }
export const readStatus = async (request: APIRequestContext) => (await (await request.get('/api/remote-access')).json()) as Status;

/**
 * Signed in on a hub that is linked, subscribed, with its address chosen and
 * remote access never turned on: whatever the last case left is taken away.
 */
export async function linkedAndReady(request: APIRequestContext, hub: OnHub, service: FakeRemoteService): Promise<void> {
  await signIn(request);
  service.reset();
  await request.put('/api/auth/ip-allowlist', { data: { allowlist: [], bypassAuth: false, restrictAccess: false } });
  await request.delete('/api/remote-access/on');
  await request.delete('/api/remote-access/link');
  await request.delete('/api/remote-access');
  rmSync(linkFile(hub), { force: true });
  rmSync(helperDir(hub), { recursive: true, force: true });
  service.reset();

  expect((await request.post('/api/remote-access/link')).status()).toBe(200);
  service.approve();
  // A hub that was just linked turns remote access on by itself as soon as its address is chosen.
  // Turned off while it still waits for that, it leaves the turning on to the case.
  await expect.poll(async () => (await readStatus(request)).linked?.step, { timeout: 30_000 }).toBe('chooseAddress');
  expect((await request.delete('/api/remote-access/on')).status()).toBe(200);
  service.standing = { subscribed: true, address: hub.door, next: 'setUp' };
  service.routesTo = hub.doorPort;
  await expect.poll(async () => (await readStatus(request)).linked?.step, { timeout: 30_000 }).toBe('ready');
}

/** The same, with remote access turned on and the helper connected: where most cases begin, whatever ran before them. */
export async function linkedAndOn(request: APIRequestContext, hub: OnHub, service: FakeRemoteService): Promise<void> {
  await linkedAndReady(request, hub, service);
  expect((await request.post('/api/remote-access/on')).status()).toBe(200);
  await expect.poll(async () => {
    const access = (await readStatus(request)).linked?.access;
    return `${access?.state} ${access?.link}`;
  }, { timeout: 40_000 }).toBe('on connected');
}

/** Nothing the page is sent may hold the hub key, the long code or the helper's secret. */
export function watchForSecrets(page: Page, service: FakeRemoteService): () => void {
  const leaks: string[] = [];
  page.on('response', (response) => {
    if (!response.url().includes('/api/')) return;
    void response.text().then((text) => {
      if (/hs[dk]_[A-Za-z0-9_-]{10,}|standin_/.test(text) || service.secrets.some((secret) => text.includes(secret))) leaks.push(response.url());
    }, () => {});
  });
  return () => expect(leaks, 'answers that held a key, the long code or the helper secret').toEqual([]);
}

/** Presses "Turn on remote access" (or "Try again") and waits for the page to say it is on. */
export async function turnOnFromPage(page: Page): Promise<void> {
  await page.getByTestId('remote-access-turn-on').click();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-right-now')).toHaveAttribute('data-link', 'connected', { timeout: 15_000 });
}

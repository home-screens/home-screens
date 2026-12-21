import os from 'node:os';
import { fetchWithTimeout } from './api-utils';
import { audit } from './audit';
import { readConfig } from './config';
import { createRemoteAccessController, type RemoteAccessController } from './remote-access-controller';
import { remoteServiceUrl, remoteSiteFallback } from './remote-access-offer';
import { createRemoteService } from './remote-service';
import { hubLabel } from './remote-access-view';

/**
 * The one remote access controller of a running hub, with the real service,
 * the real clock and real timers behind it. Kept on `globalThis` so a module
 * loaded twice (a route and the boot hook) still shares one set of timers
 * and never asks the service twice as often as it was told to.
 */

/** How long the hub waits on the service before calling it out of reach. */
const SERVICE_TIMEOUT_MS = 8_000;

interface RuntimeState { controller?: RemoteAccessController }
const key = Symbol.for('home-screens.remote-access.v1');
const globals = globalThis as typeof globalThis & { [key]?: RuntimeState };
const state: RuntimeState = globals[key] ??= {};

export function remoteAccess(): RemoteAccessController {
  if (state.controller) return state.controller;
  const serviceUrl = remoteServiceUrl();
  state.controller = createRemoteAccessController({
    service: serviceUrl
      // One try each time: the controller already asks again at the pace the
      // service set, and a retry in between would break that pace. The
      // service never sends the hub elsewhere, so being sent elsewhere is
      // not an answer.
      ? createRemoteService(serviceUrl, (url, init) => fetchWithTimeout(url, { ...init, timeout: SERVICE_TIMEOUT_MS, retries: 0, cache: 'no-store', redirect: 'error' }))
      : null,
    siteFallback: remoteSiteFallback(),
    now: () => Date.now(),
    later: (ms, run) => {
      const timer = setTimeout(() => { void run(); }, ms);
      // Waiting on the website must not keep a hub that is shutting down alive.
      timer.unref();
      return () => clearTimeout(timer);
    },
    label: async () => hubLabel((await readConfig()).displays, os.hostname()),
    note: (event) => audit({ action: event === 'linked' ? 'remote_access_linked' : 'remote_access_unlinked_elsewhere' }),
  });
  return state.controller;
}

/**
 * Works out, for one request, the facts `admitWithoutAsking` needs. Shared
 * by the wall's heartbeat and by `POST /api/display/claim`.
 */
import type { NextRequest } from 'next/server';
import { getAdoptedDisplayIds } from './adopted-display-cache';
import { carriesDisplayKey, getIpAllowlistConfig, isAuthEnabled } from './auth';
import { getClientIP } from './api-utils';
import { isWindowOpen, type AdmissionFacts } from './display-admission';
import { MAIN_DISPLAY_ID } from './display-filter';
import { SINGLE_DISPLAY_KEY, readWalls } from './display-walls';
import { isIpAllowed } from './ip-allowlist';
import { isHubOwnScreen } from './wall-request';
import { isRemoteRequest } from './remote-request';

/**
 * Whether `displayId` names a display this hub has. A hub with one display
 * has no list: a wall that names none, or names `main`, is that display.
 */
export async function isDisplayAdopted(displayId: string | undefined): Promise<boolean> {
  const adopted = await getAdoptedDisplayIds();
  if (adopted) return adopted.includes(displayId ?? MAIN_DISPLAY_ID);
  return displayId === undefined || displayId === MAIN_DISPLAY_ID;
}

/**
 * Whether a caller at `address` is on an Allowed network while that switch
 * lets displays in without asking. Also read by `GET /api/display/walls`,
 * which tells a grown-up which walls come straight back after Remove.
 */
export function onAllowedNetwork(address: string, allow: { allowlist: string[]; bypassAuth: boolean }): boolean {
  return allow.bypassAuth && allow.allowlist.length > 0 && isIpAllowed(address, allow.allowlist);
}

/**
 * A request from outside the home is never let in as a wall by itself,
 * whatever it holds and whatever network it names: every fact that could
 * let it in is answered false. A grown-up can still let it in by hand.
 */
export async function admissionFacts(request: NextRequest, displayId: string | undefined): Promise<AdmissionFacts> {
  const passwordSet = await isAuthEnabled();
  if (!passwordSet || isRemoteRequest(request)) {
    return {
      passwordSet,
      holdsKey: false,
      hubOwnScreen: false,
      allowedNetwork: false,
      windowOpen: false,
      displayAdopted: false,
      windowAdmissions: 0,
    };
  }
  const [walls, allow, holdsKey, displayAdopted] = await Promise.all([
    readWalls(passwordSet),
    getIpAllowlistConfig(),
    carriesDisplayKey(request),
    isDisplayAdopted(displayId),
  ]);
  return {
    passwordSet,
    holdsKey,
    hubOwnScreen: isHubOwnScreen(request),
    allowedNetwork: onAllowedNetwork(getClientIP(request), allow),
    windowOpen: isWindowOpen(walls.windowStartedAt, Date.now()),
    displayAdopted,
    windowAdmissions: walls.windowAdmissions[displayId ?? SINGLE_DISPLAY_KEY] ?? 0,
  };
}

/**
 * Whether the browser asking for a `/display` page may be shown the wall.
 *
 * The page's HTML carries the display's whole layout and its module
 * settings, and `/display` is not behind the sign-in gate (a Pi in kiosk
 * mode cannot type a password). So on a hub with a password the page
 * checks for itself, before rendering anything: a wall that has been let
 * in, or someone signed in. Everyone else gets `WallGate`, which asks
 * `POST /api/display/claim` and never sees the layout.
 */
import { headers } from 'next/headers';
import { headersHoldSignIn, isAuthEnabled, wallFromCookies } from './auth';
import { isRemoteRequest } from './remote-request';

export interface WallPageAccess {
  /** Render the wall. False means render the gate instead. */
  show: boolean;
  /**
   * Offer to keep this browser as a wall. Set when it is shown on a sign-in
   * alone, with no wall cookie: a grown-up looking at the wall in a browser,
   * which stops when they sign out. Never from outside the home, where a
   * wall's cookie opens nothing.
   */
  offerKeep: boolean;
}

export async function wallPageAccess(): Promise<WallPageAccess> {
  if (!(await isAuthEnabled())) return { show: true, offerKeep: false };
  const asked = await headers();
  const wall = await wallFromCookies(asked.get('cookie') ?? '');
  if (wall?.status === 'in') return { show: true, offerKeep: false };
  if (await headersHoldSignIn(asked)) return { show: true, offerKeep: !isRemoteRequest({ headers: asked }) };
  return { show: false, offerKeep: false };
}

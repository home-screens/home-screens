/**
 * Whether a request came from outside the home.
 *
 * A hub trusts its home network: a kid's tablet ticks chores with no
 * sign-in, a Pi's scripts ask for their kiosk files by display name, the
 * screen plugged into the hub is let in on its address alone. None of that
 * may hold for a request a tunnel carried in from the internet, so those
 * arrive through a door of their own (`remote-door.ts`) and are marked here.
 *
 * The mark is a header stamped by `server-ip-patch.ts` on every request,
 * over anything the caller sent: `1` only when the request carried the
 * door's secret, which is made at boot, kept in memory and never leaves the
 * hub. A caller can neither claim the mark nor remove it, and a request that
 * carries a secret that is not the door's is answered at the stamp and
 * reaches nothing: a phone's key and the proof it is shown are each good at
 * one door, so nothing a caller sends decides which door it is.
 *
 * No imports, so the proxy, a route or a page can read it.
 */

/** Server-stamped: `1` for a request that came through the remote door, `0` otherwise. */
export const REMOTE_HEADER = 'x-hs-remote';

/** Carries the door's secret from the door to the hub's own port. Removed by the stamp before anything else reads the request. */
export const DOOR_SECRET_HEADER = 'x-hs-door';

interface DoorSecretState { secret?: string }
const key = Symbol.for('home-screens.remote-door-secret.v1');
const globals = globalThis as typeof globalThis & { [key]?: DoorSecretState };
const state: DoorSecretState = globals[key] ??= {};

/** The secret of the door that is open, or null when none is. */
export function getDoorSecret(): string | null {
  return state.secret ?? null;
}

/** Set when the door opens, cleared when it closes. */
export function setDoorSecret(secret: string | null): void {
  if (secret) state.secret = secret;
  else delete state.secret;
}

/**
 * True for a request that came in through the remote door. A missing stamp
 * (tests, a runtime without the instrumentation hook) answers false: with no
 * stamp there is no door either.
 */
export function isRemoteRequest(request: { headers: { get(name: string): string | null } }): boolean {
  return request.headers.get(REMOTE_HEADER) === '1';
}

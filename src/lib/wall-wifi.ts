/**
 * Setting up Wi-Fi on the wall's own touchscreen: the rules the wall page and
 * its route (`/api/display/wifi`) share. It is offered in one place only, the
 * screen plugged into the hub, and only while the hub has no cable and no
 * Wi-Fi, which is the one moment nobody can reach the hub any other way.
 */
import type { WifiNetwork } from './network-types';
import { isSecuredNetwork } from './wifi-profile';

/** A network as the wall lists it. */
export interface WallWifiNetwork {
  ssid: string;
  /** Signal as one to four bars. */
  bars: 1 | 2 | 3 | 4;
  /** It asks for a password. */
  secured: boolean;
  /** What the scan said its security is, handed back when joining. */
  security: string;
}

/** What `GET /api/display/wifi` answers. */
export interface WallWifiList {
  networks: WallWifiNetwork[];
}

/** What the wall sends to join. */
export interface WallWifiJoin {
  ssid: string;
  password?: string;
  security?: string;
  /** The name was typed by hand, so the network may not say its name out loud. */
  hidden?: boolean;
}

/**
 * Why the hub would not look or join, for the wall to say in words:
 * - `wifi.notThisScreen`: asked from anywhere but the hub's own screen
 * - `wifi.alreadyOnline`: the hub is on the home network, so Settings is the place
 * - `wifi.cannot`: this install may not change its computer's network
 * - `wifi.noAdapter`: the computer has no Wi-Fi of its own
 */
export type WallWifiRefusal = 'wifi.notThisScreen' | 'wifi.alreadyOnline' | 'wifi.cannot' | 'wifi.noAdapter';

/** The most networks the wall lists: what fits a portrait screen without scrolling. */
export const WALL_WIFI_MAX_NETWORKS = 7;

/** A password's least and most length, the same as Settings asks (`validateWPAPassword`). */
export const WIFI_PASSWORD_MIN = 8;
export const WIFI_PASSWORD_MAX = 63;
/** A network name is at most 32 characters. */
export const WIFI_NAME_MAX = 32;

/**
 * A set-up wall offers Wi-Fi setup only after the hub has been without any
 * network for this long, so a router restarting never puts a button on the
 * wall.
 */
export const LOST_NETWORK_OFFER_AFTER_MS = 2 * 60_000;
/** How often the hub's own screen asks whether the hub still has a network. */
export const LOST_NETWORK_CHECK_MS = 30_000;

/** nmcli's 0 to 100 as bars. */
export function signalBars(signal: number): 1 | 2 | 3 | 4 {
  if (signal >= 75) return 4;
  if (signal >= 50) return 3;
  if (signal >= 25) return 2;
  return 1;
}

/** The scan as the wall shows it: strongest first, named networks only, no more than fit. */
export function wallNetworks(scan: readonly WifiNetwork[]): WallWifiNetwork[] {
  return [...scan]
    .filter((n) => n.ssid.trim() !== '')
    .sort((a, b) => b.signal - a.signal || a.ssid.localeCompare(b.ssid))
    .slice(0, WALL_WIFI_MAX_NETWORKS)
    .map((n) => ({ ssid: n.ssid, bars: signalBars(n.signal), secured: isSecuredNetwork(n.security), security: n.security }));
}

/** Whether Join can be pressed: an open network needs nothing typed, any other a whole password. */
export function passwordReady(secured: boolean, password: string): boolean {
  if (!secured) return true;
  return password.length >= WIFI_PASSWORD_MIN && password.length <= WIFI_PASSWORD_MAX;
}

/**
 * Whether a set-up wall offers Wi-Fi setup now: the hub has had no network
 * since `offSince` for long enough. `offSince` is null while it has one.
 */
export function offersLostWifi(offSince: number | null, now: number): boolean {
  return offSince !== null && now - offSince >= LOST_NETWORK_OFFER_AFTER_MS;
}

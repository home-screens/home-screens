/**
 * The hub's side of Wi-Fi setup on its own touchscreen: who may ask, which
 * adapter is used, and the join itself. The joining is the code Settings >
 * Network runs (`wifi-join.ts`, `wifi-profile.ts`).
 */
import { pickLanIpv4 } from './hub-address';
import { getHostCapabilities } from './host-capabilities';
import { listWifiProfiles, nmcli, nmcliSudo } from './network-commands';
import { parseTerseFields } from './network-parse';
import { ensureSudo } from './sudo-grant';
import { isHubOwnScreen } from './wall-request';
import { disableCloudInitNetwork, ensureWifiProfile, PasswordRequiredError, WIFI_UP_TIMEOUT_MS } from './wifi-join';
import { scanWifi } from './wifi-scan';
import { buildRestoreSecurityArgs, buildUpArgs, isOwnProfile, isSecuredNetwork, parseSavedSecurity, readSavedSecurityArgs, type SavedWifiSecurity } from './wifi-profile';
import type { WallWifiJoin, WallWifiRefusal } from './wall-wifi';

/**
 * Why this request may not set up Wi-Fi, or null when it may. Only the screen
 * plugged into the hub, and only while the hub has no address on any network:
 * then nobody at home or outside can reach these routes at all, and once the
 * hub is reachable Settings > Network, behind the sign-in, is the way.
 */
export async function wallWifiRefusal(request: Request): Promise<WallWifiRefusal | null> {
  if (!isHubOwnScreen(request)) return 'wifi.notThisScreen';
  if (pickLanIpv4() !== null) return 'wifi.alreadyOnline';
  if (!getHostCapabilities().systemSettings) return 'wifi.cannot';
  if (!(await ensureSudo()).ok) return 'wifi.cannot';
  return null;
}

/** The computer's Wi-Fi adapter, or null when it has none. */
export async function findWifiAdapter(): Promise<string | null> {
  try {
    const output = await nmcli(['-t', '-f', 'DEVICE,TYPE', 'device', 'status']);
    for (const line of output.split('\n')) {
      const [device, type] = parseTerseFields(line);
      if (device && type === 'wifi') return device;
    }
  } catch {
    // No nmcli on this computer
  }
  return null;
}

/** What the profile for a network this hub already knew holds, or null when it cannot be read. */
async function savedSecurity(uuid: string): Promise<SavedWifiSecurity | null> {
  try {
    return parseSavedSecurity(await nmcliSudo(readSavedSecurityArgs(uuid)));
  } catch {
    return null;
  }
}

/**
 * The security of a network whose name was typed by hand, which the wall
 * cannot know: what a look around says for that name, whether or not the
 * wall's short list had room for it. A network that is not seen at all (one
 * that does not say its name) is taken by whether a password was typed.
 */
async function securityOfTyped(iface: string, join: WallWifiJoin): Promise<string> {
  try {
    const seen = (await scanWifi(iface)).find((n) => n.ssid === join.ssid);
    if (seen) return seen.security;
  } catch {
    // No look possible right now: go by the password.
  }
  return join.password ? 'WPA2' : '';
}

/**
 * Join a network from the wall, leaving nothing behind when it does not
 * join. A network that was not known before is forgotten again. One the hub
 * knew already gets its saved password back: a wrong one typed at the wall
 * while the router was only slow must not be what the hub tries from then
 * on. It throws what nmcli said when the join fails.
 */
export async function joinFromWall(iface: string, join: WallWifiJoin): Promise<void> {
  const profiles = await listWifiProfiles();
  const before = new Set(profiles.map((p) => p.uuid));
  const known = profiles.find((p) => isOwnProfile(p, join.ssid, iface));
  const saved = known ? await savedSecurity(known.uuid) : null;
  const password = join.password || undefined;
  const security = join.security ?? await securityOfTyped(iface, join);
  // A network this hub knows with a password is never joined as one without:
  // anybody in range can put up an open network under the same name, and
  // joining it would throw the saved password away.
  if (saved?.keyMgmt && !password && !isSecuredNetwork(security)) throw new PasswordRequiredError();

  let uuid: string | undefined;
  try {
    uuid = await ensureWifiProfile({ ssid: join.ssid, iface, password, security, hidden: join.hidden === true });
    await nmcliSudo(buildUpArgs(uuid), { timeoutMs: WIFI_UP_TIMEOUT_MS });
  } catch (err) {
    // Whether the profile could not be changed all the way or did not join.
    if (known && saved) {
      for (const args of buildRestoreSecurityArgs(known.uuid, saved)) await nmcliSudo(args).catch(() => {});
    } else if (uuid && !before.has(uuid)) {
      await nmcliSudo(['connection', 'delete', 'uuid', uuid]).catch(() => {});
    }
    throw err;
  }
  await disableCloudInitNetwork();
}

/**
 * Joining a Wi-Fi network on the hub's own computer: the part the editor's
 * Network page and the wall's own Wi-Fi setup both run. The rules for what a
 * profile holds are in `wifi-profile.ts`; this is what is run with them.
 */
import { execFile as execFileCb } from 'child_process';
import {
  nmcliSudo,
  listWifiProfiles,
  readConnectionIpv4Settings,
  type Ipv4Settings,
} from './network-commands';
import {
  buildAddProfileArgs,
  buildModifyProfileArgs,
  isOwnProfile,
  isPredecessorProfile,
  isSecuredNetwork,
  parseAddedConnectionUuid,
  WIFI_UP_WAIT_SECONDS,
} from './wifi-profile';
import { logger } from './logger';

const log = logger('network/wifi/join');

/** Room past nmcli's own wait so the exec timeout never beats `--wait`. */
export const WIFI_UP_TIMEOUT_MS = (WIFI_UP_WAIT_SECONDS + 10) * 1000;

/**
 * Tell cloud-init to keep its hands off network config. Raspberry Pi OS
 * ships cloud-init enabled with a NoCloud datasource that contains only
 * an ethernet stanza; on every boot it regenerates /etc/netplan from
 * that, deleting the 90-NM-<uuid>.yaml NetworkManager writes for the
 * Wi-Fi profile we just created. Without this drop-in, any Wi-Fi added
 * here gets silently nuked at the next reboot.
 *
 * Idempotent and non-fatal: on systems without cloud-init the tee call
 * fails and we swallow the error.
 */
export async function disableCloudInitNetwork(): Promise<void> {
  try {
    const dropIn = 'network: {config: disabled}\n';
    const child = execFileCb(
      'sudo',
      ['tee', '/etc/cloud/cloud.cfg.d/99-home-screens-network.cfg'],
      (err) => {
        if (err)
          log.warn(
            'Failed to write cloud-init drop-in (non-fatal):',
            err.message,
          );
      },
    );
    child.stdin?.write(dropIn);
    child.stdin?.end();
    await new Promise<void>((resolve) => child.on('close', resolve));
  } catch {
    // Non-fatal: cloud-init may not be installed
  }
}

/**
 * Create or update the Home Screens profile for this network on this adapter
 * and return its UUID. Never `nmcli device wifi connect`: that reuses whatever
 * saved profile matches the SSID and, on nmcli 1.50 to 1.54.3, rebuilds its
 * security setting without `key-mgmt`, so every rejoin of a known network
 * fails. One pinned profile per network per adapter sidesteps the reuse.
 */
export async function ensureWifiProfile(spec: {
  ssid: string;
  iface: string;
  password?: string;
  security?: string;
  hidden?: boolean;
}): Promise<string> {
  const profiles = await listWifiProfiles();
  const own = profiles.find((p) => isOwnProfile(p, spec.ssid, spec.iface));
  // A secured network rejoined without a password keeps the saved one
  const keepSecurity = !spec.password && isSecuredNetwork(spec.security);

  if (own) {
    for (const args of buildModifyProfileArgs(own.uuid, spec, { keepSecurity })) {
      await nmcliSudo(args);
    }
    return own.uuid;
  }

  if (keepSecurity) {
    throw new PasswordRequiredError();
  }

  // Carry a static address over from the profile this one takes over from,
  // so a Pi someone reaches at a fixed address stays there.
  const predecessor = profiles.find((p) => isPredecessorProfile(p, spec.ssid, spec.iface));
  let inheritIpv4: Ipv4Settings | null = null;
  if (predecessor) {
    try {
      inheritIpv4 = await readConnectionIpv4Settings(predecessor.uuid);
    } catch {
      // Unreadable: the new profile gets DHCP, which is also what it had if this failed
    }
  }

  const stdout = await nmcliSudo(buildAddProfileArgs(spec, inheritIpv4));
  const uuid = parseAddedConnectionUuid(stdout);
  if (!uuid) {
    throw new Error(`nmcli did not report the new profile's id: ${stdout.trim()}`);
  }
  return uuid;
}

/** A secured network with no password typed and no saved one to fall back on. */
export class PasswordRequiredError extends Error {
  constructor() {
    super('This network needs a password.');
  }
}

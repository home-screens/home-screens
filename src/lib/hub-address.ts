import fs from 'fs';
import os from 'os';
import { homeAddressesForApp } from './phone-app';

/**
 * Which of the hub's own addresses to print on a wall.
 *
 * A kiosk running on the hub Pi opens `http://localhost:3000/display`, so
 * anything that prints `window.location.origin` on that wall (the setup
 * watermark, the empty photo screen, the chores and meals empty states) says
 * "localhost", which is useless to the person holding a phone. This picks the
 * address that phone can actually reach: the first non-internal IPv4 on a
 * real interface. Wired first, then Wi-Fi, then anything else that is not a
 * container bridge or a tunnel.
 */

/** Interface-name prefixes that never carry the LAN a phone is on. */
const NEVER = /^(docker|veth|br-|virbr|tailscale|tun|tap|wg|zt|utun|lo)/;

function rank(name: string): number {
  if (/^(eth|en|end|enp|enx)/.test(name)) return 0;
  if (/^(wl|wlan|wlp|wlx)/.test(name)) return 1;
  return 2;
}

type Interfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;

/** The hub's LAN IPv4, or null when no real interface has one. */
export function pickLanIpv4(interfaces: Interfaces = os.networkInterfaces()): string | null {
  const candidates: { name: string; address: string }[] = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    if (!infos || NEVER.test(name)) continue;
    for (const info of infos) {
      if (info.internal || info.family !== 'IPv4') continue;
      if (info.address.startsWith('169.254.')) continue; // link-local, no DHCP lease yet
      candidates.push({ name, address: info.address });
    }
  }
  candidates.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  return candidates[0]?.address ?? null;
}

/**
 * The address the household says other devices reach this hub at
 * (`HS_PUBLIC_URL`), as an origin, or null when it is unset or not a web
 * address. The one way a hub in a container can know: from inside, its only
 * address is the container's own, which nothing on the home network can open.
 */
export function publicOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.HS_PUBLIC_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The address every visitor appears to come from when a container's port
 * forwarding hides the real one: the container's default gateway, read from
 * the kernel's route table. Null anywhere that table is missing or has no
 * default route.
 */
export function parseDefaultGateway(routeTable: string): string | null {
  for (const line of routeTable.split('\n').slice(1)) {
    const [, destination, gateway] = line.trim().split(/\s+/);
    if (destination !== '00000000' || !gateway || !/^[0-9A-Fa-f]{8}$/.test(gateway) || gateway === '00000000') continue;
    // Little-endian hex: "0100A8C0" is 192.168.0.1.
    const bytes = gateway.match(/../g)!.map((pair) => parseInt(pair, 16)).reverse();
    return bytes.join('.');
  }
  return null;
}

/** Whether something on this computer answers for its `.local` name: macOS does by itself, Linux through avahi. */
function answersToItsName(): boolean {
  return process.platform === 'darwin' || fs.existsSync('/run/avahi-daemon/socket');
}

/** What this computer says of itself: its address and name on the home network, where the hub answers, and what the household told it. */
function thisComputer() {
  return {
    ip: pickLanIpv4(),
    name: os.hostname(),
    named: answersToItsName(),
    port: Number(process.env.PORT) || 3000,
    docker: process.env.HS_INSTALL_TYPE === 'docker',
    set: publicOrigin(),
  };
}

/**
 * Every home address this hub knows itself by, for the phone app, which takes
 * plain http at a private address or a `.local` name and nothing else
 * (`homeAddressesForApp`). The one list for the "On your phone" page, for
 * `home` in `GET /api/phone/me` and for `POST /api/phone/home`.
 *
 * What the household set (`HS_PUBLIC_URL`), when that is a home address by the
 * app's rule; then the hub's address on the home network and its `.local` name
 * when something on this computer answers for that name (`named`), both by the
 * port it answers plain http on. From inside a container those last two are
 * the container's own, so there the list is what the household set or nothing.
 * `tell` stands in for the computer in tests.
 */
export function homeAddresses(tell: ReturnType<typeof thisComputer> = thisComputer()): string[] {
  const name = tell.name.toLowerCase().replace(/\.local\.?$/, '').split('.')[0];
  return homeAddressesForApp([
    tell.set,
    !tell.docker && tell.ip ? `http://${tell.ip}:${tell.port}` : null,
    !tell.docker && tell.named && name ? `http://${name}.local:${tell.port}` : null,
  ]);
}

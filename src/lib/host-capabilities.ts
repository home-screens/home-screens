/**
 * What this install can do to the computer it runs on.
 *
 * A Raspberry Pi install owns its device: it updates itself, restarts its
 * service, reboots, joins WiFi and drives its own screen. The Docker image
 * owns nothing outside its container, and every one of those actions used to
 * end at a device password prompt that could never succeed.
 *
 * The image says what it is (`HS_INSTALL_TYPE=docker` in the Dockerfile).
 * Nothing here looks at `/.dockerenv` or cgroups: those are engine details
 * that differ between Docker, Podman and Kubernetes, and a container is not
 * always the limit (an LXC guest has systemd, NetworkManager and sudo). The
 * marker lives in the image and never in `data/`, where a restored backup
 * could carry it to an install it does not describe.
 *
 * Routes refuse from these answers and the editor and phone hide from them.
 * A surface asks "can it do this", never "is this Docker".
 */

export type InstallType = 'device' | 'docker';

export interface HostCapabilities {
  /** What the install is, for the sentence that says where to do it instead. */
  install: InstallType;
  /** Update, roll back and automatic updates from inside the app. */
  selfUpdate: boolean;
  /** Restart Home Screens itself. In a container the process exits and the
   *  container's restart setting brings it back. */
  restartApp: boolean;
  /** Restart the computer Home Screens runs on. */
  restartDevice: boolean;
  /** WiFi, network address, device name and device time zone. */
  systemSettings: boolean;
  /** A screen plugged into the hub: rotation, touch and screen power. */
  hubScreen: boolean;
  /**
   * Update the Raspberry Pi's own software. Only the hub can tell, by looking
   * at its computer (`hostCapabilitiesHere` in system-update-state.ts); from
   * the install type alone the answer is no.
   */
  systemUpdates: boolean;
}

/** Refusal code a route answers when the install cannot do what was asked. */
const HOST_UNAVAILABLE_CODE = 'host.unavailable';

const HOST_UNAVAILABLE_MESSAGE =
  'This copy of Home Screens runs in Docker, so that is done on the computer running Docker instead.';

export function getInstallType(env: Record<string, string | undefined> = process.env): InstallType {
  return env.HS_INSTALL_TYPE === 'docker' ? 'docker' : 'device';
}

export function getHostCapabilities(env: Record<string, string | undefined> = process.env): HostCapabilities {
  const install = getInstallType(env);
  const device = install === 'device';
  return {
    install,
    selfUpdate: device,
    restartApp: true,
    restartDevice: device,
    systemSettings: device,
    hubScreen: device && env.HS_NO_HUB_SCREEN !== '1',
    systemUpdates: false,
  };
}

/** The 409 a route answers for something this install cannot do. */
export function hostUnavailableBody(): { error: string; code: string } {
  return { error: HOST_UNAVAILABLE_MESSAGE, code: HOST_UNAVAILABLE_CODE };
}

/** What a surface assumes until the hub has answered: a device that can do everything. */
export const DEVICE_HOST_CAPABILITIES: HostCapabilities = {
  install: 'device',
  selfUpdate: true,
  restartApp: true,
  restartDevice: true,
  systemSettings: true,
  hubScreen: true,
  systemUpdates: false,
};

/** The editor's config read carries the answers here, beside the hub's time zone. */
export const HOST_CAPABILITIES_HEADER = 'X-Hub-Host';

/** Reads the header back. Anything missing or unreadable means a device, which hides nothing. */
export function parseHostCapabilities(raw: string | null | undefined): HostCapabilities {
  if (!raw) return DEVICE_HOST_CAPABILITIES;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEVICE_HOST_CAPABILITIES;
    const p = parsed as Record<string, unknown>;
    const flag = (key: keyof HostCapabilities) => p[key] !== false;
    return {
      install: p.install === 'docker' ? 'docker' : 'device',
      selfUpdate: flag('selfUpdate'),
      restartApp: flag('restartApp'),
      restartDevice: flag('restartDevice'),
      systemSettings: flag('systemSettings'),
      hubScreen: flag('hubScreen'),
      systemUpdates: p.systemUpdates === true,
    };
  } catch {
    return DEVICE_HOST_CAPABILITIES;
  }
}

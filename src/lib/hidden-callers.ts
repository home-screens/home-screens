import { promises as fs } from 'fs';
import { getInstallType } from './host-capabilities';
import { parseDefaultGateway } from './hub-address';

/**
 * Whether this caller's address is really Docker's.
 *
 * Docker Desktop, rootless Docker and Podman forward a published port in a
 * way that makes every visitor arrive from the container's own gateway. The
 * hub then cannot tell one device from another, so an allowed-networks list
 * lets everybody in or nobody, and the "your address" the Security page shows
 * is not the visitor's. True only in the Docker image and only when the
 * caller's address is that gateway.
 */
export async function callerIsContainerGateway(callerIp: string): Promise<boolean> {
  if (getInstallType() !== 'docker' || !callerIp) return false;
  try {
    return parseDefaultGateway(await fs.readFile('/proc/net/route', 'utf8')) === callerIp;
  } catch {
    return false;
  }
}

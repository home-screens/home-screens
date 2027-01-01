import { NextResponse } from 'next/server';
import { spawn, execSync } from 'child_process';
import { errorResponse, withAuth, parseJsonBody } from '@/lib/api-utils';
import { requireSudo } from '@/lib/sudo-grant';
import { SYSTEM_UPDATING_CODE, isSystemUpdateActive } from '@/lib/system-update-state';
import { getHostCapabilities, hostUnavailableBody } from '@/lib/host-capabilities';

export const dynamic = 'force-dynamic';

/**
 * POST /api/system/power
 * Body: { action: "reboot" | "restart-service" }
 *
 * Both actions use a short delay so the API can respond before the process dies.
 */
export const POST = withAuth(async (request) => {
  const body = await parseJsonBody<{ action?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  const { action } = body;

  if (action !== 'restart-service' && action !== 'reboot') {
    return NextResponse.json({ error: 'Invalid action. Use "reboot" or "restart-service".' }, { status: 400 });
  }

  const capabilities = getHostCapabilities();
  if (action === 'reboot' && !capabilities.restartDevice) {
    return NextResponse.json(hostUnavailableBody(), { status: 409 });
  }
  if (capabilities.install === 'docker') return restartContainer();

  // A restart partway through an install is how a Pi stops starting.
  if (action === 'reboot' && await isSystemUpdateActive()) {
    return NextResponse.json({ error: 'The Raspberry Pi is being updated', code: SYSTEM_UPDATING_CODE }, { status: 409 });
  }

  const sudo = await requireSudo();
  if (sudo) return sudo;

  return action === 'restart-service' ? restartService() : rebootSystem();
}, 'Power action failed');

function restartService(): NextResponse {
  try {
    // Check if the service is managed by systemd
    const result = isSystemdService();
    if (!result) {
      return NextResponse.json(
        { error: 'Service not managed by systemd. Restart manually.', code: 'power.notManaged' },
        { status: 400 },
      );
    }

    // Schedule restart with a short delay so the response can be sent first
    spawn('bash', ['-c', 'sleep 2 && sudo systemctl restart home-screens'], {
      detached: true,
      stdio: 'ignore',
    }).unref();

    return NextResponse.json({ ok: true, message: 'Service restart scheduled' });
  } catch (error) {
    return errorResponse(error, 'Power action failed');
  }
}

/** Exit code of a restart asked for in a container. Not zero: Docker's
 *  `on-failure` setting only brings back a container that ended in an error. */
const CONTAINER_RESTART_EXIT_CODE = 75;

/**
 * In a container there is no service manager to ask. The process ends and
 * the container's restart setting (`restart: unless-stopped` in the compose
 * example) starts it again. With no such setting the container stays down,
 * which the editor and the phone say before anyone presses the button.
 */
function restartContainer(): NextResponse {
  setTimeout(() => process.exit(CONTAINER_RESTART_EXIT_CODE), 2000).unref();
  return NextResponse.json({ ok: true, message: 'Restart scheduled' });
}

function rebootSystem(): NextResponse {
  try {
    // Schedule reboot with a short delay so the response can be sent first
    spawn('bash', ['-c', 'sleep 2 && sudo reboot'], {
      detached: true,
      stdio: 'ignore',
    }).unref();

    return NextResponse.json({ ok: true, message: 'System reboot scheduled' });
  } catch (error) {
    return errorResponse(error, 'Power action failed');
  }
}

function isSystemdService(): boolean {
  try {
    execSync('systemctl is-active home-screens', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

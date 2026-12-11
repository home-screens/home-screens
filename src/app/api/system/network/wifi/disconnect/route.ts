import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, getClientIP, getLocalIP, parseJsonBody, errorResponse } from '@/lib/api-utils';
import {
  nmcliSudo,
  findActiveDevice,
  getManagementInterface,
  getOtherReachableAddress,
  isPotentiallyManagementInterface,
} from '@/lib/network-commands';
import { validateUUID } from '@/lib/network-validation';
import { requireSudo } from '@/lib/sudo-grant';

export const dynamic = 'force-dynamic';

/* ─── Types ─────────────────────────────────── */

interface DisconnectRequest {
  connectionId: string;
  confirmed?: boolean;
}

/* ─── Route handler ─────────────────────────── */

export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<DisconnectRequest>(request);
  if (body instanceof NextResponse) return body;

  const { connectionId, confirmed } = body;

  // 1. Validate connection UUID
  const uuidResult = validateUUID(connectionId);
  if (!uuidResult.valid) {
    return NextResponse.json({ error: uuidResult.error }, { status: 400 });
  }

  const sudo = await requireSudo();
  if (sudo) return sudo;

  // 2. Look up which device this connection is active on
  let activeDevice: string | null = null;
  try {
    activeDevice = await findActiveDevice(connectionId);
  } catch {
    // Could not look up active connections — fail-closed: require confirmation
    // since we can't determine if this is the management interface
    if (!confirmed) {
      return NextResponse.json({
        requiresConfirmation: true,
        warningKind: 'unknown',
        warning:
          'Unable to determine if this connection serves your current session. ' +
          'Disconnecting may make this device unreachable.',
      });
    }
  }

  // 3. Check if disconnecting the management interface
  if (activeDevice) {
    const clientIP = getClientIP(request);
    const managementIface = await getManagementInterface(clientIP, getLocalIP(request));
    // Fail-closed: if management detection fails, assume worst case
    const isManagement = isPotentiallyManagementInterface(managementIface, activeDevice);

    if (isManagement && !confirmed) {
      // Name the address the device keeps answering on, when it has one,
      // so a second adapter is a way back in rather than a surprise.
      const otherAddress = await getOtherReachableAddress(activeDevice);
      return NextResponse.json({
        requiresConfirmation: true,
        warningKind: 'disconnect',
        ...(otherAddress && { otherAddress }),
        warning:
          "This is the interface you're using to access this page. " +
          'Disconnecting may make this device unreachable.',
      });
    }
  }

  // 4. Execute disconnect
  try {
    await nmcliSudo(['connection', 'down', connectionId]);
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return errorResponse(err, 'Disconnect failed');
  }
}, 'Failed to disconnect WiFi network');

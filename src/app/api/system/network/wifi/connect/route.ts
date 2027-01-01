import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, getClientIP, getLocalIP, parseJsonBody, execErrorMessage, errorResponse } from '@/lib/api-utils';
import { requireSudo } from '@/lib/sudo-grant';
import {
  nmcliSudo,
  nmcli,
  getManagementInterface,
  getOtherReachableAddress,
  inhibitWatchdog,
  uninhibitWatchdog,
  scheduleRollback,
  hasActiveRollback,
  ensureSourceRouting,
  isPotentiallyManagementInterface,
  readConnectionIpv4Settings,
  type Ipv4Settings,
} from '@/lib/network-commands';
import {
  validateSSID,
  validateWPAPassword,
  validateInterfaceRegex,
} from '@/lib/network-validation';
import { parseTerseFields } from '@/lib/network-parse';
import { buildUpArgs, describeJoinFailure, joinFailureCode } from '@/lib/wifi-profile';
import { disableCloudInitNetwork, ensureWifiProfile, PasswordRequiredError, WIFI_UP_TIMEOUT_MS } from '@/lib/wifi-join';

export const dynamic = 'force-dynamic';

/* ─── Types ─────────────────────────────────── */

interface ConnectRequest {
  ssid: string;
  password?: string;
  iface: string;
  confirmed?: boolean;
  /** The scan's SECURITY column for the chosen network ("WPA2", "WPA3", "Open"). */
  security?: string;
  /** The network does not broadcast its name (typed in by hand). */
  hidden?: boolean;
}


/* ─── Helpers ───────────────────────────────── */

/**
 * Capture the current connection settings for an interface so we
 * can schedule a rollback if the user loses connectivity.
 *
 * Returns null if no active connection is found on the interface.
 */
async function captureCurrentConnection(
  iface: string,
): Promise<{ connectionId: string; settings: Ipv4Settings } | null> {
  try {
    // Find the active connection on this interface
    const output = await nmcli([
      '-t', '-f', 'UUID,DEVICE,TYPE',
      'connection', 'show', '--active',
    ]);

    let connectionId: string | null = null;
    for (const line of output.split('\n')) {
      if (!line.trim()) continue;
      const fields = parseTerseFields(line);
      if (fields.length >= 3 && fields[1] === iface && fields[2] === '802-11-wireless') {
        connectionId = fields[0];
        break;
      }
    }

    if (!connectionId) return null;

    const settings = await readConnectionIpv4Settings(connectionId);
    return { connectionId, settings };
  } catch {
    return null;
  }
}

/* ─── Route handler ─────────────────────────── */

export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<ConnectRequest>(request);
  if (body instanceof NextResponse) return body;

  const { ssid, password, iface, confirmed, security, hidden } = body;

  // 1. Validate SSID
  const ssidResult = validateSSID(ssid);
  if (!ssidResult.valid) {
    return NextResponse.json({ error: ssidResult.error, code: 'wifi.badName' }, { status: 400 });
  }

  const sudo = await requireSudo();
  if (sudo) return sudo;

  // 2. Validate password if provided
  if (password !== undefined && password !== null) {
    const passResult = validateWPAPassword(password);
    if (!passResult.valid) {
      return NextResponse.json({ error: passResult.error, code: 'wifi.badPassword' }, { status: 400 });
    }
  }

  // 3. Validate interface name
  const ifaceResult = validateInterfaceRegex(iface);
  if (!ifaceResult.valid) {
    return NextResponse.json({ error: ifaceResult.error }, { status: 400 });
  }

  // 3b. The security hint is only ever matched against a few keywords, but
  // it goes nowhere near a command line, so a short string is all we ask.
  if (security !== undefined && (typeof security !== 'string' || security.length > 64)) {
    return NextResponse.json({ error: 'Invalid security type' }, { status: 400 });
  }

  // 4. Check if targeting management interface
  // Fail-closed: if we can't determine management interface, assume the target
  // could be management to avoid silently skipping safety guards
  const clientIP = getClientIP(request);
  const managementIface = await getManagementInterface(clientIP, getLocalIP(request));
  const isManagement = isPotentiallyManagementInterface(managementIface, iface);

  // 5. Reject if a rollback is already in progress
  if (isManagement && hasActiveRollback()) {
    return NextResponse.json(
      { error: 'A network change is already pending confirmation. Wait for it to complete or be reverted.', code: 'network.changePending' },
      { status: 409 },
    );
  }

  // 6. Require confirmation for management interface changes
  if (isManagement && !confirmed) {
    const otherAddress = await getOtherReachableAddress(managementIface);
    return NextResponse.json({
      requiresConfirmation: true,
      warningKind: 'connect',
      ...(otherAddress && { otherAddress }),
      warning:
        "This is the interface you're using to access this page. " +
        'Changing WiFi may temporarily disconnect you.',
    });
  }

  // 6. Capture current connection for rollback (before making changes)
  const previousConnection = isManagement
    ? await captureCurrentConnection(iface)
    : null;

  // 7. Only inhibit watchdog when we can actually schedule a rollback
  const canRollback = isManagement && previousConnection !== null;
  if (canRollback) {
    await inhibitWatchdog();
  }

  // 8. Create or refresh our pinned profile, then bring it up by UUID
  try {
    const uuid = await ensureWifiProfile({
      ssid,
      iface,
      password: password || undefined,
      security,
      hidden: hidden === true,
    });
    const stdout = await nmcliSudo(buildUpArgs(uuid), { timeoutMs: WIFI_UP_TIMEOUT_MS });

    // 9. Ensure source-based routing so both interfaces remain reachable
    await ensureSourceRouting();

    // 9b. Self-heal cloud-init on already-installed Pis so the profile
    // we just wrote survives the next reboot. See helper for full context.
    await disableCloudInitNetwork();

    // 10. Schedule rollback if management interface with prior connection
    let rollbackId: string | undefined;
    if (canRollback) {
      rollbackId = scheduleRollback(
        previousConnection!.connectionId,
        previousConnection!.settings,
      );
    }

    return NextResponse.json({
      ok: true,
      connection: stdout.trim(),
      profileId: uuid,
      ...(rollbackId && { rollbackId }),
    });
  } catch (err: unknown) {
    if (canRollback) await uninhibitWatchdog();
    if (err instanceof PasswordRequiredError) {
      return NextResponse.json({ error: err.message, code: 'wifi.passwordNeeded' }, { status: 400 });
    }
    // The sentence names the likely cause; nmcli's own words ride as `detail`.
    // A cause the editor can say in the household's language carries its code.
    const raw = execErrorMessage(err, 'Connection failed');
    const failure = errorResponse(err, describeJoinFailure(raw));
    const code = joinFailureCode(raw);
    if (!code) return failure;
    return NextResponse.json({ ...(await failure.json()), code }, { status: failure.status });
  }
}, 'Failed to connect to WiFi network');

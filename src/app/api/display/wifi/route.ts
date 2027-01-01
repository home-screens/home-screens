import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withDisplayAuth, parseJsonBody, execErrorMessage } from '@/lib/api-utils';
import { validateSSID, validateWPAPassword } from '@/lib/network-validation';
import { findWifiAdapter, joinFromWall, wallWifiRefusal } from '@/lib/wall-wifi-join';
import { wallNetworks, type WallWifiJoin, type WallWifiList, type WallWifiRefusal } from '@/lib/wall-wifi';
import { PasswordRequiredError } from '@/lib/wifi-join';
import { joinFailureCode } from '@/lib/wifi-profile';
import { scanWifi } from '@/lib/wifi-scan';
import { logger } from '@/lib/logger';

const log = logger('display/wifi');

export const dynamic = 'force-dynamic';

const STATUS: Record<WallWifiRefusal, number> = {
  'wifi.notThisScreen': 403,
  'wifi.alreadyOnline': 409,
  'wifi.cannot': 409,
  'wifi.noAdapter': 409,
};

const refuse = (code: WallWifiRefusal | 'wifi.badName' | 'wifi.badPassword' | 'wifi.passwordNeeded' | 'wifi.wrongPassword' | 'wifi.notFound' | 'wifi.timedOut' | 'wifi.failed', status = 400) =>
  NextResponse.json({ error: 'Wi-Fi setup refused', code }, { status });

/**
 * Who may use this route and the adapter it works on. Display access first
 * (the wrapper), then `wallWifiRefusal`: the hub's own screen, while the hub
 * has no network. Nothing else on the home network or outside ever gets past.
 */
async function adapterFor(request: NextRequest): Promise<string | NextResponse> {
  const refusal = await wallWifiRefusal(request);
  if (refusal) return refuse(refusal, STATUS[refusal]);
  const iface = await findWifiAdapter();
  if (!iface) return refuse('wifi.noAdapter', STATUS['wifi.noAdapter']);
  return iface;
}

/** The Wi-Fi networks in range, for the hub's own touchscreen. */
export const GET = withDisplayAuth(async (request: NextRequest) => {
  const iface = await adapterFor(request);
  if (iface instanceof NextResponse) return iface;
  return NextResponse.json({ networks: wallNetworks(await scanWifi(iface)) } satisfies WallWifiList);
}, 'Failed to look for Wi-Fi networks');

/** Join one of them. */
export const POST = withDisplayAuth(async (request: NextRequest) => {
  const iface = await adapterFor(request);
  if (iface instanceof NextResponse) return iface;
  const body = await parseJsonBody<WallWifiJoin>(request);
  if (body instanceof NextResponse) return body;

  if (!body || typeof body !== 'object') return refuse('wifi.badName');
  const { ssid, password, security, hidden } = body;
  if (!validateSSID(ssid).valid) return refuse('wifi.badName');
  if (password !== undefined && (typeof password !== 'string' || (password !== '' && !validateWPAPassword(password).valid))) {
    return refuse('wifi.badPassword');
  }
  if (security !== undefined && (typeof security !== 'string' || security.length > 64)) return refuse('wifi.badName');

  try {
    await joinFromWall(iface, { ssid, password, security, hidden: hidden === true });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof PasswordRequiredError) return refuse('wifi.passwordNeeded');
    const raw = execErrorMessage(err, 'Connection failed');
    // Never the password: nmcli's words name the profile, not its secret.
    log.warn('A Wi-Fi join from the wall did not work:', raw.replace(/\s+/g, ' ').slice(0, 300));
    return refuse(joinFailureCode(raw) ?? 'wifi.failed', 502);
  }
}, 'Failed to join the Wi-Fi network');

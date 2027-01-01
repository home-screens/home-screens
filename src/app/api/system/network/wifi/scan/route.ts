import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { validateInterfaceRegex } from '@/lib/network-validation';
import { withAuth } from '@/lib/api-utils';
import { scanWifi } from '@/lib/wifi-scan';

export const dynamic = 'force-dynamic';

/* ─── Route handler ─────────────────────────── */

export const GET = withAuth(async (request: NextRequest) => {
  const { searchParams } = new URL(request.url);
  const iface = searchParams.get('iface') ?? '';

  // Validate interface name before using it in a command
  const ifaceValidation = validateInterfaceRegex(iface);
  if (!ifaceValidation.valid) {
    return NextResponse.json(
      { error: ifaceValidation.error ?? 'Invalid interface name' },
      { status: 400 },
    );
  }

  return NextResponse.json(await scanWifi(iface));
}, 'Failed to scan WiFi networks');

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { hostUnavailableBody } from '@/lib/host-capabilities';
import { requireSudo } from '@/lib/sudo-grant';
import { checkForSystemUpdates, describeSystemUpdate } from '@/lib/system-update';
import { SYSTEM_UPDATING_CODE, canUpdateSystem, isSystemUpdateActive } from '@/lib/system-update-state';

export const dynamic = 'force-dynamic';

/** Look for Raspberry Pi updates now. Installs nothing. Can take minutes on a slow line. */
export const POST = withAuth(async () => {
  if (!canUpdateSystem()) return NextResponse.json(hostUnavailableBody(), { status: 409 });
  if (await isSystemUpdateActive()) {
    return NextResponse.json({ error: 'The Raspberry Pi is being updated', code: SYSTEM_UPDATING_CODE }, { status: 409 });
  }
  const sudo = await requireSudo();
  if (sudo) return sudo;
  await checkForSystemUpdates();
  return NextResponse.json(await describeSystemUpdate());
}, 'Failed to look for Raspberry Pi updates');

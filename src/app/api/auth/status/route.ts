import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isAuthEnabled, sessionIn, getDisplayToken, getIpAllowlistConfig } from '@/lib/auth';
import { publicErrorResponse, getClientIP } from '@/lib/api-utils';
import { isIpAllowed } from '@/lib/ip-allowlist';
import { isRemoteRequest } from '@/lib/remote-request';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const authEnabled = await isAuthEnabled();

    const kind = authEnabled ? (await sessionIn(request.headers))?.kind : undefined;
    const authenticated = kind === 'password' || kind === 'phone';
    // Signed in with a phone's key: good for its own pages, and the sign-in
    // page asks for the password for the rest (`needs=password`).
    const byPhoneKey = kind === 'phone';

    // Only the Security page reads this, so someone outside the home who
    // has not signed in is not told.
    const mayKnowAboutKey = authenticated || !isRemoteRequest(request);
    const hasDisplayToken = authEnabled && mayKnowAboutKey ? !!(await getDisplayToken()) : false;

    // Check if caller is restricted by IP allowlist
    let ipRestricted = false;
    const ipConfig = await getIpAllowlistConfig();
    if (ipConfig.restrictAccess && ipConfig.allowlist.length > 0) {
      const callerIp = getClientIP(request);
      ipRestricted = !isIpAllowed(callerIp, ipConfig.allowlist);
    }

    // The sign-in page offers the kids' chores with no password, which only
    // holds at home.
    const fromOutside = isRemoteRequest(request);
    return NextResponse.json({ authEnabled, authenticated, byPhoneKey, hasDisplayToken, ipRestricted, fromOutside });
  } catch (error) {
    return publicErrorResponse(error, 'Failed to check auth status');
  }
}

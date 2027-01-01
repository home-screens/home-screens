import { requirePluginOffered } from '@/lib/plugins';
import { NextResponse } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { getPluginManifest } from '@/lib/plugin-utils';
import { getPluginAccountMembers, getPluginAuthStatus } from '@/lib/plugin-auth';
import { pluginAccountFromQuery } from '@/lib/plugin-account-request';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ pluginId: string }> };

/**
 * Report whether a plugin's account is connected (and when its token expires).
 * Guarded by withDisplayAuth (session cookie OR display Bearer token) because
 * the kiosk SDK's `getAuthStatus` reads it from a display, which never carries
 * the admin session cookie: the editor also calls it and is covered by the
 * cookie branch. The response carries no secrets, only connect state + expiry.
 */
export const GET = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  // A plugin this hub's modules file leaves out is refused here too, not only hidden.
  await requirePluginOffered(pluginId);
  const manifest = await getPluginManifest(pluginId);
  if (!manifest?.auth) {
    return NextResponse.json({ error: 'Plugin does not declare an auth adapter' }, { status: 404 });
  }
  const account = pluginAccountFromQuery(manifest, request);
  if (account instanceof NextResponse) return account;
  const { memberId } = account;
  const status = await getPluginAuthStatus(pluginId, memberId);
  // Asked about nobody in particular, a per-person plugin also hears who is
  // in the family, so a card can say whose data it shows and a state provider
  // knows which accounts there are to read.
  if (memberId !== undefined || !manifest.auth.perPerson) return NextResponse.json(status);
  return NextResponse.json({ ...status, members: await getPluginAccountMembers(pluginId) });
}, 'Failed to read plugin authentication status');

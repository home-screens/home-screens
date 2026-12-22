import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { getPluginManifest } from '@/lib/plugin-utils';
import { audit } from '@/lib/audit';
import { pluginAccountFromQuery } from '@/lib/plugin-account-request';
import { disconnectPluginAuth } from '@/lib/plugin-auth';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ pluginId: string }> };

/** Revoke (best-effort) and clear a plugin's stored tokens + pending state, or one person's with `?memberId=`. */
export const DELETE = withAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  const manifest = await getPluginManifest(pluginId);
  if (!manifest?.auth) {
    return NextResponse.json({ error: 'Plugin does not declare an auth adapter' }, { status: 404 });
  }
  const account = pluginAccountFromQuery(manifest, request);
  if (account instanceof NextResponse) return account;
  const { memberId } = account;
  await disconnectPluginAuth(pluginId, memberId);
  audit({ action: 'plugin_auth_revoke', pluginId }, request);
  return NextResponse.json({ connected: false });
}, 'Failed to disconnect plugin authentication');

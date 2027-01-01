import { NextResponse } from 'next/server';
import { withAuth, parseJsonBody } from '@/lib/api-utils';
import { getInstalledPlugins, requirePluginOffered } from '@/lib/plugins';
import { getPluginManifest } from '@/lib/plugin-utils';
import { audit } from '@/lib/audit';
import { validateMemberReferences } from '@/lib/family-api';
import { pluginAccountFromQuery } from '@/lib/plugin-account-request';
import { pollDeviceFlow, loadPendingAuth, savePluginTokens, deletePendingAuth } from '@/lib/plugin-auth';
import { garminContinueMfa } from '@/lib/plugin-auth-garmin';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ pluginId: string }> };

interface PollBody {
  mfaCode?: string;
}

/**
 * Advance an in-progress flow:
 *   - oauth2 device_code → poll the token endpoint (server-throttled to the
 *     provider's interval); returns `{ status: 'pending' | 'connected' | ... }`
 *   - garmin → submit the one-time MFA code (`{ mfaCode }`); wrong codes are
 *     retryable until the pending state expires
 * `?memberId=` names whose sign-in it is, as it did on start.
 */
export const PUT = withAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  // A plugin this hub's modules file leaves out is refused here too, not only hidden.
  await requirePluginOffered(pluginId);

  const installed = await getInstalledPlugins();
  const plugin = installed.plugins.find((p) => p.id === pluginId && p.enabled);
  if (!plugin) {
    return NextResponse.json({ error: 'Plugin not installed or not enabled' }, { status: 404 });
  }

  const manifest = await getPluginManifest(pluginId);
  const auth = manifest?.auth;
  if (!manifest || !auth) {
    return NextResponse.json({ error: 'Plugin does not declare an auth adapter' }, { status: 400 });
  }
  const account = pluginAccountFromQuery(manifest, request);
  if (account instanceof NextResponse) return account;
  const { memberId } = account;
  if (memberId !== undefined) {
    const removed = await validateMemberReferences([memberId]);
    if (removed) return removed;
  }

  try {
    if (auth.type === 'garmin') {
      const body = await parseJsonBody<PollBody>(request);
      if (body instanceof NextResponse) return body;
      if (!body.mfaCode) {
        return NextResponse.json({ error: 'Enter the code Garmin sent you.', code: 'pluginAuth.codeNeeded' }, { status: 400 });
      }
      const pending = await loadPendingAuth(pluginId, memberId);
      if (!pending || pending.kind !== 'garmin_mfa') {
        return NextResponse.json(
          { error: 'This sign-in attempt has expired. Sign in again.', code: 'pluginAuth.expired' },
          { status: 409 },
        );
      }
      const result = await garminContinueMfa(pending.mfa, body.mfaCode);
      if (result.status === 'mfa_required') {
        return NextResponse.json({ status: 'mfa_required', error: result.error, code: 'pluginAuth.wrongCode' });
      }
      await savePluginTokens(pluginId, result.tokens, memberId);
      await deletePendingAuth(pluginId, memberId);
      audit({ action: 'plugin_auth_complete', pluginId }, request);
      return NextResponse.json({ status: 'connected' });
    }

    if (auth.flow !== 'device_code') {
      return NextResponse.json({ error: 'This plugin does not use a polling flow.' }, { status: 400 });
    }
    const result = await pollDeviceFlow(pluginId, auth, memberId);
    if (result.status === 'connected') {
      audit({ action: 'plugin_auth_complete', pluginId }, request);
    }
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sign-in failed';
    audit({ action: 'plugin_auth_failure', pluginId, error: message }, request);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}, 'Failed to advance plugin authentication');

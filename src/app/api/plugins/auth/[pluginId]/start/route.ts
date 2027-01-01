import { NextResponse } from 'next/server';
import { withAuth, parseJsonBody } from '@/lib/api-utils';
import { getInstalledPlugins, requirePluginOffered } from '@/lib/plugins';
import { getPluginManifest } from '@/lib/plugin-utils';
import { audit } from '@/lib/audit';
import { validateMemberReferences } from '@/lib/family-api';
import { pluginAccountFromQuery } from '@/lib/plugin-account-request';
import {
  startAuthorizationCodeFlow,
  startDeviceFlow,
  runClientCredentialsFlow,
  runPasswordFlow,
  savePluginTokens,
  savePendingAuth,
  PluginKeysMissingError,
} from '@/lib/plugin-auth';
import { RefusalError } from '@/lib/refusal';
import { garminLogin } from '@/lib/plugin-auth-garmin';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ pluginId: string }> };

interface StartBody {
  email?: string;
  password?: string;
}

/**
 * Begin a plugin auth flow. The response shape depends on the manifest's
 * declared adapter:
 *   - garmin: `{ email, password }` body → `{ status: 'connected' | 'mfa_required' }`
 *   - oauth2 authorization_code → `{ authUrl, redirectUri }` (open in a popup)
 *   - oauth2 device_code → `{ userCode, verificationUrl, expiresIn, interval }`
 *   - oauth2 client_credentials or password → `{ status: 'connected' }`
 * `?memberId=` signs in that family member (manifest `auth.perPerson`).
 */
export const POST = withAuth<RouteContext>(async (request, ctx) => {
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

  audit({ action: 'plugin_auth_start', pluginId, flow: auth.type === 'garmin' ? 'garmin' : auth.flow }, request);

  try {
    if (auth.type === 'garmin') {
      const body = await parseJsonBody<StartBody>(request);
      if (body instanceof NextResponse) return body;
      if (!body.email || !body.password) {
        return NextResponse.json({ error: 'Enter your email and password.', code: 'pluginAuth.credentialsNeeded' }, { status: 400 });
      }
      const result = await garminLogin(body.email, body.password);
      if (result.status === 'mfa_required') {
        await savePendingAuth(pluginId, { kind: 'garmin_mfa', mfa: result.pending }, undefined, memberId);
        return NextResponse.json({ status: 'mfa_required' });
      }
      await savePluginTokens(pluginId, result.tokens, memberId);
      audit({ action: 'plugin_auth_complete', pluginId }, request);
      return NextResponse.json({ status: 'connected' });
    }

    if (auth.flow === 'authorization_code') {
      const { authUrl, redirectUri } = await startAuthorizationCodeFlow(pluginId, auth, request, memberId);
      return NextResponse.json({ authUrl, redirectUri });
    }
    if (auth.flow === 'device_code') {
      const start = await startDeviceFlow(pluginId, auth, memberId);
      return NextResponse.json(start);
    }
    // client_credentials and password: no user interaction beyond configured secrets
    if (auth.flow === 'password') await runPasswordFlow(pluginId, auth);
    else await runClientCredentialsFlow(pluginId, auth);
    audit({ action: 'plugin_auth_complete', pluginId }, request);
    return NextResponse.json({ status: 'connected' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sign-in failed';
    audit({ action: 'plugin_auth_failure', pluginId, error: message }, request);
    // Nothing was typed wrong: the keys the connection signs in with are not saved yet.
    const code = err instanceof PluginKeysMissingError ? 'pluginAuth.keysNeeded'
      : err instanceof RefusalError ? err.code : undefined;
    return NextResponse.json({ error: message, ...(code ? { code } : {}) }, { status: 400 });
  }
}, 'Failed to start plugin authentication');

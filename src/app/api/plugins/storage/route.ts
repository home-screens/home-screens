import { NextResponse } from 'next/server';
import { parseJsonBody, withAuth } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { saveCopyBeforeRemoval } from '@/lib/auto-backup-run';
import { PLUGIN_ID_PATTERN } from '@/lib/plugin-id';
import { clearPluginStorage, hasPluginStorage, pluginStorageUsage } from '@/lib/plugin-storage';

export const dynamic = 'force-dynamic';

/** What each plugin keeps on the hub, for the plugin manager. */
export const GET = withAuth(async () => NextResponse.json({ plugins: await pluginStorageUsage() }), 'Failed to read plugin storage');

/** Clear everything one plugin has saved. The plugin itself, its settings and its sign-in stay. */
export const DELETE = withAuth(async (request) => {
  const body = await parseJsonBody<{ pluginId?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  const pluginId = body?.pluginId;
  if (typeof pluginId !== 'string' || !PLUGIN_ID_PATTERN.test(pluginId)) {
    return NextResponse.json({ error: 'pluginId is required' }, { status: 400 });
  }
  if (await hasPluginStorage(pluginId)) {
    await saveCopyBeforeRemoval('plugin data', () => clearPluginStorage(pluginId));
    audit({ action: 'plugin_storage_clear', pluginId }, request);
  }
  return NextResponse.json({ ok: true });
}, 'Failed to clear plugin storage');

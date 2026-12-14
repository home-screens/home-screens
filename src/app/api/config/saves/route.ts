import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { readConfig } from '@/lib/config';
import { withDataTransaction } from '@/lib/data-transaction';
import { saveImportedConfig } from '@/lib/family-import';
import { newerSchemaProblem, validateConfigForWrite } from '@/lib/config-validation';
import { putHubPanelOnScreen } from '@/lib/hub-panel-sync';
import {
  countScreensAndModules, currentConfigSavedAt, keepWhatGoingBackLeaves, listEarlierSaves, readEarlierSave, removeEarlierSave,
} from '@/lib/earlier-saves';
import type { ScreenConfiguration } from '@/types/config';

export const dynamic = 'force-dynamic';

/** The earlier saves, newest first, and the config in use now as the list's first row. */
export const GET = withAuth(async () => {
  return withDataTransaction(async () => {
    const [saves, config, at] = await Promise.all([listEarlierSaves(), readConfig(), currentConfigSavedAt()]);
    return NextResponse.json({
      saves,
      current: { at: at ? at.toISOString() : null, ...countScreensAndModules(config) },
    });
  });
}, 'Failed to list earlier saves');

/**
 * Go back to an earlier save. The config in use becomes an earlier save
 * itself (`undoId`), so going back can be undone, and the one gone back to
 * leaves the list: it is the config in use now, kept again by the editor's
 * next change.
 */
export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ id?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const id = typeof body.id === 'string' ? body.id : '';

  return withDataTransaction(async () => {
    const stored = await readEarlierSave(id);
    if (stored === null) return NextResponse.json({ error: 'That earlier save is no longer kept.' }, { status: 404 });
    const invalid = validateConfigForWrite(stored) ?? newerSchemaProblem(stored);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

    const [before, replacedAt] = await Promise.all([readConfig(), currentConfigSavedAt()]);
    const saved = await saveImportedConfig(stored as ScreenConfiguration);
    const undoId = await keepWhatGoingBackLeaves(before, replacedAt ?? new Date());
    if (undoId !== id) await removeEarlierSave(id);
    putHubPanelOnScreen(before, saved);
    return NextResponse.json({ ok: true, undoId });
  });
}, 'Failed to go back to the earlier save');

// @vitest-environment jsdom

/**
 * Where the computer around Home Screens updates it, the pages say how that
 * is done and what to copy first, not that a snapshot is taken by itself.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';
import { DEVICE_HOST_CAPABILITIES } from '@/lib/host-capabilities';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams('highlight=data.configBackups') }));
vi.mock('../SystemSection', () => ({ default: () => null }));
vi.mock('@/lib/editor-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/editor-fetch')>()),
  editorFetch: async (url: string) => new Response(JSON.stringify(url.includes('/api/system/backups') ? { backups: [] } : {}), { status: url.includes('/api/system/backups') ? 200 : 503 }),
}));

import DefaultsPageContent from '../DefaultsPageContent';
import { toFormState } from '@/lib/settings-form';
import { useEditorStore } from '@/stores/editor-store';
import type { ScreenConfiguration } from '@/types/config';

const CONFIG = { version: 1, screens: [], settings: { weather: { provider: 'open-meteo', units: 'imperial' }, calendar: {} } } as unknown as ScreenConfiguration;
const { systemPage, dataPage } = enUSEditor.settings;

async function pageText(page: 'system' | 'data', selfUpdate: boolean): Promise<string> {
  useEditorStore.setState({ config: CONFIG, hostCapabilities: { ...DEVICE_HOST_CAPABILITIES, selfUpdate } });
  const { container } = render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <DefaultsPageContent
        page={page} panel={undefined} config={CONFIG} state={toFormState(CONFIG.settings)} setState={() => {}}
        updateGroup={() => {}} onDisplayChange={() => {}} onUpgrade={() => {}} onRollback={() => {}}
      />
    </I18nProvider>,
  );
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return container.textContent ?? '';
}
afterEach(cleanup);

it('says on System & updates who updates it', async () => {
  expect(await pageText('system', false)).toContain(systemPage.updatedElsewhere);
  cleanup();
  const device = await pageText('system', true);
  expect(device).toContain(systemPage.description);
  expect(device).not.toContain(systemPage.updatedElsewhere);
});

it('promises no snapshot before an update that it does not make', async () => {
  const elsewhere = await pageText('data', false);
  expect(elsewhere).toContain(dataPage.configBackups.updatedElsewhere);
  expect(elsewhere).not.toContain(dataPage.configBackups.description);
  expect(elsewhere).not.toContain(dataPage.configBackups.empty);
  cleanup();
  const device = await pageText('data', true);
  expect(device).toContain(dataPage.configBackups.description);
  expect(device).toContain(dataPage.configBackups.empty);
});

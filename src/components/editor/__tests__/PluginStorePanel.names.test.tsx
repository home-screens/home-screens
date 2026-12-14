// @vitest-environment jsdom

/**
 * An installed plugin is called by its name everywhere a person sees or
 * hears it: the buttons on its row, read aloud, and the update windows they
 * open. Its id ("e2e-fixture") is for the hub, not the household.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import { makeLocalStorage } from '@/test-utils';
import type { InstalledPluginListing } from '@/types/plugins';

const NAME = 'E2E Fixture Plugin';

const installed: { plugins: InstalledPluginListing[] } = { plugins: [] };

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: vi.fn(async (url: string) => {
    if (url === '/api/plugins/installed') return new Response(JSON.stringify({ ...installed, awaiting: [] }), { status: 200 });
    // The marketplace list cannot be reached, so the name comes from the plugin's own manifest.
    return new Response('{}', { status: 502 });
  }),
  isSessionExpired: () => false,
}));

const { default: PluginStorePanel } = await import('../PluginStorePanel');

function Wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ core, editor }}>{children}</I18nProvider>;
}

function external(over: Partial<InstalledPluginListing> = {}): InstalledPluginListing {
  return {
    id: 'e2e-fixture',
    name: NAME,
    version: '1.0.0',
    installedAt: '2026-01-01T00:00:00.000Z',
    enabled: true,
    moduleType: 'e2e-fixture',
    source: 'external',
    ...over,
  } as InstalledPluginListing;
}

async function openInstalled(plugin: InstalledPluginListing) {
  installed.plugins = [plugin];
  render(<PluginStorePanel onClose={() => {}} />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Installed' }));
  await screen.findByText(NAME);
}

beforeEach(() => {
  vi.stubGlobal('localStorage', makeLocalStorage());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('an installed plugin whose name is not its id', () => {
  it('reads its name aloud on every button of its row', async () => {
    await openInstalled(external());
    for (const label of [`Upload a newer file for ${NAME}`, `Disable ${NAME}`, `Uninstall ${NAME}`]) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: /e2e-fixture/ })).toBeNull();
  });

  it('titles the "Upload a newer file" window with its name', async () => {
    await openInstalled(external());
    fireEvent.click(screen.getByRole('button', { name: `Upload a newer file for ${NAME}` }));
    const dialog = await screen.findByRole('dialog', { name: `Update ${NAME}` });
    expect(within(dialog).getByRole('heading', { name: `Update ${NAME}` })).toBeTruthy();
  });

  it('titles the update-from-a-link window with its name', async () => {
    await openInstalled(external({ externalUrl: 'https://example.com/plugin-{version}.tar.gz' }));
    fireEvent.click(screen.getByRole('button', { name: `Check for update to ${NAME}` }));
    const dialog = await screen.findByRole('dialog', { name: `Update ${NAME}` });
    expect(within(dialog).getByRole('heading', { name: `Update ${NAME}` })).toBeTruthy();
  });

  it('says Enable with its name once switched off', async () => {
    await openInstalled(external({ enabled: false }));
    expect(screen.getByRole('button', { name: `Enable ${NAME}` })).toBeTruthy();
  });
});

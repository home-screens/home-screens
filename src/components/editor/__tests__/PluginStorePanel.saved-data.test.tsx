// @vitest-environment jsdom

/**
 * What a plugin has saved on the hub: its row says how much, it can be
 * cleared, and both questions say so when pictures would be lost for good.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import { makeLocalStorage } from '@/test-utils';
import { useConfirmStore, type ConfirmOptions } from '@/stores/confirm-store';

const MB = 1024 * 1024;
const PHOTOS = { entries: 3, images: 42, imageBytes: 18 * MB, bytes: 18 * MB };
const LOG = { entries: 3, images: 0, imageBytes: 0, bytes: 12 * 1024 };

const { hub, calls } = vi.hoisted(() => ({ hub: { usage: {} as Record<string, unknown>, usageStatus: 200 }, calls: [] as Array<[string, RequestInit | undefined]> }));
vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: vi.fn(async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    if (url === '/api/plugins/installed') {
      return Response.json({ awaiting: [], plugins: [{ id: 'photos', name: 'Photo Texts', version: '1.0.0', installedAt: '2026-01-01T00:00:00.000Z', enabled: true, moduleType: 'photos' }] });
    }
    if (url === '/api/plugins/storage') {
      if (init?.method === 'DELETE') { hub.usage = {}; return Response.json({ ok: true }); }
      return Response.json({ plugins: hub.usage }, { status: hub.usageStatus });
    }
    return new Response('{}', { status: 502 });
  }),
  isSessionExpired: () => false,
}));

const { default: PluginStorePanel } = await import('../PluginStorePanel');
const Wrapper = ({ children }: { children: ReactNode }) => <I18nProvider locale="en-US" blob={{ core, editor }}>{children}</I18nProvider>;

const asked: ConfirmOptions[] = [];
let answer = false;
async function openInstalled(usage: Record<string, unknown>) {
  hub.usage = usage;
  render(<PluginStorePanel onClose={() => {}} />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Installed' }));
  await screen.findByText('Photo Texts');
}
const cleared = () => calls.filter(([url, init]) => url === '/api/plugins/storage' && init?.method === 'DELETE');

beforeEach(() => {
  vi.stubGlobal('localStorage', makeLocalStorage());
  calls.length = 0;
  asked.length = 0;
  answer = false;
  hub.usageStatus = 200;
  vi.spyOn(useConfirmStore.getState(), 'confirm').mockImplementation(async (options) => { asked.push(options); return answer; });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('what a plugin has saved', () => {
  it('is on its row, and clearing asks first', async () => {
    await openInstalled({ photos: PHOTOS });
    expect(screen.getByText('Saved: 42 pictures, 18 MB in all')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Clear saved data: Photo Texts' });
    fireEvent.click(button);
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toMatchObject({ title: 'Clear what Photo Texts saved?', confirmLabel: 'Clear', variant: 'danger' });
    expect(asked[0].message).toBe("It has saved 42 pictures, 18 MB in all. The plugin stays, with its settings and sign-in.\n\nThe pictures can't be brought back.");
    expect(cleared()).toHaveLength(0);

    answer = true;
    fireEvent.click(button);
    await waitFor(() => expect(cleared()).toHaveLength(1));
    expect(cleared()[0][1]?.body).toBe('{"pluginId":"photos"}');
    await waitFor(() => expect(screen.queryByText(/^Saved:/)).toBeNull());
  });

  it('does not talk about pictures when there are none', async () => {
    await openInstalled({ photos: LOG });
    expect(screen.getByText('Saved: 12 kB')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall Photo Texts' }));
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0].message).toContain('Everything it saved is deleted as well: 12 kB.');
    expect(asked[0].message).not.toMatch(/picture/);
  });

  it('is in the uninstall question', async () => {
    await openInstalled({ photos: PHOTOS });
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall Photo Texts' }));
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0].message).toBe("It comes off every screen that shows it. Its saved settings and sign-in are deleted too.\n\nEverything it saved is deleted as well: 42 pictures, 18 MB in all. The pictures can't be brought back.");
  });

  it('leaves the row and the question as they were when nothing is saved or the hub cannot say', async () => {
    hub.usageStatus = 500;
    await openInstalled({ photos: PHOTOS });
    expect(screen.queryByText(/^Saved:/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall Photo Texts' }));
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0].message).toBe('It comes off every screen that shows it. Its saved settings and sign-in are deleted too.');
  });
});

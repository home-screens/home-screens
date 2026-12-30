// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  routerPush: vi.fn(),
  editorFetch: vi.fn(),
  loadConfig: vi.fn(async () => {}),
  confirm: vi.fn(async () => true),
  state: { config: {} as object | null, remoteAccessOffered: false },
}));

vi.mock('next/navigation', () => ({ useRouter: vi.fn(() => ({ push: mocks.routerPush })) }));
vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch }));
vi.mock('@/stores/confirm-store', () => ({ useConfirmStore: { getState: () => ({ confirm: mocks.confirm }) } }));
vi.mock('@/stores/editor-store', () => {
  const read = () => ({ ...mocks.state, loadConfig: mocks.loadConfig });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const useEditorStore = Object.assign(vi.fn((selector: (s: any) => any) => selector(read())), { getState: read });
  return { useEditorStore };
});

import PlusLinkWatcher from '../PlusLinkWatcher';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const PAGE = '/editor/settings?section=defaults&page=remoteAccess';

function open(address: string) {
  window.history.replaceState(null, '', address);
  return render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <PlusLinkWatcher />
    </I18nProvider>,
  );
}

describe('the link that turns on Home Screens Plus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state = { config: {}, remoteAccessOffered: false };
    mocks.confirm.mockResolvedValue(true);
    mocks.editorFetch.mockResolvedValue({ ok: true });
  });
  afterEach(cleanup);

  it('asks, tells the hub on a yes, and opens the page in Settings', async () => {
    open('/editor?plus=on&screen=one');
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith(PAGE));
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Turn on Home Screens Plus on this hub?', confirmLabel: 'Turn on', variant: 'primary' }));
    expect(mocks.editorFetch).toHaveBeenCalledWith('/api/remote-access/offer', expect.objectContaining({ method: 'POST', body: '{"on":true}', headers: { 'Content-Type': 'application/json' } }));
    expect(mocks.loadConfig).toHaveBeenCalledTimes(1);
    // The word is gone from the address, so loading the page again asks nothing. What else was there stays.
    expect(window.location.search).toBe('?screen=one');
  });

  it('asks nothing of the hub on a no', async () => {
    mocks.confirm.mockResolvedValue(false);
    open('/editor?plus=on');
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect([mocks.editorFetch.mock.calls.length, mocks.routerPush.mock.calls.length]).toEqual([0, 0]);
  });

  it('just opens the page on a hub that offers it already', async () => {
    mocks.state.remoteAccessOffered = true;
    open('/editor?plus=on');
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith(PAGE));
    expect([mocks.confirm.mock.calls.length, mocks.editorFetch.mock.calls.length]).toEqual([0, 0]);
  });

  it('says so when the hub would not turn it on', async () => {
    mocks.editorFetch.mockResolvedValue({ ok: false, status: 403 });
    open('/editor?plus=on');
    expect(await screen.findByTestId('plus-link-failed')).toBeTruthy();
    expect(screen.getByText(/couldn't be turned on/)).toBeTruthy();
    expect(mocks.routerPush).not.toHaveBeenCalled();
  });

  it('does nothing without the word, or with another one', async () => {
    for (const address of ['/editor', '/editor?plus=off', '/editor?plus=1']) {
      open(address);
      await new Promise((r) => setTimeout(r, 20));
      cleanup();
    }
    expect([mocks.confirm.mock.calls.length, mocks.editorFetch.mock.calls.length, mocks.routerPush.mock.calls.length]).toEqual([0, 0, 0]);
  });

  it('waits for the editor to know whether the hub offers it', async () => {
    mocks.state.config = null;
    open('/editor?plus=on');
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

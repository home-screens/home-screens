// @vitest-environment jsdom

/**
 * The command that sets up a second Pi, under "Setting up the other
 * Raspberry Pi" on a one-wall home's Displays page.
 *
 * It runs on the other Pi, so the address in it has to be the hub's on the
 * home network, by the same rule as a display's own setup command
 * (`displaySetupOrigin`). It used to fall back to a made-up
 * `http://<hub-address>:3000`, which copies cleanly and then fails, and names
 * a port the hub may not be on.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ displayFetch: vi.fn() }));

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: (...args: unknown[]) => mocks.displayFetch(...args),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useDisplayHeartbeats', () => ({
  useDisplayHeartbeats: () => ({ data: { displays: [], unadopted: [], hubVersion: '1.17.0' }, refresh: vi.fn(), refreshing: false }),
}));
vi.mock('@/hooks/useWalls', () => ({
  useWalls: () => ({ data: null, refresh: vi.fn(), letIn: vi.fn(), remove: vi.fn() }),
}));

import DisplaysIndexPage from '../DisplaysIndexPage';
import { I18nProvider } from '@/i18n/provider';
import { __resetOriginForTests } from '@/hooks/useOrigin';
import { useEditorStore } from '@/stores/editor-store';
import { DEVICE_HOST_CAPABILITIES } from '@/lib/host-capabilities';
import type { ScreenConfiguration } from '@/types/config';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const answer = (body: unknown) => mocks.displayFetch.mockResolvedValue({ ok: true, json: async () => body });

function renderPage(hubScreen: boolean) {
  useEditorStore.setState({
    config: { version: 1, screens: [], settings: {} } as unknown as ScreenConfiguration,
    hostCapabilities: hubScreen
      ? DEVICE_HOST_CAPABILITIES
      : { ...DEVICE_HOST_CAPABILITIES, install: 'docker', selfUpdate: false, restartDevice: false, systemSettings: false, hubScreen: false },
  });
  return render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <DisplaysIndexPage />
    </I18nProvider>,
  );
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  __resetOriginForTests();
});

describe('the command that sets up the other Pi', () => {
  it("names the hub's address on the home network when the editor is open at localhost", async () => {
    expect(window.location.hostname).toBe('localhost');
    answer({ origin: 'http://192.168.1.20:3000' });
    const { findByText, getByTestId, queryByTestId } = renderPage(true);

    await findByText('install.sh --display-only --backend http://192.168.1.20:3000');
    expect(getByTestId('other-pi-command').textContent).toBe(
      'Set up the other Pi with install.sh --display-only --backend http://192.168.1.20:3000. Once it boots it will appear below as a display waiting to be added, and one click adds it.',
    );
    expect(queryByTestId('hub-address-unknown')).toBeNull();
  });

  it('gives no made-up address while the hub is not on the home network yet', async () => {
    answer({ origin: null });
    const { getByTestId, queryByTestId } = renderPage(true);

    await vi.waitFor(() => expect(mocks.displayFetch).toHaveBeenCalled());
    await vi.waitFor(() => expect(getByTestId('other-pi-command').textContent).toBe(
      'Set up the other Pi with a command that shows up here once Home Screens knows its own address on your home network. Once the Pi boots it will appear below as a display waiting to be added, and one click adds it.',
    ));
    expect(getByTestId('other-pi-setup').textContent).not.toMatch(/hub-address|install\.sh|localhost/);
    expect(queryByTestId('hub-address-unknown')).toBeNull();
  });

  it('says why there is no command when a hub with no screen cannot tell its address', async () => {
    answer({ origin: null, unknown: true });
    const { findByTestId, getByTestId } = renderPage(false);

    const notice = await findByTestId('hub-address-unknown');
    expect(notice.textContent).toContain("The display can't use this address");
    expect(getByTestId('other-pi-command').textContent).toBe(
      'Set up the Pi with a command that shows up here once Home Screens knows its own address on your home network. Once the Pi boots it will appear below as a display waiting to be added, and one click adds it.',
    );
    expect(getByTestId('other-pi-setup').textContent).not.toMatch(/hub-address|install\.sh/);
  });

  it('names the address at home, and says it is for there, with the editor open from outside', async () => {
    vi.stubGlobal('location', { ...window.location, hostname: 'smith.example.com', host: 'smith.example.com', origin: 'https://smith.example.com' });
    answer({ origin: 'http://192.168.1.20:3000', outside: true });
    const { findByText, getByTestId } = renderPage(true);
    await findByText('install.sh --display-only --backend http://192.168.1.20:3000');
    expect(getByTestId('other-pi-setup').contains(getByTestId('hub-address-for-home'))).toBe(true);
    expect(getByTestId('other-pi-setup').textContent).not.toContain('smith.example.com');
    vi.unstubAllGlobals();
  });

  it.each([
    ['the hub cannot tell its address at home', true, { origin: null, unknown: true, outside: true }, 'hub-address-unknown'],
    ['the hub did not answer', false, {}, 'hub-address-no-answer'],
  ])('gives no command from outside when %s', async (_what, ok, body, notice) => {
    vi.stubGlobal('location', { ...window.location, hostname: 'smith.example.com', host: 'smith.example.com', origin: 'https://smith.example.com' });
    mocks.displayFetch.mockResolvedValue({ ok, json: async () => body });
    const { findByTestId, getByTestId } = renderPage(true);
    expect(await findByTestId(notice)).toBeTruthy();
    expect(getByTestId('other-pi-command').textContent).not.toMatch(/install\.sh|smith/);
    vi.unstubAllGlobals();
  });

  it('prints no command made from localhost while the address is still being asked for', () => {
    mocks.displayFetch.mockReturnValue(new Promise(() => {}));
    const { getByTestId } = renderPage(true);
    expect(getByTestId('other-pi-setup').textContent).not.toMatch(/hub-address|install\.sh|localhost/);
  });
});

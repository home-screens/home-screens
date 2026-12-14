// @vitest-environment jsdom

/**
 * The setup command for a display set up before automatic updates.
 *
 * It runs on the display's own Pi, so the address in it must be the hub's on
 * the home network. It used to be the page's own origin, so an editor open at
 * localhost printed `http://localhost:3000`, which on the Pi means the Pi
 * itself.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ displayFetch: vi.fn() }));

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: (...args: unknown[]) => mocks.displayFetch(...args),
}));

import DisplaySoftwareCard from '../DisplaySoftwareCard';
import { I18nProvider } from '@/i18n/provider';
import { __resetOriginForTests } from '@/hooks/useOrigin';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const answer = (body: unknown) => mocks.displayFetch.mockResolvedValue({ ok: true, json: async () => body });

function renderCard() {
  return render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <DisplaySoftwareCard
        displayId="kitchen"
        displaySoftware={{ updater: false, version: null }}
        hubVersion="1.17.0"
        reporterIp="192.168.1.41"
      />
    </I18nProvider>,
  );
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  __resetOriginForTests();
});

describe('the display software setup command', () => {
  it("uses the hub's address on the home network when the editor is open at localhost", async () => {
    expect(window.location.hostname).toBe('localhost');
    answer({ origin: 'http://192.168.1.20:3000' });
    const { findByTestId, queryByTestId } = renderCard();

    expect((await findByTestId('display-software-command')).textContent).toBe(
      'curl -fsS "http://192.168.1.20:3000/api/display/kiosk-bootstrap?display=kitchen" | bash',
    );
    expect(queryByTestId('hub-address-unknown')).toBeNull();
  });

  it('says why there is no command when the hub cannot tell its address', async () => {
    answer({ origin: null, unknown: true });
    const { findByTestId, queryByTestId, getByTestId } = renderCard();

    const notice = await findByTestId('hub-address-unknown');
    expect(notice.textContent).toContain("The display can't use this address");
    expect(notice.textContent).toContain('localhost:3000');
    expect(queryByTestId('display-software-command')).toBeNull();
    // Connecting to the display's Pi does not need the hub's address.
    expect(getByTestId('display-software-ssh').textContent).toBe('ssh hs@192.168.1.41');
  });

  it('prints no command made from localhost while the address is still being asked for', () => {
    mocks.displayFetch.mockReturnValue(new Promise(() => {}));
    const { queryByTestId } = renderCard();
    expect(queryByTestId('display-software-command')).toBeNull();
  });
});

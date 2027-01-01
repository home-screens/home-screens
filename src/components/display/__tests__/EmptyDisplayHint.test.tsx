// @vitest-environment jsdom

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen as dom, cleanup, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import enUSCore from '@/translations/en-US/core.json';
import { __resetOriginForTests } from '@/hooks/useOrigin';
import EmptyDisplayHint from '../EmptyDisplayHint';

function renderHint(deliberatelyEmpty: boolean) {
  return render(
    <I18nProvider locale="en-US" blob={{ core: enUSCore }}>
      <EmptyDisplayHint deliberatelyEmpty={deliberatelyEmpty} />
    </I18nProvider>,
  );
}

describe('EmptyDisplayHint', () => {
  // jsdom's location is http://localhost:3000, the kiosk-on-the-hub case, so
  // the hint asks the hub for its LAN address.
  beforeEach(() => {
    __resetOriginForTests();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ origin: 'http://192.168.1.20:3000' }) }) as Response));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('prints the hub LAN address, not localhost, as text and as a QR code, with no buttons', async () => {
    const { container } = renderHint(false);
    expect(dom.getByText('Nothing on this screen yet')).toBeTruthy();
    await waitFor(() => expect(dom.getByTestId('empty-display-origin').textContent).toBe('http://192.168.1.20:3000'));
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('button')).toBeNull();
  });

  it('says the hub is not on the network, with no localhost address and no QR code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ origin: null }) }) as Response));
    const { container } = renderHint(false);
    await waitFor(() => expect(dom.getByText('Not on your home network yet')).toBeTruthy());
    expect(dom.getByText(/Plug in a network cable/)).toBeTruthy();
    expect(dom.getByTestId('empty-display-help').textContent).toBe('homescreens.dev/docs/troubleshooting');
    expect(dom.queryByTestId('empty-display-origin')).toBeNull();
    expect(container.textContent).not.toContain('localhost');
    // The one picture is the Wi-Fi button's own: no QR code.
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(dom.getByTestId('empty-display-wifi').querySelector('svg')).toBeTruthy();
  });

  it('prints no address and no QR code when the hub did not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) }) as Response));
    const { container } = renderHint(false);
    await waitFor(() => expect(dom.queryByText(enUSCore.emptyDisplay.body)).toBeNull());
    expect(dom.getByText('Nothing on this screen yet')).toBeTruthy();
    expect(container.textContent).not.toContain('localhost');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('leaves out the hide line on a true first boot', () => {
    renderHint(false);
    expect(dom.queryByText(/Want a blank screen instead/)).toBeNull();
  });

  it('shows where the toggle lives when the display was emptied on purpose', () => {
    renderHint(true);
    expect(dom.getByText(/Want a blank screen instead/)).toBeTruthy();
  });
});

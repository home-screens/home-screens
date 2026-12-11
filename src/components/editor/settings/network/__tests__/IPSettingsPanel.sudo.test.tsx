// @vitest-environment jsdom

/**
 * The address panel and the device password. When the hub answers that it
 * cannot change the system without the device password, the panel shows the
 * password prompt (as the hostname field does) and saves again once the
 * password is taken, keeping the "yes, go ahead" already given.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const { editorFetch } = vi.hoisted(() => ({ editorFetch: vi.fn() }));
vi.mock('@/lib/editor-fetch', () => ({ editorFetch }));

import IPSettingsPanel from '../IPSettingsPanel';

function answer(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function renderPanel(onApplied = vi.fn()) {
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <IPSettingsPanel
        device="wlan0"
        connectionName="Home"
        connectionUuid="12345678-1234-1234-1234-123456789abc"
        isManagementInterface={false}
        onConfirmationRequired={() => {}}
        onRollbackStarted={() => {}}
        onApplied={onApplied}
      />
    </I18nProvider>,
  );
  return onApplied;
}

describe('IPSettingsPanel and the device password', () => {
  beforeEach(() => {
    editorFetch.mockReset();
  });
  afterEach(cleanup);

  it('shows the password prompt on needsSudoPassword and saves again once it is given', async () => {
    editorFetch
      .mockResolvedValueOnce(answer(409, { ok: false, error: 'needs password', needsSudoPassword: true }))
      .mockResolvedValueOnce(answer(200, { ok: true }))
      .mockResolvedValueOnce(answer(200, { success: true }));
    const onApplied = renderPanel();

    fireEvent.click(screen.getByTestId('ip-settings-save'));
    const prompt = await screen.findByTestId('sudo-password-prompt');
    expect(prompt).toBeTruthy();
    expect(onApplied).not.toHaveBeenCalled();

    fireEvent.change(prompt.querySelector('input')!, { target: { value: 'raspberry' } });
    fireEvent.submit(prompt);

    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(screen.queryByTestId('sudo-password-prompt')).toBeNull();
    expect(editorFetch.mock.calls.map((call) => call[0])).toEqual([
      '/api/system/network/ip',
      '/api/system/sudo-grant',
      '/api/system/network/ip',
    ]);
  });
});

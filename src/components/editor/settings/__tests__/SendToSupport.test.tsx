// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import { RefusalError } from '@/lib/refusal';
import type { RemoteAccessStatus } from '@/lib/remote-access-view';
import { useConfirmStore } from '@/stores/confirm-store';
import { useEditorStore } from '@/stores/editor-store';
import { SendToSupport } from '../StatsSection/SendToSupport';
import { sendToSupport } from '../StatsSection/fetchers';
import { keepRemoteAccessStatus } from '../useRemoteAccessStatus';

vi.mock('../StatsSection/fetchers', () => ({ sendToSupport: vi.fn(async () => {}) }));

const show = () => render(<I18nProvider locale="en-US" blob={{ editor }}><SendToSupport /></I18nProvider>);
const linked = (yes: boolean) => keepRemoteAccessStatus({ linked: yes ? { label: 'Kitchen' } : null } as unknown as RemoteAccessStatus);
const press = async (answer: boolean) => {
  fireEvent.click(screen.getByRole('button', { name: 'Send to support' }));
  await vi.waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
  useConfirmStore.getState().respond(answer);
};

beforeEach(() => {
  vi.mocked(sendToSupport).mockReset().mockResolvedValue();
  useEditorStore.setState({ remoteAccessOffered: true });
  linked(true);
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ remoteAccessOffered: false });
});

describe('Send to support', () => {
  it('is only there on a hub linked to an account', () => {
    linked(false);
    show();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says what goes and sends only after a yes', async () => {
    show();
    await press(false);
    expect(sendToSupport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send to support' }));
    await vi.waitFor(() => expect(useConfirmStore.getState().open).toBe(true));
    expect(useConfirmStore.getState().options.message).toContain('Logs can contain names');
    useConfirmStore.getState().respond(true);
    expect((await screen.findByRole('status')).textContent).toContain('hello@homescreens.dev');
    expect(sendToSupport).toHaveBeenCalledTimes(1);
  });

  it('says why when it did not go', async () => {
    vi.mocked(sendToSupport).mockRejectedValue(new RefusalError(429, 'supportFile.tooMany', 'x'));
    show();
    await press(true);
    expect((await screen.findByRole('alert')).textContent).toBe('A few files were sent today already. Try again tomorrow.');
  });
});

// @vitest-environment jsdom

/**
 * The Home Screens Plus page draws once. Backup storage is asked of the
 * service and answers after the rest, so the page holds its first draw for
 * it: a panel that arrives late moves everything under the reader.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';
import type { RemoteAccessStatus } from '@/lib/remote-access-view';

const mocks = vi.hoisted(() => ({ status: null as unknown, away: null as unknown, backup: null as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../useRemoteAccessStatus', () => ({
  keepRemoteAccessStatus: vi.fn(),
  useRemoteAccessStatus: () => ({ status: mocks.status, loadFailed: false, actions: {} }),
}));
vi.mock('../useAwayBackups', () => ({ useAwayBackups: () => mocks.away }));
vi.mock('../useAutoBackup', () => ({ useAutoBackup: () => mocks.backup }));
vi.mock('@/stores/editor-store', () => {
  const state = { config: { settings: { autoBackup: { enabled: true } } } };
  const useEditorStore = (selector?: (s: unknown) => unknown) => (selector ? selector(state) : state);
  useEditorStore.getState = () => state;
  return { useEditorStore };
});

import RemoteAccessSection from '../RemoteAccessSection';

const access = {
  state: 'on', step: null, problem: null, stopped: null, everOn: true,
  link: 'connected', starting: false, retrying: false, linkSince: 1000, lastConnectedAt: null, lastOpenedAt: null,
};
const LINKED = {
  password: 'ok', onlyAllowedNetworks: false, fromOutside: false, signInPausedUntil: null, canUpdateItself: true,
  serviceConfigured: true, helper: 'fetched', ended: null, linking: null,
  linked: { label: 'Kitchen', reachable: true, keyRefused: false, step: 'ready', address: 'https://smith.example', website: 'https://account.example', nextUrl: null, helperStopsOn: null, access },
} as unknown as RemoteAccessStatus;

const overview = { offered: true, linked: true, subscribed: true, on: false, hasBackupPassword: true, backupPasswordFit: true, hasRecoveryCode: false, kept: null, problem: null, fromOutside: false };
const away = (settled: boolean) => ({ overview: settled ? overview : null, settled, refresh: vi.fn(async () => {}), prepare: vi.fn(), turnOn: vi.fn(), turnOff: vi.fn() });
const backupStatus = { away: { on: false, lastOkAt: null, lastError: null }, today: '2026-01-10', hasBackupPassword: true, editorPasswordSet: true };
const backup = (answered: boolean) => ({ status: answered ? backupStatus : null, loadFailed: false, saveSecrets: vi.fn() });

const page = () => <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}><RemoteAccessSection /></I18nProvider>;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.status = LINKED;
  mocks.away = away(false);
  mocks.backup = backup(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the first draw of the Home Screens Plus page', () => {
  it('waits for backup storage, then draws the page with the panel already in it', () => {
    const { rerender } = render(page());
    expect(screen.queryByTestId('remote-access-page')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();

    // The service has answered, the hub's own backup status has not: still one draw to come.
    mocks.away = away(true);
    rerender(page());
    expect(screen.queryByTestId('plus-storage')).toBeNull();
    expect(screen.queryByTestId('remote-access-page')).toBeNull();

    mocks.backup = backup(true);
    rerender(page());
    expect(screen.getByTestId('remote-access-page')).toBeTruthy();
    expect(screen.getByTestId('plus-storage')).toBeTruthy();
  });

  it('does not wait on a slow service: the page comes after a moment and the panel when it can', () => {
    const { rerender } = render(page());
    act(() => { vi.advanceTimersByTime(2500); });
    expect(screen.getByTestId('remote-access-page')).toBeTruthy();
    expect(screen.queryByTestId('plus-storage')).toBeNull();

    mocks.away = away(true);
    mocks.backup = backup(true);
    rerender(page());
    expect(screen.getByTestId('plus-storage')).toBeTruthy();
  });

  it('a hub that is not linked has nothing to wait for', () => {
    mocks.status = { ...LINKED, linked: null };
    render(page());
    expect(screen.getByTestId('remote-access-page')).toBeTruthy();
  });
});

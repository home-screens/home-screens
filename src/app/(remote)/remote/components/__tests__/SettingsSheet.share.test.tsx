// @vitest-environment jsdom

/**
 * The phone's Settings sheet can bring another phone on: a sheet with the
 * Family remote's code or the Kids' chores one, never both at once, and a
 * Sign out row that only a hub with a password shows.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeLocalStorage } from '@/test-utils';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  editorFetch: vi.fn(),
  authEnabled: true as boolean | 'unreachable',
  origin: { origin: 'http://homescreens.local:3000', offNetwork: false, addressUnknown: false, outside: false, noAnswer: false },
  share: vi.fn(async (_text: string): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> => 'copied'),
  toast: vi.fn(),
}));

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => mocks.editorFetch(...args),
  isSessionExpired: () => false,
}));

vi.mock('@/lib/hub-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/hub-request')>()),
  publicFetch: vi.fn(async () => {
    if (mocks.authEnabled === 'unreachable') throw new Error('offline');
    return new Response(JSON.stringify({ authEnabled: mocks.authEnabled, authenticated: true }), { status: 200 });
  }),
}));

vi.mock('@/hooks/useCustomIcons', () => ({
  useCustomIcons: () => ({ icons: [], loaded: true }),
  refreshCustomIcons: vi.fn(async () => {}),
}));

vi.mock('@/hooks/useOrigin', () => ({
  useOriginStatus: () => mocks.origin,
  useOrigin: () => mocks.origin.origin,
}));

vi.mock('../share-text', () => ({ shareOrCopyText: (text: string) => mocks.share(text) }));
vi.mock('../../remote-toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../remote-toast')>()),
  showToast: (...args: unknown[]) => mocks.toast(...args),
}));

import SettingsSheet from '../SettingsSheet';
import { I18nProvider } from '@/i18n/provider';
import { HouseholdClockProvider } from '../../household-clock';
import enUSRemote from '@/translations/en-US/remote.json';
import enUSCore from '@/translations/en-US/core.json';

const share = enUSRemote.settingsSheet.share;
const signOut = enUSRemote.settingsSheet.thisPhone.signOut;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const STATS = {
  disk: { total: 32e9, used: 8e9, free: 24e9, dataDir: { config: 1, backups: 1, backgrounds: 1, total: 3 } },
  os: { hostname: 'home-screens', platform: 'linux', arch: 'arm64', uptime: 3600, nodeVersion: 'v24.0.0', timeZoneData: '2026e' },
  memory: { total: 4e9, free: 2e9, used: 2e9 },
  app: { screens: 2, modules: 6, moduleTypes: {}, profiles: 0, configuredSecrets: [], googleApps: null, configSize: 1 },
  hardware: null,
};

async function renderSheet() {
  render(
    <I18nProvider locale="en-US" blob={{ remote: enUSRemote, core: enUSCore }}>
      <HouseholdClockProvider timezone="America/Chicago" today="2026-11-16" timeFormat="12h">
        <SettingsSheet open onClose={vi.fn()} onBackup={vi.fn(async () => true)} backupBusy={false} onPowerAction={vi.fn()} />
      </HouseholdClockProvider>
    </I18nProvider>,
  );
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

async function openShare() {
  await renderSheet();
  fireEvent.click(screen.getByTestId('remote-share-phone'));
  return screen.getByTestId('share-phone-sheet');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', makeLocalStorage());
  mocks.authEnabled = true;
  mocks.origin = { origin: 'http://homescreens.local:3000', offNetwork: false, addressUnknown: false, outside: false, noAnswer: false };
  mocks.share.mockResolvedValue('copied');
  mocks.editorFetch.mockImplementation(async (url: string) => json(url === '/api/system/stats' ? STATS : { ok: true }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Add another phone', () => {
  it('opens on the Family remote: its address, one code, and that the password is needed', async () => {
    const sheet = await openShare();
    expect(within(sheet).getByRole('tab', { name: enUSCore.launcher.remote.title }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('share-phone-address').textContent).toBe('homescreens.local:3000/remote');
    expect(sheet.querySelectorAll('svg[viewBox]').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('share-phone-code')).toHaveLength(1);
    expect(screen.getByTestId('share-phone-password').textContent).toBe(share.needsPassword);
  });

  it('switches to Kids\' chores, which needs no password', async () => {
    await openShare();
    fireEvent.click(screen.getByTestId('share-phone-chores'));
    expect(screen.getByTestId('share-phone-address').textContent).toBe('homescreens.local:3000/chores');
    expect(screen.getByTestId('share-phone-code').getAttribute('data-surface')).toBe('chores');
    expect(screen.getByTestId('share-phone-password').textContent).toBe(share.choresNoPassword);
  });

  it('says the Family remote opens straight away on a hub with no password', async () => {
    mocks.authEnabled = false;
    await openShare();
    expect(screen.getByTestId('share-phone-password').textContent).toBe(share.noPasswordSet);
  });

  it('says nothing about a password it could not ask about', async () => {
    mocks.authEnabled = 'unreachable';
    await openShare();
    expect(screen.queryByTestId('share-phone-password')).toBeNull();
  });

  it('copies the full link of the page on show and says so', async () => {
    await openShare();
    await act(async () => { fireEvent.click(screen.getByTestId('share-phone-copy')); });
    expect(mocks.share).toHaveBeenCalledWith('http://homescreens.local:3000/remote');
    expect(mocks.toast).toHaveBeenCalledWith(share.copied);

    fireEvent.click(screen.getByTestId('share-phone-chores'));
    await act(async () => { fireEvent.click(screen.getByTestId('share-phone-copy')); });
    expect(mocks.share).toHaveBeenLastCalledWith('http://homescreens.local:3000/chores');
  });

  it('stays quiet when the phone\'s own share sheet took the link, and says when nothing worked', async () => {
    await openShare();
    mocks.share.mockResolvedValue('shared');
    await act(async () => { fireEvent.click(screen.getByTestId('share-phone-copy')); });
    expect(mocks.toast).not.toHaveBeenCalled();

    mocks.share.mockResolvedValue('failed');
    await act(async () => { fireEvent.click(screen.getByTestId('share-phone-copy')); });
    expect(mocks.toast).toHaveBeenCalledWith(share.copyFailed, 'error');
  });

  it('draws no code from an address only the hub\'s own computer can open', async () => {
    mocks.origin = { origin: 'http://localhost:3000', offNetwork: false, addressUnknown: true, outside: false, noAnswer: false };
    await openShare();
    expect(screen.getByTestId('share-phone-address-unknown').textContent).toBe(share.addressUnknown);
    expect(screen.queryByTestId('share-phone-code')).toBeNull();
    expect(screen.queryByTestId('share-phone-copy')).toBeNull();
  });

  it('shares the address at home from outside, says so, and draws none when it is not known', async () => {
    mocks.origin = { origin: 'http://192.168.1.20:3000', offNetwork: false, addressUnknown: false, outside: true, noAnswer: false };
    await openShare();
    expect(screen.getByTestId('share-phone-address').textContent).toBe('192.168.1.20:3000/remote');
    expect(screen.getByTestId('share-phone-for-home').textContent).toBe(share.outside);
    cleanup();
    mocks.origin = { origin: '', offNetwork: false, addressUnknown: true, outside: true, noAnswer: false };
    await openShare();
    expect(screen.getByTestId('share-phone-address-unknown').textContent).toBe(share.outsideUnknown);
    expect(screen.queryByTestId('share-phone-code')).toBeNull();
  });

  it('draws no code while the hub has not said its address, and says it keeps asking', async () => {
    mocks.origin = { origin: '', offNetwork: false, addressUnknown: false, outside: false, noAnswer: true };
    await openShare();
    expect(screen.getByTestId('share-phone-address-unknown').textContent).toBe(share.noAnswer);
    expect(screen.queryByTestId('share-phone-code')).toBeNull();
    expect(screen.queryByTestId('share-phone-copy')).toBeNull();
  });
});

describe('Sign out of this phone', () => {
  it('is not offered on a hub with no password', async () => {
    mocks.authEnabled = false;
    await renderSheet();
    expect(screen.queryByTestId('remote-sign-out')).toBeNull();
  });

  it('asks first, and Cancel signs nobody out', async () => {
    await renderSheet();
    fireEvent.click(screen.getByTestId('remote-sign-out'));
    const dialog = screen.getByRole('dialog', { name: signOut.confirmTitle });
    expect(dialog.textContent).toContain(signOut.confirmBody);
    fireEvent.click(within(dialog).getByRole('button', { name: enUSCore.actions.cancel }));
    expect(screen.queryByRole('dialog', { name: signOut.confirmTitle })).toBeNull();
    expect(mocks.editorFetch.mock.calls.some(([url]) => url === '/api/auth/logout')).toBe(false);
  });

  it('signs out and goes to the Family remote\'s sign-in page', async () => {
    const location = { href: '/remote', pathname: '/remote', origin: 'http://homescreens.local:3000' };
    vi.stubGlobal('location', location);
    await renderSheet();
    fireEvent.click(screen.getByTestId('remote-sign-out'));
    const dialog = screen.getByRole('dialog', { name: signOut.confirmTitle });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: signOut.confirmButton })); });
    expect(mocks.editorFetch).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
    expect(location.href).toBe('/login?from=%2Fremote');
  });

  it('stays signed in and says so when Home Screens did not answer', async () => {
    const location = { href: '/remote', pathname: '/remote', origin: 'http://homescreens.local:3000' };
    vi.stubGlobal('location', location);
    mocks.editorFetch.mockImplementation(async (url: string) => {
      if (url === '/api/auth/logout') throw new Error('offline');
      return json(url === '/api/system/stats' ? STATS : { ok: true });
    });
    await renderSheet();
    fireEvent.click(screen.getByTestId('remote-sign-out'));
    const dialog = screen.getByRole('dialog', { name: signOut.confirmTitle });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: signOut.confirmButton })); });
    expect(location.href).toBe('/remote');
    expect(mocks.toast).toHaveBeenCalledWith(signOut.failed, 'error');
  });
});

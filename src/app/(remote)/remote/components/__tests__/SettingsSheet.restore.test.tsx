// @vitest-environment jsdom

/**
 * Restoring from the phone asks first, says when the backup is from and that
 * a copy of today is saved, and says so when that copy could not be.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeLocalStorage } from '@/test-utils';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  editorFetch: vi.fn(),
}));

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => mocks.editorFetch(...args),
  isSessionExpired: () => false,
}));

vi.mock('@/lib/hub-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/hub-request')>()),
  publicFetch: vi.fn(async () => {
    return new Response(JSON.stringify({ authEnabled: true, authenticated: true }), { status: 200 });
  }),
}));

vi.mock('@/hooks/useCustomIcons', () => ({
  useCustomIcons: () => ({ icons: [], loaded: true }),
  refreshCustomIcons: vi.fn(async () => {}),
}));

import SettingsSheet from '../SettingsSheet';
import { I18nProvider } from '@/i18n/provider';
import { HouseholdClockProvider } from '../../household-clock';
import enUSRemote from '@/translations/en-US/remote.json';
import enUSCore from '@/translations/en-US/core.json';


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

const words = enUSRemote.settingsSheet.data.restore;
const BACKUP = { _type: 'home-screens-backup', _createdAt: '2025-03-01T18:00:00.000Z', config: { screens: [] } };

/** Pick `backup` in the file picker, and answer what was sent to the hub. */
async function pick(backup: unknown, ...answers: Response[]) {
  const posted: unknown[] = [];
  mocks.editorFetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/backup' && init?.method === 'POST') {
      posted.push(JSON.parse(init.body!));
      return answers.shift() ?? json({ copySaved: true });
    }
    return json(url === '/api/system/stats' ? STATS : { ok: true });
  });
  await renderSheet();
  const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*=".json"]')!;
  fireEvent.change(input, { target: { files: [new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' })] } });
  await screen.findByText(words.confirmTitle);
  return posted;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', makeLocalStorage());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Restore from the phone', () => {
  it('says the day it is from and that a copy is saved first, and Cancel sends nothing', async () => {
    const posted = await pick(BACKUP);
    expect(screen.getByText(/^Saved Saturday, March 1, 2025\. /).textContent).toContain('saves a backup first');
    fireEvent.click(screen.getByRole('button', { name: enUSCore.actions.cancel }));
    expect(posted).toEqual([]);
  });

  it('asks again when no copy could be saved, and goes on without one only after a yes', async () => {
    const noCopy = () => json({ error: 'no copy', code: 'backup.noCopyBefore' }, 409);
    const posted = await pick(BACKUP, noCopy());
    fireEvent.click(screen.getByRole('button', { name: words.confirmButton }));
    expect(await screen.findByText(enUSCore.confirm.noCopyBody)).toBeTruthy();
    expect(posted).toEqual([BACKUP]);
    fireEvent.click(screen.getByRole('button', { name: enUSCore.confirm.noCopyButton }));
    expect(await screen.findByText(words.doneLabel)).toBeTruthy();
    expect(posted).toEqual([BACKUP, { ...BACKUP, _withoutCopy: true }]);
  });

  it('gives a lack of room as the reason only when the hub does', async () => {
    await pick(BACKUP, json({ error: 'no copy', code: 'backup.noCopyBefore', noRoom: true }, 409));
    fireEvent.click(screen.getByRole('button', { name: words.confirmButton }));
    expect(await screen.findByText(`${enUSCore.confirm.noCopyBody} ${enUSCore.confirm.noCopyNoRoom}`)).toBeTruthy();
  });

  it('says to try again when another backup was still being saved', async () => {
    await pick(BACKUP, json({ error: 'busy', code: 'backup.stillSaving' }, 409));
    fireEvent.click(screen.getByRole('button', { name: words.confirmButton }));
    expect(await screen.findByText(enUSCore.refusals.backup.stillSaving)).toBeTruthy();
    expect(screen.queryByText(enUSCore.confirm.noCopyTitle)).toBeNull();
  });

  it('says so when the backup held no pictures', async () => {
    await pick(BACKUP, json({ copySaved: true, picturesNotInBackup: true }));
    fireEvent.click(screen.getByRole('button', { name: words.confirmButton }));
    expect(await screen.findByText(enUSCore.pictureBackup.restoreNoPictures)).toBeTruthy();
  });

  it('says how many pictures were kept beside restored ones', async () => {
    await pick(BACKUP, json({ copySaved: true, pictures: { keptBeside: 3 } }));
    fireEvent.click(screen.getByRole('button', { name: words.confirmButton }));
    expect(await screen.findByText(enUSCore.pictureBackup.restoreKept.other.replace('{count}', '3'))).toBeTruthy();
  });

  it('says what a locked backup is and where to open it', async () => {
    mocks.editorFetch.mockImplementation(async (url: string) => json(url === '/api/system/stats' ? STATS : { ok: true }));
    // What was on the row each time it was brought into view.
    const broughtIntoView: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { broughtIntoView.push(this.textContent ?? ''); };
    await renderSheet();
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*=".json"]')!;
    fireEvent.change(input, { target: { files: [new File(['HSBKSEAL and then some'], 'home.hsbackup')] } });
    expect(await screen.findByText(words.lockedLabel)).toBeTruthy();
    expect(screen.getByText(/in the editor on a computer, under Settings > Backups & data/)).toBeTruthy();
    expect(screen.queryByText(enUSCore.refusals.backup.notABackup)).toBeNull();
    // The row can sit at the bottom edge of the sheet, with where to go below it.
    // The scroll follows the words by a moment, which a busy machine can stretch.
    await waitFor(() => expect(broughtIntoView).toHaveLength(1));
    expect(broughtIntoView[0]).toMatch(/in the editor on a computer, under Settings > Backups & data/);
  });
});

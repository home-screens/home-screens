// @vitest-environment jsdom

/**
 * The backups page's headline card: what its turn-on button really switches
 * on, and what it says about pictures the backups do not hold.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import BackupsOverview from '../BackupsOverview';
import { resolveAutoBackupSettings } from '@/lib/auto-backup-policy';
import type { AutoBackupStatus } from '@/lib/auto-backup-types';
import type { AutoBackupSettings } from '@/types/config';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const words = enUSEditor.settings.dataPage.overview;
const copy = { name: 'a', bytes: 1, savedAt: '2026-12-21T09:00:00.000Z', withKeys: false, withPictures: false, beforeRemoval: false, inFolder: false, away: false };

function show(saved: Partial<AutoBackupSettings>, copies = [copy]) {
  const save = vi.fn(async () => {});
  const status = {
    lastAttemptAt: copy.savedAt, lastOkAt: copy.savedAt, lastError: null, keysLeftOut: null, picturesLeftOut: null, pluginsLeftOut: null,
    offsite: { lastAttemptAt: null, lastOkAt: null, lastError: null, pending: false },
    away: { on: false, lastAttemptAt: null, lastOkAt: null, lastError: null, pending: false },
    lastPulledAt: null, nextRun: null, today: '2026-12-21', copies, hasBackupPassword: false, destination: null, hasLink: false,
    editorPasswordSet: true, running: false, days: [], daysWithout: 0,
  } as AutoBackupStatus;
  const day = (iso: string) => iso;
  const props = {
    backup: { status, loadFailed: false, running: false, backUpNow: vi.fn(), refresh: vi.fn() },
    auto: { settings: resolveAutoBackupSettings(saved as AutoBackupSettings), picturesChosen: saved.pictures !== undefined, save, saveError: false },
    when: { past: day, next: day, full: day, title: day, short: day, date: day },
    pictureSummary: { used: { count: 3, bytes: 2048 }, all: { count: 9, bytes: 9000 } },
    restoreBusy: false,
    away: { overview: null },
    onSeeCopies: vi.fn(),
    onSaveOneFile: vi.fn(),
  } as unknown as React.ComponentProps<typeof BackupsOverview>;
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <BackupsOverview {...props} />
    </I18nProvider>,
  );
  return save;
}

afterEach(cleanup);

describe('turning backups on', () => {
  it('includes the pictures the card promises, whatever was chosen before', () => {
    for (const saved of [{ enabled: false }, { enabled: false, pictures: 'off' as const }]) {
      const save = show(saved, []);
      expect(screen.getByText(words.neverHelp)).toBeTruthy();
      fireEvent.click(screen.getByTestId('backup-turn-on'));
      expect(save).toHaveBeenCalledWith({ enabled: true, pictures: 'used' });
      cleanup();
    }
  });

  it('keeps a choice of every picture', () => {
    const save = show({ enabled: false, pictures: 'all' }, []);
    fireEvent.click(screen.getByTestId('backup-turn-on'));
    expect(save).toHaveBeenCalledWith({ enabled: true });
  });

  it('keeps a choice to leave them out where nothing on the card says otherwise', () => {
    const save = show({ enabled: false, pictures: 'off' });
    fireEvent.click(screen.getByTestId('backup-turn-on'));
    expect(save).toHaveBeenCalledWith({ enabled: true });
  });
});

describe('a home whose backups leave its pictures out', () => {
  it('is told so, and offered them, with nothing changed until it asks', () => {
    const save = show({ enabled: true });
    expect(screen.getByTestId('backup-headline').dataset.kind).toBe('noPictures');
    expect(screen.getByText(words.partial.pictures)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: words.includePictures }));
    expect(save).toHaveBeenCalledWith({ pictures: 'used' });
  });

  it('is told they are coming once included', () => {
    show({ enabled: true, pictures: 'used' });
    expect(screen.getByText(words.picturesComing)).toBeTruthy();
    expect(screen.queryByRole('button', { name: words.includePictures })).toBeNull();
  });
});

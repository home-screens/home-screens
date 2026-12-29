// @vitest-environment jsdom

/**
 * Backups kept with Home Screens Plus, as the two places that show them say
 * it: locked before a password is typed when the page is open from outside,
 * and never "On" once the subscription has ended and nothing is sent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';
import type { AutoBackupStatus } from '@/lib/auto-backup-types';

const mocks = vi.hoisted(() => ({ status: null as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/stores/editor-store', () => {
  const state = { config: { settings: { autoBackup: { enabled: true } } } };
  const useEditorStore = (selector?: (s: unknown) => unknown) => (selector ? selector(state) : state);
  useEditorStore.getState = () => state;
  return { useEditorStore };
});

import PlusBackupTile, { TurnOnWindow } from '../PlusBackupTile';
import { BackupStoragePanel } from '../PlusPageParts';
import type { AwayBackups } from '../useAwayBackups';

const plus = enUSEditor.settings.dataPage.plus;
const storage = enUSEditor.settings.remoteAccessPage.storage;
const status = { away: { on: true, lastOkAt: null, lastError: null }, today: '2026-01-10', hasBackupPassword: true, editorPasswordSet: true } as unknown as AutoBackupStatus;
mocks.status = status;

const awayWith = (overview: Partial<NonNullable<AwayBackups['overview']>>) => ({
  overview: { linked: true, subscribed: true, on: false, hasRecoveryCode: false, kept: null, problem: null, fromOutside: false, ...overview },
  refresh: vi.fn(),
  prepare: vi.fn(async () => ({ ok: false, code: 'remoteAccess.homeOnly' })),
  turnOn: vi.fn(),
  turnOff: vi.fn(),
}) as unknown as AwayBackups;

const show = (node: React.ReactNode) => render(<I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>{node}</I18nProvider>);
const tile = (away: AwayBackups, now = status) => <PlusBackupTile away={away} status={now} backup={{ saveSecrets: vi.fn() } as never} when={{ past: () => 'today' } as never} />;
const backup = () => ({ status: mocks.status, saveSecrets: vi.fn() }) as never;
const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled;

afterEach(() => {
  cleanup();
  mocks.status = status;
});

describe('from outside the home', () => {
  it('locks turning on, on both pages, and says where it is done', () => {
    for (const [node, id] of [[tile(awayWith({ fromOutside: true })), 'plus-turn-on'], [<BackupStoragePanel key="p" away={awayWith({ fromOutside: true })} backup={backup()} />, 'plus-storage-turn-on']] as const) {
      show(node);
      expect(disabled(id)).toBe(true);
      expect(screen.getByTestId('plus-home-only').textContent).toBe(plus.homeOnly);
      cleanup();
    }
  });

  it('locks turning off and the recovery code', () => {
    show(tile(awayWith({ fromOutside: true, on: true, hasRecoveryCode: true })));
    expect((screen.getByText(plus.tile.turnOff) as HTMLButtonElement).disabled).toBe(true);
    expect(disabled('plus-see-code')).toBe(true);
  });

  it('leaves all of it alone at home', () => {
    show(tile(awayWith({ on: true, hasRecoveryCode: true })));
    expect((screen.getByText(plus.tile.turnOff) as HTMLButtonElement).disabled).toBe(false);
    expect(disabled('plus-see-code')).toBe(false);
    expect(screen.queryByTestId('plus-home-only')).toBeNull();
  });

  it('says why when the hub refuses anyway', async () => {
    show(<TurnOnWindow away={awayWith({})} needsPassword={false} editorPasswordSet savePassword={async () => null} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: plus.turnOn.next }));
    expect((await screen.findByRole('alert')).textContent).toBe(enUSEditor.refusals.remoteAccess.homeOnly);
  });
});

describe('once the subscription has ended', () => {
  it('says sending has stopped, and never "On"', () => {
    show(<BackupStoragePanel away={awayWith({ on: true, subscribed: false })} backup={backup()} />);
    const panel = screen.getByTestId('plus-storage').textContent;
    expect(panel).toContain(storage.stopped);
    expect(panel).toContain(storage.stoppedBody);
    expect(panel).not.toContain(storage.onBody);
    expect(panel).not.toContain(storage.notYet);
  });

  it('says off, and promises nothing, where it was never on or was turned off', () => {
    show(<BackupStoragePanel away={awayWith({ on: false, subscribed: false })} backup={backup()} />);
    const panel = screen.getByTestId('plus-storage').textContent;
    expect(panel).toContain(storage.off);
    expect(panel).not.toContain(storage.stopped);
    expect(panel).not.toContain(storage.stoppedBody);
  });

  it('does not offer to turn on what would be refused', () => {
    show(<BackupStoragePanel away={awayWith({ on: false, subscribed: false })} backup={backup()} />);
    expect(screen.queryByTestId('plus-storage-turn-on')).toBeNull();
    expect(screen.getByTestId('plus-storage-open')).toBeTruthy();
  });
});

describe('a backup that was not sent because the subscription had ended', () => {
  const errors = plus.tile.errors;
  const notSent = (pending: boolean) => ({ ...status, away: { on: true, lastOkAt: null, lastAttemptAt: '2026-01-09T08:00:00Z', lastError: 'plus-needed', pending } }) as unknown as AutoBackupStatus;
  /** What the Plus page and the Backups page say about it. */
  const said = (overview: Parameters<typeof awayWith>[0], pending = true) => {
    mocks.status = notSent(pending);
    show(<BackupStoragePanel away={awayWith({ on: true, ...overview })} backup={backup()} />);
    const page = screen.getByTestId('plus-storage').textContent ?? '';
    cleanup();
    show(tile(awayWith({ on: true, ...overview }), notSent(pending)));
    return [page, screen.getByTestId('backup-place-plus').textContent ?? ''];
  };

  it('is one that will be tried again once the subscription is back, not one that has ended', () => {
    for (const text of said({ subscribed: true })) {
      expect(text).not.toContain(errors['plus-needed']);
      expect(text).toContain(errors.failed);
    }
  });

  it('goes with the next backup where nothing is waiting to be tried again', () => {
    const [page, place] = said({ subscribed: true }, false);
    expect(page).toContain(storage.notYet);
    expect(place).toContain(plus.tile.waiting);
    expect(page + place).not.toContain(errors['plus-needed']);
  });

  it('keeps its reason while the subscription is over, or while nobody can say', () => {
    expect(said({ subscribed: false })[0]).toContain(errors['plus-needed']);
    cleanup();
    for (const text of said({ subscribed: null })) expect(text).toContain(errors['plus-needed']);
  });
});

describe('a backup password too short to leave the home', () => {
  const weak = { hasBackupPassword: true, backupPasswordFit: false };
  const notSent = { ...status, away: { on: true, lastOkAt: null, lastAttemptAt: '2026-01-09T08:00:00Z', lastError: 'weak-password', pending: false } } as unknown as AutoBackupStatus;
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const next = () => screen.getByRole('button', { name: plus.turnOn.next }) as HTMLButtonElement;
  const { passwordLabel, confirmLabel } = enUSEditor.settings.dataPage.backupPassword;

  it('says why the last backup was not sent, on both pages, and offers a longer one', () => {
    mocks.status = notSent;
    show(<BackupStoragePanel away={awayWith({ on: true, ...weak })} backup={backup()} />);
    expect(screen.getByTestId('plus-storage').textContent).toContain(plus.tile.errors['weak-password']);
    cleanup();
    show(tile(awayWith({ on: true, ...weak }), notSent));
    expect(screen.getByTestId('backup-place-plus').textContent).toContain(plus.tile.errors['weak-password']);
    fireEvent.click(screen.getByTestId('plus-longer-password'));
    expect(screen.getByRole('dialog').textContent).toContain(plus.turnOn.longerPassword.replace('{count}', '12'));
  });

  it('stops saying so once a longer one is saved', () => {
    show(tile(awayWith({ on: true, hasBackupPassword: true, backupPasswordFit: true }), notSent));
    expect(screen.getByTestId('backup-place-plus').textContent).not.toContain(plus.tile.errors['weak-password']);
    expect(screen.queryByTestId('plus-longer-password')).toBeNull();
  });

  it('asks for a new one before turning on, and takes only one the hub would', async () => {
    const savePassword = vi.fn(async () => null);
    const away = awayWith(weak);
    show(<TurnOnWindow away={away} needsPassword={false} editorPasswordSet savePassword={savePassword} onClose={() => {}} />);
    expect(next().disabled).toBe(true);
    for (const [password, ready] of [['summer24', false], ['password2026', false], ['seven green kites', true]] as const) {
      type(passwordLabel, password);
      type(confirmLabel, password);
      expect(next().disabled).toBe(!ready);
    }
    type(passwordLabel, 'password2026');
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(plus.turnOn.commonPassword);
    type(passwordLabel, 'seven green kites');
    expect(screen.queryAllByRole('alert')).toEqual([]);
    fireEvent.click(next());
    expect((await screen.findByRole('alert')).textContent).toBe(enUSEditor.refusals.remoteAccess.homeOnly);
    expect(savePassword).toHaveBeenCalledWith('seven green kites');
  });

  it('says so when the hub refuses to turn on with it', async () => {
    const away = { ...awayWith({}), prepare: vi.fn(async () => ({ ok: false, code: 'awayBackup.weakPassword' })) } as unknown as AwayBackups;
    show(<TurnOnWindow away={away} needsPassword={false} editorPasswordSet savePassword={async () => null} onClose={() => {}} />);
    fireEvent.click(next());
    expect((await screen.findByRole('alert')).textContent).toBe(plus.turnOn.problems.weakPassword.replace('{count}', '12'));
  });
});

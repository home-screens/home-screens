// @vitest-environment jsdom

/**
 * The restore conversation, driven through its three ways in: a JSON file, a
 * zip staged on the hub and a copy the hub kept. Each must ask the same
 * questions in the same words, post the same body and say the same things
 * afterwards, whichever way it came.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(async (_options: { title?: string; message: string; confirmLabel: string; variant: string }) => true),
  alert: vi.fn(async (_message: string, _title?: string) => {}),
  editorFetch: vi.fn(),
  importConfig: vi.fn(),
  loadPlugins: vi.fn(async () => {}),
  stageZipBackup: vi.fn(),
  refreshCustomIcons: vi.fn(async () => {}),
}));

vi.mock('@/stores/confirm-store', () => ({
  useConfirmStore: { getState: () => ({ confirm: mocks.confirm, alert: mocks.alert }) },
}));
vi.mock('@/stores/editor-store', () => {
  const state = { importConfig: mocks.importConfig };
  const useEditorStore = (selector?: (s: unknown) => unknown) => (selector ? selector(state) : state);
  useEditorStore.getState = () => state;
  return { useEditorStore };
});
vi.mock('@/stores/plugin-store', () => ({
  usePluginStore: { getState: () => ({ loadPlugins: mocks.loadPlugins }) },
}));
vi.mock('@/lib/editor-fetch', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/editor-fetch')>()),
  editorFetch: (...args: unknown[]) => mocks.editorFetch(...args),
}));
vi.mock('@/lib/picture-backup', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/picture-backup')>()),
  stageZipBackup: (...args: unknown[]) => mocks.stageZipBackup(...args),
}));
vi.mock('@/hooks/useCustomIcons', () => ({ refreshCustomIcons: () => mocks.refreshCustomIcons() }));

import { useBackupRestore } from '../useBackupRestore';
import { sessionExpired } from '@/lib/editor-fetch';
import { HubUnreachableError } from '@/lib/hub-request';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';
import type { AutoCopyRestore } from '../AutoBackupSection';

const restoreWords = enUSEditor.settings.dataPage.restore;

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      {children}
    </I18nProvider>
  );
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** The hub: one answer per restore post, in order, and a config to reload. */
function hub(...restoreAnswers: (Response | Error)[]) {
  const posted: Record<string, unknown>[] = [];
  mocks.editorFetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/backup' && init?.method === 'POST') {
      posted.push(JSON.parse(init.body!));
      const answer = restoreAnswers.shift();
      if (!answer) throw new Error('an unexpected restore post');
      if (answer instanceof Error) throw answer;
      return answer;
    }
    if (url === '/api/config') return json({ screens: [] });
    throw new Error(`unexpected request to ${url}`);
  });
  return posted;
}

function mount() {
  const onRestored = vi.fn();
  const { result } = renderHook(() => useBackupRestore({ onRestored }), { wrapper });
  return { result, onRestored };
}

/** jsdom cannot leave the page, so the two paths that do get a location that only records it. */
async function withStubbedLocation(run: (assign: ReturnType<typeof vi.fn>) => Promise<void>): Promise<void> {
  const assign = vi.fn();
  const original = window.location;
  Object.defineProperty(window, 'location', { configurable: true, value: { pathname: '/editor', search: '', href: '', assign } });
  try {
    await run(assign);
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  }
}

function jsonFile(bundle: unknown): File {
  return new File([JSON.stringify(bundle)], 'home-screens-backup.json', { type: 'application/json' });
}
const zipFile = () => new File(['zip'], 'home-screens-backup.zip', { type: 'application/zip' });

const PLAIN = { _type: 'home-screens-backup', config: { screens: [] } };
const LOCKED = { ...PLAIN, credentials: { v: 1, encrypted: true, salt: 's', iv: 'i', tag: 't', data: 'd' } };
const OPEN_KEYS = { ...PLAIN, credentials: { v: 1, encrypted: false, data: {} } };

function staged(over: Record<string, unknown> = {}) {
  return {
    id: 'staged-1',
    hasCredentials: false,
    credentialsEncrypted: false,
    hasCustomIcons: false,
    usesCustomIcons: false,
    pictures: { count: 0, bytes: 0, skipped: 0 },
    ...over,
  };
}

function autoCopy(over: Partial<AutoCopyRestore['summary']> = {}, hasSavedPassword = false): AutoCopyRestore {
  return {
    copy: { name: 'home-screens-auto.json' } as AutoCopyRestore['copy'],
    summary: staged(over) as unknown as AutoCopyRestore['summary'],
    hasSavedPassword,
  };
}

/** The next alert stays open until the answer it returns is called. */
function holdNextAlert(): () => void {
  let answer: () => void = () => {};
  mocks.alert.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
  return () => answer();
}

/**
 * Start `run` and come back once an alert is open, with `run` still waiting
 * on it. Boxed, since an async function returning the promise would wait for it.
 */
async function whileAlertOpen(run: () => Promise<void>): Promise<{ running: Promise<void> }> {
  let running: Promise<void> = Promise.resolve();
  await act(async () => {
    running = run();
    await vi.waitFor(() => expect(mocks.alert).toHaveBeenCalled());
  });
  return { running };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue(true);
});

describe('a JSON file', () => {
  it('posts the bundle as read, reloads the editor and says it finished', async () => {
    const posted = hub(json({ restored: { config: true }, plugins: { restored: 0, awaiting: [] } }));
    const { result, onRestored } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(posted).toEqual([PLAIN]);
    expect(mocks.importConfig).toHaveBeenCalledTimes(1);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(result.current.finished).toBe(true);
    expect(result.current.awaiting).toBe(0);
    expect(result.current.busy).toBe(false);
  });

  it('says a file that is not JSON is not a backup, and posts nothing', async () => {
    const posted = hub();
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(new File(['not json'], 'notes.json')); });

    expect(mocks.alert).toHaveBeenCalledWith(enUSCore.refusals.backup.notABackup);
    expect(posted).toEqual([]);
  });

  it('asks before restoring keys anyone could read, and stops on No', async () => {
    const posted = hub();
    mocks.confirm.mockResolvedValue(false);
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(OPEN_KEYS)); });

    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
      title: restoreWords.plaintextTitle,
      message: restoreWords.plaintextMessage,
      confirmLabel: restoreWords.plaintextConfirm,
      variant: 'danger',
    });
    expect(posted).toEqual([]);
    expect(result.current.finished).toBe(false);
  });

  it('opens the password window for locked keys without posting, then posts the typed password', async () => {
    const posted = hub(
      json({ error: 'wrong', code: 'bad_passphrase' }, 400),
      json({ restored: { config: true } }),
    );
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(LOCKED)); });
    expect(posted).toEqual([]);
    expect(result.current.passwordPrompt).toEqual({ error: null, canUseSaved: false });

    await act(async () => { await result.current.submitPassword('guess'); });
    expect(posted[0]).toEqual({ ...LOCKED, _passphrase: 'guess' });
    expect(result.current.passwordPrompt).toEqual({ error: restoreWords.wrongPassword, canUseSaved: false });
    expect(result.current.finished).toBe(false);

    await act(async () => { await result.current.submitPassword('right'); });
    expect(posted[1]).toEqual({ ...LOCKED, _passphrase: 'right' });
    expect(result.current.passwordPrompt).toBeNull();
    expect(result.current.finished).toBe(true);
  });

  it('closes the password window before "Restore finished" opens, after a wrong password then the right one', async () => {
    const dismiss = holdNextAlert();
    hub(
      json({ error: 'wrong', code: 'bad_passphrase' }, 400),
      json({ restored: { config: true }, credentials: { applied: ['auth'], skipped: [] } }),
    );
    await withStubbedLocation(async (assign) => {
      const { result } = mount();
      await act(async () => { await result.current.restoreFile(jsonFile(LOCKED)); });
      await act(async () => { await result.current.submitPassword('guess'); });
      expect(result.current.passwordPrompt?.error).toBe(restoreWords.wrongPassword);

      const { running } = await whileAlertOpen(() => result.current.submitPassword('right'));
      // "Restore finished" is open and not yet answered: the window is already gone.
      expect(mocks.alert).toHaveBeenCalledWith(restoreWords.signInAgain, restoreWords.completeTitle);
      expect(result.current.passwordPrompt).toBeNull();

      await act(async () => { dismiss(); await running; });
      expect(assign).toHaveBeenCalledWith('/login');
    });
  });

  it('opens the password window when the hub asks for a password the browser did not expect', async () => {
    hub(json({ error: 'locked', code: 'passphrase_required' }, 400));
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

    expect(result.current.passwordPrompt).toEqual({ error: null, canUseSaved: false });
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it('says the keys are damaged when the hub cannot read them', async () => {
    hub(json({ error: 'damaged', code: 'invalid_credentials' }, 400));
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

    expect(mocks.alert).toHaveBeenCalledWith(restoreWords.damagedKeys);
    expect(result.current.passwordPrompt).toBeNull();
  });

  it('restores without the keys by dropping them from the bundle', async () => {
    const posted = hub(json({ restored: { config: true } }));
    const { result } = mount();
    await act(async () => { await result.current.restoreFile(jsonFile(LOCKED)); });

    await act(async () => { await result.current.restoreWithoutKeys(); });

    expect(posted).toEqual([PLAIN]);
    expect(result.current.passwordPrompt).toBeNull();
    expect(result.current.finished).toBe(true);
  });

  it('closes the password window and says why when the hub refuses the restore', async () => {
    hub(json({ error: 'The chores in this backup are damaged.' }, 400));
    const { result } = mount();
    await act(async () => { await result.current.restoreFile(jsonFile(LOCKED)); });

    await act(async () => { await result.current.submitPassword('pw'); });

    expect(result.current.passwordPrompt).toBeNull();
    expect(mocks.alert).toHaveBeenCalledWith(`${enUSEditor.settings.dataPage.alerts.restoreBackupFailed}\n\nThe chores in this backup are damaged.`);
  });

  it('says the hub could not be reached', async () => {
    hub(new HubUnreachableError());
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

    expect(mocks.alert).toHaveBeenCalledWith(enUSCore.refusals.unreachable);
    expect(result.current.busy).toBe(false);
  });

  it('says nothing when the sign-in ran out', async () => {
    await withStubbedLocation(async () => {
      // Built the way `editorFetch` builds it on a 401, which also sends the page to sign in.
      hub(sessionExpired());
      const { result } = mount();

      await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

      expect(mocks.alert).not.toHaveBeenCalled();
      expect(result.current.finished).toBe(false);
    });
  });

  it('does not call a committed restore failed when the editor cannot reload', async () => {
    mocks.editorFetch.mockImplementation(async (url: string) => (url === '/api/backup'
      ? json({ restored: { config: true } })
      : json({}, 500)));
    const { result, onRestored } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(mocks.alert).toHaveBeenCalledWith(restoreWords.reloadFailed);
    expect(onRestored).not.toHaveBeenCalled();
    expect(result.current.finished).toBe(false);
  });

  it('reads out what did not come back, then reloads', async () => {
    hub(json({
      restored: { config: true },
      missingIcons: 1,
      missingPictures: 2,
      plugins: { restored: 0, awaiting: [{ moduleType: 'radar', name: 'Radar' }] },
      credentials: { applied: ['secrets'], skipped: ['auth'] },
      warnings: ['missingIcons'],
    }));
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(jsonFile(PLAIN)); });

    expect(mocks.alert).toHaveBeenCalledTimes(1);
    const [message, title] = mocks.alert.mock.calls[0];
    expect(title).toBe(restoreWords.completeTitle);
    const parts = message.split('\n\n');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe(enUSCore.customIcons.backup.missing);
    expect(parts[1]).toBe(enUSCore.pictureBackup.restoreMissing);
    expect(parts[2]).toContain('Radar');
    expect(parts[3]).toBe(restoreWords.loginNotRestored);
    expect(result.current.awaiting).toBe(1);
    expect(result.current.finished).toBe(true);
    expect(mocks.loadPlugins).toHaveBeenCalledWith('editor');
  });

  it('goes to the sign-in page, without reloading, when the password itself was restored', async () => {
    hub(json({ restored: { config: true }, credentials: { applied: ['auth'], skipped: [] } }));
    await withStubbedLocation(async (assign) => {
      const { result, onRestored } = mount();

      await act(async () => { await result.current.restoreFile(jsonFile(OPEN_KEYS)); });

      expect(mocks.alert).toHaveBeenCalledWith(restoreWords.signInAgain, restoreWords.completeTitle);
      expect(assign).toHaveBeenCalledWith('/login');
      expect(mocks.importConfig).not.toHaveBeenCalled();
      expect(onRestored).not.toHaveBeenCalled();
      expect(result.current.finished).toBe(false);
    });
  });
});

describe('a zip staged on the hub', () => {
  it('asks about its pictures, then posts only the id the hub gave it', async () => {
    mocks.stageZipBackup.mockResolvedValue(staged({ pictures: { count: 3, bytes: 2048, skipped: 0 } }));
    const posted = hub(json({ restored: { config: true } }));
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(zipFile()); });

    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mock.calls[0][0]).toMatchObject({ confirmLabel: enUSCore.pictureBackup.restoreConfirmButton, variant: 'danger' });
    expect(mocks.confirm.mock.calls[0][0].message).toContain('3');
    expect(posted).toEqual([{ _archive: 'staged-1' }]);
    expect(result.current.finished).toBe(true);
  });

  it('stops when the pictures question is answered No', async () => {
    mocks.stageZipBackup.mockResolvedValue(staged({ pictures: { count: 3, bytes: 2048, skipped: 0 } }));
    mocks.confirm.mockResolvedValue(false);
    const posted = hub();
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(zipFile()); });

    expect(posted).toEqual([]);
    expect(result.current.busy).toBe(false);
  });

  it('asks pictures, icons and plain keys in that order', async () => {
    mocks.stageZipBackup.mockResolvedValue(staged({
      pictures: { count: 1, bytes: 10, skipped: 0 }, usesCustomIcons: true, hasCredentials: true,
    }));
    hub(json({ restored: { config: true } }));
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(zipFile()); });

    expect(mocks.confirm.mock.calls.map(([options]) => options.confirmLabel)).toEqual([
      enUSCore.pictureBackup.restoreConfirmButton,
      restoreWords.restoreAnyway,
      restoreWords.plaintextConfirm,
    ]);
    expect(mocks.confirm.mock.calls[1][0].message).toBe(enUSCore.customIcons.backup.restoreNoIcons);
  });

  it('asks the hub to leave the keys out when the password is skipped', async () => {
    mocks.stageZipBackup.mockResolvedValue(staged({ hasCredentials: true, credentialsEncrypted: true }));
    const posted = hub(json({ restored: { config: true } }));
    const { result } = mount();
    await act(async () => { await result.current.restoreFile(zipFile()); });
    expect(result.current.passwordPrompt).toEqual({ error: null, canUseSaved: false });

    await act(async () => { await result.current.restoreWithoutKeys(); });

    expect(posted).toEqual([{ _archive: 'staged-1', _withoutKeys: true }]);
  });

  it('closes the password window before saying what did not come back, with the right password first time', async () => {
    mocks.stageZipBackup.mockResolvedValue(staged({ hasCredentials: true, credentialsEncrypted: true }));
    const dismiss = holdNextAlert();
    hub(json({ restored: { config: true }, missingPictures: 2 }));
    const { result } = mount();
    await act(async () => { await result.current.restoreFile(zipFile()); });
    expect(result.current.passwordPrompt).toEqual({ error: null, canUseSaved: false });

    const { running } = await whileAlertOpen(() => result.current.submitPassword('right'));
    expect(mocks.alert).toHaveBeenCalledWith(enUSCore.pictureBackup.restoreMissing, restoreWords.completeTitle);
    expect(result.current.passwordPrompt).toBeNull();

    await act(async () => { dismiss(); await running; });
    expect(result.current.finished).toBe(true);
  });

  it('says the hub out of reach when the file cannot be put there', async () => {
    mocks.stageZipBackup.mockRejectedValue(new HubUnreachableError());
    const posted = hub();
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(zipFile()); });

    expect(mocks.alert).toHaveBeenCalledWith(enUSCore.refusals.unreachable);
    expect(posted).toEqual([]);
    expect(result.current.busy).toBe(false);
  });

  it('uses the usual words when the hub gives no reason', async () => {
    mocks.stageZipBackup.mockRejectedValue(new Error('HTTP 500'));
    hub();
    const { result } = mount();

    await act(async () => { await result.current.restoreFile(zipFile()); });

    expect(mocks.alert).toHaveBeenCalledWith(enUSEditor.settings.dataPage.alerts.restoreBackupFailed);
  });
});

describe('a copy kept on the hub', () => {
  it('posts the copy by name with no further questions, even with pictures and plain keys', async () => {
    const posted = hub(json({ restored: { config: true } }));
    const { result } = mount();

    await act(async () => {
      await result.current.restoreAutoCopy(autoCopy({ hasCredentials: true, pictures: { count: 4, bytes: 99, skipped: 0 } }));
    });

    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(posted).toEqual([{ _auto: 'home-screens-auto.json' }]);
    expect(result.current.finished).toBe(true);
  });

  it('still asks about icons the copy does not carry', async () => {
    mocks.confirm.mockResolvedValue(false);
    const posted = hub();
    const { result } = mount();

    await act(async () => { await result.current.restoreAutoCopy(autoCopy({ usesCustomIcons: true })); });

    expect(mocks.confirm.mock.calls[0][0]).toMatchObject({
      message: enUSCore.customIcons.backup.restoreNoIcons,
      confirmLabel: restoreWords.restoreAnyway,
    });
    expect(posted).toEqual([]);
  });

  it('offers the saved password only when the hub holds one, and says so when it is the wrong one', async () => {
    const posted = hub(json({ error: 'wrong', code: 'bad_passphrase' }, 400));
    const { result } = mount();

    await act(async () => { await result.current.restoreAutoCopy(autoCopy({ hasCredentials: true, credentialsEncrypted: true }, true)); });
    expect(result.current.passwordPrompt).toEqual({ error: null, canUseSaved: true });

    await act(async () => { await result.current.submitPassword({ saved: true }); });
    expect(posted).toEqual([{ _auto: 'home-screens-auto.json', _useSavedPassword: true }]);
    expect(result.current.passwordPrompt).toEqual({ error: restoreWords.savedPasswordWrong, canUseSaved: true });
  });

  it('does not offer a saved password the hub does not hold', async () => {
    hub();
    const { result } = mount();

    await act(async () => { await result.current.restoreAutoCopy(autoCopy({ hasCredentials: true, credentialsEncrypted: true }, false)); });

    expect(result.current.passwordPrompt).toEqual({ error: null, canUseSaved: false });
  });

  it('closes the password window when asked to', async () => {
    hub();
    const { result } = mount();
    await act(async () => { await result.current.restoreAutoCopy(autoCopy({ hasCredentials: true, credentialsEncrypted: true })); });

    act(() => result.current.closePasswordPrompt());

    expect(result.current.passwordPrompt).toBeNull();
  });
});

// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup, act } from '@testing-library/react';
import type { ScreenConfiguration } from '@/types/config';
import { useEditorStore } from '@/stores/editor-store';
import { useSettingsAutosave, useSettingsSaveFailedText } from '../useSettingsAutosave';
import { I18nProvider } from '@/i18n/provider';
import enUSCore from '@/translations/en-US/core.json';

function makeConfig(rotationIntervalMs = 30_000): ScreenConfiguration {
  return {
    version: 1,
    settings: {
      rotationIntervalMs,
      displayWidth: 1080,
      displayHeight: 1920,
      displayTransform: '90',
      latitude: 0,
      longitude: 0,
      weather: { provider: 'open-meteo', units: 'imperial' },
      calendar: { googleCalendarIds: [], icalSources: [], daysAhead: 7 },
    },
    screens: [{ id: 's', name: 'S', backgroundImage: '', modules: [] }],
  } as unknown as ScreenConfiguration;
}

function mount() {
  return renderHook(() => {
    const settings = useEditorStore((s) => s.config?.settings);
    const updateSettings = useEditorStore((s) => s.updateSettings);
    const saveConfig = useEditorStore((s) => s.saveConfig);
    const storeIsSaving = useEditorStore((s) => s.isSaving);
    const storeSaveError = useEditorStore((s) => s.saveError);
    return useSettingsAutosave({ settings, updateSettings, saveConfig, storeIsSaving, storeSaveError });
  });
}

describe('useSettingsAutosave', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    useEditorStore.setState({
      config: makeConfig(), isDirty: false, isSaving: false, saveError: null,
      saveConflict: null, configGeneration: 0, configRevision: 'rev-1',
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('re-hydrates the form when the whole config is replaced, dropping unsaved edits', () => {
    const { result } = mount();
    expect(result.current.state.display.rotationInterval).toBe(30);
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    expect(result.current.state.display.rotationInterval).toBe(60);

    // "Load their changes" / a reload: new config object, generation bumped.
    act(() => {
      useEditorStore.setState({ config: makeConfig(45_000), configGeneration: 1 });
    });
    expect(result.current.state.display.rotationInterval).toBe(45);

    // The hydration itself must not write back: no save fires.
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not re-hydrate on an ordinary settings mutation (a profile switch)', () => {
    const { result } = mount();
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    act(() => { useEditorStore.getState().updateSettings({ activeProfile: 'night' }); });
    expect(result.current.state.display.rotationInterval).toBe(60);
  });

  it('holds its auto-save while a save conflict waits on the user', () => {
    const { result } = mount();
    act(() => {
      useEditorStore.setState({ saveConflict: { theirs: makeConfig(), revision: 'rev-9' } });
    });
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('"Keep mine" saves edits typed while the conflict was waiting', async () => {
    const { result } = mount();
    act(() => {
      useEditorStore.setState({ saveConflict: { theirs: makeConfig(), revision: 'rev-9' } });
    });
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => { await useEditorStore.getState().resolveSaveConflict('mine'); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(body.settings.rotationIntervalMs).toBe(60_000);
    expect(useEditorStore.getState().saveConflict).toBeNull();
  });

  it('stages an edit still inside the debounce into the store when the page unmounts', () => {
    const { result, unmount } = mount();
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    // Leave inside the 500ms window: the form state goes with the page, but
    // the store keeps the edit for the editor's auto-save to carry.
    unmount();

    expect(fetchMock).not.toHaveBeenCalled();
    const store = useEditorStore.getState();
    expect(store.config?.settings.rotationIntervalMs).toBe(60_000);
    expect(store.isDirty).toBe(true);
  });

  it('flushPendingEdits stages now, and the debounce does not stage a second time', () => {
    const { result } = mount();
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    act(() => { result.current.flushPendingEdits(); });
    expect(useEditorStore.getState().config?.settings.rotationIntervalMs).toBe(60_000);

    act(() => { vi.advanceTimersByTime(1_000); });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('flushPendingEdits is a no-op with nothing waiting', () => {
    const { result } = mount();
    act(() => { result.current.flushPendingEdits(); });
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('a save the hub cannot store names the storage problem instead of asking to try again', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 507,
      headers: new Headers(),
      json: async () => ({ error: 'Cannot write', code: 'storage.cannotWrite' }),
    });
    const { result } = mount();
    act(() => { result.current.updateGroup('display', { rotationInterval: 60 }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });

    expect(result.current.saveMessage).toBe('failed');
    expect(failedText()).toBe(enUSCore.refusals.storage.cannotWrite);
  });
});

/** The Settings pages' "that didn't save" words for the store's last failure. */
function failedText(): string {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <I18nProvider locale="en-US" blob={{ core: enUSCore }}>{children}</I18nProvider>
  );
  const { result, unmount } = renderHook(() => useSettingsSaveFailedText(), { wrapper });
  const text = result.current;
  unmount();
  return text;
}

describe('useSettingsSaveFailedText', () => {
  afterEach(() => cleanup());

  it('names each storage problem, which trying again does not fix', () => {
    for (const code of ['cannotWrite', 'full', 'newerData'] as const) {
      useEditorStore.setState({ saveErrorKind: 'storage', saveError: `storage.${code}` });
      expect(failedText()).toBe(enUSCore.refusals.storage[code]);
    }
  });

  it('asks for another try for anything else', () => {
    useEditorStore.setState({ saveErrorKind: 'network', saveError: 'Network error' });
    expect(failedText()).toBe(enUSCore.refusals.saveFailed);
    useEditorStore.setState({ saveErrorKind: 'server', saveError: 'Save failed: 500' });
    expect(failedText()).toBe(enUSCore.refusals.saveFailed);
    useEditorStore.setState({ saveErrorKind: null, saveError: null });
    expect(failedText()).toBe(enUSCore.refusals.saveFailed);
  });
});

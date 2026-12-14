// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup, act } from '@testing-library/react';
import type { ScreenConfiguration, ModuleInstance } from '@/types/config';
import { useEditorStore } from '@/stores/editor-store';
import { useAutoSave } from '../useAutoSave';

function makeConfig(): ScreenConfiguration {
  return {
    version: 1,
    settings: {
      rotationIntervalMs: 30000,
      displayWidth: 1080,
      displayHeight: 1920,
      latitude: 0,
      longitude: 0,
      weather: { provider: 'weatherapi', units: 'imperial' },
      calendar: { googleCalendarIds: [], icalSources: [], maxEvents: 10, daysAhead: 7 },
    },
    screens: [{ id: 'screen-1', name: 'Screen 1', backgroundImage: '', modules: [] }],
  } as unknown as ScreenConfiguration;
}

function invalidModule(): ModuleInstance {
  return {
    id: 'mod-1',
    type: 'clock',
    position: { x: 0, y: 0 },
    size: { w: 100, h: 100 },
    zIndex: 0,
    config: {},
    style: {} as ModuleInstance['style'],
    // A committed typo (bad charset): empty keys are legal "incomplete"
    // conditions now, so this is the state the validity gate still guards.
    visibility: { conditions: [{ kind: 'state', sourceKey: 'Bad Key!', equals: '' }] },
  } as ModuleInstance;
}

describe('useAutoSave validity gate', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useEditorStore.setState({ config: null, isDirty: false, isSaving: false, saveError: null, saveConflict: null, saveHeld: false });
  });

  it('holds auto-save while a save conflict waits on the user', async () => {
    const config = makeConfig();
    useEditorStore.setState({
      config, isDirty: true, isSaving: false, saveError: null,
      saveConflict: { theirs: makeConfig(), revision: 'rev-9' },
    });
    renderHook(() => useAutoSave());

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not attempt a save while the config is transiently invalid', async () => {
    const config = makeConfig();
    config.screens[0].modules.push(invalidModule());
    useEditorStore.setState({ config, isDirty: true, isSaving: false, saveError: null });

    renderHook(() => useAutoSave());
    await act(() => vi.advanceTimersByTimeAsync(2000));

    expect(fetchMock).not.toHaveBeenCalled();
    // No failed attempt means no failure state: the panel's inline error
    // is the only signal for an untouched draft condition.
    expect(useEditorStore.getState().saveError).toBeNull();
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('resumes auto-save once the condition becomes valid', async () => {
    const config = makeConfig();
    config.screens[0].modules.push(invalidModule());
    useEditorStore.setState({ config, isDirty: true, isSaving: false, saveError: null });

    renderHook(() => useAutoSave());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => {
      useEditorStore.getState().updateModule('screen-1', 'mod-1', {
        visibility: { conditions: [{ kind: 'state', sourceKey: 'plugin:ha:door', equals: 'open' }] },
      });
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().saveError).toBeNull();
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('still auto-saves a valid config normally', async () => {
    useEditorStore.setState({ config: makeConfig(), isDirty: true, isSaving: false, saveError: null });

    renderHook(() => useAutoSave());
    await act(() => vi.advanceTimersByTimeAsync(2000));

    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('holds auto-save and the leave-page prompt once the draft is discarded', async () => {
    const addListener = vi.spyOn(window, 'addEventListener');
    useEditorStore.setState({ config: makeConfig(), isDirty: true, isSaving: false, saveError: null });
    renderHook(() => useAutoSave());
    expect(addListener).toHaveBeenCalledWith('beforeunload', expect.any(Function));

    // The editor crashed drawing this draft; the error screen gives it up
    // before the timer runs.
    const removeListener = vi.spyOn(window, 'removeEventListener');
    act(() => { void useEditorStore.getState().discardDraft(); });
    await act(() => vi.advanceTimersByTimeAsync(2000));

    // The discard's own GET is the only request: no PUT went out.
    const puts = fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT');
    expect(puts).toHaveLength(0);
    expect(useEditorStore.getState().isDirty).toBe(false);
    // The prompt is gone too, or it would hold the reload that recovers.
    expect(removeListener).toHaveBeenCalledWith('beforeunload', expect.any(Function));
  });

  it('keeps saving after a save conflict is resolved for "mine"', async () => {
    // Reaching the timer again after a hold is lifted is what makes the
    // layout-level hook safe to leave mounted across every editor route.
    useEditorStore.setState({
      config: makeConfig(), isDirty: true, isSaving: false, saveError: null,
      saveConflict: { theirs: makeConfig(), revision: 'rev-9' },
    });
    renderHook(() => useAutoSave());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => { useEditorStore.setState({ saveConflict: null }); });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('useAutoSave after the hub refuses because it cannot save', () => {
  // What the hub answers: its health line, and the refusal a save meets (null saves).
  let storage: string;
  let refusal: string | null;
  let fetchMock: ReturnType<typeof vi.fn>;

  const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body, headers: new Headers() });
  const calls = (match: (url: string, init?: RequestInit) => boolean) =>
    fetchMock.mock.calls.filter(([url, init]) => match(String(url), init as RequestInit | undefined)).length;
  const saves = () => calls((_url, init) => init?.method === 'PUT');
  const healthAsks = () => calls((url) => url.includes('/api/health'));
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    storage = 'cannot-write';
    refusal = 'storage.cannotWrite';
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/health')) return answer(200, { status: 'ok', storage });
      if (init?.method === 'PUT' && refusal) return answer(refusal === 'storage.newerData' ? 409 : 507, { error: 'Nothing can be saved.', code: refusal });
      return answer(200, {});
    });
    vi.stubGlobal('fetch', fetchMock);
    useEditorStore.setState({ config: makeConfig(), isDirty: true, isSaving: false, saveError: null, saveErrorKind: null });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useEditorStore.setState({ config: null, isDirty: false, isSaving: false, saveError: null, saveErrorKind: null, saveConflict: null, saveHeld: false });
  });

  it('stops sending while the hub cannot save, and keeps the edits and the reason', async () => {
    renderHook(() => useAutoSave());
    await advance(2_000);
    expect(saves()).toBe(1);

    await advance(10 * 60_000);

    expect(saves()).toBe(1);
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, saveErrorKind: 'storage', saveError: 'storage.cannotWrite' });
    // It asks the hub how its storage is, about as often as the notice does.
    expect(healthAsks()).toBeGreaterThanOrEqual(9);
    expect(healthAsks()).toBeLessThanOrEqual(10);
  });

  it('tries once more on the next change', async () => {
    renderHook(() => useAutoSave());
    await advance(2_000);
    expect(saves()).toBe(1);

    act(() => { useEditorStore.getState().updateScreen('screen-1', { name: 'Kitchen' }); });
    await advance(2_000);
    expect(saves()).toBe(2);

    await advance(5 * 60_000);
    expect(saves()).toBe(2);
  });

  it('sends the edits once the hub says it can save again', async () => {
    renderHook(() => useAutoSave());
    await advance(2_000);
    expect(saves()).toBe(1);

    // The folder is fixed.
    storage = 'ok';
    refusal = null;
    await advance(60_000);

    expect(saves()).toBe(2);
    expect(useEditorStore.getState()).toMatchObject({ isDirty: false, saveError: null, saveErrorKind: null });
  });

  it('waits twice as long each time a hub that says it can save refuses again', async () => {
    storage = 'ok';
    renderHook(() => useAutoSave());
    await advance(2_000);
    expect(saves()).toBe(1);

    await advance(60_000);
    expect(saves()).toBe(2);

    await advance(115_000);
    expect(saves()).toBe(2);
    await advance(10_000);
    expect(saves()).toBe(3);

    await advance(225_000);
    expect(saves()).toBe(3);
    await advance(10_000);
    expect(saves()).toBe(4);
  });

  it('never tries again on a timer when newer settings are on the hub', async () => {
    storage = 'newer-data';
    refusal = 'storage.newerData';
    renderHook(() => useAutoSave());
    await advance(2_000);
    expect(saves()).toBe(1);
    expect(useEditorStore.getState().saveErrorKind).toBe('storage');

    await advance(30 * 60_000);
    expect(saves()).toBe(1);
    expect(healthAsks()).toBe(0);
    expect(useEditorStore.getState().isDirty).toBe(true);

    act(() => { useEditorStore.getState().updateScreen('screen-1', { name: 'Kitchen' }); });
    await advance(2_000);
    expect(saves()).toBe(2);
  });
});

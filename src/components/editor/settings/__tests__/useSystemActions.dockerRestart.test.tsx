// @vitest-environment jsdom

/**
 * A restart in Docker is Home Screens stopping and Docker starting it again,
 * which only happens when the container is set to restart by itself. The page
 * cannot start it, so it watches for the new process and says so when it
 * never comes. A device install is left exactly as it was.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  editorFetch: vi.fn(),
  version: { current: '1.18.0', latest: '1.18.0', tags: [], capabilities: { install: 'docker' } } as Record<string, unknown>,
  storeState: {
    config: { settings: { updateChannel: 'stable', advancedMode: false } },
    updateSettings: vi.fn(),
    saveConfig: vi.fn(async () => {}),
  },
}));

vi.mock('@/stores/confirm-store', () => ({
  useConfirmStore: { getState: () => ({ confirm: async () => true }) },
}));

vi.mock('@/stores/editor-store', () => {
  const useEditorStore = (selector?: (state: unknown) => unknown) =>
    (selector ? selector(mocks.storeState) : mocks.storeState);
  useEditorStore.getState = () => mocks.storeState;
  return { useEditorStore };
});

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => mocks.editorFetch(...args),
}));

import { useSystemActions } from '../useSystemActions';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';

function wrapper({ children }: { children: React.ReactNode }) {
  return <I18nProvider locale="en-US" blob={{ editor: enUSEditor }}>{children}</I18nProvider>;
}

/** What `/api/health` answers next: a number is the process's age in seconds, null is no answer. */
let health: number | null = null;

async function restart() {
  const rendered = renderHook(() => useSystemActions({ onUpgrade: vi.fn(), onRollback: vi.fn() }), { wrapper });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  await act(async () => { await rendered.result.current.handlePowerAction('restart-service'); });
  expect(rendered.result.current.powerState.status).toBe('ok');
  return rendered.result;
}

beforeEach(() => {
  vi.useFakeTimers();
  health = null;
  mocks.version.capabilities = { install: 'docker' };
  mocks.editorFetch.mockImplementation(async (url: string) =>
    (url.startsWith('/api/system/power') ? { ok: true, json: async () => ({ ok: true }) } : { ok: true, json: async () => mocks.version }));
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (health === null) throw new Error('down');
    return { ok: true, json: async () => ({ ok: true, uptime: health }) };
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('restarting Home Screens in Docker', () => {
  it('says it is back once a process younger than the press answers', async () => {
    const actions = await restart();
    // Still the old process: older than the press.
    health = 900;
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(actions.current.powerState.status).toBe('ok');
    health = null;
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(actions.current.powerState.status).toBe('ok');
    health = 1;
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(actions.current.powerState.status).toBe('back');
  });

  it('says it has not come back when nothing answers in time', async () => {
    const actions = await restart();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(actions.current.powerState.status).toBe('not-back');
  });

  // A hub going down leaves requests half-open. Each tick used to start
  // another on top, and the ask that found the hub back queued behind them.
  it('asks one at a time, and gives up on an ask the hub never answers', async () => {
    const actions = await restart();
    let open = 0;
    let mostOpen = 0;
    const hung = vi.fn((url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      expect(url).toBe('/api/health');
      open++;
      mostOpen = Math.max(mostOpen, open);
      init?.signal?.addEventListener('abort', () => { open--; reject(init.signal?.reason); });
    }));
    vi.stubGlobal('fetch', hung);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(mostOpen).toBe(1);
    // Each one ended at its deadline, so later ticks did ask again.
    expect(hung.mock.calls.length).toBeGreaterThan(1);

    // The hub is back: the next ask is not stuck behind a dead one.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, uptime: 1 }) })));
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(actions.current.powerState.status).toBe('back');
  });

  it('does not watch a device install', async () => {
    mocks.version.capabilities = { install: 'device' };
    const actions = await restart();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(actions.current.powerState.status).toBe('ok');
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/health')).toEqual([]);
  });
});

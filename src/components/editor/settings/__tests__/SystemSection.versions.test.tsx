// @vitest-environment jsdom

/**
 * What the System page says about versions other than the one running: an
 * update that was put back, the version a Docker image is offered, and the
 * versions "If an update caused trouble" offers to go back to.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  editorFetch: vi.fn(),
  version: {} as Record<string, unknown>,
  storeState: {
    config: { settings: { updateChannel: 'stable', advancedMode: false, timezone: 'UTC' } },
    updateSettings: vi.fn(),
    saveConfig: vi.fn(async () => {}),
  },
}));

vi.mock('@/stores/confirm-store', () => ({
  useConfirmStore: { getState: () => ({ confirm: vi.fn(async () => true) }) },
}));

vi.mock('@/stores/editor-store', () => {
  const useEditorStore = (selector?: (state: unknown) => unknown) =>
    (selector ? selector(mocks.storeState) : mocks.storeState);
  useEditorStore.getState = () => mocks.storeState;
  return { useEditorStore };
});

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => mocks.editorFetch(...args),
  isSessionExpired: () => false,
}));

import SystemSection from '../SystemSection';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const copy = enUSEditor.settings.systemPage;

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? `{${key}}`);
}

const BASE = {
  current: '1.17.0',
  currentCommit: 'abc1234',
  currentChannel: 'stable',
  latest: null,
  latestCommit: null,
  updateAvailable: false,
  isDowngrade: false,
  installedVia: 'tarball',
  branch: 'main',
  tags: [] as unknown[],
  upgradeRunning: false,
  lastFailedUpdate: null,
  restartNeeded: null,
  localSchema: 23,
  autoUpdate: { enabled: false, lastRun: null, nextRun: null, today: '2026-12-13' },
};

async function renderPage(version: Record<string, unknown>) {
  mocks.version = { ...BASE, ...version };
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <SystemSection onUpgrade={vi.fn()} onRollback={vi.fn()} />
    </I18nProvider>,
  );
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.editorFetch.mockImplementation(async (url: string) => {
    if (url.startsWith('/api/system/version')) return json(mocks.version);
    if (url.startsWith('/api/system/changelog')) return json({ releases: [] });
    return json({});
  });
});

afterEach(() => {
  cleanup();
});

describe('an update that was put back', () => {
  const marker = (fields: Record<string, unknown>) => ({ wentBackTo: '1.17.0', at: '2026-12-13T10:00:00Z', ...fields });

  it('says the new version could not read the saved data, and that nothing was lost', async () => {
    await renderPage({ lastFailedUpdate: marker({ tag: 'v1.17.1', reason: 'could-not-read' }) });
    expect(within(screen.getByTestId('system-failed-update')).getByText(
      fill(copy.failedUpdate.couldNotRead, { tag: 'v1.17.1', version: '1.17.0' }),
    )).toBeTruthy();
  });

  it('says it did not start when that is what happened', async () => {
    await renderPage({ lastFailedUpdate: marker({ tag: 'v1.17.1', reason: 'did-not-start' }) });
    expect(within(screen.getByTestId('system-failed-update')).getByText(
      fill(copy.failedUpdate.line, { tag: 'v1.17.1', version: '1.17.0' }),
    )).toBeTruthy();
  });

  it('names the version it went back to, not the one running later', async () => {
    await renderPage({
      current: '1.17.0-beta.0',
      lastFailedUpdate: marker({ tag: 'v1.17.2', reason: 'did-not-start', wentBackTo: '1.17.0-beta.0' }),
    });
    expect(within(screen.getByTestId('system-failed-update')).getByText(
      fill(copy.failedUpdate.line, { tag: 'v1.17.2', version: '1.17.0-beta.0' }),
    )).toBeTruthy();
  });

  it('stops telling it once a later update runs another version', async () => {
    await renderPage({
      current: '1.17.1',
      lastFailedUpdate: marker({ tag: 'v1.17.2', reason: 'did-not-start', wentBackTo: '1.17.0-beta.0' }),
    });
    expect(screen.queryByTestId('system-failed-update')).toBeNull();
  });

  it('names no version for a marker from an older release, which did not keep it', async () => {
    await renderPage({ current: '1.17.1', lastFailedUpdate: { tag: 'v1.17.2', reason: 'did-not-start', at: '2026-12-13T10:00:00Z' } });
    expect(within(screen.getByTestId('system-failed-update')).getByText(
      fill(copy.failedUpdate.lineEarlierVersion, { tag: 'v1.17.2' }),
    )).toBeTruthy();
  });
});

describe('a new version this display had to put back', () => {
  const offered = { current: '1.17.0-beta.0', currentChannel: 'beta', latest: '1.17.1', updateAvailable: true };
  const autoUpdate = (failedTags: string[]) => ({
    enabled: true,
    lastRun: { runDate: '2026-12-12', at: '2026-12-12T04:00:00Z', result: 'skipped', reason: 'failed-before', tag: 'v1.17.1', failedTags },
    nextRun: { date: '2026-12-14', time: '04:00' },
    today: '2026-12-13',
  });

  for (const reason of ['could-not-read', 'did-not-start'] as const) {
    it(`says it did not work here and holds back a plain update (${reason})`, async () => {
      await renderPage({
        ...offered,
        lastFailedUpdate: { tag: 'v1.17.1', reason, wentBackTo: '1.17.0-beta.0', at: '2026-12-13T10:00:00Z' },
      });
      expect(screen.queryByTestId('system-update-banner')).toBeNull();
      expect(screen.queryByRole('button', { name: copy.updateAvailable.updateButton })).toBeNull();
      const notice = screen.getByTestId('system-update-failed-before');
      expect(within(notice).getByText(fill(copy.updateAvailable.failedBeforeTitle, { version: '1.17.1' }))).toBeTruthy();
      const line = reason === 'could-not-read' ? copy.failedUpdate.couldNotRead : copy.failedUpdate.line;
      expect(within(notice).getByText(fill(line, { tag: 'v1.17.1', version: '1.17.0-beta.0' }))).toBeTruthy();
      expect(within(notice).getByRole('button', { name: copy.updateAvailable.tryAgainButton })).toBeTruthy();
      // Told once, in the notice, not again in a box under it.
      expect(screen.queryByTestId('system-failed-update')).toBeNull();
    });
  }

  it('remembers it after the note was dismissed, from what the automatic update keeps', async () => {
    await renderPage({ ...offered, autoUpdate: autoUpdate(['v1.17.1']) });
    const notice = screen.getByTestId('system-update-failed-before');
    expect(within(notice).getByText(fill(copy.updateAvailable.failedBeforeLine, { version: '1.17.1' }))).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.updateAvailable.updateButton })).toBeNull();
  });

  it('offers a newer version as usual, with the old note under it', async () => {
    await renderPage({
      ...offered,
      latest: '1.17.2',
      lastFailedUpdate: { tag: 'v1.17.1', reason: 'did-not-start', wentBackTo: '1.17.0-beta.0', at: '2026-12-13T10:00:00Z' },
    });
    expect(screen.queryByTestId('system-update-failed-before')).toBeNull();
    expect(within(screen.getByTestId('system-update-banner')).getByRole('button', { name: copy.updateAvailable.updateButton })).toBeTruthy();
    expect(screen.getByTestId('system-failed-update')).toBeTruthy();
  });
});

describe('the automatic update line for a version that was put back', () => {
  it('names the version it went back to, also after a later update', async () => {
    const settings = mocks.storeState.config.settings as Record<string, unknown>;
    settings.advancedMode = true;
    settings.autoUpdate = { enabled: true, time: '04:00' };
    try {
      await renderPage({
        current: '1.17.1',
        autoUpdate: {
          enabled: true,
          lastRun: {
            runDate: '2026-12-12', at: '2026-12-12T04:00:00Z', result: 'failed', failure: 'did-not-start',
            tag: 'v1.17.2', failedTags: ['v1.17.2'], wentBackTo: '1.17.0-beta.0',
          },
          nextRun: { date: '2026-12-14', time: '04:00' },
          today: '2026-12-13',
        },
      });
      expect(screen.getByText(/v1\.17\.2 did not start, so this display went back to v1\.17\.0-beta\.0\./)).toBeTruthy();
    } finally {
      settings.advancedMode = false;
      delete settings.autoUpdate;
    }
  });
});

describe('a new version for a Docker image', () => {
  const docker = { capabilities: { selfUpdate: false, restartDevice: false, install: 'docker' } };

  it('says to change the image tag when the tag in use will not bring it', async () => {
    await renderPage({ ...docker, current: '1.17.0-beta.0', currentChannel: 'beta', latest: '1.17.0', updateAvailable: true });
    const notice = screen.getByTestId('system-update-elsewhere');
    expect(within(notice).getByText(fill(enUSCore.dockerUpdate.switchTagLine, { tag: 'latest' }))).toBeTruthy();
  });

  it('says to get the new image when the tag in use brings it', async () => {
    await renderPage({ ...docker, current: '1.17.0-beta.0', currentChannel: 'beta', latest: '1.17.0-beta.1', updateAvailable: true });
    const notice = screen.getByTestId('system-update-elsewhere');
    expect(within(notice).getByText(enUSCore.dockerUpdate.line)).toBeTruthy();
  });
});

describe('going back a version', () => {
  it('lists only this version and older ones', async () => {
    await renderPage({
      current: '1.17.0-beta.0',
      currentChannel: 'beta',
      latest: '1.17.1',
      updateAvailable: true,
      tags: [
        { tag: 'v2.0.0', version: '2.0.0', requires: ['1.17.1'] },
        { tag: 'v1.17.1', version: '1.17.1' },
        { tag: 'v1.17.0-beta.0', version: '1.17.0-beta.0' },
        { tag: 'v1.16.0', version: '1.16.0' },
      ],
    });
    const history = document.querySelector('[data-field-id="system.rollback"]') as HTMLElement;
    const listed = Array.from(history.querySelectorAll('.font-mono')).map((row) => row.textContent);
    expect(listed).toEqual(['v1.17.0-beta.0', 'v1.16.0']);
    expect(within(history).getAllByRole('button', { name: copy.history.rollback })).toHaveLength(1);
  });

  it('leaves the section out when every listed version is newer', async () => {
    await renderPage({ tags: [{ tag: 'v2.0.0', version: '2.0.0', requires: ['1.17.1'] }] });
    expect(document.querySelector('[data-field-id="system.rollback"]')).toBeNull();
  });
});

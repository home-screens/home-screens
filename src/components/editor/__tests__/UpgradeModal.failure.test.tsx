// @vitest-environment jsdom

/**
 * A failed update says first whether anything changed, then why it stopped
 * in the household's words, and keeps the hub's own English line for whoever
 * is asked to help.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({
  editorFetch: vi.fn(),
}));

vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => mocks.editorFetch(...args),
  isSessionExpired: () => false,
}));

import UpgradeModal from '../UpgradeModal';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

class FakeEventSource {
  static last: FakeEventSource | null = null;
  listeners = new Map<string, Array<(e: MessageEvent) => void>>();
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {}
  emit(type: string, data: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
}

async function failAt(step: string, error: Record<string, unknown>, currentVersion: string | null = '1.17.0') {
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <UpgradeModal targetTag="v1.18.0" isRollback={false} currentVersion={currentVersion} onComplete={vi.fn()} onClose={vi.fn()} />
    </I18nProvider>,
  );
  await act(async () => { await Promise.resolve(); });
  const stream = FakeEventSource.last!;
  await act(async () => {
    const order = ['preflight', 'backup', 'download', 'migrate', 'deploy', 'setup-system'];
    for (const s of order.slice(0, order.indexOf(step) + 1)) {
      stream.emit('progress', { type: 'progress', step: s, progress: 5, message: '' });
    }
    stream.emit('progress', { type: 'progress', step: 'error', progress: 0, message: error.error, ...error });
  });
  return screen.getByTestId('upgrade-failure');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('EventSource', FakeEventSource);
  FakeEventSource.last = null;
  mocks.editorFetch.mockImplementation(async () => new Response('{}', { status: 200 }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const copy = enUSEditor.upgradeModal.errors;

describe('failed update window', () => {
  it('says nothing changed, why, and what to do when the card is too full', async () => {
    const raw = 'Low disk space (120MB available, need 400MB). ';
    const box = await failAt('preflight', { error: raw, failure: { code: 'low-space', freeMb: 120, needMb: 400 } });

    expect(screen.getByTestId('upgrade-untouched').textContent).toBe('Nothing changed. Home Screens is still on v1.17.0 and keeps working.');
    expect(box.textContent).toContain("There isn't enough room for the update. It needs 400 MB and there are 120 MB free. Remove some pictures or videos in Settings > Pictures & videos, then try again.");
    // The script's line is still there, folded away under Details.
    const details = box.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe(copy.details);
    expect(details.textContent).toContain(raw.trim());
  });

  it('has a sentence for each reason the hub names', async () => {
    const box = await failAt('download', { error: 'Checksum verification failed for x', failure: { code: 'checksum' } });
    expect(box.textContent).toContain(copy.checksum);
    expect(screen.getByTestId('upgrade-untouched')).toBeTruthy();
  });

  it('names the version that is not there', async () => {
    const box = await failAt('download', { error: 'GitHub does not have it', failure: { code: 'missing' } });
    expect(box.textContent).toContain("The download for v1.18.0 isn't there.");
  });

  it('shows the hub\'s own line as it is when no reason was named', async () => {
    const box = await failAt('backup', { error: 'Backup failed: tar exited 2' });
    expect(screen.getByTestId('upgrade-untouched')).toBeTruthy();
    expect(box.querySelector('details')).toBeNull();
    expect(box.textContent).toContain('Backup failed: tar exited 2');
  });

  it('does not promise that nothing changed once the install has started changing things', async () => {
    const box = await failAt('setup-system', { error: 'setup-system failed: exit code 1' });
    expect(screen.queryByTestId('upgrade-untouched')).toBeNull();
    expect(box.textContent).toContain('setup-system failed: exit code 1');
  });

  it('leaves the version out when it is not known', async () => {
    await failAt('preflight', { error: 'x', failure: { code: 'offline' } }, null);
    expect(screen.getByTestId('upgrade-untouched').textContent).toBe(copy.nothingChangedNoVersion);
  });

  it('says who stopped it when someone pressed Stop', async () => {
    const box = await failAt('download', { error: 'Upgrade cancelled by user', failure: { code: 'cancelled' } });
    expect(box.textContent).toContain(copy.cancelled);
  });
});

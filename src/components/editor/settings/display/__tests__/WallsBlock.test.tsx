// @vitest-environment jsdom

/**
 * "Showing in N places": the rows stay where they are while every wall is
 * heard from, and two browsers of the same kind can be told apart, on the row
 * and in the question before Remove.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { WallsBlock } from '../WallsPanels';
import { I18nProvider } from '@/i18n/provider';
import { useConfirmStore } from '@/stores/confirm-store';
import type { WallApiEntry } from '@/lib/walls-api-types';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

const NOW = Date.now();
const DAY = 86_400_000;
const CHROME_ON_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const PI = 'Mozilla/5.0 (X11; Linux aarch64) Chromium/120';

function wall(id: string, over: Partial<WallApiEntry>): WallApiEntry {
  return {
    id, status: 'in', displayId: null, address: '192.168.1.20', userAgent: CHROME_ON_MAC,
    viewport: { width: 1080, height: 1920 }, lastSeenAt: NOW, createdAt: NOW,
    letInByItself: false, hubScreen: false, comesBack: false, looksFamiliar: false, ...over,
  };
}

const ui = (walls: WallApiEntry[], onRemove = vi.fn().mockResolvedValue(true)) => (
  <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
    <WallsBlock walls={walls} displayId={null} onRemove={onRemove} />
  </I18nProvider>
);

const older = wall('older', { createdAt: NOW - 3 * DAY, lastSeenAt: NOW - 4_000 });
const newer = wall('newer', { createdAt: NOW - DAY, lastSeenAt: NOW - 1_000 });
const pi = wall('pi', { createdAt: NOW - 2 * DAY, userAgent: PI });

const rows = (view: ReturnType<typeof render>) =>
  [...view.container.querySelectorAll('[data-testid^="wall-"]')].map((r) => r.getAttribute('data-testid'));

beforeEach(() => { cleanup(); });

describe('the browsers showing a display', () => {
  it('stay in one order whichever was heard from last', () => {
    const view = render(ui([newer, pi, older]));
    expect(rows(view)).toEqual(['wall-older', 'wall-pi', 'wall-newer']);
    view.rerender(ui([{ ...older, lastSeenAt: NOW + 5_000 }, { ...pi, lastSeenAt: NOW + 9_000 }, newer]));
    expect(rows(view)).toEqual(['wall-older', 'wall-pi', 'wall-newer']);
  });

  it('are numbered and dated when two have the same name, and only then', () => {
    const view = render(ui([newer, pi, older]));
    expect(view.getByTestId('wall-older').textContent).toMatch(/^Chrome on a Mac \(1\).*first opened 3d ago/);
    expect(view.getByTestId('wall-newer').textContent).toMatch(/^Chrome on a Mac \(2\).*first opened 1d ago/);
    expect(view.getByTestId('wall-pi').textContent).toMatch(/^Raspberry Pi1080/);
    expect(view.getByTestId('wall-pi').textContent).not.toContain('first opened');
  });

  it('are named the same way in the question before one is removed', async () => {
    const confirm = vi.spyOn(useConfirmStore.getState(), 'confirm').mockResolvedValue(true);
    const onRemove = vi.fn().mockResolvedValue(true);
    const view = render(ui([newer, pi, older], onRemove));
    fireEvent.click(view.getByTestId('wall-newer').querySelector('button')!);
    await vi.waitFor(() => expect(onRemove).toHaveBeenCalledWith('newer'));
    const asked = confirm.mock.calls[0][0];
    expect(asked.title).toContain('Chrome on a Mac (2)');
    expect(asked.message).toMatch(/^1080×1920, 192\.168\.1\.20, seen .* ago, first opened 1d ago\n\nThis browser stops showing the wall/);
  });
});

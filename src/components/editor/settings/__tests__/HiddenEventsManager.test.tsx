// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import core from '@/translations/en-US/core.json';
import editor from '@/translations/en-US/editor.json';
import { I18nProvider } from '@/i18n/provider';
import type { HiddenEvent } from '@/types/hidden-events';

const editorFetch = vi.fn();
vi.mock('@/lib/editor-fetch', () => ({
  editorFetch: (...args: unknown[]) => editorFetch(...args),
}));

import HiddenEventsManager from '../HiddenEventsManager';

const entry = (over: Partial<HiddenEvent>): HiddenEvent => ({
  id: 'h1', scope: 'event', key: 'k', title: 'Team game', start: '2026-12-20T20:00:00.000Z', allDay: false, lastDay: '2026-12-20',
  sourceId: 'team', sourceName: 'Team schedule', color: '#fb4f14', hiddenAt: '2026-12-19T12:00:00.000Z', ...over,
});
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

async function show() {
  await act(async () => {
    render(<HiddenEventsManager />, {
      wrapper: ({ children }: { children: ReactNode }) => <I18nProvider locale="en-US" blob={{ core, editor }}>{children}</I18nProvider>,
    });
  });
}

beforeEach(() => editorFetch.mockReset());
afterEach(cleanup);

describe('HiddenEventsManager', () => {
  it('says so when nothing is hidden', async () => {
    editorFetch.mockResolvedValue(answer(200, { hidden: [] }));
    await show();
    expect(screen.getByTestId('hidden-events-manager').textContent).toBe('Nothing is hidden.');
  });

  it('lists every-time hides first, names a hidden day, and shows one again at the press', async () => {
    editorFetch.mockImplementation(async (_url: string, init?: { method?: string }) => (
      init?.method === 'DELETE'
        ? answer(200, { ok: true })
        : answer(200, { hidden: [entry({}), entry({ id: 'h2', scope: 'series', key: 'team:calls', title: 'Coaches call' })] })
    ));
    await show();
    const rows = screen.getAllByTestId('hidden-event-row');
    expect(rows[0].textContent).toContain('Coaches call');
    expect(rows[0].textContent).toContain('Every time');
    expect(rows[1].textContent).toContain('Sunday, December 20');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show Coaches call again' })); });
    expect(editorFetch).toHaveBeenLastCalledWith('/api/calendar/hidden/h2', { method: 'DELETE' });
    expect(screen.getAllByTestId('hidden-event-row')).toHaveLength(1);
  });

  it('keeps the row and says it failed when the hub turns it down', async () => {
    editorFetch.mockImplementation(async (_url: string, init?: { method?: string }) => (
      init?.method === 'DELETE' ? answer(500, null) : answer(200, { hidden: [entry({})] })
    ));
    await show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show Team game again' })); });
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Try again.');
    expect(screen.getAllByTestId('hidden-event-row')).toHaveLength(1);
  });
});

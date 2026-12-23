// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { I18nProvider } from '@/i18n';
import enUSCore from '@/translations/en-US/core.json';
import enUSEditor from '@/translations/en-US/editor.json';

const mocks = vi.hoisted(() => ({ editorFetch: vi.fn(), saveAskFirst: vi.fn() }));
vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch, isSessionExpired: () => false }));
vi.mock('@/lib/reward-client', () => ({ saveAskFirst: mocks.saveAskFirst, answerRewardRequest: vi.fn() }));

import RewardAskSection from '../RewardAskSection';

const answer = (askFirst: boolean) => ({ ok: true, status: 200, json: async () => ({ rewards: [], balances: {}, redemptions: [], askFirst }) });
const open = () => render(<I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}><RewardAskSection /></I18nProvider>);
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('"Ask a grown-up first" on the Family page', () => {
  it('says it could not be read, not that a save failed, until a read works', async () => {
    mocks.editorFetch.mockRejectedValueOnce(new Error('restarting')).mockResolvedValue(answer(false));
    const { getByRole, queryByRole } = open();
    await later(0);
    expect(getByRole('alert').textContent).toBe(enUSCore.errors.fetchFailed);
    await later(15_000);
    expect(queryByRole('alert')).toBeNull();
    expect(getByRole('switch').getAttribute('aria-checked')).toBe('false');
  });

  it('keeps a switch that was saved while the list was on its way', async () => {
    mocks.editorFetch.mockResolvedValueOnce(answer(false));
    const { getByRole } = open();
    await later(0);
    let arrive = (_: unknown) => {};
    mocks.editorFetch.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; })).mockResolvedValue(answer(true));
    await later(15_000);
    mocks.saveAskFirst.mockResolvedValue(true);
    fireEvent.click(getByRole('switch'));
    await later(0);
    expect(getByRole('switch').getAttribute('aria-checked')).toBe('true');
    arrive(answer(false));
    await later(0);
    expect(getByRole('switch').getAttribute('aria-checked')).toBe('true');
  });

  it('says so when the switch was not saved', async () => {
    mocks.editorFetch.mockResolvedValue(answer(false));
    mocks.saveAskFirst.mockRejectedValue(new Error('no'));
    const { getByRole } = open();
    await later(0);
    fireEvent.click(getByRole('switch'));
    await later(0);
    expect(getByRole('alert').textContent).toBe(enUSCore.refusals.saveFailed);
  });
});

// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ displayFetch: vi.fn() }));

vi.mock('@/lib/display-fetch', () => ({
  displayFetch: (...args: unknown[]) => mocks.displayFetch(...args),
}));

import DisplayNotFound from '../DisplayNotFound';
import { I18nProvider } from '@/i18n/provider';
import enUSCore from '@/translations/en-US/core.json';

const COMMANDS = '/api/display/commands?display=porch';
const CHECK = '/api/displays?id=porch';
const asked = (url: string) => mocks.displayFetch.mock.calls.filter(([u]) => u === url).length;

function show() {
  return render(
    <I18nProvider locale="en-US" blob={{ core: enUSCore }}>
      <DisplayNotFound displayId="porch" />
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.displayFetch.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a wall waiting to be added', () => {
  // With the hub away every ask lives its full fifteen seconds. Ticks that
  // started more on top held eight open at once, over the browser's six, and
  // the check that would notice the adoption waited behind them.
  it('does not start a heartbeat or a check while the last one is still open', async () => {
    const open: Array<(reason: unknown) => void> = [];
    mocks.displayFetch.mockImplementation(() => new Promise((_resolve, reject) => { open.push(reject); }));
    show();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
    expect(asked(COMMANDS)).toBe(1);
    expect(asked(CHECK)).toBe(1);

    // Their deadlines pass: the next ticks ask again.
    await act(async () => {
      open.splice(0).forEach((fail) => fail(new Error('timed out')));
      await vi.advanceTimersByTimeAsync(0);
    });
    open.splice(0).forEach((fail) => fail(new Error('timed out')));
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(asked(COMMANDS)).toBe(2);
    expect(asked(CHECK)).toBe(2);
  });

  it('keeps its pace while the hub answers', async () => {
    mocks.displayFetch.mockImplementation(async () => ({ ok: true, json: async () => ({ adopted: false, displays: [] }) }));
    show();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    // Once at the start, then every 3 s and every 5 s.
    expect(asked(COMMANDS)).toBe(6);
    expect(asked(CHECK)).toBe(4);
  });
});

// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import enUSModules from '@/translations/en-US/modules.json';
import enUSCore from '@/translations/en-US/core.json';
import { DEFAULT_MODULE_STYLE, type ChoreCompletion, type ChoreDefinition, type FullscreenChoreChartConfig } from '@/types/config';
import type { FamilyMember } from '@/types/family';

/**
 * The wall reads the chore list once a minute, so it can hold a value a
 * grown-up has just changed. What a finished chore paid is the hub's to say.
 */

let answer: (body: Record<string, unknown>) => void = () => {};
vi.mock('@/lib/display-fetch', () => ({
  displayFetch: vi.fn(() => new Promise<Response>((resolve) => {
    answer = (body) => resolve({ ok: true, json: async () => body } as unknown as Response);
  })),
}));

const stamp = '2026-01-01T00:00:00.000Z';
const theo: FamilyMember = { id: 'theo', name: 'Theo', emoji: '', color: '#8b5cf6', createdAt: stamp, updatedAt: stamp };
const familyResult = { members: [theo], groups: [], loading: false, loaded: true, error: null };
vi.mock('@/hooks/useFamilyData', () => ({ useFamilyData: () => familyResult }));

const DAY = '2026-09-19';
const chore = (id: string, name: string, points: number): ChoreDefinition => ({
  id, name, emoji: '', points, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['theo'], rotation: 'fixed',
});
const choreDataResult = [{ chores: [chore('car', 'Wash the car', 10), chore('table', 'Set the table', 2)] }, null] as const;
const rewardsResult = [{ balances: {}, rewards: [], redemptions: [] }, null] as const;
const carDone: ChoreCompletion = { choreId: 'car', memberId: 'theo', date: DAY, paid: 3 };
const completionsResult = [{ completions: [carDone], today: DAY }, null] as const;
vi.mock('@/hooks/useFetchData', () => ({
  useFetchData: (url: string) => {
    if (url.includes('/api/chores/data')) return choreDataResult;
    if (url.includes('/api/rewards')) return rewardsResult;
    return completionsResult;
  },
}));

const { default: FullscreenChoreChartModule } = await import('../FullscreenChoreChartModule');

const open = async (over: Partial<FullscreenChoreChartConfig> = {}) => {
  const config = {
    view: 'chores', showRewardsButton: false, weekStartDay: 'monday', weekProgress: 'chips', celebration: 'simple',
    layout: 'by-time', showPoints: true, showStreaks: false, showTimeOfDay: true,
    allowDisplayComplete: true, density: 'cozy', typographySize: 'medium', ...over,
  } as FullscreenChoreChartConfig;
  render(
    <I18nProvider locale="en-US" blob={{ modules: enUSModules, core: enUSCore }}>
      <FullscreenChoreChartModule config={config} style={DEFAULT_MODULE_STYLE} />
    </I18nProvider>,
  );
  await act(async () => {});
};
const row = (name: string) => screen.getAllByTestId('fcc-row').find((r) => r.textContent!.includes(name))!.textContent;

// Each test is a first finish.
vi.mock('@/lib/celebrated-today', () => ({ wasCelebratedToday: () => false, rememberCelebrated: () => {} }));

afterEach(cleanup);

describe.each(['by-time', 'by-person'] as const)('a finished chore on the %s wall', (layout) => {
  it('says what it paid, not what it is worth since', async () => {
    await open({ layout } as Partial<FullscreenChoreChartConfig>);
    expect(row('Wash the car')).toContain('3 tickets');
    expect(row('Set the table')).toContain('2 tickets');
  });
});

describe('the party after a value changed', () => {
  it('opens on the tap and takes the hub\'s number in the same card', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Complete Set the table for Theo' }));
    await act(async () => {});
    const card = screen.getByTestId('fcc-day-complete');
    expect(card.textContent).toContain('5 tickets today');

    await act(async () => { answer({ completions: [carDone, { ...carDone, choreId: 'table', paid: 7 }], changed: true }); });
    // The very same element: a new one would play its entrance again.
    expect(screen.getByTestId('fcc-day-complete')).toBe(card);
    expect(card.textContent).toContain('10 tickets today');
    expect(row('Set the table')).toContain('7 tickets');
  });

  it('does not count down when someone un-ticks a chore while it is open', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Complete Set the table for Theo' }));
    await act(async () => { answer({ completions: [{ ...carDone, choreId: 'table', paid: 7 }], changed: true }); });
    expect(screen.getByTestId('fcc-day-complete').textContent).toContain('5 tickets today');
  });
});

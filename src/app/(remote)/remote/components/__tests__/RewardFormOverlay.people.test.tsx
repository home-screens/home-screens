// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FamilyMember } from '@/types/family';

vi.mock('@/i18n', () => ({
  useTranslate: () => (key: string) => key,
  useFormattingLocale: () => 'en-US',
  formatList: (items: string[]) => items.join(', '),
}));
vi.mock('@/hooks/useCustomIcons', () => ({ useCustomIcons: () => ({ icons: [], byId: new Map(), loaded: true }) }));

const { default: RewardFormOverlay } = await import('../RewardFormOverlay');

afterEach(cleanup);

const stamp = '2026-01-01T00:00:00.000Z';
const members: FamilyMember[] = [
  { id: 'dana', name: 'Dana', emoji: '', color: '#22c55e', createdAt: stamp, updatedAt: stamp },
  { id: 'jo', name: 'Grandma Jo', emoji: '', color: '#8b5cf6', createdAt: stamp, updatedAt: stamp },
];

describe('who a reward is for', () => {
  it('draws Everyone and each person as a 44 px person chip that says whether it is picked', () => {
    render(<RewardFormOverlay reward={null} members={members} onSave={() => {}} onBack={() => {}} />);
    const group = screen.getByRole('group', { name: 'rewardForm.availableToLabel' });
    const chips = Array.from(group.querySelectorAll('button'));
    expect(chips.map((c) => c.querySelector(':scope > span:not([aria-hidden])')?.textContent)).toEqual(['rewardForm.everyone', 'Dana', 'Grandma Jo']);
    for (const chip of chips) expect(parseFloat(chip.style.height)).toBeGreaterThanOrEqual(44);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);

    fireEvent.click(chips[1]);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    fireEvent.click(chips[0]);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  });
});

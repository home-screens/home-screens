// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import { LOCALES } from '@/i18n/manifest';
import { loadDict } from '@/i18n/__tests__/helpers/dict';
import { ChoresManageContext } from '../../phone-family-place';
import { MealRatingBoard } from '../MealRatingSheet';

vi.mock('@/components/meals/meal-votes', () => ({
  useMealVoting: () => ({ roster: 'ready', members: [], memberId: null }),
  useDinnerRatingNote: () => null,
  FamilyMealSummary: () => null,
}));

afterEach(() => cleanup());

function words(locale: string, canManage: boolean): string {
  const blob = { core: loadDict(locale, 'core')!, remote: loadDict(locale, 'remote')! } as never;
  const { container } = render(
    <I18nProvider locale={locale} blob={blob}>
      <ChoresManageContext.Provider value={canManage}><MealRatingBoard meals={[]} /></ChoresManageContext.Provider>
    </I18nProvider>,
  );
  return container.textContent!;
}

describe('rating on the phone with nobody added yet', () => {
  it('names the page on the phone where people are added: Chores, or Settings while Chores has no Manage page', () => {
    expect(words('en-US', true)).toBe('Add family members in Chores > Manage > Family to start rating.');
    cleanup();
    expect(words('en-US', false)).toBe('Add family members in Settings > Family to start rating.');
  });

  it.each(Object.keys(LOCALES))('%s: uses the words on the tabs', (locale) => {
    const remote = loadDict(locale, 'remote') as unknown as {
      tabs: { chores: string }; choresTab: { subNav: { manage: string } }; choresManage: { tabs: { members: string } };
    };
    expect(words(locale, true)).toContain(`${remote.tabs.chores} > ${remote.choresTab.subNav.manage} > ${remote.choresManage.tabs.members}`);
  });
});

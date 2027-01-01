import { describe, expect, it } from 'vitest';
import { BAR_TABS, MORE_TABS, opensOnTomorrow, tabForAddress } from '../remote-tabs';

describe('the remote tabs', () => {
  it('keeps five on the phone bar, so with More there are six', () => {
    expect(BAR_TABS.map((tab) => tab.id)).toEqual(['today', 'control', 'calendar', 'chores', 'lists']);
    expect(MORE_TABS.map((tab) => tab.id)).toEqual(['meals', 'notes', 'timers', 'photos']);
  });

  it('opens on Today, on the tab an address names, and on Control when coming back to Settings', () => {
    expect(tabForAddress({})).toBe('today');
    expect(tabForAddress({ tab: 'lists' })).toBe('lists');
    expect(tabForAddress({ tab: 'nowhere' })).toBe('today');
    expect(tabForAddress({ tab: ['lists', 'meals'] })).toBe('today');
    expect(tabForAddress({ settings: '1' })).toBe('control');
    expect(tabForAddress({ tab: 'lists', settings: '1' })).toBe('control');
  });

  it('opens Today on Tomorrow for the tab an evening summary names', () => {
    expect(tabForAddress({ tab: 'tomorrow' })).toBe('today');
    expect(opensOnTomorrow({ tab: 'tomorrow' })).toBe(true);
    expect(opensOnTomorrow({ tab: 'today' })).toBe(false);
    expect(opensOnTomorrow({})).toBe(false);
  });
});

describe('tabs a hub does not have', () => {
  it('drops a family tab only when every module behind it is off', async () => {
    const { tabOffered } = await import('../remote-tabs');
    const office = { modules: { mode: 'except' as const, names: ['chore-chart', 'fullscreen-chore-chart', 'meal-planner'] } };
    expect(tabOffered(office, 'chores')).toBe(false);
    expect(tabOffered(office, 'meals')).toBe(true);
    expect(tabOffered(office, 'today')).toBe(true);
    expect(tabOffered(office, 'calendar')).toBe(true);
    expect(tabOffered(null, 'chores')).toBe(true);
  });
});

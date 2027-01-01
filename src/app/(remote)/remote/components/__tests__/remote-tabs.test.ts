import { describe, expect, it } from 'vitest';
import { BAR_TABS, MORE_TABS, tabForAddress } from '../remote-tabs';

describe('the remote tabs', () => {
  it('keeps four on the phone bar, so with More there are five', () => {
    expect(BAR_TABS.map((tab) => tab.id)).toEqual(['today', 'calendar', 'chores', 'lists']);
    expect(MORE_TABS.map((tab) => tab.id)).toEqual(['meals', 'notes', 'timers', 'photos', 'control']);
  });

  it('opens on Today, on the tab an address names, and on Control when coming back to Settings', () => {
    expect(tabForAddress({})).toBe('today');
    expect(tabForAddress({ tab: 'lists' })).toBe('lists');
    expect(tabForAddress({ tab: 'nowhere' })).toBe('today');
    expect(tabForAddress({ tab: ['lists', 'meals'] })).toBe('today');
    expect(tabForAddress({ settings: '1' })).toBe('control');
    expect(tabForAddress({ tab: 'lists', settings: '1' })).toBe('control');
  });
});

import { describe, expect, it } from 'vitest';
import { pickStandingsGroups, toggleStandingsGroup } from '../standings-groups';

const groups = [{ name: 'AFC East' }, { name: 'AFC North' }, { name: 'NFC North' }];
const names = groups.map((g) => g.name);

describe('pickStandingsGroups', () => {
  it('shows every group when nothing is picked', () => {
    expect(pickStandingsGroups(groups, undefined)).toEqual(groups);
    expect(pickStandingsGroups(groups, [])).toEqual(groups);
  });

  it('shows only the picked groups, in the order the league sends them', () => {
    expect(pickStandingsGroups(groups, ['NFC North', 'AFC East'])).toEqual([
      { name: 'AFC East' },
      { name: 'NFC North' },
    ]);
  });

  it('matches a name whatever its capitals or spaces', () => {
    expect(pickStandingsGroups(groups, [' nfc north '])).toEqual([{ name: 'NFC North' }]);
  });

  it('shows every group when none of the picked names exist any more', () => {
    expect(pickStandingsGroups(groups, ['Pacific'])).toEqual(groups);
  });

  it('ignores a picked name that is gone while another still matches', () => {
    expect(pickStandingsGroups(groups, ['Pacific', 'AFC North'])).toEqual([{ name: 'AFC North' }]);
  });
});

describe('toggleStandingsGroup', () => {
  it('adds a group that was not picked', () => {
    expect(toggleStandingsGroup(undefined, 'NFC North', names)).toEqual(['NFC North']);
  });

  it('keeps the league order however the groups were ticked', () => {
    expect(toggleStandingsGroup(['NFC North'], 'AFC East', names)).toEqual(['AFC East', 'NFC North']);
  });

  it('removes a group that was picked, down to none', () => {
    expect(toggleStandingsGroup(['NFC North'], 'NFC North', names)).toEqual([]);
  });

  it('drops a saved name the league no longer sends', () => {
    expect(toggleStandingsGroup(['Pacific', 'AFC East'], 'AFC North', names)).toEqual(['AFC East', 'AFC North']);
  });
});

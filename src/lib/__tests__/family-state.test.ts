import { describe, expect, it } from 'vitest';
import { FAMILY_STATE_KEY_LIST, deriveFamilyState, familyProvidedStateKeys } from '../family-state';

// Spelled out: these are what a household types into a Text card or a condition.
const K = {
  birthdayToday: 'family.birthday_today',
  birthdayNames: 'family.birthday_names',
  birthdayAge: 'family.birthday_age',
  nextBirthdayName: 'family.next_birthday_name',
  nextBirthdayInDays: 'family.next_birthday_in_days',
} as const;

const opts = { timezone: 'America/Chicago', locale: 'en-US' };
const mia = { name: 'Mia', birthday: { month: 6, day: 10, year: 2017 } };
const leo = { name: 'Leo', birthday: { month: 6, day: 10 } };
const dad = { name: 'Dad', birthday: { month: 1, day: 2, year: 1985 } };
const sam = { name: 'Sam' };

describe('deriveFamilyState', () => {
  it('says whose birthday it is and the age they turn', () => {
    expect(deriveFamilyState([mia, dad, sam], new Date('2026-06-10T15:00:00Z'), opts)).toEqual({
      [K.birthdayToday]: true, [K.birthdayNames]: 'Mia', [K.birthdayAge]: 9, [K.nextBirthdayName]: 'Mia', [K.nextBirthdayInDays]: 0,
    });
  });
  it('names everybody on a shared day, and gives no one age for two people', () => {
    const state = deriveFamilyState([mia, leo], new Date('2026-06-10T15:00:00Z'), opts);
    expect(state[K.birthdayNames]).toBe('Mia and Leo');
    expect(state[K.birthdayAge]).toBe('');
  });
  it('counts down to the next one on any other day', () => {
    expect(deriveFamilyState([mia, dad], new Date('2026-12-25T15:00:00Z'), opts)).toEqual({
      [K.birthdayToday]: false, [K.birthdayNames]: '', [K.birthdayAge]: '', [K.nextBirthdayName]: 'Dad', [K.nextBirthdayInDays]: 8,
    });
  });
  it('goes by the household\'s day, not the hub\'s', () => {
    // 11 pm on June 9 in Chicago, already June 10 in UTC.
    expect(deriveFamilyState([mia], new Date('2026-06-10T04:00:00Z'), opts)[K.birthdayToday]).toBe(false);
    expect(deriveFamilyState([mia], new Date('2026-06-10T05:00:00Z'), opts)[K.birthdayToday]).toBe(true);
  });
  it('publishes every key, blank, for a family with no birthdays', () => {
    expect(deriveFamilyState([sam], new Date('2026-06-10T15:00:00Z'), opts)).toEqual({
      [K.birthdayToday]: false, [K.birthdayNames]: '', [K.birthdayAge]: '', [K.nextBirthdayName]: '', [K.nextBirthdayInDays]: '',
    });
  });
});

describe('familyProvidedStateKeys', () => {
  it('offers every key the producer publishes, labelled', () => {
    const keys = familyProvidedStateKeys((key) => `t:${key}`);
    expect(keys.map((entry) => entry.key)).toEqual(Object.values(K));
    expect(FAMILY_STATE_KEY_LIST).toEqual(Object.values(K));
    expect(keys.every((entry) => entry.label.startsWith('t:stateKeys.family.'))).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { LOCALES } from '../manifest';
import { flatten, loadDict } from './helpers/dict';

/** The word each language has for a computer, however it is inflected. */
const COMPUTER = /comput|ordenador|ordinateur|dator|datamaskin|komputer/i;

const CODES = Object.keys(LOCALES);

describe('phone wording in every language', () => {
  // The Settings these point at are the editor's; the phone has none of its own.
  it.each(CODES)('%s: the Calendar tab says its settings are on a computer', (code) => {
    const dict = flatten(loadDict(code, 'remote')!);
    for (const key of ['offBody', 'signInBody', 'pickBody', 'troubleSignInBody', 'form.noCalendars']) {
      expect(dict[`calendarTab.${key}`], key).toMatch(COMPUTER);
    }
  });

  it.each(CODES)('%s: rating with nobody added yet says so too, where the page to add them is not at hand', (code) => {
    const dict = flatten(loadDict(code, 'core')!);
    expect(dict['mealRatings.noMembersOnComputer']).toMatch(COMPUTER);
    expect(dict['mealRatings.noMembers']).not.toMatch(COMPUTER);
  });

  it.each(CODES)('%s: a balance of one is not worded as several', (code) => {
    const words = (loadDict(code, 'remote') as unknown as { rewardsView: { redeem: { balanceLabel: Record<string, string> } } }).rewardsView.redeem.balanceLabel;
    expect(words.one).toBeTruthy();
    expect(words.one).not.toBe(words.other);
  });
});

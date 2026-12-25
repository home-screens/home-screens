import type { ProvidedStateKey } from './shared-state-types';
import type { TranslateFn } from '@/i18n';
import type { FamilyMember } from '@/types/family';
import { formatList } from '@/i18n/formatters';
import { isoDateInTZ } from './timezone';
import { ageOn, isBirthdayOn, nextBirthday } from './family-birthdays';

/**
 * The family's birthdays on the shared state bus, published by the display
 * shell from the family list every wall already reads. A screen can show only
 * on somebody's birthday, a rule can jump to it, and a Text module can say
 * "Happy birthday {family.birthday_names}!" or "{family.next_birthday_in_days}
 * days to go".
 *
 * Every key is published whenever the family is known, empty when there is
 * nothing to say (nobody has a birthday, or no year was given), so a rule
 * sees the day arrive as a change and not as a key turning up.
 */
const FAMILY_STATE_KEYS = {
  birthdayToday: 'family.birthday_today',
  /** Whose birthday it is today: "Mia", or "Mia and Leo" in the household's language. */
  birthdayNames: 'family.birthday_names',
  /** The age reached today, when it is one person's birthday and their year is known. */
  birthdayAge: 'family.birthday_age',
  nextBirthdayName: 'family.next_birthday_name',
  /** Whole days until the next birthday; 0 on the day. */
  nextBirthdayInDays: 'family.next_birthday_in_days',
} as const;

export const FAMILY_STATE_KEY_LIST: readonly string[] = Object.values(FAMILY_STATE_KEYS);

/** The values on the household's day that `now` falls in. */
export function deriveFamilyState(
  members: readonly Pick<FamilyMember, 'name' | 'birthday'>[],
  now: Date,
  { timezone, locale }: { timezone: string | undefined; locale: string },
): Record<string, string | number | boolean> {
  const today = isoDateInTZ(now, timezone);
  const withBirthday = members.filter((member) => member.birthday);
  const celebrating = withBirthday.filter((member) => isBirthdayOn(member.birthday!, today));
  const age = celebrating.length === 1 ? ageOn(celebrating[0].birthday!, today) : null;
  // The soonest day, and everybody who shares it; the family's own order breaks no tie.
  const upcoming = withBirthday.map((member) => ({ name: member.name, next: nextBirthday(member.birthday!, today) }));
  const soonest = upcoming.length > 0 ? Math.min(...upcoming.map((entry) => entry.next.inDays)) : null;
  return {
    [FAMILY_STATE_KEYS.birthdayToday]: celebrating.length > 0,
    [FAMILY_STATE_KEYS.birthdayNames]: formatList(celebrating.map((member) => member.name), locale),
    // No age to say on the day somebody is born.
    [FAMILY_STATE_KEYS.birthdayAge]: age ? age : '',
    [FAMILY_STATE_KEYS.nextBirthdayName]: soonest === null ? '' : formatList(upcoming.filter((entry) => entry.next.inDays === soonest).map((entry) => entry.name), locale),
    [FAMILY_STATE_KEYS.nextBirthdayInDays]: soonest === null ? '' : soonest,
  };
}

/** What the editor's condition picker offers. No precondition: a family with no birthdays publishes "false" and blanks. */
export function familyProvidedStateKeys(t: TranslateFn): ProvidedStateKey[] {
  return [
    { key: FAMILY_STATE_KEYS.birthdayToday, label: t('stateKeys.family.birthdayToday'), sampleValues: ['true', 'false'] },
    { key: FAMILY_STATE_KEYS.birthdayNames, label: t('stateKeys.family.birthdayNames') },
    { key: FAMILY_STATE_KEYS.birthdayAge, label: t('stateKeys.family.birthdayAge'), sampleValues: ['8'] },
    { key: FAMILY_STATE_KEYS.nextBirthdayName, label: t('stateKeys.family.nextBirthdayName') },
    { key: FAMILY_STATE_KEYS.nextBirthdayInDays, label: t('stateKeys.family.nextBirthdayInDays'), sampleValues: ['0', '12'] },
  ];
}

import { isAllDayEvent } from './calendar-utils';
import { FAMILY_BIRTHDAYS_SOURCE_ID } from './family-birthdays';

/**
 * A family that gives somebody a birthday in Home Screens very often has it
 * in a calendar already: their contacts' birthdays from Google or iCloud, or
 * a yearly "Mia's birthday" somebody typed in long ago. One of the two is
 * enough, and the family's own copy is the one kept: it is in the person's
 * colour and knows the age.
 */

type DayEvent = { start: string; title: string; allDay?: boolean; kind?: string; sourceId?: string };

/**
 * "Birthday" in every language Home Screens ships, and the short forms people
 * type, with accents taken out. A plain all-day event has to say one of them
 * to count as a copy, so "Mia's party" or "Mia home" on the day stays.
 */
const BIRTHDAY_WORDS = new Set([
  'birthday', 'bday', 'fodselsdag', 'geburtstag', 'cumpleanos', 'cumple', 'anniversaire', 'anniv',
  'compleanno', 'bursdag', 'verjaardag', 'urodziny', 'aniversario', 'fodelsedag',
]);

/** A title as loose words: case, accents and punctuation taken out. The Nordic "ø" is a letter of its own, not an accent, so it is named. */
function words(text: string): string[] {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Whether a title names the person: each word of their name is there, as it is or with an "s" ("Mias Geburtstag"). */
function namesPerson(title: readonly string[], name: readonly string[]): boolean {
  return name.length > 0 && name.every((part) => title.includes(part) || title.includes(`${part}s`));
}

/**
 * Drops another calendar's all-day copy of a family birthday: an event on the
 * same day whose title names the person and which is either marked as a
 * birthday by its calendar or says "birthday" itself. Nothing else goes, and
 * with no family birthdays the list comes back as it was.
 */
export function dropDuplicateBirthdays<T extends DayEvent>(events: readonly T[]): T[] {
  const byDay = new Map<string, string[][]>();
  for (const ev of events) {
    if (ev.sourceId !== FAMILY_BIRTHDAYS_SOURCE_ID) continue;
    const day = ev.start.slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), words(ev.title)]);
  }
  if (byDay.size === 0) return events.slice();
  return events.filter((ev) => {
    if (ev.sourceId === FAMILY_BIRTHDAYS_SOURCE_ID || !isAllDayEvent(ev)) return true;
    const names = byDay.get(ev.start.slice(0, 10));
    if (!names) return true;
    const title = words(ev.title);
    if (ev.kind !== 'birthday' && !title.some((word) => BIRTHDAY_WORDS.has(word))) return true;
    return !names.some((name) => namesPerson(title, name));
  });
}

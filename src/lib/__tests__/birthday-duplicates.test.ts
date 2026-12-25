import { describe, expect, it } from 'vitest';
import { dropDuplicateBirthdays } from '../birthday-duplicates';
import { FAMILY_BIRTHDAYS_SOURCE_ID } from '../family-birthdays';

const family = (title: string, start = '2026-06-10') => ({ id: `f-${title}`, title, start, allDay: true, kind: 'birthday', sourceId: FAMILY_BIRTHDAYS_SOURCE_ID });
const other = (title: string, extra: Record<string, unknown> = {}) => ({ id: title, title, start: '2026-06-10', allDay: true, sourceId: 'google', ...extra });
const titles = (events: { title: string; sourceId?: string }[]) => events.filter((event) => event.sourceId !== FAMILY_BIRTHDAYS_SOURCE_ID).map((event) => event.title);

describe('dropDuplicateBirthdays', () => {
  it('drops a contacts birthday for the same person on the same day', () => {
    expect(titles(dropDuplicateBirthdays([family('Mia'), other('Mia Rivera', { kind: 'birthday' })]))).toEqual([]);
  });
  it('drops a typed-in all-day event that says birthday, in any shipped language', () => {
    const typed = ["Mia's birthday", 'Mias Geburtstag', 'Cumpleaños de Mia', 'Anniversaire Mia', 'Mia fødselsdag', 'MIA BDAY'];
    expect(titles(dropDuplicateBirthdays([family('Mia'), ...typed.map((title) => other(title))]))).toEqual([]);
  });
  it('keeps what only happens to be on the day', () => {
    const kept = [other("Mia's party"), other('Mia home'), other("Leo's birthday"), other('Birthday shopping'), other('Leo Rivera', { kind: 'birthday' })];
    expect(titles(dropDuplicateBirthdays([family('Mia'), ...kept]))).toEqual(kept.map((event) => event.title));
  });
  it('keeps a timed event, and the same title on another day', () => {
    const timed = other("Mia's birthday", { start: '2026-06-10T15:00:00Z', allDay: false });
    const later = other("Mia's birthday", { start: '2026-06-11' });
    expect(titles(dropDuplicateBirthdays([family('Mia'), timed, later]))).toEqual(["Mia's birthday", "Mia's birthday"]);
  });
  it('needs every word of a longer name', () => {
    expect(titles(dropDuplicateBirthdays([family('Mary Ann'), other("Mary's birthday"), other('Mary Ann birthday')]))).toEqual(["Mary's birthday"]);
  });
  it('keeps the family rows, twins included, and leaves a list with none alone', () => {
    expect(dropDuplicateBirthdays([family('Mia'), family('Leo'), other('Leo birthday')]).map((event) => event.title)).toEqual(['Mia', 'Leo']);
    const plain = [other("Mia's birthday")];
    expect(dropDuplicateBirthdays(plain)).toEqual(plain);
  });
});

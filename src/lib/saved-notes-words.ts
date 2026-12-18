import { localDateFromIso } from './iso-date';
import type { FamilyMember } from '@/types/family';
import type { SavedNote } from '@/types/saved-notes';

/** `2026-12` as "December 2026" in the formatting language. */
export function monthLabel(month: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(localDateFromIso(`${month}-15`));
  } catch {
    return month;
  }
}

/** Who a saved note is from: today's name while the person is in the family, the name it was saved with after. */
export function savedAuthor(note: Pick<SavedNote, 'authorId' | 'authorName'>, members: ReadonlyMap<string, FamilyMember>, someone: string): { name: string; member?: FamilyMember } {
  const member = note.authorId ? members.get(note.authorId) : undefined;
  return { name: member?.name ?? note.authorName ?? someone, member };
}

/** Ink for the words on a typed note's paper, whatever the page around it. */
export const NOTE_PAPER_INK = '#1a1a1a';

/**
 * The paper a typed note is shown on in Saved: the writer's colour washed
 * toward white, or the Sticky view's yellow for a note from nobody in
 * particular. One rule for the phone and the editor.
 */
export function notePaperColor(member: Pick<FamilyMember, 'color'> | undefined): string {
  return `color-mix(in srgb, ${member?.color ?? '#fef08a'} 55%, #fff)`;
}

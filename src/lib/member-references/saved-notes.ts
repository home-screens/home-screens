import { FamilyError } from '@/lib/family-errors';
import { isRecord, rows, type Doc, type MemberReferenceDomain, type RestorePlan } from './contract';

/**
 * Saved notes: a saved note may carry `authorId`, and beside it
 * `authorName`, the person's name when it was saved. Removal takes the id
 * off and leaves the name, so a child's drawings do not turn into "Someone"
 * years later; no other store keeps a name after its person is gone, and
 * here that is the point of a keepsake. Restore never refuses over a missing
 * person: it takes the id off the same way, because a keepsake must not
 * block a restore.
 */
function withoutAuthors(doc: Doc, gone: (id: string) => boolean, problem: () => Error): Doc {
  if (!Array.isArray(doc.notes)) throw problem();
  let changed = false;
  const notes = doc.notes.map((note: unknown) => {
    if (!isRecord(note) || typeof note.authorId !== 'string' || !gone(note.authorId)) return note;
    changed = true;
    const { authorId: _author, ...rest } = note;
    return rest;
  });
  return changed ? { ...doc, notes } : doc;
}

export const savedNotesReferences: MemberReferenceDomain = {
  path: 'data/saved-notes/index.json',
  unreadable: 'refuse',
  removeMembers(doc, removed) {
    return withoutAuthors(doc, (id) => removed.has(id), () => new FamilyError('family.dataInvalid', 'The saved notes are invalid.', { status: 409 }));
  },
  planRestore(doc, members): RestorePlan {
    rows(doc.notes, 'Saved notes');
    const next = withoutAuthors(doc, (id) => !members.has(id), () => new Error('Saved notes must be an array of records.'));
    return { ...(next !== doc ? { doc: next } : {}), missing: [], evidence: {} };
  },
};

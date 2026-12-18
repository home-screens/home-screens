import { RefusalError, type RefusalParams } from './refusal';

/**
 * Why a change to Saved was turned down. Each one has a sentence in the
 * `core` dictionary under `refusals.savedNotes`, shown on the phone and in
 * the editor.
 */
export type SavedNotesRefusalCode =
  | 'savedNotes.full'
  | 'savedNotes.notFound'
  | 'savedNotes.badRequest';

/**
 * Thrown by the pure Saved actions (`saved-notes-actions.ts`); the route
 * wrapper answers with its code. In its own file so the actions stay free of
 * the store's file system imports and the phone can run the same rules.
 */
export class SavedNotesError extends RefusalError {
  constructor(status: number, code: SavedNotesRefusalCode, message: string, params?: RefusalParams) {
    super(status, code, message, params ? { params } : {});
    this.name = 'SavedNotesError';
  }
}

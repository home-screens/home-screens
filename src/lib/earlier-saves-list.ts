/**
 * The parts of earlier saves that touch no file, so the editor's page can
 * share them with the hub's store (`earlier-saves.ts`): what a save is, how
 * its name is written and read, and which ones go when the list is full.
 */

/** How many are kept; the oldest goes when a new one arrives. */
export const EARLIER_SAVES_KEPT = 20;

export interface EarlierSave {
  /** The file's name without `.json`; the only thing a route accepts back. */
  id: string;
  /** When the config in it was last saved (ISO). */
  at: string;
  screens: number;
  modules: number;
}

const ID_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-s(\d{1,5})-m(\d{1,6})$/;

/** `20261212T221200123Z-s3-m21`: sorts by time as text. */
export function earlierSaveId(at: Date, counts: { screens: number; modules: number }): string {
  const stamp = at.toISOString().replace(/[-:.]/g, '');
  return `${stamp}-s${counts.screens}-m${counts.modules}`;
}

/** What an id says, or null for anything that is not one (a route's only check on a name). */
export function parseEarlierSaveId(id: string): EarlierSave | null {
  const m = ID_RE.exec(id);
  if (!m) return null;
  const at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`);
  if (isNaN(at.getTime())) return null;
  return { id, at: at.toISOString(), screens: Number(m[8]), modules: Number(m[9]) };
}

/** Which of these ids to delete so only the newest `keep` stay. */
export function earlierSavesToDrop(ids: readonly string[], keep = EARLIER_SAVES_KEPT): string[] {
  return [...ids].sort().reverse().slice(keep);
}

/** Whole days from `date` to `today`, both `YYYY-MM-DD`: 0 today, 1 yesterday. */
export function earlierSaveDayGap(date: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

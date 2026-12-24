/**
 * What a backup holds, for the prompts a restore runs before it posts: the
 * password, the missing icons, the plaintext keys, the picture count. No
 * server imports, so the hub (a zip staged from a computer, a copy it kept)
 * and both restore buttons (the editor's and the phone's, for a JSON file
 * they read themselves) answer the same questions the same way.
 */
import { isEncryptedEnvelope } from './backup-credentials-types';
import { collectCustomIconIds } from './custom-icons';
import type { InspectedArchive } from './backup-archive';
import type { BackupContentsSummary } from './auto-backup-types';

const SCREEN_SECTIONS = ['config', 'screens'];
const FAMILY_SECTIONS = ['family', 'chores', 'choreCompletions', 'rewards', 'routines', 'timetables'];
const LIST_SECTIONS = ['todos', 'notes', 'savedNotes', 'dayNotes', 'meals'];

/** Whether parsed JSON is a backup of ours: the bundle, or the settings-only file of early versions. */
export function looksLikeBackup(bundle: Record<string, unknown>): boolean {
  return bundle._type === 'home-screens-backup' || (Array.isArray(bundle.screens) && !!bundle.settings);
}

export function summarizeBundle(bundle: Record<string, unknown>, inspected: Pick<InspectedArchive, 'pictures' | 'pluginImages' | 'skipped'> | null): BackupContentsSummary {
  const pictures = [...(inspected?.pictures ?? []), ...(inspected?.pluginImages ?? [])];
  const saved = (bundle.savedNotes as { index?: { notes?: unknown } } | undefined)?.index?.notes;
  const has = (sections: string[]) => sections.some((key) => bundle[key] !== undefined);
  const madeAt = typeof bundle._createdAt === 'string' ? new Date(bundle._createdAt) : null;
  return {
    ...(madeAt && !Number.isNaN(madeAt.getTime()) ? { savedAt: madeAt.toISOString() } : {}),
    holds: { screens: has(SCREEN_SECTIONS), family: has(FAMILY_SECTIONS), lists: has(LIST_SECTIONS) },
    ...(Array.isArray(saved) && saved.length > 0 ? { savedNotes: saved.length } : {}),
    hasCredentials: bundle.credentials !== undefined,
    credentialsEncrypted: bundle.credentials !== undefined && isEncryptedEnvelope(bundle.credentials),
    hasCustomIcons: bundle.customIcons !== undefined,
    usesCustomIcons: collectCustomIconIds(bundle).size > 0,
    pictures: {
      count: pictures.length,
      bytes: pictures.reduce((sum, picture) => sum + picture.bytes, 0),
      skipped: inspected?.skipped ?? 0,
    },
  };
}

/** A backup made with its icons left out, from a household that used some: say so before it replaces anything. */
export function lacksCustomIcons(summary: Pick<BackupContentsSummary, 'hasCustomIcons' | 'usesCustomIcons'>): boolean {
  return summary.usesCustomIcons && !summary.hasCustomIcons;
}

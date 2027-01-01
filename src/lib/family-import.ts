import { withSetupComplete } from '@/lib/setup-wizard';
import { randomUUID } from 'node:crypto';
import type { ScreenConfiguration } from '@/types/config';
import type { FamilyData } from '@/types/family';
import type { TodoData } from '@/types/todos';
import { planFamilyMerge, type FamilyMergeResult } from './family-merge';
import { readConfig } from './config';
import { someConfigModule } from './config-modules';
import { CONFIG_FILE_PATH, FAMILY_FILE_PATH } from './constants';
import { CHORES_FILE } from './chore-data';
import { CHORE_COMPLETIONS_FILE } from './chore-completion-data';
import { stampChoreHistory } from './chore-tickets';
import { foldConfigTodos, validateTodoData } from './todo-data';
import { migrateUp } from './migrations';
import { planConfigMigrationBackup } from './config-migration-backup';
import { FamilyError } from './family-errors';
import { commitDataTransaction, readTransactionFile, type TransactionChange } from './data-transaction';
import { MEMBER_REFERENCE_DOMAINS } from './member-references';
import { BACKUP_SECTIONS, type BackupContent } from './backup-sections';

type RestoredChores = NonNullable<BackupContent['chores']>;

/**
 * The sections the planner folds rather than writes as sent: the family is
 * merged with a legacy roster and legacy calendar people, the config is
 * migrated and given the merged calendar mappings, and the chores lose the
 * roster they carried before family.json existed.
 */
const FOLDED_SECTIONS = new Set<string>(['config', 'family', 'chores']);
const WHOLE_FILE_SECTIONS = BACKUP_SECTIONS.filter((section) => !FOLDED_SECTIONS.has(section.key));

const json = (value: unknown) => JSON.stringify(value, null, 2);
const hasLegacy = (config: ScreenConfiguration) =>
  someConfigModule(config, (mod) => mod.type === 'todo' && Array.isArray((mod.config as { items?: unknown }).items));

/**
 * Build every content image before touching disk. Caller holds the coordinator.
 * `extraFiles` are after-images the caller has already worked out for files
 * that are not whole-file sections (saved notes, which a restore merges);
 * they join the reference check and the plan like the rest.
 */
export async function planFamilyRestore(body: BackupContent, extraFiles?: ReadonlyMap<string, unknown>): Promise<{ changes: TransactionChange[]; config: ScreenConfiguration; memberIds: ReadonlySet<string>; evidence?: { path: string; contents: string } }> {
  const [familyBefore, configBefore, choresBefore] = await Promise.all([
    readTransactionFile(FAMILY_FILE_PATH), readTransactionFile(CONFIG_FILE_PATH), readTransactionFile(CHORES_FILE),
  ]);
  // A supplied modern section replaces its file even if that old file is
  // corrupt. Never read/migrate a replaced input before planning the restore.
  const currentFamily = body.family === undefined ? parseSavedObject(familyBefore, { members: [] }, 'family.json') : undefined;
  const family = body.family ?? currentFamily as unknown as FamilyData;
  // A config out of a backup belongs to a home that is set up, whichever way it is restored:
  // one made while setup was half done must not send the family back to the setup pages.
  const config = (body.config && withSetupComplete(body.config)) ?? (configBefore === null ? await readConfig() : parseSavedObject(configBefore, {}, 'config.json') as unknown as ScreenConfiguration);
  const sourceConfig = json(config);
  const sourceConfigRaw = body.config ? sourceConfig : configBefore;
  if (!isRecord(config.settings) || !Array.isArray(config.screens)) throw new Error('The restored configuration needs settings and screens.');
  if (config.settings.calendar !== undefined && !isRecord(config.settings.calendar)) throw new Error('The restored calendar settings are invalid.');
  const chores = body.chores ?? parseSavedObject(choresBefore, { chores: [] }, 'chores.json') as unknown as RestoredChores;
  if (!Array.isArray(chores.chores)) throw new Error('The restored chore data needs a chores array.');
  const { personSources, replacedConfigWarning } = foldLegacyCalendarOwnership(body, config, configBefore, family, chores);
  const merged = planFamilyMerge({
    existingFamily: family,
    choreMembers: chores.members,
    calendarPeople: config.settings.calendar?.people,
    personSources,
    now: new Date(),
  });
  const { files, config: nextConfig } = await planRestoredFiles(body, config, chores, merged);
  for (const [path, value] of extraFiles ?? []) files.set(path, value);
  const configTransformed = sourceConfig !== json(nextConfig);
  if (configTransformed) files.set(CONFIG_FILE_PATH, nextConfig);
  const memberIds = new Set(merged.family.members.map((member) => member.id));
  const referenceEvidence = await validateRestoredReferences(files, memberIds, new Set((merged.family.groups ?? []).map((group) => group.id)));
  await keepPaidTickets(files, choresBefore);
  const changes: TransactionChange[] = configTransformed && sourceConfigRaw !== null ? [planConfigMigrationBackup(sourceConfigRaw)] : [];
  for (const [path, value] of files) {
    const before = await readTransactionFile(path);
    const after = json(value);
    // A file that holds secrets stays private when a repair rewrites it.
    const mode = MEMBER_REFERENCE_DOMAINS.find((domain) => domain.path === path)?.mode;
    if (before !== after) changes.push({ path, before, after, ...(mode === undefined ? {} : { mode }) });
  }
  const moved = !!(chores.members?.length || config.settings.calendar?.people?.length);
  const evidence = moved || Object.keys(referenceEvidence).length > 0 || replacedConfigWarning ? {
    path: await readTransactionFile('data/family-migration.json') === null
      ? 'data/family-migration.json' : `data/family-migrations/${randomUUID()}.json`,
    contents: json({ kind: 'import', existingFamily: currentFamily ?? familyBefore, incomingFamily: body.family, choreMembers: chores.members, calendarPeople: config.settings.calendar?.people, personSources: config.settings.calendar?.personSources, result: merged,
      ...referenceEvidence,
      ...(replacedConfigWarning ? { replacedConfig: { before: configBefore, warning: replacedConfigWarning } } : {}),
    }),
  } : undefined;
  return { changes, config: nextConfig, memberIds, evidence };
}

/**
 * The calendar ownership the merge starts from. A legacy config has only
 * people[].sourceIds, so when one replaces the config on its own, the old
 * file's mappings are folded into the live ones rather than erasing calendars
 * assigned since it was backed up. A modern full-family backup retains
 * replacement semantics. An old file that cannot be read keeps nothing and
 * says why, so the restore can still repair it.
 */
function foldLegacyCalendarOwnership(
  body: BackupContent,
  config: ScreenConfiguration,
  configBefore: string | null,
  family: FamilyData,
  chores: RestoredChores,
): { personSources: Record<string, string[]> | undefined; replacedConfigWarning?: string } {
  let personSources = config.settings.calendar?.personSources;
  if (!body.config || body.family !== undefined || config.settings.calendar?.people === undefined || configBefore === null) return { personSources };
  let replacedConfigWarning: string | undefined;
  let oldSources: Record<string, string[]> | undefined;
  try {
    const previous = parseSavedObject(configBefore, {}, 'config.json');
    if (!isRecord(previous.settings)) throw new Error('The saved configuration needs settings.');
    const oldCalendar = previous.settings.calendar;
    if (oldCalendar !== undefined && !isRecord(oldCalendar)) throw new Error('The saved calendar settings are invalid.');
    const savedSources = isRecord(oldCalendar) ? oldCalendar.personSources : undefined;
    if (savedSources !== undefined) {
      // Validate the old mapping separately: a valid incoming configuration
      // can repair a broken file without adopting its unrecoverable ownership.
      planFamilyMerge({ existingFamily: family, choreMembers: chores.members, calendarPeople: config.settings.calendar?.people, personSources: savedSources as Record<string, string[]>, now: new Date() });
      oldSources = savedSources as Record<string, string[]>;
    }
  } catch (error) {
    replacedConfigWarning = error instanceof Error ? error.message : 'The old calendar ownership could not be recovered.';
  }
  if (oldSources) {
    if (personSources !== undefined && !isRecord(personSources)) throw new Error('The restored calendar source mapping is invalid.');
    const combined: Record<string, string[]> = {};
    for (const mapping of [oldSources, personSources ?? {}]) for (const [id, sources] of Object.entries(mapping)) {
      if (!Array.isArray(sources) || sources.some((source) => typeof source !== 'string')) throw new Error('The calendar source mapping is invalid.');
      combined[id] = [...new Set([...(combined[id] ?? []), ...sources])];
    }
    personSources = combined;
  }
  return { personSources, replacedConfigWarning };
}

/**
 * The after-image of every file the restore writes, keyed by path: the merged
 * family, the migrated config carrying the merged calendar mappings, the
 * chores without their legacy roster, each whole-file section the bundle
 * carries, and the to-do lists a legacy config's inline items fold into.
 * Nothing is read back or written here.
 */
async function planRestoredFiles(
  body: BackupContent,
  config: ScreenConfiguration,
  chores: RestoredChores,
  merged: FamilyMergeResult,
): Promise<{ files: Map<string, unknown>; config: ScreenConfiguration }> {
  let nextConfig = migrateUp(config).config;
  if (nextConfig.settings.calendar) {
    const { people: _people, ...calendar } = nextConfig.settings.calendar;
    const needsMappings = calendar.personSources !== undefined || Object.keys(merged.personSources).length > 0;
    nextConfig = { ...nextConfig, settings: { ...nextConfig.settings, calendar: {
      ...calendar, ...(needsMappings ? { personSources: merged.personSources } : {}),
    } } };
  }
  const files = new Map<string, unknown>();
  files.set(FAMILY_FILE_PATH, merged.family);
  if (body.config || config.settings.calendar?.people !== undefined || JSON.stringify(config.settings.calendar?.personSources ?? {}) !== JSON.stringify(merged.personSources)) files.set(CONFIG_FILE_PATH, nextConfig);
  if (body.chores || Object.hasOwn(chores, 'members')) {
    const { members: _members, ...definitions } = chores;
    files.set(CHORES_FILE, definitions);
  }
  for (const section of WHOLE_FILE_SECTIONS) if (body[section.key] !== undefined) files.set(section.path, body[section.key]);
  if (body.config && hasLegacy(body.config)) {
    const beforeTodos = await readTransactionFile('data/todos.json');
    const todos: TodoData = body.todos ?? (beforeTodos === null ? { lists: [] } : JSON.parse(beforeTodos));
    const invalid = validateTodoData(todos);
    if (invalid) throw new Error(invalid);
    const folded = foldConfigTodos(nextConfig, todos.lists);
    nextConfig = folded.config;
    files.set(CONFIG_FILE_PATH, nextConfig);
    files.set('data/todos.json', { ...todos, lists: [...todos.lists, ...folded.created], migratedFromConfig: true });
  }
  return { files, config: nextConfig };
}

/**
 * A backup that carries chores but no history leaves this hub's own history
 * in place, under a chore list that may have dropped or repriced what it
 * names. Those entries keep what the replaced list says they paid. A backup
 * with its own history needs nothing: that history belongs to its own chores.
 */
async function keepPaidTickets(files: Map<string, unknown>, choresBefore: string | null) {
  if (!files.has(CHORES_FILE) || files.has(CHORE_COMPLETIONS_FILE) || choresBefore === null) return;
  let replaced: unknown;
  // The restore is allowed to repair a chore file that cannot be read.
  try { replaced = JSON.parse(choresBefore); } catch { return; }
  const raw = await readTransactionFile(CHORE_COMPLETIONS_FILE);
  if (!isRecord(replaced) || raw === null) return;
  // Whether an unreadable history stops the restore is its own domain's rule
  // (`validateRestoredReferences`), never this step's.
  let history: unknown;
  try { history = JSON.parse(raw); } catch { return; }
  if (!isRecord(history)) return;
  const stamped = stampChoreHistory(history, replaced, files.get(CHORES_FILE) as Record<string, unknown>);
  if (stamped !== history) files.set(CHORE_COMPLETIONS_FILE, stamped);
}

/** Imported calendar people and inline lists publish with their destination data. */
export async function saveImportedConfig(imported: ScreenConfiguration): Promise<ScreenConfiguration> {
  const planned = await planFamilyRestore({ config: imported });
  await commitDataTransaction({ kind: 'config-import', changes: planned.changes, evidence: planned.evidence, rollbackOnError: true });
  return planned.config;
}


const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function parseSavedObject(raw: string | null, fallback: Record<string, unknown>, filename: string): Record<string, unknown> {
  if (raw === null) return fallback;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error(`${filename} is corrupt. Include a valid replacement in the restore.`); }
  if (!isRecord(value)) throw new Error(`${filename} must contain an object.`);
  return value;
}

/**
 * Check every member reference in the snapshot the restore will leave behind,
 * against the family it will have. Each file's policy (refuse, repair, keep
 * as history, drop) is its own domain's rule in `member-references`; this
 * walk reads whichever image is current (the incoming section, or the file on
 * disk when the bundle carries none), applies the plan and gathers evidence.
 * Only the in-memory after-images change here; nothing is written.
 */
async function validateRestoredReferences(files: Map<string, unknown>, members: Set<string>, groups: Set<string>) {
  const evidence: Record<string, Record<string, unknown>> = {};
  const missing: string[] = [];
  for (const domain of MEMBER_REFERENCE_DOMAINS) {
    let value = files.get(domain.path);
    if (!files.has(domain.path)) {
      const raw = await readTransactionFile(domain.path);
      if (raw === null) continue;
      try { value = JSON.parse(raw); } catch {
        // A bundle carrying no timetables of its own must not be stopped by a
        // file only the timetables page reads; every other store has to be
        // readable for the restore to reason about it.
        if (domain.unreadable === 'skip') continue;
        throw new Error(`${domain.path} is corrupt. Repair it before restoring family data.`);
      }
    }
    if (!isRecord(value)) {
      if (domain.unreadable === 'skip') continue;
      throw new Error(`${domain.path} must contain an object.`);
    }
    const plan = domain.planRestore(value, members, groups);
    if (plan.doc) files.set(domain.path, plan.doc);
    missing.push(...plan.missing);
    // Domains that share a policy share a key (chore history and reward
    // balances are both preserved ledgers), so their records are merged.
    for (const [key, records] of Object.entries(plan.evidence)) evidence[key] = { ...evidence[key], ...records };
  }
  if (missing.length > 0) throw new FamilyError(
    'family.restoreMissing',
    `Restore stopped because these assignments name people or groups missing from the restored family:\n${missing.join('\n')}\nRestore a backup containing their family records, or remove these assignments from the named records and retry.`,
  );
  return evidence;
}

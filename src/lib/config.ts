import { defaultWeatherSource } from './module-manifest';
import { moduleManifest } from './module-manifest-file';
import { createHash } from 'crypto';
import path from 'node:path';
import type { ScreenConfiguration } from '@/types/config';
import { CONFIG_FILE_PATH } from './constants';
import { createJsonStore } from './json-store';
import { withDataTransaction, onDataTransactionCommit, readTransactionFile, durableWriteFile, getDataRoot } from './data-transaction';
import { planConfigMigrationBackup } from './config-migration-backup';
import { migrateUp, getLatestSchemaVersion, savedByNewerVersion } from './migrations';
import { RefusalError } from './refusal';
import { repairConfigShape } from './config-repair';
import { bumpCalendarRevision } from './calendar-revision';
import { googleAppPreference } from './google-app-choice';
import { FIRST_SCREEN_ID, FIRST_SCREEN_NAME } from './first-screen-name';
// Circular with config-cache (it reads via readConfig, we invalidate it on
// write), safe because both sides only touch the other at call time, never
// during module init.
import { invalidateConfigReadCache } from './config-cache';
import { logger } from './logger';

const log = logger('config');

// DEFAULT_CONFIG must track the latest schema version. `version` pulls from
// `getLatestSchemaVersion()` so adding a new migration automatically updates
// fresh installs; otherwise they'd trigger an unnecessary migrate-on-boot
// write on first read. Any new required fields still need to be added here.
// `setupPending` is the one field that exists only on a config made from
// nothing: it is what sends a new hub's first visitor to the setup pages.
export const DEFAULT_CONFIG: ScreenConfiguration = {
  version: getLatestSchemaVersion(),
  setupPending: true,
  settings: {
    rotationIntervalMs: 30000,
    displayWidth: 1080,
    displayHeight: 1920,
    displayTransform: '90',
    latitude: 0,
    longitude: 0,
    weather: {
      // Open-Meteo needs no API key, so a fresh install renders weather as
      // soon as the user sets their location. Every keyed provider would
      // show an error until a key is entered.
      // (Or the first such source this hub offers, when its modules file
      // leaves Open-Meteo out.)
      provider: defaultWeatherSource(moduleManifest()),
      units: 'imperial',
    },
    calendar: {
      googleCalendarIds: [],
      icalSources: [],
      daysAhead: 7,
    },
    // A new hub keeps a week of daily copies and says when none has left the
    // card for a while. Only a fresh install starts this way: a saved config
    // without these keeps both off, as it always read. The install script and
    // the Pi image seed the same two settings.
    autoBackup: { enabled: true },
    backupReminder: { enabled: true, intervalDays: 7 },
  },
  screens: [
    {
      // Named before any language is picked; the editor renames it when the
      // language changes, until someone names it themselves.
      id: FIRST_SCREEN_ID,
      name: FIRST_SCREEN_NAME,
      backgroundImage: '',
      modules: [],
    },
  ],
};

const configStore = createJsonStore<ScreenConfiguration>({
  path: CONFIG_FILE_PATH,
  defaultValue: DEFAULT_CONFIG,
  // Critical: do NOT silently fall back to defaults on parse/permission errors.
  // ENOENT still returns the default (fresh install), but a corrupt or
  // unreadable config will throw, preventing read-mutate-write callers
  // (e.g. profile change) from clobbering real config with empty defaults.
  errorHandling: 'throw-corrupt',
});

// Journal writes bypass this store's public methods, so invalidate on recovery too.
// They also bypass `updateConfigAtomic`'s check of what changed for the
// calendar: a backup restore can bring back other calendar names, colours or
// adding settings, so a journal that rewrote config.json starts a new calendar
// revision, and walls and the calendar route's cache read again.
onDataTransactionCommit((paths) => {
  invalidateConfigReadCache();
  if (paths.some((p) => path.basename(p) === 'config.json')) bumpCalendarRevision();
});

export function readConfig(): Promise<ScreenConfiguration> {
  return withDataTransaction(async () => drawable(await readSavedConfig()));
}

/** The saved config, with what a hand edit left half-written made safe to draw. */
function drawable(config: ScreenConfiguration): ScreenConfiguration {
  const repaired = repairConfigShape(config);
  if (repaired !== config) log.warn('The saved layout holds pieces a hand edit left half-written; showing them with plain stand-ins.');
  return repaired;
}

async function readSavedConfig(): Promise<ScreenConfiguration> {
  const config = await configStore.read();
  if ((config.version ?? 0) < getLatestSchemaVersion()) {
    // Persist while still holding the coordinator. Detached writes could
    // otherwise land after a family transaction releases its lock.
    try {
      return await updateConfigAtomic((current) => current);
    } catch (error) {
      // The original parsed config remains useful when a schema migration
      // or its persistence fails. Mutating callers still use the strict
      // updateConfigAtomic path and cannot silently overwrite these errors.
      log.error('Could not migrate configuration; using the saved configuration.', error);
      return config;
    }
  }
  return config;
}

/**
 * Content hash of a config, as served by `GET /api/config`. Computed from the
 * object the caller is about to serialize, so two reads of the same file (or
 * a read and the body just written) agree byte for byte. Hashing rather than
 * a stored counter means every writer (the editor's PUT, a remote profile
 * switch through `updateConfigAtomic`, a restore) bumps it for free.
 */
export function configRevision(config: ScreenConfiguration): string {
  return createHash('sha1').update(JSON.stringify(config)).digest('hex').slice(0, 16);
}

/**
 * The refusal for any change to settings a newer Home Screens saved. This
 * version would write back fields it only half understands under the newer
 * version's number, and the newer version would then trust them as its own.
 */
function refuseNewerData(config: ScreenConfiguration): void {
  if (!savedByNewerVersion(config)) return;
  throw new RefusalError(409, 'storage.newerData', 'These settings were saved by a newer version of Home Screens, so this version cannot change them.');
}

export async function writeConfig(config: ScreenConfiguration): Promise<void> {
  refuseNewerData(config);
  await configStore.write(config);
  // Drop the read cache so /api/displays and the adopted-display check see
  // this save on their very next poll, and a read already in flight cannot
  // put the old document back (a freshly adopted display's first hw-stats
  // POST must not 403).
  invalidateConfigReadCache();
}

/**
 * Atomic read-modify-write for `config.json`. Routes that need to observe
 * the on-disk state, mutate it, and persist the result without another
 * writer interleaving (e.g. the per-display profile change handler) must
 * use this rather than the bare `readConfig()` → mutate → `writeConfig()`
 * sequence; the latter races against the editor's PUT /api/config.
 *
 * Migrations are applied transparently inside the mutator's input so the
 * caller always sees a config at the latest schema version.
 *
 * **No-op signal:** if the user mutator returns the same reference it
 * was given (i.e. nothing changed) AND migration did not run, the wrapper
 * returns the original `current` reference. The underlying `updateAtomic`
 * compares `mutated === current` and skips the disk write; used by
 * validation-error paths to bail without spurious serialize+fsync work.
 * When migration DID run, the write always fires.
 */
export function updateConfigAtomic(
  mutator: (current: ScreenConfiguration) => ScreenConfiguration | Promise<ScreenConfiguration>,
): Promise<ScreenConfiguration> {
  const target = getLatestSchemaVersion();
  // The Google app choice decides which grant the calendar reads with, so a
  // change is a sign-in change as far as the calendar route's cache and the
  // walls' heartbeat are concerned. Noted here, bumped once the write landed.
  let calendarAnswerChanged = false;
  return configStore
    .updateAtomic(async (current) => {
      // Migrate-on-read inside the queue so the mutator always sees the
      // current schema. This mirrors what readConfig() does outside the queue.
      refuseNewerData(current);
      const wasMigrated = (current.version ?? 0) < target;
      const migrated = wasMigrated ? migrateUp(current, target).config : current;
      const result = await mutator(migrated);
      if (result === migrated && !wasMigrated) {
        return current;
      }
      calendarAnswerChanged = googleAppPreference(migrated.settings) !== googleAppPreference(result.settings)
        // Which events may be changed is stamped into the calendar answer,
        // which is cached per calendar revision.
        || JSON.stringify(migrated.settings?.calendar?.eventEntry ?? null) !== JSON.stringify(result.settings?.calendar?.eventEntry ?? null)
        // So are the household's names and colours, and the walls' add-event
        // forms name the calendars with them: a rename shows in seconds.
        || JSON.stringify(migrated.settings?.calendar?.calendarOverrides ?? null) !== JSON.stringify(result.settings?.calendar?.calendarOverrides ?? null)
        // And each link's and iCloud calendar's own name, which the answer's
        // cache key does not carry: without this a rename waited for the
        // cached answer to run out.
        || JSON.stringify(migrated.settings?.calendar?.icalSources ?? null) !== JSON.stringify(result.settings?.calendar?.icalSources ?? null)
        || JSON.stringify(migrated.settings?.calendar?.icloudSources ?? null) !== JSON.stringify(result.settings?.calendar?.icloudSources ?? null);
      if (wasMigrated) {
        // A source/manual upgrade may reach this path without the updater's
        // snapshot step. Keep the exact original bytes before publishing any
        // migrated config; a failed backup must prevent the rewrite.
        const raw = await readTransactionFile(CONFIG_FILE_PATH);
        if (raw !== null) {
          const backup = planConfigMigrationBackup(raw);
          await durableWriteFile(path.join(getDataRoot(), backup.path), backup.after!, backup.mode);
        }
      }
      return result;
    })
    .then((result) => {
      // Invalidate the read cache even on the no-op path, cheaper
      // than detecting it, and a spurious re-read costs one disk hit.
      invalidateConfigReadCache();
      if (calendarAnswerChanged) bumpCalendarRevision();
      return result;
    });
}

import type { ScreenConfiguration, Screen, GlobalSettings } from '@/types/config';
import { v4ToV5 } from './v4-to-v5';
import { v5ToV6 } from './v5-to-v6';
import { v6ToV7 } from './v6-to-v7';
import { v7ToV8 } from './v7-to-v8';
import { v8ToV9 } from './v8-to-v9';
import { v9ToV10 } from './v9-to-v10';
import { v10ToV11 } from './v10-to-v11';
import { v11ToV12 } from './v11-to-v12';
import { v12ToV13 } from './v12-to-v13';
import { v13ToV14 } from './v13-to-v14';
import { v14ToV15 } from './v14-to-v15';
import { v15ToV16 } from './v15-to-v16';
import { v16ToV17 } from './v16-to-v17';
import { v17ToV18 } from './v17-to-v18';
import { v18ToV19 } from './v18-to-v19';
import { v19ToV20 } from './v19-to-v20';
import { v20ToV21 } from './v20-to-v21';
import { v21ToV22 } from './v21-to-v22';
import { v22ToV23 } from './v22-to-v23';
import { v23ToV24 } from './v23-to-v24';

interface Migration {
  version: number;
  description: string;
  up(config: ScreenConfiguration): ScreenConfiguration;
}

// Import all migrations in order
// Each migration takes config from version N-1 to version N
const migrations: Migration[] = [
  // Migration 001: baseline (v1) - no-op, establishes the starting schema
  {
    version: 1,
    description: 'Baseline schema',
    up: (config) => ({ ...config, version: 1 }),
  },
  // Migration 002: flag-status moved from built-in to plugin
  {
    version: 2,
    description: 'Migrate flag-status module to plugin:flag-status',
    up(config) {
      return {
        ...config,
        version: 2,
        screens: config.screens.map((screen) => ({
          ...screen,
          modules: screen.modules.map((mod) => {
            if ((mod.type as string) !== 'flag-status') return mod;
            const cfg = mod.config as Record<string, unknown>;
            const refreshMs = cfg?.refreshIntervalMs as number | undefined;
            const newConfig = { ...cfg };
            if (refreshMs != null) {
              delete newConfig.refreshIntervalMs;
              newConfig.refreshIntervalMin = Math.round(refreshMs / 60_000);
            }
            return { ...mod, type: 'plugin:flag-status' as ScreenConfiguration['screens'][number]['modules'][number]['type'], config: newConfig };
          }),
        })),
      };
    },
  },
  // Migration 003: signal that the multi-display registry feature is available.
  // No-op transform: the optional `displays` field is fully backward compatible.
  // The version bump just lets newer code distinguish "this config could have
  // displays defined" from "this config predates the feature entirely".
  {
    version: 3,
    description: 'Multi-display registry available',
    up: (config) => ({ ...config, version: 3 }),
  },
  // Migration 004: `DisplayNode.screenIds` / `DisplayNode.profileIds` removed
  // from the schema. Telemetry confirmed zero installs on the legacy shape,
  // so no runtime data migration is needed; just a version bump to mark the
  // cutover.
  {
    version: 4,
    description: 'Owned screens/profiles required (screenIds/profileIds removed)',
    up: (config) => ({ ...config, version: 4 }),
  },
  // Migration 005: locale field added to GlobalSettings. No-op transform:
  // the new optional `locale` and `formattingLocale` fields default to
  // en-US at read time, so existing configs need no on-disk change.
  v4ToV5,
  // Migration 006: countdown `scale` became view-independent; the Next view's
  // 1.3x render multiplier is folded into the stored value.
  v5ToV6,
  // Migration 007: idle dimming became an explicit toggle; configs whose dim
  // schedule implicitly suppressed idle behavior get idleDimEnabled: false.
  v6ToV7,
  // Migration 008: the calendar's multi-week theme and per-cell cap became
  // grid-wide fields; the prerelease keys are renamed in place.
  v7ToV8,
  // Migration 009: the retired fullscreen calendar / chore chart / meal
  // planner default accents are cleared so a theme's own accent can apply.
  v8ToV9,
  // Migration 010: news modules follow a list of feeds.
  v9ToV10,
  // Migration 011: starter backgrounds moved out of public/backgrounds; a
  // screen's `/backgrounds/themes/...` wall is repointed to `/starter-backgrounds/`.
  v10ToV11,
  // Migration 012: the retired `dev` update channel is rewritten to `rc`.
  v11ToV12,
  v12ToV13,
  // Migration 014: an unset time format is written down as 12h, and clocks on
  // the old English default date pattern follow the household's language.
  v13ToV14,
  // Migration 015: the full-screen weather sky setting absorbs the old
  // falling rain and snow toggle.
  v14ToV15,
  // Migration 016: the full-screen weather card toggles become one ordered list.
  v15ToV16,
  // Migration 017: the superseded fields (weather location copy, single
  // Google calendar id, clock format24h, calendar showWeather, darkMode, raw
  // font stacks) are settled into their replacements and removed.
  v16ToV17,
  // Migration 018: slideshow, full-screen photo and background rotation name
  // their pictures' sources with PhotoSource objects; a rotation holds a list.
  v17ToV18,
  // Migration 019: open buttons on modules; screens that show only when opened.
  v18ToV19,
  // Migration 020: the full-screen calendar's week numbers and location
  // switches stop belonging to one view each.
  v19ToV20,
  // Migration 021: a full-screen news front page of several feeds keeps its
  // heading as a title of its own.
  v20ToV21,
  // Migration 022: the screensaver's Off choice, which looked and behaved
  // exactly like Blank, is written down as Blank.
  v21ToV22,
  // Migration 023: card and screen conditions with no key picked, which hid
  // the card or screen until a key was chosen, are removed.
  v22ToV23,
  v23ToV24,
];

/** @internal Get all migrations sorted by version */
export function getMigrations(): Migration[] {
  return [...migrations].sort((a, b) => a.version - b.version);
}

/** Run migrations from currentVersion up to targetVersion */
export function migrateUp(
  config: ScreenConfiguration,
  targetVersion?: number,
): { config: ScreenConfiguration; migrationsRun: string[] } {
  const all = getMigrations();
  const currentVersion = config.version ?? 1;
  const target = targetVersion ?? (all.length > 0 ? all[all.length - 1].version : 1);

  const migrationsRun: string[] = [];
  let result = structuredClone(config);

  for (const migration of all) {
    if (migration.version > currentVersion && migration.version <= target) {
      result = migration.up(result);
      result.version = migration.version;
      migrationsRun.push(`v${migration.version}: ${migration.description}`);
    }
  }

  return { config: result, migrationsRun };
}

/**
 * Bring screens authored under an older schema up to the current one, for
 * content that arrives from outside config.json (layout imports, bundled
 * templates). Migrate-on-boot never revisits these: by the time they are
 * merged, the surrounding config already carries the latest version, so any
 * module still on an old shape (a news `feedUrl`, say) would stay broken for
 * good. Only module-level changes matter here; settings-level migrations run
 * against an empty settings object and their output is discarded.
 */
export function migrateScreens(screens: Screen[], fromVersion: number): Screen[] {
  if (fromVersion >= getLatestSchemaVersion()) return screens;
  const synthetic = { version: fromVersion, settings: {} as GlobalSettings, screens };
  return migrateUp(synthetic).config.screens;
}

/** Get the latest schema version */
export function getLatestSchemaVersion(): number {
  const all = getMigrations();
  return all.length > 0 ? all[all.length - 1].version : 1;
}

/**
 * Whether settings were saved by a newer Home Screens than this one: an
 * older Docker image, or an older copy of the code, started over a data
 * folder a newer version already brought up to date. Nothing here can read
 * that format properly, and nothing may write over it.
 */
export function savedByNewerVersion(config: { version?: unknown } | null | undefined): boolean {
  return typeof config?.version === 'number' && config.version > getLatestSchemaVersion();
}

/**
 * Releases a device must have installed before it may install this one.
 *
 * Empty while the list above still starts at v1. The day the early
 * migrations are deleted, name here the last release that still carried
 * them: the update check then sends every older device through that
 * release first, so its data arrives at this code already migrated. It is
 * the floor for this code, not a history. It stays set for the whole line
 * that dropped the migrations, and the next line replaces it with its own
 * floor, whose release body still carries this one.
 *
 * `scripts/release.sh` writes this into the release body as
 * `<!-- home-screens-requires: ... -->`; `src/lib/update-policy.ts` reads it.
 */
export const REQUIRED_FLOORS: readonly string[] = [];

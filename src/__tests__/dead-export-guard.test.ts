import { describe, it, expect } from 'vitest';
import { findDeadExports, type DeadExport } from './dead-export-scan';
import { DEAD_EXPORT_BASELINE } from './dead-export-baseline';

/**
 * An export nothing uses is how dead code hides: a refactor removes the last
 * caller, the function's own test keeps passing, and a search for the name
 * still finds it. So every source file under the checked folders needs a
 * user that is not a test, and so does every function and const it exports.
 * Types and interfaces are not checked.
 *
 * What to do with a hit: delete it with its tests if nothing needs it, drop
 * the `export` if only its own file uses it, or, when it is there for the
 * tests on purpose (a reset between tests, a probe), name it below with why.
 */

/** Exports kept for a reason that is not a caller. Each is `file#name`. */
const ALLOWED: Array<{ reason: string; exports: string[] }> = [
  {
    reason: 'the two steps of the modules file the tests ask by themselves: reading it from a place they choose, and taking modules out of a config under lists they choose',
    exports: ['src/lib/module-manifest-file.ts#readManifestState', 'src/lib/wall-config.ts#withoutUnofferedModules'],
  },
  {
    reason: 'the rules first-time setup is built from, which the tests ask by themselves: which questions a hub is asked, the size a turned screen is saved with, and the size a layout is drawn at while none has been read',
    exports: ['src/lib/setup-wizard.ts#setupQuestions', 'src/lib/setup-wizard.ts#sizeForOrientation', 'src/lib/setup-wizard.ts#layoutSize'],
  },
  {
    reason: 'the limits of Wi-Fi on the wall, which the tests hold the list, the password rule and the lost-network chip against',
    exports: [
      'src/lib/wall-wifi.ts#WALL_WIFI_MAX_NETWORKS',
      'src/lib/wall-wifi.ts#WIFI_PASSWORD_MIN',
      'src/lib/wall-wifi.ts#LOST_NETWORK_OFFER_AFTER_MS',
      'src/lib/wall-wifi.ts#signalBars',
    ],
  },
  {
    reason: 'the two picks a collage is built from, which the tests ask by themselves: every picture gets its turn before any repeats, and a swap never puts up one that is already out',
    exports: ['src/lib/photo-collage.ts#dealCollage', 'src/lib/photo-collage.ts#nextCollagePhoto'],
  },
  {
    reason: 'the width a timetable label has to fit: the tests hold every label the layout picks against it',
    exports: ['src/lib/timetable-layout.ts#cellWidthPx'],
  },
  {
    reason: 'rules the tests ask by themselves: which code an answer without one gets, how long an earlier key lasts, what a key is worth without using it, and how a day of refusals is added up',
    exports: ['src/lib/phone-answer.ts#bodyWithCode', 'src/lib/phone-keys-file.ts#EARLIER_KEY_LIFE_MS', 'src/lib/phone-keys.ts#phoneWithKey', 'src/lib/remote-access-data.ts#keyRefusedAgain'],
  },
  {
    reason: 'asking the account which phones are still signed in: a hub does it by the clock, the tests one ask at a time',
    exports: ['src/lib/phone-sign-in-check.ts#checkPhoneSignIns'],
  },
  {
    reason: 'what a phone\'s own sign-in may ask for: the tests hold the lists against every route there is, and make sign-ins of their own to try them with',
    exports: [
      'src/lib/auth.ts#createSessionCookie',
      'src/lib/phone-session-policy.ts#KID_SESSION_ROUTES',
      'src/lib/phone-session-policy.ts#PHONE_SESSION_ROUTES',
    ],
  },
  {
    reason: 'backups kept away from home: the tests stand a made-up service behind the code a real hub runs, and pin the locked file\'s layout (how long its start is, how big a piece is) so a change to it cannot pass unnoticed',
    exports: [
      'src/lib/away-backup.ts#standInAwayService',
      'src/lib/backup-seal.ts#DEFAULT_SEAL_PIECE_BYTES',
      'src/lib/backup-seal.ts#sealedHeaderBytes',
    ],
  },
  {
    reason: 'the pause on signing in from outside: its two rules are pure and tested by themselves, with the clock passed in, and the hub\'s one count is started again from none between tests',
    exports: [
      'src/lib/outside-sign-in.ts#afterWrongTry',
      'src/lib/outside-sign-in.ts#pausedUntil',
      'src/lib/outside-sign-in.ts#forgetOutsideTries',
    ],
  },
  {
    reason: 'the running hub and its helper: finding a helper a dead hub left behind, and telling the helper to stop as the hub exits, are each tested against a real process, which nothing but calling them directly can do',
    exports: [
      'src/lib/remote-access-runtime.ts#stopStrayHelper',
      'src/lib/remote-access-runtime.ts#stopHelpersAsHubExits',
    ],
  },
  {
    reason: 'remote access in the diagnostics bundle and on the relays: what stands out is a pure rule tried one fault at a time, the counting of lines that come back starts again between tests, and the tests turn the clock to just before and after a new pass is due',
    exports: [
      'src/lib/remote-access-history.ts#__forgetRemoteHistoryForTests',
      'src/lib/remote-access-report.ts#whatStandsOut',
      'src/lib/remote-relay-upkeep.ts#PASS_LEFT_MS',
    ],
  },
  {
    reason: 'the remote access helper: what it is started with and what its environment holds are tested as lists, so a secret can be shown to be in neither, the scrubbing of its output is tested a line at a time, and the table of pinned files is held to its shape',
    exports: [
      'src/lib/remote-helper-process.ts#helperArguments',
      'src/lib/remote-helper-process.ts#scrubHelperLine',
      'src/lib/remote-helper-release.ts#pinnedHelpers',
      'src/lib/remote-helper-release.ts#pinnedRelayHelpers',
    ],
  },
  {
    reason: 'what the phone app and the hub agree on, written out as docs/phone-contract.json for the app and the service to copy: a test writes the file from this and fails when the file is stale, and nothing at run time needs it',
    exports: ['src/lib/phone-contract.ts'],
  },
  {
    reason: 'the remote door: the server is built apart from its start-up so a test can stand a made-up hub behind it, the stamp that marks a request as remote is tested without patching the real server, and the rule for who counts as the tunnel is tested without a second computer to connect from, and closing as the hub stops is tested without stopping the test run',
    exports: [
      'src/lib/server-ip-patch.ts#stampClientIp',
      'src/lib/remote-door.ts#createRemoteDoor',
      'src/lib/remote-door.ts#cameFromTunnel',
      'src/lib/remote-door.ts#closeWhenHubStops',
      'src/lib/remote-door.ts#tunnelCheckFrom',
    ],
  },
  {
    reason: 'closing connections as the hub stops, tested on one server and with made-up signals, without stopping the test run',
    exports: ['src/lib/quick-stop.ts#closeConnectionsOnStop'],
  },
  {
    reason: 'each weather source\'s own list of condition phrases, read by the test that holds the weather dictionary to them',
    exports: [
      'src/lib/weather/metoffice.ts#WEATHER_CODE_DESCRIPTIONS',
      'src/lib/weather/open-meteo.ts#WMO_DESCRIPTIONS',
      'src/lib/weather/smhi.ts#WSYMB2_DESCRIPTIONS',
      'src/lib/weather/yr.ts#SYMBOL_TO_ICON',
    ],
  },
  {
    reason: 'the steps of the saved-notes download, each tested by itself because the whole is a zip of pictures',
    exports: [
      'src/lib/saved-notes-data.ts#savedNoteLinesPath',
      'src/lib/saved-notes-export.ts#chooseNotes',
      'src/lib/saved-notes-export.ts#estimateExport',
      'src/lib/saved-notes-export.ts#exportZipName',
      'src/lib/saved-notes-picture.ts#exifDateTime',
    ],
  },
  {
    reason: 'empties what a module remembers (a cache, a queue, a timer) so one test cannot leak into the next',
    exports: [
      'src/components/display/useAuthImage.ts#__resetAuthImageCacheForTests',
      'src/components/editor/timetable-modal/SchoolHolidaysEditor.tsx#clearResolvedPlaceCache',
      'src/components/meals/goneRecipes.ts#resetGoneRecipes',
      'src/components/meals/meal-votes.tsx#resetMealVotes',
      'src/components/meals/useMealFavorite.ts#resetMealFavorites',
      'src/components/modules/shared/useHiddenCalendars.ts#resetHiddenCalendarsForTest',
      'src/hooks/useDisplayCommands.ts#__resetSharedStateReportingForTests',
      'src/hooks/useOrigin.ts#__resetOriginForTests',
      'src/hooks/useSecretStatus.ts#__resetSecretStatusForTests',
      'src/hooks/useStateKeySearch.ts#__resetStateKeyDescriptorCacheForTests',
      'src/i18n/formatters.ts#__resetFormatterLocaleCacheForTests',
      'src/i18n/loader.ts#__resetLoaderForTests',
      'src/lib/app-dir.ts#__resetAppDirForTests',
      'src/lib/audit.ts#resetProxyDenialSuppression',
      'src/lib/auto-backup-scheduler.ts#__resetAutoBackupSchedulerForTests',
      'src/lib/auto-update-scheduler.ts#__resetAutoUpdateSchedulerForTests',
      'src/lib/caldav-calendar.ts#clearICloudCaches',
      'src/lib/calendar-event-writes.ts#clearWriteLimits',
      'src/lib/calendar-source-status.ts#resetCalendarSourceState',
      'src/lib/config-cache.ts#__resetConfigReadCacheForTests',
      'src/lib/console-buffer.ts#__resetConsoleBufferForTests',
      'src/lib/display-commands.ts#__resetForTests',
      'src/lib/display-heartbeat.ts#__resetHeartbeatForTests',
      'src/lib/display-key-refusals.ts#__resetRefusedKeyForTests',
      'src/lib/display-walls.ts#__resetWallsForTests',
      'src/lib/google-calendar.ts#clearGoogleCalendarCache',
      'src/lib/google-picker.ts#clearPickerImportJobs',
      'src/lib/google-web-sign-in.ts#clearPendingSignIn',
      'src/lib/hardware-stats-server.ts#__resetHardwareStatsCacheForTests',
      'src/lib/ical-calendar.ts#clearICalFeedCache',
      'src/lib/icloud-album.ts#clearICloudCaches',
      'src/lib/icloud-import.ts#clearICloudImportJobs',
      'src/lib/icloud-link.ts#clearICloudLinkCaches',
      'src/lib/kiosk-bundle.ts#resetKioskBundleCache',
      'src/lib/mealie.ts#clearMealieRecipesRevision',
      'src/lib/network-commands.ts#__resetForTests',
      'src/lib/notes-made-room.ts#resetMadeRoom',
      'src/lib/pinned-fetch.ts#__closePinnedFetchForTests',
      'src/lib/phone-keys-file.ts#__resetPhoneKeysForTests',
      'src/lib/pass-tries.ts#__resetPassTriesForTests',
      'src/lib/place-timezone.ts#__resetPlaceTimezonesForTests',
      'src/lib/phone-schedule-watch.ts#__lookForTests',
      'src/lib/phone-schedule-watch.ts#__stopPhoneScheduleForTests',
      'src/lib/phone-widgets.ts#__lookedForTests',
      'src/lib/phone-widgets.ts#__stopPhoneWidgetsForTests',
      'src/lib/timer-end-watch.ts#__stopTimerEndWatchForTests',
      'src/lib/plugin-loader.ts#__resetPluginLoaderActiveLocaleCacheForTests',
      'src/lib/plugin-proxy.ts#_resetRefreshCooldowns',
      'src/lib/plugins.ts#__resetRegistryCacheForTests',
      'src/lib/school-holidays.ts#clearSchoolHolidayCaches',
      'src/lib/server-log-tail.ts#__resetServerLogTailForTests',
      'src/lib/service-outcomes.ts#__resetServiceOutcomesForTests',
      'src/lib/storage-health.ts#resetStorageHealthForTests',
      'src/lib/system-health-history.ts#__resetHealthHistoryForTests',
      'src/lib/system-health-server.ts#__resetHealthSamplerForTests',
      'src/lib/sudo-grant.ts#resetSudoCache',
      'src/lib/timer-presence.ts#__resetTimerPresenceForTests',
      'src/lib/timetable-sync.ts#_resetSyncState',
      'src/lib/validate-config.ts#__resetUnknownLocaleWarningForTests',
      'src/lib/version.ts#__resetPackageVersionCacheForTests',
      'src/lib/wall-added.ts#resetWallAdded',
      'src/lib/wall-plan-undo.ts#resetWallPlanUndo',
    ],
  },
  {
    reason: 'lets a test see state the module keeps to itself, which no caller should read',
    exports: [
      'src/lib/aligned-ticker.ts#armedCadenceCount',
      'src/lib/interaction-hold.ts#rotationIsHeld',
      'src/lib/photo-sources/art.ts#__test',
      'src/lib/photo-sources/nasa.ts#__test',
      'src/lib/thumbnails.ts#__resizeQueueForTests',
    ],
  },
  {
    reason: 'lets a test put a store or a buffer into a known state without going through a route',
    exports: [
      'src/lib/module-manifest-file.ts#setModuleManifestForTests',
      'src/lib/module-manifest-file.ts#forgetModuleManifestForTests',
      'src/lib/auto-backup-secrets.ts#autoBackupSecretsStore',
      'src/lib/meal-data.ts#writeMealData',
      'src/lib/server-log-tail.ts#__keepForTests',
    ],
  },
  {
    reason: 'a table a test checks against another list, so the two cannot drift apart',
    exports: [
      'src/lib/meal-emoji-words.ts#FOOD_EMOJI_WORDS',
      'src/lib/module-components.ts#BUILTIN_COMPONENT_TYPES',
    ],
  },
  {
    reason: 'the empty weather record the tests build their shared data from; it follows the list of sources, so it lives beside it',
    exports: ['src/lib/weather-providers.ts#emptyWeatherPayloads'],
  },
  {
    reason: 'the list its union type is read from; without the export it is a value used only as a type, which lint reports',
    exports: [
      'src/components/modules/shared/slideshow-commands.ts#SLIDESHOW_ACTIONS',
      'src/lib/backup-credentials-types.ts#CREDENTIAL_SECTIONS',
      'src/lib/phone-surfaces.ts#PHONE_SURFACES',
    ],
  },
];

const keyOf = (hit: DeadExport) => (hit.name ? `${hit.file}#${hit.name}` : hit.file);

function describeHits(hits: DeadExport[], usedByTests: Set<string>): string {
  return hits
    .map((hit) => {
      const what = hit.name ? `${hit.file}:${hit.line}: ${hit.name}` : hit.file;
      const why = usedByTests.has(keyOf(hit)) ? 'only tests use it' : hit.name ? 'nothing outside its own file uses it' : 'nothing imports it';
      return `${what} (${why})`;
    })
    .join('\n');
}

describe('code nothing uses', () => {
  const hits = findDeadExports();
  const hitKeys = new Set(hits.map(keyOf));
  const allowed = new Set(ALLOWED.flatMap((group) => group.exports));
  const baseline = new Set(DEAD_EXPORT_BASELINE);
  const offenders = hits.filter((hit) => !allowed.has(keyOf(hit)) && !baseline.has(keyOf(hit)));
  // The second walk (tests counted as users) only words the failure, so it is skipped while there is nothing to report.
  const usedByTests = (): Set<string> => {
    const stillDead = new Set(findDeadExports({ testsCount: true }).map(keyOf));
    return new Set(offenders.map(keyOf).filter((key) => !stillDead.has(key)));
  };

  it('finds the checked folders', () => {
    // An empty walk (a moved folder, a wrong working directory) would pass everything below.
    expect(hits.length).toBeGreaterThanOrEqual(allowed.size);
  });

  it('every source file is imported by something that is not a test', () => {
    const files = offenders.filter((hit) => !hit.name);
    expect(
      files.length,
      `Only tests import these files, or nothing does. Delete each with its tests, or import it where it is needed:\n${files.length ? describeHits(files, usedByTests()) : ''}`,
    ).toBe(0);
  });

  it('every exported function and const has a user outside its own file and its tests', () => {
    const names = offenders.filter((hit) => hit.name);
    expect(
      names.length,
      'Delete each of these with its tests if nothing needs it, drop its `export` if only its own file uses it, '
        + `or name it in ALLOWED with a reason if it is there for the tests on purpose:\n${names.length ? describeHits(names, usedByTests()) : ''}`,
    ).toBe(0);
  });

  it('every allowed export is still an unused export', () => {
    const stale = [...allowed].filter((key) => !hitKeys.has(key));
    expect(stale, `These now have a user, or are gone. Take them out of ALLOWED:\n${stale.join('\n')}`).toEqual([]);
  });

  it('the baseline only shrinks', () => {
    const stale = DEAD_EXPORT_BASELINE.filter((key) => !hitKeys.has(key));
    expect(stale, `These now have a user, or are no longer exported. Take them out of dead-export-baseline.ts:\n${stale.join('\n')}`).toEqual([]);
    expect(DEAD_EXPORT_BASELINE.filter((key) => allowed.has(key)), 'named in both lists').toEqual([]);
    expect(baseline.size, 'a name is in the baseline twice').toBe(DEAD_EXPORT_BASELINE.length);
  });
});

describe('the dead-export walk', () => {
  const dead = (files: Record<string, string>) => findDeadExports({ files: new Map(Object.entries(files)) }).map(keyOf);

  it('reports a file only a test imports, and a file nothing imports', () => {
    expect(dead({
      'src/lib/lonely.ts': 'export const a = 1;',
      'src/lib/tested.ts': 'export const b = 1;',
      'src/lib/__tests__/tested.test.ts': "import { b } from '../tested'; b;",
    })).toEqual(['src/lib/lonely.ts', 'src/lib/tested.ts']);
  });

  it('reports an export only its own file or a test uses, and not one a page uses', () => {
    expect(dead({
      'src/lib/thing.ts': 'export function used() { return inner(); }\nexport function inner() { return 1; }\nexport const tested = 2;\nexport type Shape = { a: 1 };',
      'src/lib/__tests__/thing.test.ts': "import { tested } from '@/lib/thing'; tested;",
      'src/app/page.tsx': "import { used } from '@/lib/thing'; used();",
    })).toEqual(['src/lib/thing.ts#inner', 'src/lib/thing.ts#tested']);
  });

  it('follows the alias, relative paths, index files and re-exports', () => {
    expect(dead({
      'src/lib/weather/index.ts': "export { read as readWeather, spare } from './read';\nexport * from './names';",
      'src/lib/weather/read.ts': 'export const read = 1;\nexport const spare = 2;',
      'src/lib/weather/names.ts': 'export const NAMES = [];\nexport const OTHER = [];',
      'src/proxy.ts': "import { readWeather, NAMES } from './lib/weather'; readWeather; NAMES;",
    })).toEqual(['src/lib/weather/names.ts#OTHER', 'src/lib/weather/read.ts#spare']);
  });

  it('counts a default export, a lazy import and a whole-module import as use', () => {
    expect(dead({
      'src/components/Card.tsx': 'export default function Card() { return null; }\nexport const extra = 1;',
      'src/components/Lazy.tsx': 'export default function Lazy() { return null; }\nexport const picked = 1;\nexport const missed = 2;',
      'src/lib/tools.ts': 'export function one() {}\nexport function two() {}\nconst three = 3;\nexport { three };',
      'src/app/page.tsx': "import Card from '@/components/Card';\nimport * as tools from '@/lib/tools';\nconst Lazy = () => import('@/components/Lazy').then((m) => m.picked);\nCard; Lazy; tools.one(); tools.three;",
    })).toEqual(['src/components/Card.tsx#extra', 'src/components/Lazy.tsx#missed', 'src/lib/tools.ts#two']);
  });

  it('counts a script and an end-to-end test as users', () => {
    expect(dead({
      'src/lib/a.ts': 'export const forScript = 1;\nexport const forSpec = 2;\nexport const forNobody = 3;',
      'scripts/check.ts': "import { forScript } from '../src/lib/a'; forScript;",
      'e2e/a.spec.ts': "import { forSpec } from '../src/lib/a'; forSpec;",
    })).toEqual(['src/lib/a.ts#forNobody']);
  });
});

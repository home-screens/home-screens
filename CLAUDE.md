# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## Project Overview

Custom smart display system (a Dakboard / MagicMirror replacement). Web-based, runs on a Raspberry Pi in Chromium kiosk mode, portrait 1080x1920 by default. All data is local JSON under `data/`. No database, no cloud.

It also ships as a Docker image that runs the hub only (`Dockerfile`, `compose.example.yaml`, published per release by `.github/workflows/publish-container.yml`). `src/lib/host-capabilities.ts` (`HS_INSTALL_TYPE=docker`, set in the image and never in `data/`) answers what an install can do to its computer: routes refuse from it with `host.unavailable`, and the editor and phone hide from it. Ask "can it do this", never "is this Docker". The wall also has to run in a smart TV's own browser, back to Chromium 85; the rules are in `src/components/modules/CLAUDE.md`.

## Commands

```bash
npm run dev          # Dev server (Next.js)
npm run build        # Production build
npm run lint         # ESLint
npm test             # Unit tests (vitest)
npx vitest run src/lib/__tests__/config.test.ts   # One test file
npm run test:tz      # The whole Vitest suite under UTC, Chicago and Kiritimati (UTC+14); CI runs the last two
npm run test:e2e     # Playwright E2E (needs `npm run build` first)
npm run test:e2e:old-browser   # The wall in a real Chromium 85 (needs `npm run build` first)
npx playwright test --project=meta     # Coverage ratchets; run first when adding a module
npx playwright test --project=editor   # One surface's E2E specs
npm run test:shell   # The bash tests for scripts; the Vitest script tests run in `npm test`. Run both after editing a shell script
npm run docs:schema  # Regenerate website/content/generated/schema.json after editing config types, the module registry or an API route
```

Preflight gate before any commit: `npx tsc --noEmit`, `npm run lint`, `npm test` all pass.

## Tech Stack

Next.js 16 + React 19 (App Router), Tailwind v4, Zustand (editor state), @dnd-kit (editor drag-and-drop), Framer Motion (editor panels, plus the full-screen calendar's view switch and the meal planner's Today view; screen transitions use the View Transitions API in `ScreenRotator`), Vitest, Playwright. Path alias `@/*` maps to `./src/*`.

## Architecture

### Route groups (`src/app/`)
| Group | Path | Purpose |
|---|---|---|
| `(display)` | `/display`, `/display/[displayId]` | Fullscreen kiosk view. When the displays registry exists, `/display` renders the main display inline rather than redirecting (Chromium `--app` mode duplicates its window on a 307). |
| `(editor)` | `/editor` | Layout editor plus Settings. |
| `(remote)` | `/remote`, `/chores` | Phone remote and family surfaces (chores, lists, calendar, notes, meals, timers, photos). Manages data; the editor styles the display. `/chores` is the kid chore page, open on the LAN with no sign-in; its writes are `KID_VIEW_POST_ROUTES` in `src/proxy.ts`. |
| `(auth)` | `/login` | Authentication. |
| `(connect)` | `/editor/connect/google` | Where a Google Photos or Google Calendar (adding events) sign-in comes back to the hub. Home Screens' own Google apps are on by default (`src/lib/google-hosted.ts`); `HS_GOOGLE_HOSTED=0` turns them off and the page then 404s. Under `/editor` for the login gate, outside the editor layout. |
| `api/` | `/api/*` | One `route.ts` per endpoint. All external services (weather, calendar, stocks...) are proxied server-side to hold secrets and avoid CORS. |

### Code shared between surfaces
The same domain is often edited from two or three places: the editor, `/remote`, and sometimes the wall. What they share and what they must not is settled:

- **Rules go in `src/lib/<domain>-*.ts`** as pure functions: what a valid edit is, what an action does to the data, what an absent value means. `meal-settings.ts` and `meal-plan-actions.ts` are the worked examples, and `chore-form-presentation.ts` (still in `src/components/modules/chore-chart/`) is the older one. A rule written twice is the shape that lets a fix land on one surface and not the other.
- **Components both surfaces render go in `src/components/<domain>/`** (`family/`, `meals/`, `timetable/`), not inside `src/app/(remote)/remote/components/` where the editor cannot reach them.
- **Markup usually should not be shared.** The phone is touch-sized and inline-styled against the `remote` dictionary; the editor is not a touch surface, uses Tailwind, reads the `editor` dictionary, and its fields carry `data-field-id` for the settings search. One component serving both takes the styling system, density, dictionary and save model as parameters, which costs more than it saves. Share the rules underneath instead.

### UI building blocks
Each surface draws from its own shared pieces; a hand-written copy is how they drift. Reach for these first, and extend one rather than writing a near-copy.
- **Per surface**: the editor's pieces are listed in `src/components/editor/CLAUDE.md`, the phone's in `src/app/(remote)/CLAUDE.md`, the wall's in `src/components/modules/CLAUDE.md`.
- **Rules in `src/lib/`**: `formatTimeOfDay` (`timezone.ts`) for any time of day, `UNDO_WINDOW_MS` (`undo-window.ts`), `NO_VALUE` (`constants.ts`) for a missing value, `memberInitials` (one letter) / `getUniqueInitials` (where a dot stands alone with no name) and `memberInk` for ink on a person's colour (`family-avatar.ts`), `buildDeleteConfirm` and its Delete / Remove / Clear verb rule (`delete-confirmations.ts`), `settingsPlaceText` (`settings-route.ts`) for a "Settings > Calendar" path. Words follow `src/translations/GLOSSARY.md`.
- Guard tests enforce the drift-prone parts: `src/__tests__/{phone,editor,shared}-ui-guards.test.ts` (phone layers, colours and amber buttons; editor palette classes, full-screen layers and switches; spinners, text glyph icons and em-dashes in words on every surface), `src/__tests__/em-dash-everywhere-guard.test.ts` (no em-dash in comments, test names or scripts either), `src/__tests__/theme-token-names.test.ts` and `src/components/modules/shared/__tests__/wall-button-ratchet.test.ts`. Each failure names the piece to use; an allowlist entry needs a reason.

### API auth tiers
Every route under `src/app/api/` opens with one guard, usually through the `withAuth` / `withDisplayAuth` / `withMediaTokenAuth` wrappers in `src/lib/api-utils.ts` or a factory in `src/lib/route-factories.ts`, and picking the wrong one is the easiest security mistake to make:
- `requireSession` (`src/lib/auth.ts`, wrapped by `withAuth`): a logged-in editor or phone user. Rejects display bearer tokens. Use for anything that writes config or family data.
- `requireDisplayAuth` (`src/lib/auth.ts`, wrapped by `withDisplayAuth`; `withMediaTokenAuth` also accepts a signed `mt` token for bare `<video src>` URLs): a session cookie, the display key as a bearer token (for automations; a page is never given it), or the `hs-display` cookie of a wall that has been let in, with an optional trusted-IP bypass. Use for reads a wall display needs and the few writes it may make (tick a to-do, add to a list some card offers an Add row for, put a recipe on the menu while some meal card has planning on, add or change a calendar event once the household allows it, hide a calendar event and take that back within five minutes, change the colour of a calendar that is set up, leave a drawing or a short typed note on the notes board while some Notes card has that switched on, post status). Such a route narrows display access itself (a wall cookie, the key or an allowed-network caller): `hasEditorSession` tells a phone or editor apart from the wall. A route does not ask which display wrote: a per-display switch is enforced on the wall, and the hub checks only that some display may.
- Walls (`src/lib/display-walls.ts`, `data/display-walls.json`): one entry per wall browser, proved by the `hs-display` cookie (random id plus secret, SHA-256 stored), which names the browser and not a display. `admitWithoutAsking` (`src/lib/display-admission.ts`) is the one rule for who gets one with no click: no password, a page still holding the key or an existing display in the 30 days after the update or after a restore that brings the hub its first password (`startWindowAfterRestoredPassword`; the window lets in at most `WINDOW_WALLS_PER_DISPLAY`, six, per display, counted in `windowAdmissions` and never given back, and never takes back a wall a grown-up removed), the hub's own screen, an allowed network while `bypassAuth` (**Let displays on these networks in without asking**) is on (`wall-admission-facts.ts`). The `/display` pages check it on the server before rendering any layout (`wall-page-access.ts`), the heartbeat hands a cookie to a page already running without one, for `no-password` and `old-key` only (`wall-heartbeat.ts`), and everything else asks `POST /api/display/claim`, which leaves a stranger with a waiting cookie until a grown-up lets it in (`/api/display/walls`). The claim route also lets in, outside `admitWithoutAsking`, a wall that asked under a display name the hub did not know once a grown-up adds that display (`added`). A signed-in browser shows the wall on its sign-in alone and is never made a wall by itself.
- `requireAdoptedDisplay` (`src/lib/adopted-display-gate.ts`): presence in `config.displays` (or the id `main` before any displays exist), with no address check of its own; reaching the hub is the trust boundary. Used by the endpoints a Pi's shell scripts call without the display key: hardware stats and the kiosk bundle and bootstrap (display-only Pis), and power state (every kiosk Pi, the hub included, through `scripts/kiosk-power-agent.sh`).
- `requireSudo` (`src/lib/sudo-grant.ts`): for system actions (restart and reboot, WiFi, hostname, time zone). Answers 409 when the service account has no passwordless sudo, which the editor turns into a password prompt that repairs the grant. The upgrade pipeline makes the same check in its preflight and reports `needsSudoPassword`.
Proxy routes built with `cachedProxyRoute` are the exception to "opens with a guard": they declare `auth: 'display' | 'session'` on the factory config instead, so grepping for a guard clause will not find them.
`src/proxy.ts` sits in front of all of it: auth on/off, the IP allowlist, and rejection of cross-origin writes. Writes are default-deny there, but GET protection is a hand-maintained allowlist (`PROTECTED_GET_ROUTES`), so a meta ratchet requires every route to declare a posture one of those ways or name itself in `PUBLIC_ROUTES` with a reason. The IP allowlist exempts only `/login`, `/api/auth/status`, `/api/health` and `/api/system/ready`. The upgrade pipeline probes `/api/health` from the Pi itself to tell whether a release booted, and the display-only launcher probes it to learn whether the hub is up, so it stays public and allowlist-free and answers only version, build, schema, uptime, how it is installed and whether it can save, nothing about the household. `/api/system/ready` (`src/lib/readiness.ts`) is the pipeline's second question, whether the release can read the saved data: it answers check names only, and `finalize-deploy` puts the previous release back when a check that passed before the swap (noted by `prepare-deploy` in `.ready-before`) fails after it.

### Config schema migrations
`config.json` carries a schema version. `src/lib/migrations/` holds one `vN-to-vN+1.ts` per step from v5 on (v1 to v4 are inline in `index.ts`; the module walker is `src/lib/config-modules.ts`, which anything outside a migration that rewrites, removes or looks for modules uses too), each imported and appended to the `migrations` list in `index.ts`. `migrateUp` runs on every read and the latest version is derived from that list, so the file plus its list entry is the whole bump, apart from rerunning `npm run docs:schema`, the `"version"` in the website `configuration.md` example and the `"schema"` in the `/api/health` example in `api.md`, all of which `docs-schema.test.ts` checks. A change that makes an existing saved config read differently (a renamed, retired or reshaped field, a new meaning for an old value) needs a migration, not a read-time shim. A new optional setting whose absence keeps today's behaviour needs none, not even a version-only step. Plugin config shapes migrate through `src/lib/plugin-config-migration.ts`.

A config whose version is above the latest (saved by a newer release, or an older Docker image started over newer data) is read but never written: `writeConfig` and `updateConfigAtomic` refuse with `409 storage.newerData` (`savedByNewerVersion`). Separately, a write that fails because the data folder cannot be written or the disk is full becomes a `storage.*` refusal in `api-utils.ts` through `storageRefusal` (`src/lib/storage-health.ts`), which also feeds `/api/health` and the editor and phone notice.

Release schema markers, update floors and the upgrade pipeline's migrate step are described in `src/lib/migrations/CLAUDE.md`.

### Module system
Built-in module types plus runtime plugins, found through a registry. Adding a built-in module touches the places listed in `src/components/modules/CLAUDE.md`; the `meta` E2E project names the E2E ones still missing, and tsc and `npm test` name the rest.

Every `ModuleInstance` has three AND-combined visibility gates: `enabled` (toggle), `schedule` (day/time window) and `visibility` (conditions over the shared state bus). A `backgroundProvider` flag mounts a module hidden in `BackgroundProviderLayer` so its data loop survives screen rotation.

### Shared state bus
`src/lib/shared-state-store.ts` is a per-tab key/value bus. Producers are plugins (`publishState` / `clearState` via the SDK) and the host's own facts, published by `useHostStatePublisher` (`src/hooks/useHostStatePublisher.ts`), which `useSharedDisplayData` (`src/components/display/useSharedDisplayData.ts`) calls on the wall and `usePreviewData` (`src/components/editor/usePreviewData.ts`) on the editor canvas: calendar (`src/lib/calendar-state.ts`), weather including warnings (`src/lib/weather-state.ts`) and the notes board's counts (`src/lib/notes-state.ts`). `src/lib/provided-state-keys.ts` decides which host keys the editor offers (calendar keys need a calendar source, weather keys a location, warning keys a provider that sends warnings; notes keys are always offered). Any module can condition its visibility on keys through `ModuleVisibility` (screens use it too), a list of `VisibilityCondition`, a closed union of `state` / `numeric` / `time` / `and` / `or` / `not` with a `whenUnknown` fallback evaluated before the tree. Clears are tombstoned for a 15s grace window so producer restarts never blink modules. Displays post a bus snapshot with their heartbeat; the editor polls `/api/display/shared-state?display=<id>` to show live values next to condition inputs (`VisibilityConditionsSection.tsx`). The Text module renders `{<state-key>}` tokens (`src/lib/shared-state-template.ts`).

### Plugin system
A plugin is an IIFE bundle plus manifest loaded at runtime from `data/plugins/`, typed as `plugin:<moduleType>`. Plugins use `window.__HS_SDK__` and `pluginFetch`, which goes through `/api/plugins/proxy/[pluginId]` (SSRF hardening, 60 req/min, 240 for `localNetwork` plugins). A manifest `auth` field declares a host-run OAuth2 or Garmin SSO adapter (`/api/plugins/auth/*`); tokens live in `data/plugin-tokens/` and the proxy injects and refreshes them. The real SDK contract is the host's `PluginGlobals.tsx`, not the template typings. Plugin manifests may ship `translations` that register under namespace `plugin:<pluginId>`.

### Multi-display (hub and spoke)
`ScreenConfiguration.displays?: DisplayNode[]` is optional. Unset means single-display mode with `config.screens` as the source of truth, which is the default and not a legacy path: keep the word "legacy" for things that really are retired. When set, each `DisplayNode` (including `main`, a regular node that the editor's `addDisplay` seeds from the globals when the first display is added) owns its own `screens`, dimensions, transform and optional profiles. Each Pi polls `/api/display/commands?display=<id>` every 3 s and posts status; that drain is the wall's heartbeat, and its `revisions` (`src/lib/display-revisions.ts`) tell `useLiveConfig`, `src/lib/timer-session-store.ts` (which the timer takeover and every Quick Timer box share) and `useFetchData` (for the reads `display-heartbeat.ts` lists) when to fetch (`src/lib/display-heartbeat.ts`), and `library`, `calendar` and `meals` drive early re-reads through `src/hooks/useRevisionRefresh.ts`; per-display command queues, the in-memory heartbeat `statusMap` and viewport reports live in `src/lib/display-commands.ts` (`__default__` for legacy callers, `all` broadcasts). Wall-side requests go through `displayFetch` (`src/lib/display-fetch.ts`), which aborts after `DISPLAY_FETCH_TIMEOUT_MS` (15 s) so a network blip cannot fill Chromium's connections. Pictures, plugin bundles and plugin proxy calls pass `timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS` (60 s) themselves, and any new slow request must do the same; `timeoutMs: null` is only for a request that must stay open. Editor screen mutations go through `getActiveScreens` / `withActiveScreens` so edits target the selected display. `validateDisplays` enforces slug, uniqueness and size caps. Display-only Pis (`scripts/install.sh --display-only`) run a Chromium kiosk against the hub with no Node.

The Settings split into Defaults and Per display pages is described in `src/components/editor/CLAUDE.md`.

### Data files (`data/`)
Most files have a store in `src/lib/` named after them (`family.json` is `family-data.ts`, `chores.json` is `chore-data.ts`). What the names do not tell you:
- `config.json` (`src/lib/config.ts`): queued read-modify-write through `updateConfigAtomic`; the editor edits a copy in `src/stores/editor-store.ts` and saves with `PUT /api/config`.
- `earlier-saves/` (`src/lib/earlier-saves.ts`): the config as it was before each of the editor's last 20 stretches of editing (`PUT /api/config` only; saves less than ten minutes apart are one stretch, timed by `last-editor-save` beside them, and going back always keeps what it leaves), one file each, named for when it was saved and how much is in it. In no backup; `/api/config/saves` lists them and goes back to one.
- `chore-completions.json` also holds bonus-chore grabs and put-backs; `rewards.json` holds rewards, balances and redemptions.
- `meals.json`: one meal plan and its settings for `/remote` and every module instance, plus the family's meal ratings, one vote per person and recipe (rules in `src/lib/meal-ratings.ts`).
- `todos.json`: a `todo` module points at a `listId` and never carries items; the only door is `/api/todo/lists*`.
- `hidden-events.json` (`src/lib/hidden-events-data.ts`, rules in `src/lib/hidden-events.ts`): the events the family chose not to show, one day or every time. `/api/calendar` leaves them out of every answer; the calendar an event is on is never written. A hidden day is swept six weeks after its day.
- `day-notes.json`: `{ id, date, text }`, up to three per day, rules in `src/lib/day-notes.ts`, swept six weeks after the day on the next write.
- `notes.json`: the wall reads `/api/notes?live=1`; expired notes are kept a week for the phone's Gone group, then swept on the next write. A note drawn on the wall keeps its lines here in place of words (`drawing`, rules in `src/lib/note-drawing.ts`), never a picture file.
- `saved-notes/` (`src/lib/saved-notes-data.ts`): the keepsakes. `index.json` goes through the data transaction; each drawing's lines sit beside it as `<note id>.json`, written before the index names them and kept out of the journal, like the custom icons. `keepDrawings` absent means on: every drawing posted on the wall is copied in as it is posted, and nothing is ever dropped to make room (a full store stops taking copies). A saved note keeps `authorName` after its person is removed, the one store that keeps a name. In every backup as the `savedNotes` section, which a restore merges in and never replaces. A wall never reads it.
- `routines.json` (authored) and `timer-session.json` (the running session) share `src/lib/timer-data.ts`; displays derive countdowns from timestamps.
- `timetables.json` is revision-checked (409 on a stale save).
- `school-holidays.json` is a last-good OpenHolidays cache; which countries have school dates is read live, never listed in code.
- `display-walls.json` (`src/lib/display-walls.ts`): the wall browsers this hub has let in and when the changeover window began. In no backup on purpose, and a restore never brings walls back. When a restore gives a hub with no password its first password (a rebuilt hub getting its backup back) and the file has no window yet, the backup route calls `startWindowAfterRestoredPassword`, which starts the 30-day window at the restore: adopted displays that were off then come back by themselves, up to `WINDOW_WALLS_PER_DISPLAY` (six) per display, as after the update.
- `auto-backup-secrets.json` (mode 600): the backup password, the storage folder's sign-in, the private download link's token, and for backups kept away from home (`src/lib/away-backup.ts`, only on a hub started with `HS_REMOTE_ACCESS=1`) the recovery code and the switch that says each backup is sent. Routes say only whether each is set; the recovery code is answered when it is made, and again only to somebody signed in who types the sign-in password once more (`/api/remote-access/backups/code`); the password, the code, the switch and the storage folder travel inside a backup's locked keys, the link token never does. A backup sent away is locked on the hub first (`backup-seal.ts`), so the service holds nothing it can open.
- `grown-up-code.json` (`src/lib/grown-up-code-data.ts`, mode 600): the code's hash and salt, the secret unlocks are signed with, and the jobs it guards. Kept out of `config.json`, which every wall reads, and out of every backup, so a restore keeps the hub's own code.
- `remote-access.json` (`src/lib/remote-access-data.ts`, mode 600, only on a hub started with `HS_REMOTE_ACCESS=1`): this hub's link to the remote access service, either the code being waited on or the hub key. No route ever answers the key or the long code, and it is in no backup and never restored: a restored hub links again.
- `remote-helper/` (`src/lib/remote-helper-file.ts`, mode 700, made only when remote access is turned on): the remote access helper, a pinned cloudflared release (`src/lib/remote-helper-release.ts`) checked against its SHA-256 when fetched and again before every start, beside the one secret it is started with (`secret`, mode 600, handed over as a file and never returned by a route or logged). In no backup. `HS_REMOTE_HELPER_PATH` names a helper that came with the install, and nothing is fetched then. The hub runs it as its own child (`remote-helper-process.ts`), opens the remote door for it, and the order of turning on and what turns it off again are in `remote-access-line.ts`. The helper takes its routing from the service, so the hub reads that routing each time it asks the helper how it is doing (`remote-helper-routing.ts`) and stops, for good, a helper told to send visitors anywhere but the door.
- `icloud-accounts.json` holds CalDAV app passwords the API never returns. `icloud-albums.json` (`src/lib/icloud-album-keeper.ts`) keeps each shared album's items so a restarted hub shows them at once, but never a link; Apple's links die within minutes.
- `google-tokens.json` and `google-picker-tokens.json` (`src/lib/google-token-stores.ts`): a grant from Home Screens' own app carries `client_mode: 'hosted'`; `settings.googleApp` and `src/lib/google-app-choice.ts` decide which app signs in.
- `custom-icons/`: `index.json` goes through the data transaction; the `<hash>.webp` pictures beside it are written before the index names them and kept out of the journal.
- `plugins/` and `plugin-tokens/` (`src/lib/plugin-loader.ts`, `src/lib/plugin-auth.ts`) are kept apart so upgrades cannot wipe tokens. `plugin-member-tokens.json` (`src/lib/plugin-member-tokens.ts`, mode 600) holds each family member's own sign-ins for plugins with `auth.perPerson`, in one file so removing a person takes theirs along. Every backup carries the installed plugins' records, settings and files (`src/lib/backup-plugins.ts`); a plugin a restore could not put back is listed under `awaiting` in `plugins/installed.json` until it is installed or dismissed.
- `system-packages.json` is written only by `scripts/upgrade.sh` and `scripts/kiosk-update-privileged.sh`, never by the app.

Stores that take part in family changes or backup restore go through `src/lib/data-transaction.ts`, a reentrant per-root coordinator with a durable journal. Keep reference checks and their writes inside it, and make any new multi-file write path participate. The app is one process that serializes its own writes; there is no cross-process lock.

A route that removes a person, a group or a list runs the removal through `saveCopyBeforeRemoval` (`src/lib/auto-backup-run.ts`), which saves a copy first whether or not automatic backups are on; a new removal of family data does the same.

Every file that names a family member by id registers a `MemberReferenceDomain` in `src/lib/member-references/`: pure rules for what removing a person and restoring a backup mean for that file. Family deletion and restore walk that registry and nothing else, and `registry.test.ts` refuses a domain without a row exercising its policies. A new member-based store is added there before it ships.

### I18n
Locale lives in `GlobalSettings.locale` (BCP-47, default `en-US`), with optional `formattingLocale` for dates, times and numbers. Dictionaries are `src/translations/<locale>/{core,editor,modules,remote,weather}.json`; `src/i18n/manifest.ts` is the source of truth for registered locales. Server pages get a blob from `buildLocaleBlob`; client pages hydrate through `/api/i18n/[locale]`. A layout that passes `namespaces` without `blob` renders raw keys until the fetch lands.

### Other key files
- `src/types/config.ts`: every config type (ModuleType, ModuleInstance, ScreenConfiguration, GlobalSettings, DisplayNode); `src/types/plugins.ts` for plugin manifests
- `src/stores/editor-slices/`: editor actions by area (config, selection, modules, screens, settings, profiles, rules, displays, layout); history bookkeeping in `src/stores/editor-save.ts`
- `src/lib/weather/`: one file per provider behind a shared interface and factory; `src/lib/weather-providers.ts` is the one table of sources (ids, which need a key, what each sends) that the wall, editor, settings search and weather route all read
- `src/lib/google-calendar.ts`, `src/lib/caldav-calendar.ts`: calendar integrations
- `src/lib/display-filter.ts`: `filterConfigForDisplay`, `validateDisplays`, `getDisplayScreens`
- `src/lib/display-dispatch.ts`, `src/hooks/useDisplayId.ts`: every display command the wall's Display Control, the phone and the editor send (`self`, `all` or a display id)
- `src/lib/resolve-screen-duration.ts`: per-screen rotation duration with global fallback
- `scripts/reporter.sh` posts Pi hardware stats to `/api/display/hw-stats`, gated by `requireAdoptedDisplay` (presence in `config.displays`)
- `website/`: separate Next.js app for homescreens.dev (marketing plus Markdoc docs, a static export served as Cloudflare Worker static assets per `website/wrangler.jsonc`, build with `--webpack`); sidebar in `website/src/lib/docs-navigation.ts`
- `infrastructure/`: Cloudflare workers deployed with wrangler: `google-oauth-worker` (auth.homescreens.dev, holds the hosted Google client secrets and adds them to hub token requests) and `telemetry-worker` (the anonymous beacon)

## Testing

Unit tests are Vitest in `__tests__/` directories next to the code, `node` environment by default (component and hook tests opt into jsdom with a `// @vitest-environment jsdom` docblock), with `data/` and `public/` sandboxed by `vitest.setup.ts`.

E2E is Playwright, Chromium only, in `e2e/`, each worker on its own sandboxed production server so runs never touch the real data. `e2e/CLAUDE.md` has the sandbox, stubbing, seeding and coverage-ratchet rules.

## Working Conventions

- UI features are mockup-first: a real HTML mockup in `.claude/mockups/` (not committed), sign-off, implement, then audit the rendered result against the mockup.
- User-visible strings are kid-friendly plain language: no "admin", "permission", "enum", "backfill", or node/chromium jargon. Children use the chore chart and `/remote`; issue reporters are not developers.
- Member-based UIs must work with 5+ members: aggregate indicators, not per-member visuals.
- Placeholder content in unconfigured modules is intentional; never blank it.

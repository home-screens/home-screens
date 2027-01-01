---
title: Configuration
nextjs:
  metadata:
    title: Configuration
    description: Complete configuration reference for Home Screens.
    alternates:
      canonical: /docs/configuration
---

{% callout type="note" %}
**This page is a reference for power users.** Home Screens stores everything as JSON files, but you almost never need to touch them, the [editor](/docs/editor) manages all of this for you. This page exists to document the schema for scripting, external tooling, or debugging.
{% /callout %}

Home Screens stores all configuration as JSON files on disk. The main config file is `data/config.json`; a few feature-specific data files (meals, chores, rewards) live alongside it. There is no database, every file is read and written directly by the API with atomic writes (temp file + rename) to prevent corruption during power loss.

## Data files

| File | Purpose | API |
|---|---|---|
| `data/config.json` | Screens, modules, profiles, global settings, multi-display registry | `/api/config` |
| `data/earlier-saves/` | The config as it was before each of the editor's last 20 stretches of editing, one file each, named for when it was saved. In no backup | `/api/config/saves` |
| `data/saved-notes/` | The notes and drawings the family keeps: `index.json` lists them, and each drawing's lines sit beside it in a file named for the note. In every backup; a restore adds to it and never removes | `/api/saved-notes` |
<!-- unreleased: modules file -->
| `data/modules.json` | Optional, and never written by Home Screens: which modules and outside services this hub offers. See [Choosing which modules a hub offers](#choosing-which-modules-a-hub-offers). In no backup | (internal) |
<!-- /unreleased -->
| `data/secrets.json` | API keys for external integrations (weather, calendar, photos, etc.) | `/api/secrets` |
| `data/auth.json` | Password hash and session secret for editor authentication | (internal) |
| `data/display-walls.json` | The wall browsers this hub has let in (a SHA-256 of each one's `hs-display` cookie secret, the display it last showed and how it was let in), the ids of removed walls, when the changeover window began and how many walls it has let in per display. Mode 600. A file that is there but cannot be read fails closed: no wall is known and no window is open. In no backup, and a restore leaves it alone | `/api/display/walls` |
<!-- unreleased: phone app -->
| `data/phone-keys.json` | The phones signed in with the Home Screens app: a SHA-256 of each one's key, its name, whose it is, whether it is in kid view, what it wants to be told, where Apple or Google finds it, and the id of the account sign-in it came with. Also the ids of account sign-ins that may not come back, because a grown-up removed the phone or signed everyone out. Mode 600. A file that is there but cannot be read fails closed: no phone is known. In no backup, and a restore never brings a phone back | `/api/phones` |
| `data/phone-news.json` | The last day the signed-in phones were told that all chores are done, so they hear it once a day. In no backup | (internal) |
<!-- /unreleased -->
| `data/grown-up-code.json` | The grown-up code's hash and salt, the secret its unlocks are signed with, the jobs it guards and how long an unlock lasts. Mode 600, never sent to a browser, in no backup | `/api/grown-up-code` |
| `data/meals.json` | Meal library, weekly plan, checked-off grocery items, the family's meal ratings, <!-- unreleased: typed meals on the wall -->meals typed before without a recipe, <!-- /unreleased -->household meal settings | `/api/meals/data` |
| `data/family.json` | Shared family members, family groups, and legacy identity aliases | `/api/family` |
| `data/chores.json` | Chore definitions | `/api/chores/data` |
| `data/chore-completions.json` | Chore completion history (last 90 days) | `/api/chores` |
| `data/rewards.json` | Reward definitions, ticket balances, redemption history<!-- unreleased: ask a grown-up first -->, whether a grown-up is asked first and who is waiting for an answer<!-- /unreleased --> | `/api/rewards/data` |
| `data/google-tokens.json` | Google Calendar OAuth tokens | (internal) |
| `data/icloud-accounts.json` | iCloud account credentials (app-specific passwords) for calendar sync | `/api/icloud/accounts` |
| `data/todos.json` | Shared to-do lists (items, due days, people, repeats) | `/api/todo/lists` |
| `data/notes.json` | The family notes board: each note's text or drawing, who made it, pinned, important and when it comes down | `/api/notes` |
<!-- unreleased: hide an event -->
| `data/hidden-events.json` | Events the family chose not to show on the wall or the phone | `/api/calendar/hidden` |
<!-- /unreleased -->
| `data/day-notes.json` | Day notes: short lines for a day, up to three per day, drawn on that day in every calendar | `/api/day-notes` |
| `data/timetables.json` | School timetables: schools and bell times, the shared subject list, one week per person | `/api/timetables` |
| `data/school-holidays.json` | Last-good copy of the school and public holiday dates looked up for a region | `/api/timetables/holidays` |
| `data/routines.json` | Saved timer routines (the steps, not a running timer) | `/api/timers/routines` |
| `data/timer-session.json` | The one timer running right now, as a snapshot plus timestamps so displays can count down on their own | `/api/timers/session` |
| `data/google-picker-tokens.json` | Google Photos Picker tokens, kept separate from the Calendar tokens above | (internal) |
| `data/onedrive-tokens.json` | OneDrive photo sign-in tokens | (internal) |
| `data/backup-state.json` | Last-backup and last-dismissed timestamps behind the backup reminder | `/api/backup` |
| `data/auto-backups/` | The automatic backups kept on the hub, newest first, one file each (a zip when it carries pictures) | `/api/backup/auto` |
| `data/auto-backup-secrets.json` | The automatic backups' saved backup password, storage folder sign-in and download link. Never sent to a browser | `/api/backup/auto/secrets` |
| `data/port.conf` | Custom server port (preserved across upgrades) | (internal) |
| `data/plugins/` | Installed plugin bundles and manifests | `/api/plugins/*` |
| `data/plugin-tokens/` | Per-plugin account tokens from server-side auth adapters | `/api/plugins/auth/*` |
| `data/plugin-member-tokens.json` | Each family member's own plugin sign-ins, for plugins that keep one per person. Mode 600 | `/api/plugins/auth/*` |
| `data/plugin-secrets/` | Per-plugin secrets you enter yourself, kept outside `data/plugins/` because a plugin upgrade replaces that folder wholesale | `/api/plugins/secrets` |
<!-- unreleased: plugin storage -->
| `data/plugin-data/` | What plugins saved on the hub, a folder each: `data.json`, `images.json` and the pictures in `images/`. Deleted when the plugin is uninstalled | `/api/plugins/data`, `/api/plugins/images` |
<!-- /unreleased -->
| `data/custom-icons/` | The family's own icons: `index.json` lists them, and each picture sits beside it as a `.webp` named by its content | `/api/custom-icons` |

Chore definitions and chore completions are **two separate files**. Copying only `data/chores.json` leaves every completion (and therefore every ticket earned) behind.

Other files under `data/` are written and managed by the app and are not meant to be edited by hand: `backups/`, `thumbnails/`, `kiosk.conf`, `telemetry.json`, `background-cache.json`, `icloud-albums.json` (the list of pictures in each iCloud shared album, kept so a restarted hub can show them straight away), `weather-today.json`, `audit.log`, the update records (`auto-update-setting.json`, `auto-update-state.json`, `update-notification-state.json`, `upgrade-failed.json`, `restart-needed.json`), the automatic backup record (`auto-backup-state.json`), the Pi program records (`system-packages.json`, `system-package-holds`)<!-- unreleased: raspberry pi updates -->, the Raspberry Pi update records (`system-update.json`, `system-update.log`, `system-update-check.json`, `system-update-failed-kernel`)<!-- /unreleased -->, the change journal behind family and restore writes (`family-transaction.json`), and the records of the one-time move to a shared family list (`family-migration.json`, `family-migrations/`).

The main config is read via `GET /api/config` and written via `PUT /api/config`. If you have set an editor password, both endpoints require an `hs-session` cookie: `PUT` accepts nothing else, and `GET` also answers a display that has been let in, and the display key. Those two get every screen and module, but the web addresses of iCal and iCloud calendars come back empty, since a private calendar link works for anyone who has it. With no password set, authentication is off and both are open on your local network.

{% callout type="warning" %}
**Close the editor tab before hand-editing `data/config.json`.** The editor loads the whole config into memory when the page opens and writes the whole file back when you save, so any change you made on disk in between is silently overwritten. `PUT /api/config` works the same way; it replaces the file wholesale rather than merging your changes into it.
{% /callout %}

## API Keys & Credentials

API keys and credentials are managed through the editor UI under **Settings > API keys** and stored server-side in `data/secrets.json` via the `/api/secrets` endpoint. They are **not** stored in `.env.local` or in the config file.

Supported secret keys:

| Key | Used By |
|---|---|
| `openweathermap_key` | Weather (OpenWeatherMap provider), Air Quality |
| `weatherapi_key` | Weather (WeatherAPI provider) |
| `pirateweather_key` | Weather (Pirate Weather provider) |
| `metoffice_key` | Weather (Met Office provider) |
| `unsplash_access_key` | Background rotation (Unsplash) |
| `todoist_token` | Todoist module |
| `google_maps_key` | Traffic module (Google Routes) |
| `tomtom_key` | Traffic module (TomTom) |
| `google_client_id` | Google Calendar, only with your own Google app (TVs and Limited Input devices client) |
| `google_client_secret` | Google Calendar, only with your own Google app |
| `google_web_client_id` | Google Photos import and adding calendar events, only with your own Google app (web application client) |
| `google_web_client_secret` | Google Photos import and adding calendar events, only with your own Google app |
| `microsoft_client_id` | OneDrive photos in the Photo Slideshow and Full-Screen Photo Viewer (the Application ID of your own Microsoft app) |
| `immich_url` | Immich server URL (e.g. `http://192.168.1.50:2283`) |
| `immich_api_key` | Immich API key (Account Settings > API Keys; [which boxes to tick](/docs/backgrounds#immich-key)) |

## Environment variables

A few behaviors are set in the Home Screens service's environment rather than in the editor. Add them with `sudo systemctl edit home-screens` and then restart the service (see [Networking](/docs/networking#restrict-access-by-ip)), because upgrades rewrite the service file itself. `PORT` is the exception. In Docker, put them under `environment:` in the compose file and run `docker compose up -d` instead. Leave `PORT` alone there and change the first number under `ports:` (for example `8080:3000`), since the image's health check asks port 3000.

| Variable | Effect |
|---|---|
| `PORT` | The port the server listens on. Set it in `data/port.conf`, not with an override: `setup-system` writes it into the service file from there and the kiosk browser reads the same file, so an override alone leaves the screen on the old port. See [Networking](/docs/networking#custom-port-configuration) |
| `HS_GOOGLE_HOSTED=0` | Turns off Home Screens' own Google apps, so Google Calendar and Google Photos only sign in with a Google app you saved under **Settings > API keys** |
| `HS_GOOGLE_HOSTED_EVENTS=0` | Keeps Home Screens' own Google app to showing calendars: adding and changing Google events then needs a Google app you saved under **Settings > API keys**. iCloud calendars are not affected |
| `HS_DISABLE_AUTO_UPDATE=1` | Never installs updates on a schedule, whatever **Install updates automatically** says |
| `HS_DISABLE_TELEMETRY=1` | Never sends the anonymous usage report, whatever the setting says |
| `HS_TRUSTED_PROXIES` | Comma-separated proxy addresses whose forwarded client address is believed; see [Restrict access by IP](/docs/networking#restrict-access-by-ip) |
| `HS_ALLOWED_ORIGINS` | Other sites allowed to send changes to the API; see [Requests from other websites](/docs/networking#requests-from-other-websites) |
| `HS_NO_HUB_SCREEN=1` | Nothing counts as the hub's own screen, so no browser is let in as a wall just because it loads `/display` from the hub itself (a loopback address with no forwarding header). The Docker image sets it. Set it on a hub with no screen of its own, or one behind a proxy on the same machine that cannot send `X-Forwarded-For`; see [Which displays are let in](/docs/networking#which-displays-are-let-in) |
| `HS_PUBLIC_URL` | The address other devices reach Home Screens at, for example `http://192.168.1.20:3000`. Used for the phone links and codes shown when the editor or a wall is opened on the hub itself (`localhost`). A Raspberry Pi hub works this out by itself. A hub in Docker cannot, so set it there if you use the editor on the Docker computer itself |
<!-- unreleased: modules file -->
| `HS_MODULES_FILE` | The full path of a modules file that says which modules and outside services this hub offers. It wins over `data/modules.json`, and a hub whose file is missing or wrong does not start. See [Choosing which modules a hub offers](#choosing-which-modules-a-hub-offers) |
<!-- /unreleased -->
| `HOME_SCREENS_DIR` | Where an install that is not under `/opt/home-screens/current` lives, so updates and the data folder are found |

<!-- unreleased: modules file -->
## Choosing which modules a hub offers

A hub offers every module unless you tell it otherwise. One small file can take some away: a lobby screen with no chores or meals, an office that allows no sports scores, a network where the hub may only talk to the services you have approved.

Put the file at `data/modules.json` and restart Home Screens. It is read once, when the hub starts.

```json
{
  "version": 1,
  "modules": { "except": ["chore-chart", "fullscreen-chore-chart", "dad-joke"] },
  "sources": { "except": ["espn"] }
}
```

Both lists are optional, and each is one of two kinds:

| Kind | Meaning |
|---|---|
| `except` | Everything is offered but the names listed. Modules added by a later release are offered too. Start here |
| `only` | Nothing is offered but the names listed. A later release adds nothing until you add its name |

**`modules`** takes module types, as listed in the [Module reference](/docs/module-reference) (`clock`, `sports`, `chore-chart`). A plugin's module is `plugin:` and its type, and `plugin:*` stands for every plugin.

**`sources`** takes the outside services Home Screens can call:

| Names | What they are |
|---|---|
| `open-meteo`, `openweathermap`, `weatherapi`, `pirateweather`, `noaa`, `yr`, `smhi`, `metoffice`, `envcanada` | The weather sources. `openweathermap` is also where air quality comes from, and `open-meteo` is what finds a place's time zone |
| `librewxr`, `osm-tiles` | The rain map's radar and its map |
| `nominatim`, `ip-api` | Looking up a place by name, and guessing where the hub is |
| `espn` | Sports scores and standings |
| `yahoo-finance`, `coingecko` | Stocks and crypto |
| `zenquotes`, `icanhazdadjoke` | Quotes and dad jokes |
| `muffinlabs`, `wikipedia` | Today in History |
| `google-routes`, `tomtom` | Traffic |
| `todoist` | Todoist |
| `nager-date`, `openholidays` | Public holidays and school holidays |
| `youtube` | YouTube links in the Video module |
| `unsplash`, `nasa`, `art`, `icloud`, `onedrive`, `immich` | Picture sources |

A module that needs a service goes with it. Turn off `espn` and Sports and Standings are off too. Weather stays offered while at least one weather source is left, but the source a household already chose is never swapped for another: if that one is turned off, its weather cards show an error until somebody picks a different source under **Settings > Weather**. Calendars, the accounts a household signs in to (Google, iCloud, Microsoft, Mealie) and news feeds are not services in this list: turn off the module instead.

### What people see

- The module is not in the editor's list, and a layout or template brought in leaves its cards out.
- A card that is already on a screen is not drawn on the wall, and the wall asks the hub for none of its data. In the editor it is a box that says **Turned off on this Home Screens**, which can be removed. Its settings stay in `config.json`, so it comes back as it was if you offer the module again.
- The hub itself refuses: a request for something that is off answers `403` with `code: "module.notOffered"`, and the outside service is never called.
- With both chore modules off, Chores leaves the phone and the kids' page says it is turned off. The same goes for Meals (both meal modules), Notes (`notes`) and Lists (`todo`). Nothing the family saved is removed.
- Settings that no longer apply are hidden: a weather source's card, an API key's card, the Meals page.
- A plugin that is off cannot be installed. One that is already installed stays, with its settings, and is not loaded.

**Settings > System status** shows what the file turns off, and any name in it that this release does not know. A name that is not known is skipped, so a file can name a module from a newer release.

### When the file is wrong

A `data/modules.json` that cannot be read, or holds something other than the shape above, is ignored: the hub offers everything, and **System status** and the hub's log say what was wrong.

### A file the family cannot change

Whoever runs the hub can keep the file outside the data folder and name it in `HS_MODULES_FILE` (see [Environment variables](#environment-variables)). That file wins and `data/modules.json` is not read. Because somebody chose it on purpose, a hub whose file is missing or wrong does not start: it says why in its log and stops, so a limit is never dropped without anybody noticing.

<!-- /unreleased -->
## Schema

The configuration has the following structure:

- **ScreenConfiguration** contains a `version` number, a single **GlobalSettings** object, zero or more **Screen** objects, and zero or more **Profile** objects.
- Each **Screen** contains zero or more **ModuleInstance** objects.
- Each **ModuleInstance** has a **ModuleStyle** object, an optional **ModuleSchedule**, and a module-specific config object.
- Each **Profile** has an optional **ModuleSchedule** for auto-activation.

### Top Level

{% type-reference name="ScreenConfiguration" /%}

The `displays` field is opt-in. When it is undefined or empty, Home Screens runs in single-display mode and renders `screens` directly, this is the default for fresh installs and the unchanged behavior for any existing config that predates the multi-display feature. When `displays` is populated, each entry has its own owned screens, dimensions, and rotation; see [DisplayNode](#display-node-multi-display) below and the [Multi-display guide](/docs/multi-display) for the full multi-display flow.

### GlobalSettings

{% type-reference name="GlobalSettings" /%}

#### SleepSettings

{% type-reference name="SleepSettings" /%}

#### ScreensaverSettings

{% type-reference name="ScreensaverSettings" /%}

#### AlertSettings

{% type-reference name="AlertSettings" /%}

#### BackupReminderSettings

{% type-reference name="BackupReminderSettings" /%}

#### UpdateNotificationSettings

{% type-reference name="UpdateNotificationSettings" /%}

### WeatherSettings

{% type-reference name="WeatherSettings" /%}

### CalendarSettings

{% type-reference name="CalendarSettings" /%}

The family grid and free time views join `personSources` against `data/family.json`. Manage people under **Settings > Family** and their calendars under **Settings > Calendar > Whose calendars?** A calendar that no person claims is shared by the whole household. Legacy `people` records are preserved by the schema upgrade until the coordinated family migration folds them safely.

### ICalSource

{% type-reference name="ICalSource" /%}

### ICloudSource

{% type-reference name="ICloudSource" /%}

Account credentials (Apple ID + app-specific password) are **not** stored in the config file, they live in `data/icloud-accounts.json` and are referenced by `accountId`.

### TransitionEffect

{% type-reference name="TransitionEffect" /%}

### Screen

{% type-reference name="Screen" /%}

A screen's three gates (`enabled`, `schedule`, `visibility`) are AND-combined, like a module's: a screen takes part in the rotation only when it is enabled, its schedule window matches, and its visibility conditions are met. See [Screen-level scheduling](/docs/profiles#screen-level-scheduling) and [Screen-level conditions](/docs/profiles#screen-level-conditions).

#### BackgroundRotation

{% type-reference name="BackgroundRotation" /%}

#### PhotoSource

Where a stream of pictures comes from. A screen's rotating background, the Photo Slideshow and the Full-screen Photo Viewer all use it, as `photoSource`, so they offer the same sources. `kind` decides which other fields there are.

{% type-reference name="PhotoSource" /%}

#### BackgroundShade

{% type-reference name="BackgroundShade" /%}

### ModuleInstance

{% type-reference name="ModuleInstance" /%}

The three visibility gates (`enabled`, `schedule`, `visibility`) are AND-combined: a module renders only when it is enabled, its schedule window matches, and its visibility conditions are met. A module with `showOnEveryScreen` passes the same gates but is drawn once, above the rotating canvas, on every screen of its display rather than on its home screen alone. A module with `openButtonScreen` carries a button that opens that screen of the same display; a screen with `rotation: "opened"` never takes a turn and, once opened, goes back after its own `goBackAfterMs` of no touch (two minutes when unset, `0` to stay).

### ModuleSchedule

Controls when a module (or profile) is active based on day of week and time window.

{% type-reference name="ModuleSchedule" /%}

### ModuleVisibility

Shows or hides a module based on values published to the shared state bus. Most values come from plugins, via the SDK's `publishState`. Marking a plugin instance `backgroundProvider` keeps it publishing across screen rotation; the flag has no state-publishing effect on built-in modules, which do not publish anything of their own. Home Screens itself publishes small sets of built-in values that need no module on screen and survive rotation. `calendar.*` comes from the display's shared calendar fetch (next event, how many events today, whether something is on right now) whenever a calendar source is configured. `weather.*` comes from the default weather provider whenever a location is set:

- `weather.condition`: `clear`, `clouds`, `rain`, `drizzle`, `snow`, `thunderstorm`, `fog` or `wind`, read from the current hour
- `weather.temperature`: the current reading in the household's unit, whole degrees
- `weather.precip_chance_now`: chance of rain or snow this hour, 0 to 100
- `weather.precip_chance_next_6h`: the highest chance in the next six hours
- `weather.precip_chance_today`: the highest chance for the rest of today, on the display's calendar day, including the forecast's own figure for the day
- `weather.alert_active`: `true` while a weather warning that has not expired is in force, otherwise `false`
- `weather.alert_severity`: `minor`, `moderate`, `severe` or `extreme` for the most serious active warning, blank when there is none
- `weather.alert_title`: that warning's name, such as "Winter Storm Warning", blank when there is none

<!-- unreleased: the rest of 1.18 -->A chance key is `0` while the provider sends no chance of rain (Yr outside the Nordic countries, for one), although the weather cards leave the figure out there.<!-- /unreleased --><!-- until released: the rest of 1.18 -->A chance key is blank when the provider does not report one, which a numeric condition treats as not met.<!-- /until released --> Only Pirate Weather and NOAA send warnings, so the three warning keys appear in the key picker only while the household's default weather provider is one of those; on every other provider they are still published, with `weather.alert_active` at `false`, so a condition saved earlier keeps evaluating. Conditions follow Home Assistant-style semantics.

`system.*` says how the computer the display runs on is doing: Home Screens itself on its own screen (and on every screen while no displays are set up), or a display's own Raspberry Pi when it sends its readings. Every key is a whole number or a plain word, the same figures a [System Health](/docs/module-reference#system-health) card shows:

- `system.temperature`: the processor's temperature in the household's unit (Settings > Weather)
- `system.temperature_band`: `cool` (under 50 °C), `normal`, `warm` (from 70 °C) or `hot` (from 80 °C)
- `system.busy`: how hard the processor is working, 0 to 100
- `system.memory_used`: memory in use, 0 to 100
- `system.storage_free`: storage left, 0 to 100
- `system.power_ok`: `false` while the Pi says its power supply is too weak
- `system.attention`: `true` while something needs a look: too hot, slowing down for heat, weak power, or memory or storage nearly full
- `system.uptime_days`: whole days since the computer last started

A display that cannot share readings, such as a smart TV's browser, publishes none of them, and a computer without a temperature sensor leaves the two temperature keys out.

{% type-reference name="ModuleVisibility" /%}

#### VisibilityCondition

Each condition is one of these shapes, told apart by its `kind`:

{% type-reference name="VisibilityCondition" /%}

`sourceKey` references a published state key (plugin keys are prefixed `plugin:<id>:`, built-in ones are not). Conditions are edited visually in the module's **Conditions** section in the editor; the key picker lists the built-in values first, under **Built-in**, followed by the keys plugins declare in their manifest's `providesState` field or compute from their config via a `deriveProvidedKeys` export. Check the **Or equal to** box next to a numeric bound to make it inclusive. See the [Plugins guide](/docs/plugin-development#shared-state-and-visibility-conditions) for the publishing side.

Save-time limits: at most 32 conditions per module (leaves and groups combined) and 5 levels of `and` / `or` / `not` nesting, and a group condition must have at least one child. Exceeding any of these makes `PUT /api/config` fail with a 400 rather than saving.

### Profile

Named groups of screens that can be activated manually or on a schedule.

{% type-reference name="Profile" /%}

Profiles support overnight windows (e.g. 23:00–06:00). Scheduled profiles take precedence: at each tick the first profile in list order whose schedule matches, and that still resolves to at least one screen, wins. `settings.activeProfile` is the fallback used when no scheduled profile matches. If neither produces screens, all screens are shown.

### DisplayRule

A rule owned by a display: when its conditions come true, it takes an action. Rules reuse the `VisibilityCondition` tree and evaluator unchanged, but are edge-triggered: a rule fires only at the moment its conditions turn from false to true, never while they merely stay true, so a reboot or a restarting state producer never slams the display onto an alert screen for a condition that has been true for hours. Rules live under **Settings > Automation > Rules** and are per-display in multi-display setups.

{% type-reference name="DisplayRule" /%}

When multiple rules could fire at once, the first one in list order wins; reorder rules by dragging their cards. In multi-display setups, a rule can be copied to another display, since screens are per-display, a copied `showScreen` action arrives with its target screen cleared, ready to point at a screen on the new display.

Save-time limit: at most 64 rules per display. The `when` tree obeys the same condition and nesting limits as `ModuleVisibility` above.

### RuleAction

{% type-reference name="RuleAction" /%}

### DisplayNode (multi-display)

A named display device. Each display owns its own list of screens, designed at its own resolution and orientation. Used in multi-display deployments where one server drives multiple Pi displays. See the [Multi-display guide](/docs/multi-display) for the install and adoption flow.

{% type-reference name="DisplayNode" /%}

Like `screens`, the `profiles` field is owned by the display: owned profile `screenIds` reference the display's own `screens`, not the global pool. When the first additional display is added to a single-display install, the existing `config.profiles` and `config.settings.activeProfile` migrate onto the auto-created `main` display alongside its screens; subsequent displays start with `profiles: []` so they build fresh against their own screens. In multi-display mode profiles are always per-display, there is no "shared pool" escape hatch, because a pool profile's `screenIds` would silently diverge from each display's owned screens as soon as either one is edited.

`DisplayNodeSettings` is a subset of `GlobalSettings` that can be overridden per display. Nested objects (`sleep`, `screensaver`, `alerts`) are full-replacement, not deep-merged, override the whole object or omit it:

{% type-reference name="DisplayNodeSettings" /%}

Per-display location overrides (`latitude`, `longitude`, `locationName`, `timezone`) are intentionally **not** available: the weather, air-quality, and calendar API routes read location via `readConfig()` directly rather than through `filterConfigForDisplay`, so a per-display override would only affect client rendering while the upstream fetch still used the hub's coordinates.

Per-display dimension fields (top-level on the DisplayNode) override the equivalents nested inside `settings`. Per-display `settings` override the global `settings` on a per-key basis. Rotation is authoritative for canvas orientation: the hub sorts the (width, height) pair so the long edge points along the landscape axis when the rotation is `normal`/`180` and along the portrait axis when it's `90`/`270`.

**Validation rules** (enforced when the config is written):

| Rule | Limit |
|---|---|
| Display ID format | URL-safe slug, lowercase letters, digits, hyphens; must start with a letter or digit |
| Display ID length | ≤ 64 characters |
| Reserved IDs | `all` is refused, because the command endpoints use it to mean every display |
| IDs must be unique | Yes |
| Maximum displays | 64 per config |
| Maximum screens per display | 256 |
| Dimensions | Whole numbers from 320 to 16384 |
| Owned profile IDs | Must be unique within the display's `profiles` list |
| Owned profile `screenIds` | Must reference the display's own `screens` (not the global pool) |
| `activeProfile` references | When owned profiles are present, must be a member of `profiles`; otherwise must reference the global profile list |

### ModuleType

There are {% $stats.moduleCount %} built-in module types. Plugin modules use the `plugin:<name>` format.

{% type-reference name="BuiltinModuleType" /%}

### ModuleStyle

{% type-reference name="ModuleStyle" /%}

`title` and `titleFontSize` only apply to modules that render the standard card frame. Plugin modules and Display Control draw their content without the card, so a title strip can never appear on them, the editor hides the Card Title fields for those modules, and both keys are dropped from a plugin manifest's `defaultStyle` when a module is placed.

`fontFamily` stores a font registry **id**, not a raw CSS stack. The available ids are `inter`, `roboto`, `poppins`, `system-ui`, `playfair`, `lora`, `dm-serif`, `georgia`, `jetbrains`, `mono`, `bebas`, `caveat`, and `pacifico`. The fonts themselves are bundled at build time, so only these ids are guaranteed to load. A raw CSS stack is still accepted for backward compatibility, but anything the registry does not recognize is passed to the browser verbatim and will fall back to a system font.

## Module Configs

Each `ModuleInstance.config` object holds the fields for its module type. Those fields, with their defaults and allowed values, are documented one table per module in the **[Module Reference](/docs/module-reference)**: that page is the source of truth for module options, and the stored JSON matches it exactly.

## Shared data files

Several features deliberately keep their data **outside** `config.json`: the six below, and the timetables, routines and running timer listed in [Data files](#data-files). The per-module config holds display options only; the data itself lives in a shared file so every module instance stays in sync, and so a save from the editor can never clobber something changed from `/remote` or tapped on a display.

### data/meals.json

The meal library, weekly plan, grocery check-offs, the family's meal ratings, and household-wide planning settings, written atomically via `/api/meals/data`. Four narrower routes change one thing each in the same file: `/api/meals/plan/wall` (a recipe put on the menu from the wall), `/api/meals/grocery` (a grocery tick), `/api/meals/ratings` and `/api/meals/favorite`. With Mealie connected, `/api/mealie/plan` and `/api/mealie/shopping` keep their own small records here too. Settings live here rather than on each module so `/remote` and every meal-planner instance agree.

{% type-reference name="MealData" /%}

#### SavedMeal

Each entry in `savedMeals`:

{% type-reference name="SavedMeal" /%}

Each of its `ingredients`:

{% type-reference name="MealIngredient" /%}

`MealSettings` is edited from the `/remote` Meals tab so every meal module on every display stays consistent:

{% type-reference name="MealSettings" /%}

`timeFormat` is optional: when omitted (the default), meal times follow the household `GlobalSettings.timeFormat`; an explicit `'12h'`/`'24h'` wins everywhere meals are shown. Versions before this setting existed wrote `'12h'` into every file whether or not the user had touched the picker, so on first read after upgrading, a stored `'12h'` is treated as never-configured and removed once (a `timeFormatLegacyStripped` marker in the file keeps a later deliberate `'12h'` pick from being stripped again). A stored `'24h'` was always deliberate and survives as an explicit override.

Each `PlannedMeal` uses an ISO date string to support multi-week planning:

{% type-reference name="PlannedMeal" /%}

Old configs that used `day: number` (day-of-week index) are automatically migrated to ISO date format on first read.

### data/family.json

The shared household roster, edited under **Settings > Family** or `/remote` > Settings > Family. `/api/family` returns its members and groups and a revision required for writes; groups are edited through `/api/family/groups`.

{% type-reference name="FamilyData" /%}

Each entry in `members`:

{% type-reference name="FamilyMember" /%}

Chore identities survive migration and legacy restore by ID. Calendar identities are matched by ID or alias first, then by a unique normalized name. Existing rosters over 64 people and long legacy names are retained. The authoring API limits new additions to 64 people and new names to 40 characters.

### data/chores.json

Chore definitions, served by `/api/chores/data` and edited from the `/remote` Chores tab. Family members are read separately from `/api/family`.

{% type-reference name="ChoreData" /%}

{% type-reference name="ChoreDefinition" /%}

Completions live in a **separate** file, `data/chore-completions.json`, served by `/api/chores`:

{% type-reference name="CompletionsData" /%}

Each entry in `completions`:

{% type-reference name="ChoreCompletion" /%}

### data/todos.json

The family's shared to-do lists (see [Lists](/docs/lists)). Each list has a name, a colour, an optional start-fresh repeat, and its items with done state, due day and who it is for. A To-Do module only stores which list it shows, so editing a screen never touches a list and the same list can sit on any number of screens. The phone, the wall and the editor all write through `/api/todo/lists`.

### data/notes.json

The family notes board (see [Notes](/docs/notes)). Each note has its text, or the lines of a drawing made on the wall, who wrote it (or nobody), whether it is pinned or important, the **Show for** length it was given, and when it leaves the wall (`expiresAt`, or `null` for a note that stays). A Notes module stores only how it looks, never notes, so every board on every screen shows the same notes. Notes that came down stay in the file for 7 days for the phone's Gone group, then the next change clears them. The phone writes through `/api/notes`; the wall reads `/api/notes?live=1`, which leaves out the ones that came down, and posts drawings and short typed notes (200 characters at most, never pinned, important or kept for good) through the same route.

### data/day-notes.json

The calendar's day notes (see [Day notes](/docs/calendars#day-notes)): a list of notes, each with its own `id`, its day as `YYYY-MM-DD` and its words, up to three per day. Notes belong to the household, not to a calendar or a person, so every calendar on every screen draws the same ones unless its **Day notes** switch is off. A note is kept for six weeks after its day, then the next change clears it. The phone adds through `POST /api/day-notes` and changes or removes one note through `/api/day-notes/:id`; every calendar reads `/api/day-notes`.

<!-- unreleased: hide an event -->
### data/hidden-events.json

The events the family hid (see [Hide an event](/docs/calendars#hide-events)): a list, each entry saying whether it hides one day or every time, with the event's name, day and calendar so the list of hidden events can show them. Nothing is taken off the calendar the event is on. A hidden day is dropped six weeks after its day; one hidden every time stays until someone shows it again.

<!-- /unreleased -->
## Display Resolution Presets

In the editor you pick a resolution and an orientation separately: <!-- unreleased: the rest of 1.18 -->five presets, labelled **720p HD**, **1080p Full HD**, **1440p QHD**, **4K UHD**, and **iPad**, each with a Portrait/Landscape toggle that swaps the two dimensions. That gives ten combinations:<!-- /unreleased --><!-- until released: the rest of 1.18 -->four presets, labelled **720p HD**, **1080p Full HD**, **1440p QHD**, and **4K UHD**, each with a Portrait/Landscape toggle that swaps the two dimensions. That gives eight combinations:<!-- /until released -->

| Preset | Width | Height |
|---|---|---|
| Portrait 720p | 720 | 1280 |
| Portrait 1080p | 1080 | 1920 |
| Portrait 1440p | 1440 | 2560 |
| Portrait 4K | 2160 | 3840 |
<!-- unreleased: the rest of 1.18 -->
| Portrait iPad | 1080 | 1440 |
<!-- /unreleased -->
| Landscape 720p | 1280 | 720 |
| Landscape 1080p | 1920 | 1080 |
| Landscape 1440p | 2560 | 1440 |
| Landscape 4K | 3840 | 2160 |
<!-- unreleased: the rest of 1.18 -->
| Landscape iPad | 1440 | 1080 |
<!-- /unreleased -->

## Config Migrations

Config files include a `version` number. When the schema changes between releases, migrations in `src/lib/migrations/` automatically transform older configs to the current format on load. The current schema version is **{% $schemaVersion %}**.

Migration runs when the config is read and the result is written back to disk automatically, so `version` in `data/config.json` updates itself the first time newer code reads an older config. If a migration fails, the un-migrated config is returned as-is rather than falling back to defaults, so a bad upgrade can never quietly replace your setup with an empty one.

A config sent to `PUT /api/config` with an older `version` is brought up to date before it is stored, and the response carries the updated config (with its revision header). An editor left open across an update takes that answer in place of its own copy, so its next save is not refused as changed somewhere else.

Do not hand-edit `version`. A config marked with a version newer than the running code is read as it is and never written: `PUT /api/config` and every other settings write answer `409` with `code: "storage.newerData"`, `GET /api/health` reports `"storage": "newer-data"`, and the editor and the phone say so. Restoring an older backup or snapshot still works. There is no downgrade path.

## Validation CLI

Home Screens ships a standalone validator for `data/config.json` that you can run without starting the dev server. It checks the schema version, module types, screen and module structure, profile references, multi-display registry constraints, and settings bounds, then reports a typed list of diagnostics with colored output.

```bash
npm run config:check
```

A clean config exits with status `0` and a "Config is valid" summary. Any errors, unknown module types, duplicate screen IDs, profile references to non-existent screens, out-of-range display dimensions, etc., exit with a non-zero status and a list of diagnostic entries, making the CLI safe to wire into a pre-commit hook or CI step on a server that mounts `data/`. The same validation rules are exposed programmatically from `src/lib/validate-config.ts` if you want to reuse them from your own tooling.

## Backup & Restore

- **Save a backup** (under <!-- unreleased: the new backups page -->**Save a file to keep**<!-- /unreleased --><!-- until released: the new backups page -->**Save or restore a file**<!-- /until released --> in **Settings > Backups & data**) in the editor, or **Back up everything** in the remote's Settings sheet, downloads a backup (a zip when it carries pictures, otherwise JSON). The bundle contains your config, family, chores, chore completions, rewards, meals, routines, to-do lists, the notes board, day notes, school timetables and your installed plugins, plus your icons when **Include your icons** is on and your pictures and videos when **Pictures** is not set to **Leave them out**.
- **Restore from a file**<!-- unreleased: the new backups page --> (beside **Get something back** on the same page)<!-- /unreleased --> in the editor, or **Restore a backup** in the remote's Settings sheet, replaces everything the uploaded file carries; a section the file leaves out, such as the icons, is kept as it is
- **Automatic backups** save a backup on the hub by themselves on a schedule, keep the newest ones, and can send each one somewhere else ([details](#automatic-backups))
- A configurable **backup reminder** shows a toast in the editor and a banner on the remote when you haven't backed up recently (Settings > Backups & data)

Copying `data/config.json` on its own captures none of your chores, completions, meals, or rewards.

### Automatic backups

<!-- unreleased: the new backups page -->Click **Back up every night** at the top of **Settings > Backups & data** and Home Screens saves a backup on its own, with the pictures your screens use.<!-- /unreleased --><!-- until released: the new backups page -->Switch on **Back up by itself** under **Settings > Backups & data > Automatic backups** and Home Screens saves a backup on its own.<!-- /until released --> Nothing to remember, and no browser needs to be open. A new install starts with it on (every day at 3:00 AM, keeping the last seven, without pictures or keys) and with the backup reminder on. A hub set up before version 1.17 keeps both the way they were.

<!-- unreleased: the new backups page -->
Open **Schedule** on that page to change how it runs, or to switch **Back up by itself** off again:

<!-- /unreleased -->
- **How often**: every day, every week or every month, counted from the last backup that worked. A weekly backup lands on whichever day the first one was made.
- **Time**: pick a time when nobody is using the screens (3:00 AM to start with). A hub that was switched off at that time backs up as soon as it is on again.
- **Keep the last**: how many backups stay on the hub. Older ones are removed to make room. The backups saved before a removal (below) are counted on their own.
- **Pictures**: <!-- unreleased: the new backups page -->leave them out, only the ones your screens use, or everything in your picture library. A new install starts with them left out, and **Back up every night** puts in the ones your screens use. If you chose to leave them out before, and the hub still has backups, it keeps to that.<!-- /unreleased --><!-- until released: the new backups page -->leave them out (the default), only the ones your screens use, or everything in your picture library.<!-- /until released --> Pictures make every backup much bigger, and a card writes a little slower every time it is filled, so a weekly backup is plenty for pictures in most homes. If a backup with pictures would not fit, it is saved without them and the page says how much room they needed.
- **Include my keys and connected accounts**: your keys, always locked with a backup password, because these backups can leave your home. It needs an editor password (Settings > Security) and a backup password, which you choose once and Home Screens keeps on the hub. Until both are set, backups are saved without your keys and the page says so. Write the backup password down somewhere safe: you need it to put the keys back on another hub.

**Back up now** saves one straight away. <!-- unreleased: the new backups page -->Under **Get something back** each backup on the hub has<!-- /unreleased --><!-- until released: the new backups page -->Under **Backups on this hub** each backup has<!-- /until released --> **Download**, **Delete** and **Restore**. Restore works like **Restore from a file**, and the backup stays in the list afterwards. A backup with keys offers **Use the saved backup password**, so you do not have to type it.

Home Screens also saves one backup, without pictures, just before you remove a person or a group from the family or delete a list, whether or not automatic backups are on. It shows under <!-- unreleased: the new backups page -->**Get something back**<!-- /unreleased --><!-- until released: the new backups page -->**Backups on this hub**<!-- /until released --> marked **Before a removal**. A removal within ten minutes of another backup, from a removal or not, shares that backup as long as nothing else changed in between; add or change something first, and the removal saves a fresh one, so there is always a backup that holds what you removed. These backups are counted apart from **Keep the last**, so an evening of tidying up never pushes your daily backups out: each one stays for at least a week, up to 30 of them, and after a week the oldest go once there are more than **Keep the last**. Restoring one puts everything back to that moment, so anything changed since then is lost.

<!-- unreleased: a copy before a restore -->

A restore first shows when the backup was made and what is in it, and nothing changes until you confirm. Home Screens then saves a backup of how things are at that moment, without pictures, marked **Before a restore** in the same list and kept the same way. Your keys are in it only when **Include my keys and connected accounts** is on. If it cannot be saved, for example because the hub is out of room, nothing is changed and Home Screens asks whether to restore anyway, with no way back.

A restore never deletes a picture. If the hub has a different picture with the same name as one in the backup, yours stays in **Pictures & videos** with a number added to its name (`beach.jpg` becomes `beach-2.jpg`), and the page says how many were kept that way. A backup without pictures, **Before a restore** included, brings your screens back with the pictures the hub has now.

When the pictures on your screens are not in your automatic backups, the page says so, with an **Include my pictures** button.

<!-- /unreleased -->

If a backup does not work, the page says why and when it tries again: an hour later, up to three times a day. The editor shows a notice, and the family remote shows one too, saying to open Settings on a computer.

{% callout type="warning" %}
**A backup kept on the hub is lost if the hub's memory card fails.** Send each one somewhere else as well, with a storage folder or the private download link below. Until a copy has left the hub, the backup reminder keeps reminding you.
{% /callout %}

The backup password is kept on the hub, next to the keys it locks. That is on purpose: it protects the copy that leaves your home, not the hub itself.

#### Storage folder

A **storage folder** is a folder on your own storage that Home Screens sends each backup to. It can be either kind:

- **Network share**: a shared folder on a NAS, a Windows PC or a Mac. This is also called SMB, and almost every storage box offers it without extra setup.
- **WebDAV**: Nextcloud, ownCloud, or a Synology or QNAP with WebDAV turned on.

<!-- unreleased: the new backups page -->With automatic backups on, **Settings > Backups & data** has a **Storage folder** tile. Click **Set up** on it,<!-- /unreleased --><!-- until released: the new backups page -->Click **Set up**,<!-- /until released --> pick one, then fill in the address, **Name** and **Password**. Pasting an address of the other kind switches the choice for you. It is worth making a user on your storage just for Home Screens, one that can change files in that one place and nowhere else.

**Check it works** saves a small test file to the folder and removes it again. The folder keeps the same number of backups as the hub: Home Screens removes the ones it sent before once there are more than **Keep the last**. A saved password is only ever sent to the server it was typed for, so moving the folder to another server asks for the password again.

##### Network share

- **Share address**: type it the way your computer shows it, such as `\\nas.local\Backups` (Windows) or `smb://nas.local/Backups` (a Mac). Anything after the share is a folder inside it, such as `\\nas.local\Backups\home-screens`, and Home Screens makes that folder if it is not there. The share itself has to exist. If the name is wrong, **Check it works** lists the shares the storage does have, and clicking one puts it in the address.
- **Name**: on a work-style network, type it as `DOMAIN\name`.

Each backup is written under a temporary name and only takes its real name once all of it has arrived, so a send that was cut off never looks like a whole backup. Home Screens locks the connection when the storage offers it (SMB 3), and works with SMB 2 and newer.

| Storage | What to set up there | Share address |
|---|---|---|
| UniFi Drive (UNAS) | A shared drive, and a user (under **Admins & Users**) who can change files in it | `\\192.168.1.20\Backups`: the UNAS address, then the shared drive's name |
| Synology | **Control Panel > Shared Folder**, with **Read/Write** for the user | `\\nas.local\Backups` |
| TrueNAS | **Shares > Windows (SMB) Shares > Add**, on a dataset owned by the user (TrueNAS does not let `root` sign in over SMB) | `\\truenas.local\Backups` |
| Windows PC | Right-click the folder, **Properties > Sharing > Share**, and give the user **Read/Write** | `\\FAMILY-PC\Backups` |
| Mac | **System Settings > General > Sharing > File Sharing**, add the folder, and give the user **Read & Write** | `smb://Family-iMac.local/Backups` |

A network share is for inside your home. Never open it to the internet: most internet providers block it, and it was not made for that. For storage outside your home, use WebDAV with an address that starts with `https`. If your router keeps the storage on a separate part of the network from the hub (a separate VLAN or guest network), let the hub reach it, or Home Screens says it could not reach the storage.

##### WebDAV

- **Folder address**: the folder's WebDAV address. The folder must already be there.
- **Name** and **Password**: what you sign in to your storage with. Many storage boxes let you make an app password just for this.

Folder addresses for common storage:

| Storage | Folder address |
|---|---|
| Nextcloud | `https://cloud.example.com/remote.php/dav/files/taylor/Backups/` (Nextcloud shows yours in the Files app under **Files settings**) |
| Synology (WebDAV Server package) | `https://nas.local:5006/backups/home-screens/` (`http://nas.local:5005/...` inside your home) |
| ownCloud | `https://cloud.example.com/remote.php/webdav/Backups/` |

An address that starts with `http` sends your password without locking it on the way. That is fine inside your home; for storage outside it, use an address that starts with `https`. If your storage uses its own certificate (a Synology does until you give it one), Home Screens cannot check it and says so: use the storage's `http` address inside your home, or give it a proper certificate.

#### Private download link

<!-- unreleased: the new backups page -->Open **Private download link** near the bottom of **Settings > Backups & data**. <!-- /unreleased -->**Make a link** creates a secret web address another computer can use to fetch the newest backup. It suits a home server or storage box that runs its own schedule. Anyone with the link can download your newest backup, so keep it private. **Make a new link** stops the old one at once; **Remove link** stops it for good.

The link only ever hands out a backup that already exists, and any keys inside are locked with your backup password. It works from inside your home unless you have opened your hub to the outside, and your [network address rules](/docs/networking#restrict-access-by-ip) still apply to it.

Fetch it from a scheduled task on a NAS or any always-on computer at home. Send the secret part as a header, so it stays out of logs:

```bash
curl -fsS -H "Authorization: Bearer YOUR-LINK-SECRET" -OJ \
  --output-dir /srv/backups/home-screens \
  http://home-screens.local:3000/api/backup/latest
```

`-OJ` saves the file under the backup's own dated name, so each run adds a file rather than replacing the last one; tidy old ones with your storage's own rules. Tools that cannot send a header can use the address **Show link** gives, which carries the secret as `?token=`.

**Proxmox Backup Server.** It only backs up machines and containers, so give it something to back up: run the command above on a schedule inside a container or machine at home whose disk Proxmox Backup Server already backs up, for example from cron at 4:00 AM, an hour after the hub's own backup:

```bash
0 4 * * * curl -fsS -H "Authorization: Bearer YOUR-LINK-SECRET" -OJ --output-dir /srv/backups/home-screens http://home-screens.local:3000/api/backup/latest
```

The next backup of that container carries your Home Screens backups with it, to wherever your Proxmox Backup Server keeps them.

### Backing up your keys

By default a backup carries no keys at all. **This part needs an editor password** (Settings > Security): without one, anything on your network can ask the hub for your keys, and there is no way for it to tell you apart from anyone else. Until you set one, the checkbox below stays switched off.

In the editor, under <!-- unreleased: the new backups page -->**Save a file to keep**<!-- /unreleased --><!-- until released: the new backups page -->**Save or restore a file**<!-- /until released --> in **Settings > Backups & data**, there are two checkboxes:

- **Include my keys and connected accounts** adds your weather and map keys, your Google, iCloud, Immich and OneDrive sign-ins, your plugin logins, and your editor password to the file. Both boxes start unticked every time you open the page, so an accidental tick never becomes your standing default.
- **Protect them with a password** locks that part of the file. You choose the password, and you need it again to put the keys back.

A backup that carries keys is named `home-screens-backup-with-keys-<date>.json`, so you can tell it apart in a downloads folder.

There is no way to recover the password. If you lose it you can still restore the backup, choose **Restore without my keys** at the prompt, and everything except the keys comes back. Losing the password costs you the keys, not your setup.

Restoring a backup that includes your editor password signs you out, because the password on this device becomes the one from the backup. Sign in again with that password. If the backup also had network address rules turned on and this device isn't on the restored list, the rules are left switched off so you can't lock yourself out; turn them back on in Settings once you've added this device. Displays you have let in stay let in: that list (`data/display-walls.json`) belongs to the hub, not the backup, and so does the grown-up code. A restore that brings back the password on a rebuilt hub (one with no password before the restore and no 30 days started yet) starts the same 30 days the update gave, from the restore: the displays in the restored config that were off come back by themselves, up to six per display, with no **Let in** click (see [Which displays are let in](/docs/networking#which-displays-are-let-in)).

The remote control's Settings sheet has no password prompt. Restoring a key-carrying backup there restores everything except the keys and tells you so, finish that part in the editor.

{% callout type="warning" %}
**Keep a key-carrying backup private.** Without the password option, anyone who opens the file can use your accounts. With it, the keys are sealed and only your password opens them.
{% /callout %}

### Plugins in a backup

Every backup carries your installed plugins: the exact version of each one, where it came from, whether it is switched on, and its settings. That includes plugins you installed from a link or a file, so a dead download link does not cost you the plugin. Restoring onto a new Pi puts them back, and their saved logins come back too when the backup includes your keys. There is no switch for this and no size limit of its own: when your plugins are large, the backup page says how much they add. A plugin is left out only if it would make the file too big to restore (100 MB), and the backup tells you which one when it is saved. A restore never uninstalls a plugin that is already on the hub.<!-- unreleased: plugin storage --> What your plugins saved comes along too. Pictures they saved are only in a backup made with pictures.<!-- /unreleased -->

If a plugin could not be put back (a backup made before plugins were included, a plugin that was too big to fit in the backup, or one that needs a newer Home Screens than the one you restored onto), the restore tells you which, its cards say they need their plugin again, and **Plugins** in the editor lists it under **Plugins to install again**. The button next to it is **Install** for a plugin from the plugin list, **Install from its link** for one installed from a link, and **Install from file…** otherwise. Its settings from the backup come back with it. **Not needed** takes it off the list.

A backup cannot hold other programs you run next to Home Screens, such as a server one of your plugins talks to. Save those separately.

## Example

```json
{
  "version": 24,
  "settings": {
    "rotationIntervalMs": 30000,
    "displayWidth": 1080,
    "displayHeight": 1920,
    "latitude": 40.0150,
    "longitude": -105.2705,
    "timezone": "America/Denver",
    "weather": {
      "provider": "pirateweather",
      "latitude": 40.0150,
      "longitude": -105.2705,
      "units": "imperial"
    },
    "calendar": {
      "googleCalendarIds": ["primary"],
      "icalSources": [],
      "daysAhead": 7
    }
  },
  "screens": [
    {
      "id": "abc-123",
      "name": "Main",
      "backgroundImage": "/backgrounds/sunset.jpg",
      "modules": [
        {
          "id": "mod-1",
          "type": "clock",
          "position": { "x": 20, "y": 40 },
          "size": { "w": 1040, "h": 220 },
          "zIndex": 1,
          "config": {
            "view": "classic",
            "hourFormat": "inherit",
            "showSeconds": true,
            "showDate": true
          },
          "style": {
            "opacity": 1,
            "borderRadius": 12,
            "padding": 16,
            "backgroundColor": "rgba(0,0,0,0.4)",
            "textColor": "#ffffff",
            "fontFamily": "inter",
            "fontSize": 16,
            "backdropBlur": 12,
            "borderWidth": 1,
            "borderColor": "rgba(255,255,255,0.15)",
            "shadowSize": 8
          }
        }
      ]
    }
  ]
}
```

---
title: API Reference
nextjs:
  metadata:
    title: API Reference
    description: The Home Screens endpoints you call from scripts and home automation, and every endpoint with the access it needs.
    alternates:
      canonical: /docs/api
---

The editor, the remote and every display talk to the hub through its API under `/api/`. This page documents the endpoints you would call yourself from a script, a bookmark or a home automation system such as Home Assistant: [display control](#display-control), [chores](#chores), [meals](#meals), [timers](#timers), [notes](#notes) and [backups](#backups). Every other endpoint is listed under [All endpoints](#all-endpoints) with the access it needs. Those are the app's own plumbing, and the route file under `src/app/api/` is the reference for each one.

## Access

Most endpoints are protected, but **only once you set a password** in Settings > Security. On a fresh install with no password, every check described here does nothing and the whole API is open to anyone on your network. That is the default, and it is why the endpoints below say "requires a valid session" rather than "always requires a valid session".

There are three levels of protection:

| Level | What it accepts | Used by |
|---|---|---|
| Session | The `hs-session` cookie set by `POST /api/auth/login` | Endpoints that change settings or read credentials |
| Display | The session cookie, the display key as a bearer token, **or** the `hs-display` cookie of a display that has been let in | Everything a screen polls: config, weather, calendar, commands, chore data |
| Media | Display access **or** a signed `mt` token bound to one file | The routes that serve photos and videos into `<img>` and `<video>` tags |

Endpoints below that say "requires a valid session" are the first level. Endpoints that say "display access" are the second, and a browser session works for those too.

A display's own browser never holds the display key. Once it has been [let in](/docs/networking#which-displays-are-let-in) the hub gives it an `hs-display` cookie that page code cannot read, and that cookie is what its requests carry. It opens the display level only: a display can never read the key, the secrets or the editor's routes. The key is for your own scripts.

A few endpoints are open at every level on purpose, and each one says so where it appears: `POST /api/display/claim` (a wall page with no cookie asking to be let in; see below), `GET`/`POST /api/chores`, `POST /api/chores/grab`, `GET`/`POST /api/rewards`, `POST /api/rewards/goal`, `GET /api/rewards/ledger`, `GET /api/grown-up-code` and `POST /api/grown-up-code/unlock` (so the kid-facing `/chores` page keeps working when a password is set), `POST /api/auth/login`, `POST /api/auth/logout` and `GET /api/auth/status` (so anyone can sign in), `GET /api/plugins/registry`, `GET /api/system/build-id`, `GET /api/health`, `GET /api/system/ready`, `GET /api/i18n/<locale>` (the UI's words, needed before anyone signs in), and `GET /api/plugins/auth/callback`.

### Is the hub up?

`GET /api/health` answers from any device on your network, with or without a password, and the [IP allowlist](/docs/networking#restrict-access-by-ip) never blocks it (the only other endpoints it always lets through are `GET /api/auth/status`, which the login page needs, and `GET /api/system/ready` below). It says what is running and whether it can save, and nothing about your household:

```json
{"ok":true,"version":"1.15.0","build":"Xb2kQ7pL0sR4","schema":24,"uptime":864,"install":"device","storage":"ok"}
```

`uptime` is seconds since the hub started, `schema` is the newest settings format this release can read, `install` is `docker` when the hub runs from the Docker image and `device` otherwise, and `storage` is `ok` unless something is wrong with where the hub keeps its data: `cannot-write` when its data folder refuses, `full` when there is no room left, `password-unreadable` when it cannot open the file that keeps its password (nobody can sign in until the password reset command puts it right, see [Security](/docs/editor#security)), `newer-data` when the settings were saved by a newer version than this one (it shows them but will not change them), `not-kept` when a Docker container was started without a data folder, and `low-space` when less than 400 MB is free, which is what an update needs (saving still works). Home Screens uses this route itself: an update is only kept once the new version answers here, and a display-only Pi checks it before showing the connecting screen. It is also the first thing to try when a display is blank, see [Troubleshooting](/docs/troubleshooting#is-the-hub-running).

### Can the hub read its data?

`GET /api/system/ready` is open the same way and answers one more question: can this version read what your household has saved. It answers `200` with `{"ok":true}` when it can, and `503` naming what it cannot when something is wrong:

```json
{"ok":false,"failed":["config","data-files"]}
```

`config` means the saved settings (`data/config.json`) cannot be opened, are not valid JSON, or could not be brought up to this version. `data-files` means something else in the `data` folder cannot be opened by the account Home Screens runs as, which is usually a file left owned by `root` after a command run with `sudo`. The answer never names a file; the names are in the service log (`journalctl -u home-screens`) and in the diagnostics download. Whether the hub can save is not part of this answer; that is `storage` on `/api/health`.

An update uses it: it asks before it swaps versions and again once the new version is up, and if the new version cannot read something the old one could, it puts the old version back. Something that was already unreadable before the update never holds an update back.

### Using the display key

`GET /api/auth/display-token` returns the key (session required): 64 hexadecimal characters with no prefix, the same display key **Settings > Security** shows. It is made the first time it is asked for, whether or not a password is set, and setting, changing or turning off the password keeps it; `POST` to the same route makes a new one. Both answer `{ "displayToken": "...", "lastRefused": { "at": <ms>, "address": "192.168.1.40" } }`, where `lastRefused` is the last request turned away with a key that doesn't match since the hub started (`null` when there was none, `address` `null` when unknown). Send it as a header:

```
Authorization: Bearer <your display key>
```

For bookmarkable links, the `/api/display/*` routes also accept the token as a `?token=` query parameter, for example `/api/display/wake?display=kitchen&token=<your display key>`. That shortcut is scoped to `/api/display/*` and nowhere else; every other endpoint needs the header or the session cookie. Query tokens end up in browser history and server logs, so use the header wherever you can send one.

If you have listed networks under **Settings > Security > Allowed networks** with **Let displays on these networks in without asking** turned on, `GET` requests from those addresses clear display access with no token at all, bookmarked commands such as `/api/display/wake` included. A `POST` from those addresses still needs the token or a session cookie, except `POST /api/plugins/proxy/:pluginId`, which the password gate lets through and which then takes those addresses like any display read.

### Cross-origin writes

Every `POST`, `PUT`, `PATCH` and `DELETE` under `/api/` is refused with `403` when the request carries an `Origin` header that does not match the hub's own address. Browsers add that header to every cross-site request and page scripts cannot remove it, so a web page on some other site cannot make a browser in your house change your settings, even on an install with no password. Requests with no `Origin` header at all are allowed, so `curl`, Home Assistant, scripts and the per-Pi reporter are unaffected. `GET` and `HEAD` are never checked.

<!-- unreleased: modules file -->
On a hub with a [modules file](/docs/configuration#choosing-which-modules-a-hub-offers), a route that serves a module or outside service the file turns off answers `403` with `code: "module.notOffered"` and calls nothing outside. Every answer of `GET /api/config` carries the file in an `X-Hub-Offer` header, which is how a page learns what to leave out; a hub with no file sends no such header.
<!-- /unreleased -->

If you call the API from a page served somewhere else on purpose (a dashboard on another host, for example), list that page's origin in the `HS_ALLOWED_ORIGINS` environment variable of the Home Screens service, comma-separated. A full origin (`http://dashboard.local:8123`) or a bare host (`dashboard.local`) both work; the comparison is on the host.

---

## Display Control

Remote control endpoints for the kiosk display. The display polls for pending commands; the editor or any HTTP client can enqueue commands.

If you're scripting a display, a Home Assistant automation, a bookmark on your phone, the endpoints you want are [`/api/display/:command`](#get-api-display-command) (wake, sleep, next-screen, prev-screen), [goto-screen](#post-api-display-goto-screen), [brightness](#post-api-display-brightness), [sleep-override](#post-api-display-sleep-override), [profile](#post-api-display-profile), [module-enabled](#post-api-display-module-enabled) (show or hide one module), [alert](#post-api-display-alert), [module-command](#post-api-display-module-command) (next story on a news module, or [another week or month on a calendar](#calendar-commands)), [show-photo](#post-api-display-show-photo) (put a picture or video from the library on the screen), [show-recipe](#post-api-display-show-recipe) (open a recipe on the screen), and [hide-recipe](#post-api-display-hide-recipe) (take that recipe down again). For a ready-made Home Assistant package built on them, voice sentences included, see the [Voice Control guide](/docs/voice-control). The rest of this section documents the protocol the kiosk itself speaks and is marked **Client protocol** where it applies; you only need it if you're writing your own display client.

### Targeting a display (multi-display)

When the hub has more than one display registered, every display-control endpoint accepts an optional display target. There are two ways to provide it:

- **Query string**: append `?display=<id>` (works on GET and POST). Useful for bookmarkable simple commands like `/api/display/wake?display=kitchen`.
- **JSON body field**: `{ "displayId": "<id>", … }` (POST only).

Use the reserved word `all` as the display target to broadcast to every display that has checked in since the hub started, plus the default queue. Broadcast is allowed for command-enqueue actions (simple commands, brightness, sleep-override, alert, module-command, show-photo, show-recipe, hide-recipe) and rejected for read-only or mutate-config actions (status, profile, module-enabled). It is also rejected for goto-screen, even though that enqueues a command, because screen sets differ per display and a broadcast jump would be meaningless on most of them.

A command or a status read with no display target goes to the main display (the display with ID `main`, or the first one listed if none has that ID). On a single-display install, with no displays registered, it goes to that one display, so bookmarks and scripts written before you added a second display keep reaching the first one. The display's own calls (its command poll and its status report) are the exception: a display always names itself. See the [Multi-display guide](/docs/multi-display) for the full multi-display setup.

**Bookmarks need a token once you set a password.** Every endpoint in this section is protected at the display level, and a link you tap from your phone can't send an `Authorization` header. Add the display key to the link instead:

```
/api/display/wake?display=kitchen&token=<your display key>
```

Get the key from `GET /api/auth/display-token`. This `?token=` shortcut works on `/api/display/*` and nowhere else; anything outside that path needs the header or a signed-in browser session. With no password set, none of this is needed and the plain URL works.

### GET /api/displays

Read-only registry of all configured displays plus runtime heartbeat data the hub has collected from polling display-only Pis. Used by the editor's **Per display > All displays** page and by display-only Pis waiting for adoption. Display access.

The configuration behind this response is re-read at most every 1.5 seconds, so a change you just saved can take one poll cycle to show up here.

| Parameter | Type | Description |
|---|---|---|
| `id` | string | Optional. When provided, returns a minimal `{adopted, displayId}` shape used by display-only Pis to poll for adoption. Without `id`, returns the full registry. |

**Response (full):**

```json
{
  "displays": [
    {
      "id": "kitchen",
      "name": "Kitchen",
      "screenCount": 3,
      "activeProfile": "evening",
      "settings": { "rotationInterval": 30, "transitionEffect": "fade" },
      "displayWidth": 1080,
      "displayHeight": 1920,
      "displayTransform": "90",
      "lastSeen": 1709913600000,
      "viewportReports": [
        { "width": 1080, "height": 1920, "address": "192.168.86.187", "tabCount": 1 }
      ],
      "status": {
        "currentScreen": { "id": "abc-123", "name": "Main" },
        "displayState": "active",
        "activeProfile": null
      }
    }
  ],
  "unadopted": [
    { "id": "home-screens-hysd", "lastSeen": 1709913600000, "reportedViewport": { "width": 1920, "height": 1080 } }
  ]
}
```

**Response (`?id=kitchen`):**

```json
{ "adopted": true, "displayId": "kitchen" }
```

`settings` is that display's full set of [per-display overrides](/docs/multi-display): rotation interval, transitions, sleep schedule, screensaver, theme, alerts, and so on. It only contains the values that display actually overrides. `lastSeen` is `null`, rather than missing, for a display that has never checked in.

This endpoint is read-only, all writes go through `PUT /api/config` so undo/redo and validation stay consistent.

### POST /api/display/claim

What a wall page calls when its browser has not been let in. Open with no session, because the caller has nothing to prove itself with yet. **Body:** `{ "displayId": "kitchen", "width": 1080, "height": 1920, "again": true }`, all optional; `width` and `height` are the page's size, for the editor's list. **Response:** `{ "status": "in" }` with an `hs-display` cookie when the caller is let in at once (the hub's own screen, an allowed network with **Let displays on these networks in without asking** on, or one of your displays in the 30 days after the update, at most six browsers per display that way), or `{ "status": "waiting" }` with a cookie that opens nothing until someone clicks **Let in**. A display waiting under a name the hub does not know is let in when that display is added. A browser that was removed still holds its old cookie, and the 30 days never let it back in.

`{ "status": "in" }` comes with no cookie when there is no password, when the browser has already been let in, and when it is signed in. `again: true` says the page was told it is in, reloaded, and is asking again; if it carries no wall cookie at all the answer is `{ "status": "no-cookie" }`, meaning the browser did not keep the cookie it was just given. **Errors:** `400` for a `displayId` that is not a valid display id, `400` when the request does not come from a wall page (it needs an `x-hs-wall: 1` header or a `Referer` naming a `/display` page on the hub), and `429` past 90 asks a minute from one address.

### GET /api/display/walls

The displays that have been let in and the ones waiting, for the editor. Requires a valid session. **Response:** `{ "passwordSet": true, "windowOpen": false, "windowEndsAt": null, "showingCount": 2, "walls": [{ "id", "status": "in" | "waiting", "displayId", "address", "userAgent", "viewport", "lastSeenAt", "createdAt", "letInByItself", "hubScreen", "comesBack", "looksFamiliar" }] }`. `windowEndsAt` is when the 30 days end (after the update, or after a restore that brought the hub its first password), while they are running, else `null`. `letInByItself` marks a browser those 30 days let in on its first visit. `hubScreen` marks the hub's own screen: let in as it, or seen as it since. `comesBack` is `true` when **Remove** cannot keep the browser out: it is the hub's own screen, or it is on an allowed network while **Let displays on these networks in without asking** is on. Such a browser is let straight back in the next time it opens the wall, so Remove only clears its entry. `looksFamiliar` marks a waiting browser with the same address and the same browser description as one already let in: most likely that wall after its browser lost its cookie. With no password set every browser is let in, `walls` is empty, and `showingCount` counts the browsers seen in the last 10 minutes; with a password it counts the ones let in.

### POST /api/display/walls

Lets a waiting display in. Requires a sign-in made with the password. **Body:** `{ "action": "let-in", "id": "<wall id>" }`. **Response:** `{ "ok": true }`, `400` for any other `action`, or `404` "That wall is no longer waiting" when no browser has that id (a waiting browser is forgotten 10 minutes after it stops asking).

### DELETE /api/display/walls

Removes a display's browser: `?id=<wall id>`. Requires a sign-in made with the password. Its cookie is refused on its next request, and its next ask goes through [`POST /api/display/claim`](#post-api-display-claim) like any other browser's: the hub's own screen, and a display on an allowed network with **Let displays on these networks in without asking** on, are let straight back in; anything else waits for **Let in**, since the 30 days after the update never take a removed browser back. `404` for an unknown id; `500` with `code: "not_saved"` when the removal could not be written to disk (it holds until the hub restarts).

### POST /api/display/walls/keep

Keeps the browser that sends it as a wall, so it goes on showing after you sign out. Requires a real sign-in, so it answers 401 on a hub with no password. **Body:** `{ "displayId": "kitchen", "width": 1080, "height": 1920 }`, all optional; `width` and `height` are the page's size, for the editor's list. **Response:** `{ "ok": true }`, with an `hs-display` cookie when the browser had none.

### GET /api/display/commands

**Client protocol.** Returns and drains all pending commands from the queue. The display polls this endpoint every 3 seconds as its heartbeat, and every second while a phone has its Control page open on it. When its beats go unanswered for a minute (no reply at all, or a `502`, `503` or `504` from a proxy in front of the hub), the wall says **Can't reach Home Screens since** the last answer; any other reply, a refusal included, counts as the hub being there. Pass `?display=<id>` to drain a specific display's queue; without it the legacy default queue is drained.

**Response:**
```json
{
  "commands": [
    { "type": "wake" },
    { "type": "brightness", "payload": { "value": 50 } }
  ],
  "sharedStateWatched": false,
  "phoneWatching": false,
  "revisions": {
    "buildId": "Xb2kQ7pL0sR4",
    "plugins": "9f1c0a7e5d3b2c41",
    "config": "\"4e0f9a1c.America%2FChicago\"",
    "timer": "c02d6b19e8a4f7a0",
    "chores": "\"b1e7d05c9a3f28e64d0c7a19\"",
    "rewards": "\"7f20c4a9e15d3b86c0f94e2a\"",
    "notes": "\"5a0e93c1d7b2f468e1c09b3d\"",
    "dayNotes": "\"e4c1a07b93d25f86a0b7c3e1\"",
    "meals": "\"9d3b6e0a2c8f41d7b5e0a93c\"",
    "library": "mfh3k2a1.4",
    "calendar": "mfh3k2a1.0",
    "rotation": "mfh3k2a1.7"
  }
}
```

`revisions` says whether anything else on the screen changed: the running build (a new one reloads the page), the installed plugin list including plugin settings (`GET /api/plugins/installed`), the config (`config` is exactly the `ETag` that `GET /api/config?display=<id>` would answer with), the timer session (`GET /api/timers/session`), the chore history and rewards (`chores` and `rewards` are exactly the `ETag`s that `GET /api/chores` and `GET /api/rewards` would answer with), the notes board (`notes` is the `ETag` of `GET /api/notes`), and the day notes (`dayNotes` is the `ETag` of `GET /api/day-notes`). The display fetches each of those only when its value differs from the one it last applied.

`library`, `calendar` and `meals` speed up reads that keep their own polling. `library` moves when a picture or video is uploaded, imported, replaced, moved, renamed or deleted; `calendar` moves when a Google Calendar sign-in (on a TV-style code or the web sign-in for adding events) or disconnect changes what the hub can read; when the household switches between its own Google app and Home Screens' app on the API keys page; on every event added, changed or removed through [Calendar events](#calendar-events); on a config write that changes `settings.calendar.eventEntry`, `calendarOverrides`, `icalSources` or `icloudSources` (so a renamed or recoloured calendar shows in seconds); and on a restore (any journaled write of `config.json`). `meals` is the `X-Meals-Revision` header [`GET /api/meals/data`](#get-api-meals-data) answers with: it moves when `meals.json` changes (a meal saved, planned, rated, hearted or ticked) and when a save through Home Screens changes a plan kept in Mealie, but not for a change made in Mealie's own pages, which the meal cards' one-minute poll still picks up. Once a new value has held for a whole beat, the display re-reads its slideshow lists, its calendar or its meals at once instead of waiting for their next 10-minute, 5-minute or 1-minute poll, so a burst of uploads from a phone causes one re-read.

`rotation` moves whenever `GET /api/backgrounds/rotate` gives a screen a new rotating background (its interval passed, or **Refresh now** in the editor), and the display re-asks for its rotating backgrounds on the next beat instead of on its one-minute poll.

`library`, `calendar` and `rotation`, and the Mealie part of `meals`, are counters the hub keeps in memory, so a hub restart changes them once and every display re-reads. A value the hub could not work out is left out, and the display keeps what it has for it.

`sharedStateWatched` tells the screen whether anyone is currently watching its shared values in the editor. While it is `true`, the screen reports changes as they happen instead of waiting for its next 30-second heartbeat, so the editor sees live values; while it is `false`, it stays on the slower schedule. A display client that ignores this flag still works, it just never speeds up.

`phoneWatching` is `true` while a phone has its Control page open on this display. The display then polls this endpoint every second instead of every 3, so a tap on the phone shows sooner. A client that ignores it still works.

### GET /api/display/revisions

The `revisions` object from the command drain on its own, `{ "revisions": { ... } }`, without draining anything or counting as the display checking in. The editor's Preview window uses it to follow edits without taking the real display's commands. Display access.

### GET /api/display/status

Returns the last-known display status as reported by the display client. Accepts `?display=<id>` for the multi-display case; without a target, it returns the main display's status (or the one display's, on a single-display install). Before the first heartbeat arrives this returns `200` with `null`, because a display that has not reported yet is a normal state on a new install, not an error. `?watching=1` is what the phone's Control page adds: for the next 15 seconds the display is told `phoneWatching`, see [`GET /api/display/commands`](#get-api-display-commands).

**Response:**
```json
{
  "currentScreen": { "index": 0, "id": "abc-123", "name": "Main" },
  "screenCount": 3,
  "activeProfile": "evening",
  "profileScheduled": false,
  "displayState": "active",
  "timestamp": 1709913600000,
  "lastSeen": 1709913600000,
  "reportedViewport": { "width": 1080, "height": 1920 },
  "hwStats": { "piModel": "Raspberry Pi 5 Model B Rev 1.0", "cpuTempC": 52.1, "load1": 0.4, "memoryTotal": 4045000704, "memoryFree": 2100000000, "packages": { "chromium": "1:141.0.7390.54-1~deb12u1" }, "...": "see below" },
  "browserStats": { "viewportWidth": 1080, "viewportHeight": 1920, "userAgent": "...", "timezone": "America/Chicago" }
}
```

`currentScreen.index` is the screen's place in the rotation, or `-1` while the display shows a screen with no place in it (a rule takeover, or a screen that shows only when opened).


`activeProfile` is the profile whose screens the display is showing right now, or `null` when every screen rotates. While a scheduled profile's time is on, that is the scheduled profile and `profileScheduled` is `true`; the profile picked by hand (from [POST /api/display/profile](#post-api-display-profile) or the editor) takes over when the schedule ends.

`hwStats` is present only when the per-Pi reporter has posted to `/api/display/hw-stats`. `browserStats` is present once the display has sent at least one heartbeat from a modern client; older clients omit it.

### GET /api/display/shared-state

Returns the most recent snapshot of a display's [shared values](/docs/plugin-development#shared-state-and-visibility-conditions), the named values plugins publish and that modules can be shown or hidden by. The editor polls this while a visibility-conditions panel is open so it can show what each value currently is on the real screen.

| Parameter | Type | Description |
|---|---|---|
| `display` | string | Which display's snapshot to read. Without it, the main display's (or the one display's, on a single-display install) |

**Response:**
```json
{
  "entries": {
    "livingroom_motion": { "value": "on", "updatedAt": 1709913600000 },
    "front_door": { "value": "closed", "updatedAt": 1709913000000, "staleAt": 1709913500000 }
  },
  "reportedAt": 1709913600000,
  "providerHealth": {
    "home-assistant": { "ok": false, "message": "Can't reach Home Assistant", "since": 1709913000000 }
  }
}
```

An entry with `staleAt` is one whose publisher has let go of it: the last known value is kept for a short grace window so a plugin restarting doesn't make conditioned modules blink, and the editor badges it as no longer updating.

A display that hasn't reported yet returns `{ "entries": {}, "reportedAt": null }` rather than a `404`, because having no snapshot yet is a normal state while a screen is starting up, not an error. You'll get the same empty answer for a display that has stopped reporting for more than five minutes. `providerHealth` only appears when a plugin publishing these values is currently having trouble, and lists only the ones that are.

Polling this endpoint is also the signal that someone is watching. It marks the display as watched for the next 15 seconds, which turns on the `sharedStateWatched` flag in that display's next command drain and switches it to reporting changes as they happen. Stop polling and it drifts back to the 30-second heartbeat on its own.

### GET /api/display/:command
### POST /api/display/:command

Simple commands, bookmarkable via GET or scripted via POST. Supported commands: `wake`, `sleep`, `next-screen`, `prev-screen`, `reload`, `clear-alerts`. Pass `?display=<id>` or include `displayId` in a POST body to target a specific display; `?display=all` broadcasts.

**Response:** `{ "ok": true, "command": "wake" }`

### POST /api/display/brightness

Sets the display brightness.

**Body:** `{ "value": 50 }` (0-100)

**Response:** `{ "ok": true, "command": "brightness", "value": 50 }`

### POST /api/display/goto-screen

Jumps the display straight to a specific screen, the command behind "show the calendar" in the [Voice Control guide](/docs/voice-control) and the Display Control module's screen buttons.

**Body:** `{ "screen": "calendar", "displayId": "kitchen" }` (`displayId` optional)

`screen` is a screen **id or name**, matched against the display's own screens by id first and then by name, case-insensitively. A screen the display does not have answers `404 { "error": "No screen called \"Nope\" on this display" }`, a switched-off screen answers `409 { "error": "Night is switched off" }`, and a screen that shows only when opened answers `409 { "error": "Recipe book is outside its hours right now" }` outside its schedule, so a phone shortcut or an automation can show why nothing happened. Asking for a screen that is already up starts its **Go back after** time again. A screen in the rotation is jumped to; one outside it (a screen that shows only when opened, or one left out by the active profile) is shown the way a dock button shows it: for its **Go back after** time with a back chip, or for one turn. A screen that shows only when opened but is outside its own schedule or conditions right now is ignored on the display. Does **not** accept `all` as a target; an empty or missing `screen` returns `400`.

**Response:** `{ "ok": true, "command": "goto-screen", "screen": "calendar" }`

### POST /api/display/module-command

Pokes every module of one type on the display. The hub just relays it; the module decides what the action means. The news modules understand `next`, `prev` (move to the next or previous story or page), `details` (open the current story's summary), and `dismiss` (close it), so "next story" can be a voice command or a button. The calendars understand `next`, `prev` and `today`, described below. Broadcast with `?display=all` is allowed.

**Body:** `{ "module": "news", "action": "next", "displayId": "kitchen" }` (`displayId` optional; `module` is `news`, `fullscreen-news`, `calendar` or `fullscreen-calendar`; an optional `value` string or number is passed through)

**Moving a calendar to another week or month** {% #calendar-commands %}

`{ "module": "calendar", "action": "next" }` moves the calendar on the screen forward, `prev` moves it back and `today` brings it straight back. It works on a display with no touchscreen and whether or not **Tap an event to see details** is on, and it changes nothing that is saved.

- **How far one step goes** follows the view: a month on a month view, a week on a week view or an agenda, and the days it shows on a view of a few days.
- **Which calendars move:** `calendar` moves every Calendar and full-screen Calendar on the screen the display is showing. `fullscreen-calendar` moves only the full-screen ones. To move one calendar of several, put its module id in `value` (the `id` of the module in a layout you export from the editor).
- **It goes back to today on its own** a minute after the last command or touch, and the display does not move on to another screen in that minute. While it is away the calendar says which week it is showing.
- **How far it reaches:** eight weeks either way, or two months back and six ahead on a month view. A step past the end leaves the calendar where it is and it says how far it goes.
- **Views that do not move:** Up next and Free time are about right now and ignore these. So does the Multi-Month Calendar.

```bash
curl -X POST http://homescreens.local:3000/api/display/module-command \
  -H "Authorization: Bearer YOUR-DISPLAY-KEY" -H "Content-Type: application/json" \
  -d '{ "module": "calendar", "action": "next", "displayId": "kitchen" }'
```

`module` and `action` must be short lowercase names (letters, digits, `-`, `_`, `:`); anything else returns `400`.

**Response:** `{ "ok": true, "command": "module-command", "module": "news", "action": "next" }`

### POST /api/display/show-photo

Puts one picture or video from the library over the screen until its time is up or someone taps it, the same as **Show on the wall** in the phone's **Photos**. Broadcast with `?display=all` is allowed.

**Body:** `{ "file": "family/beach.jpg", "duration": 60, "displayId": "kitchen" }` (`duration` in seconds, optional, 60 by default, kept between 5 and 600; `displayId` optional)

`file` is the path inside the library, for example `family/beach.jpg`: the `file=` value in each link `GET /api/backgrounds` returns, not the link itself. Anything that is not a picture or video in the library returns `400`, and a file that is not there returns `404`. The hub works out the link itself, so a request can only ever show a file that is already in the library.

**Response:** `{ "ok": true, "command": "show-photo", "durationMs": 60000 }`

### POST /api/display/show-recipe

Opens one recipe on the screen, on the same recipe card a tapped meal opens, the same as **Show on the wall** in the phone's **Meals**. The card stays until someone closes it or nobody touches it for a while. A second recipe replaces the first. Broadcast with `?display=all` is allowed.

**Body:** `{ "mealId": "mealie:0f1e2d3c-4b5a-4968-8776-655443322110", "displayId": "kitchen" }` (`displayId` optional)

`mealId` is a Mealie recipe, written `mealie:` and then the recipe's id, or the `id` of one of your saved meals from [`GET /api/meals/data`](#get-api-meals-data). The hub looks the meal up itself, so a request can only show a recipe you have. An empty or malformed `mealId` returns `400`, and so does a saved meal with no ingredients or notes, since there is nothing to show. A recipe or meal that is not there anymore returns `404` with `"reason": "gone"`. When Mealie is the problem (not connected, not answering), the answer says so the way the [Mealie endpoints](#mealie) do, with a `failure` field. A display that was off when the recipe was sent skips it if it comes back more than ten minutes later.

**Response:** `{ "ok": true, "command": "show-recipe", "mealId": "mealie:0f1e2d3c-4b5a-4968-8776-655443322110" }`

### POST /api/display/hide-recipe

Takes down a recipe that [show-recipe](#post-api-display-show-recipe) put on the screen, the same as **Take it down** on the phone after **Show on the wall**. Send it to the same display the recipe went to. Broadcast with `?display=all` is allowed.

**Body:** `{ "mealId": "mealie:0f1e2d3c-4b5a-4968-8776-655443322110", "displayId": "kitchen" }` (both optional)

With `mealId`, only that recipe closes, so a recipe someone else sent since stays up. Without it, whatever recipe a phone put up closes. A display that is showing no recipe ignores it. A `mealId` that is empty or too long returns `400`.

**Response:** `{ "ok": true, "command": "hide-recipe" }`

### POST /api/display/sleep-override

Wakes the display and holds off the automatic sleep machinery, the sleep schedule, the dim schedule, and idle transitions, for a number of minutes. This is "keep the display on tonight": use it when you need a specific, longer duration. A plain `wake` during a scheduled sleep or dim window also holds the display awake, but only for the display's "After a wake-up, stay on for" setting (5 minutes by default). Holds only ever extend, a shorter wake never cuts an existing longer hold short. An explicit `sleep` command (or brightness `0`) cancels the hold early. Broadcast with `?display=all` is allowed.

**Body:** `{ "minutes": 480 }` (1 to 1440, anything longer than 24 hours is rejected with `400`)

**Response:** `{ "ok": true, "command": "sleep-override", "minutes": 480 }`

### POST /api/display/profile

Switches the active profile. Persists the selection to the config file. A scheduled profile still wins while its time is on, and the profile picked here takes over when it ends. Display access, so the display key is enough, same as the other command verbs, and a Home Assistant automation can switch profiles; the write only touches the active-profile pointer, the same value the display's own rules engine flips. Accepts `?display=<id>` or `displayId` in the body; does **not** accept `all` (profile switches are per-display).

**Body:** `{ "profile": "profile-id", "displayId": "kitchen" }` (`displayId` optional)

An unknown display returns `404 { "error": "Unknown display: <id>" }`, and a profile that display can't use returns `404 { "error": "Unknown profile: <id>" }`. The config is updated in one read-modify-write step, so switching a profile here can't wipe out an editor save happening at the same moment.

**Response:** `{ "ok": true, "profile": "profile-id", "displayId": "kitchen" }`

### POST /api/display/module-enabled

Shows or hides one module, the same switch as **Hide** and **Show** on a module in the editor. The change is saved to the config file, so a hidden module stays hidden until something shows it again, and displays pick it up within a few seconds. Display access, so the display key is enough and a Home Assistant automation can hide a module without the editor password; the display key cannot save the whole layout with `PUT /api/config`, so this is the way to do it. Does **not** accept `all` as a target.

**Body:** `{ "moduleId": "clock-1", "enabled": false, "displayId": "kitchen" }` (`enabled` optional, leave it out to toggle; `displayId` optional)

`moduleId` is the module's `id` from `GET /api/config`, under `screens[].modules[]` on a single display or `displays[].screens[].modules[]` once you have more than one. Without `displayId` the hub looks on every display; with it, only on that display's screens. `enabled` must be `true` or `false`, anything else returns `400` rather than toggling. An unknown module returns `404 { "error": "Unknown module: <id>" }` and an unknown display returns `404 { "error": "Unknown display: <id>" }`.

The config is updated in one read-modify-write step, so this can't wipe out an editor save happening at the same moment. An editor that is open with unsaved changes will say the layout was changed somewhere else when it next saves; choosing **Keep mine** there puts the module back the way the editor had it.

**Response:** `{ "ok": true, "command": "module-enabled", "moduleId": "clock-1", "enabled": false }` (`enabled` is the module's state after the call, which is how you read the result of a toggle)

### POST /api/display/alert

Shows an alert overlay on the display.

**Body:**
```json
{
  "type": "info",
  "title": "Alert Title",
  "message": "Alert message body",
  "duration": 10000,
  "icon": "bell",
  "dismissible": true
}
```

The `type` field accepts `info`, `warning`, or `urgent`; anything else quietly becomes `info` rather than failing. The `icon`, `duration`, and `dismissible` fields are optional. `duration` is in milliseconds; send `0` and the alert stays up until it is dismissed, whatever its type. Omit it and the display's default duration from **Settings > Screen > Alerts** applies; if that isn't set either, the per-type defaults kick in, 10 seconds for `info`, 30 seconds for `warning`, and `urgent` stays up until dismissed. At least one of `title` or `message` is required; send neither and you get `400 { "error": "title or message required" }`.

**In the address instead.** Every field except `displayId` can also be written into the address, for a sender that can call a URL but cannot write the body, such as a camera system's webhook: `title`, `message`, `type`, `duration`, `icon`, `dismissible` and `wake` (`true` or `false` for the last two), with `display` for the target. That form works as a `GET` too:

```
GET /api/display/alert?title=Someone+is+at+the+front+door&type=warning
```

When both are sent, a value in the body wins over the same one in the address. When the address carries a `title` or `message`, a body that is too large or is not JSON is ignored rather than refused, so a sender that attaches its own body to every call still gets its alert shown. A `GET` made by a page on another website is refused with `403`.

**A picture.** `image` in the body shows a picture with the alert: under the words on a tall screen, beside them on a wide one. It has to be the picture itself as a `data:image/jpeg;base64,...` address (`png` and `webp` work too), never a web address, and the whole body can be up to 1 MB. A picture that is anything else is left out and the alert is still shown.

**UniFi Protect.** A body shaped like Protect's webhook, `{ "alarm": { "name": "...", "triggers": [...] }, "timestamp": ... }`, is read for whatever the request does not say itself. With no title or message anywhere, the alarm's name is the title. With no message, the line under the title is the name or number plate Protect recognised (a trigger's `value`), or else what it saw, in the household's language, for the triggers `motion`, `person`, `vehicle`, `animal`, `package` and `ring`. `alarm.thumbnail`, which Protect sends when **Use Thumbnails** is on, is shown as the picture. See [Camera alerts from UniFi Protect](/docs/networking#camera-alerts-from-uni-fi-protect).

**Response:** `{ "ok": true, "command": "alert" }`

### POST /api/display/status

**Client protocol.** Reports the current display state. Called by the browser display client every 30 seconds (and on any state change). Goes through `withDisplayAuth`: a wall's browser is known by its `hs-display` cookie and never holds the display key; an automation calling this itself sends the key as a bearer token.

**Body:**
```json
{
  "displayId": "kitchen",
  "clientId": "tab-a1b2",
  "currentScreen": { "index": 0, "id": "abc-123", "name": "Main" },
  "screenCount": 3,
  "activeProfile": null,
  "profileScheduled": false,
  "displayState": "active",
  "timestamp": 1709913600000,
  "browserStats": {
    "viewportWidth": 1080,
    "viewportHeight": 1920,
    "userAgent": "Mozilla/5.0 ...",
    "timezone": "America/Chicago"
  },
  "sharedState": {
    "livingroom_motion": { "value": "on", "updatedAt": 1709913600000 }
  },
  "providerHealth": {
    "home-assistant": { "ok": false, "message": "Can't reach Home Assistant", "since": 1709913000000 }
  }
}
```

Required fields: `currentScreen` (object with `id` string), `displayState` (one of `active` / `dimmed` / `asleep`: anything else is rejected), and `timestamp` (number). `displayId` is the display-registry ID; omit it in single-display mode. `clientId` distinguishes multiple tabs reporting under the same display ID so the editor can surface "which tab is phantom-heartbeating."

`browserStats` is optional. When present, its `viewportWidth`/`viewportHeight` become the status's `reportedViewport`, the screen size the editor shows for the display and, for a display that is not added yet, the size the adoption form starts from. A page that sends no `browserStats` (the not-added-yet page) sends `reportedViewport` itself. Any `hwStats` field sent to this endpoint is silently dropped, hardware telemetry now posts to `/api/display/hw-stats` instead.

`sharedState` and `providerHealth` are both optional and both ride along on the heartbeat rather than having endpoints of their own. `sharedState` is this tab's snapshot of its [shared values](/docs/plugin-development#shared-state-and-visibility-conditions) and `providerHealth` reports any plugin currently failing to supply them. Neither is stored with the rest of the status; they go into their own store and come back out of [`GET /api/display/shared-state`](#get-api-display-shared-state).

**Response:** `{ "ok": true }`

### POST /api/display/hw-stats

**Client protocol.** Accepts a hardware-stats snapshot from a display Pi's bash reporter (`scripts/reporter.sh`, on a systemd timer). Adoption IS authorization: the endpoint is **not** wrapped in `withDisplayAuth` because the reporter runs on a separate Pi that can't reasonably carry a display bearer token. Instead, the `displayId` must appear in `config.displays` (or be the literal `main` in legacy single-display mode). The LAN is the trust boundary.

**Body:**
```json
{
  "displayId": "kitchen",
  "hwStats": {
    "piModel": "Raspberry Pi 5 Model B Rev 1.0",
    "cpuModel": "Cortex-A76",
    "cpuCores": 4,
    "cpuTempC": 52.1,
    "load1": 0.4,
    "load5": 0.3,
    "load15": 0.25,
    "throttled": { "raw": "0x0", "active": false, "underVoltage": false, "previouslyThrottled": false },
    "memoryTotal": 4045000704,
    "memoryFree": 2100000000,
    "diskTotal": 31000000000,
    "diskFree": 24000000000,
    "kioskUpdater": true,
    "kioskVersion": "1.13.0",
    "packages": { "chromium": "1:141.0.7390.54-1~deb12u1", "labwc": "0.8.4-1", "kanshi": "1.7.0-1", "wlopm": "0.1.0-1" },
    "packagesCheckedAt": "2026-10-10T03:12:00Z",
    "reportedAt": "2026-10-10T18:00:00.000Z"
  }
}
```

`packages` holds the installed versions of Chromium, labwc, kanshi and wlopm, and `packagesCheckedAt` when the Pi last looked for newer ones; both are `null` from a reporter that predates them. An unrecognized shape is refused with `400`.

**Response:** `{ "ok": true }`. Returns `403` with `Display '<id>' is not adopted` when the displayId isn't in the registry.

### POST /api/display/console-log

**Client protocol.** Uploads a batch of browser console entries for a display. Called by the kiosk in response to a `dump-console-log` command (which `/api/system/diagnostics` broadcasts before composing its bundle). Goes through `withDisplayAuth`.

**Body:**
```json
{
  "displayId": "kitchen",
  "entries": [
    { "level": "log", "message": "...", "timestamp": 1709913600000 },
    { "level": "warn", "message": "...", "timestamp": 1709913601000 },
    { "level": "error", "message": "...", "timestamp": 1709913602000 }
  ]
}
```

Entries are capped at 500 per request and messages at 2 000 characters each (longer messages are truncated). Only the three log levels `log` / `warn` / `error` are accepted; anything else is silently dropped.

**Response:** `{ "ok": true, "stored": 42 }`

### GET /api/display/kiosk-bundle

**Client protocol.** Serves a display-only Pi its shell layer (kiosk launcher, splash page, reporter, systemd units) so display-only Pis keep themselves up to date with the hub. The display-only Pi's `kiosk-update.sh` polls this endpoint hourly and on every Chromium start, verifies the checksum, and swaps files in place with a rollback copy. Uses the same adoption gate as `/api/display/hw-stats`: the `display` ID must appear in `config.displays`, and an unadopted display-only Pi gets a `403` that its updater treats as "no update".

| Parameter | Type | Description |
|---|---|---|
| `display` | string | The display-only Pi's display ID. Required. |
| `manifest` | string | Set to `1` to get the JSON manifest instead of the tarball |

**Response:** with `manifest=1`, `{ "version", "sha256", "restartAdvised", "files": [...] }`: `restartAdvised` is computed on the hub from the display's sleep state, so a display someone is looking at is never told to restart itself mid-evening. Without it, the deterministic `application/gzip` tarball itself. Returns `503` when the hub can't compose a bundle, which the display-only Pi reads as "try again later".

### GET /api/display/kiosk-bootstrap

**Client protocol.** Returns a one-shot shell script that puts a Pi installed *before* self-update existed onto the self-updating path. The editor surfaces the copy-paste line next to any display that has never reported its display-software version:

```bash
curl -fsS "http://<hub>:3000/api/display/kiosk-bootstrap?display=<id>" | bash
```

After it runs once, that Pi updates itself from `/api/display/kiosk-bundle` from then on. Same adoption gate as the bundle endpoint; because the response is piped into bash, errors come back as shell `echo`/`exit` lines rather than JSON.

### GET /api/display/power-state

**Client protocol.** Polled by the panel power helper in a Pi's kiosk session (`scripts/kiosk-power-agent.sh`): every 3 seconds while the screen is off, so a wake lights it at once, and every 15 seconds while it is on. Answers whether that display's screen should be powered right now:

```bash
curl "http://<hub>:3000/api/display/power-state?display=kitchen&applied=on"
```

```json
{ "power": "off" }
```

`off` only when all three hold: the display's sleep settings have **Switch the screen's power off too** turned on, its browser's last heartbeat said `asleep`, and that heartbeat is less than 90 seconds old. Anything else, including a display that has never reported, answers `on`, so a crashed browser always gets its screen back. The optional `applied` parameter (`on` or `off`) is the state the helper currently has set; the hub records it with the display's status so the editor can show whether screen power control is working. Same adoption gate as `hw-stats`; in single-display mode, `display=main` reads the hub's own display.

---

## Chores

### GET /api/chores

Returns chore completion records, the bonus chores someone has grabbed, and when each "when I put it back" bonus chore was last put back. Automatically purges entries older than 90 days. Public on the LAN with no authentication so the kid-facing `/chores` view works even when the editor password is set.

**Query:** `days` (optional, a whole number from 1 to 90) sends only that many days of history before today. Completions that still keep a "when I put it back" chore done, and grabs that still hold, come whatever their age, so today and this week look the same as with the whole history. The wall and the kids' page ask for `?days=31`, which covers a 30-day streak. Anything else is a `400`. `chores=1` (optional) adds the chore list as `chores`, its `choresRevision`, and the `family`: the phone and the kids' page send it so they notice a chore or a person another phone changed.

**Caching:** the answer carries an `ETag` and `Cache-Control: no-cache`, so a browser checks before reusing it. A request whose `If-None-Match` matches gets an empty `304`. The `ETag` is the same for every `days`, and changes when the chores, their settings or the completions are saved, when the household's day changes, or after an update. `GET /api/rewards` works the same way for the rewards, balances and redemptions.

**Response:**
```json
{
  "completions": [
    { "choreId": "chore-1", "memberId": "member-1", "date": "2026-03-08", "at": "2026-03-08T07:42:10.000Z"<!-- unreleased: the rest of 1.18 -->, "paid": 3<!-- /unreleased --> },
    { "choreId": "chore-2", "memberId": "member-1", "date": "2026-03-08", "status": "skipped" }
  ],
  "grabs": [
    { "choreId": "chore-9", "memberId": "member-2", "date": "2026-03-08" }
  ],
  "bonusResets": { "chore-10": "2026-03-01T18:00:00.000-06:00" },
  "today": "2026-03-08",
  "settings": { "grabLimit": 1, "grabHold": "day" }
}
```

`today` is the household's calendar day: today in the time zone set in Settings (the hub's own clock when none is set). Every chore route uses it, and the family remote, the kids' page, the wall and the card take it as their today, so a screen with a wrong clock or in another time zone still shows the household's day.

A completion with `"status": "skipped"` is a chore a grown-up marked "not today": it pays nothing and counts as neither done nor missed. `at` is when the entry was made; older entries do not have it.<!-- unreleased: the rest of 1.18 --> `paid` is how many tickets the chore paid when it was done, which stays the same when the chore's points change later. An older entry without it paid what the chore is worth now.<!-- /unreleased -->

### POST /api/chores

Toggles a chore completion. If the completion already exists for the given choreId + memberId + date, it is removed; otherwise it is added. Public on the LAN (no session required) so kids can mark chores done from the `/chores` view.

**Body:**
```json
{
  "choreId": "chore-1",
  "memberId": "member-1",
  "date": "2026-03-08",
  "direction": "complete"
}
```

The `date` field must be a real `YYYY-MM-DD` calendar date within the last 90 days. Future dates, invalid calendar dates (e.g. `2026-02-30`), and dates outside the retention window are rejected with `400`. <!-- unreleased: the rest of 1.18 -->Completing a chore credits the member's reward balance with what the chore is worth, and removing a completion takes back what that completion paid, even if the chore is worth something else by now. If<!-- /unreleased --><!-- until released: the rest of 1.18 -->Toggling a chore with a non-zero point value also credits or debits the member's reward balance; if<!-- /until released --> removing a past completion would drive the balance negative, the response includes `overspent` with the `memberId` and the new negative `balance`, and the client words the message in its own language.

`direction` is optional. Omitted, the call is the flip described above. Set to `"complete"` or `"uncomplete"`, the call only ever moves the chore in that direction and is a no-op when it's already there, so a repeated "mark it done" (a voice assistant, a retried request) can never accidentally un-complete a chore and take the points back. Any other value is rejected with `400`.

Only a chore the household has can be ticked; any other `choreId` returns `404`. A tick already saved for a chore that was removed since can still be taken off.

**Response:**
```json
{
  "completions": [ ... ],
  "changed": true,
  "rewards": { "rewards": [ ... ], "balances": { "member-1": 122 }, "redemptions": [ ... ] },
  "overspent": { "memberId": "member-1", "balance": -2 }
}
```

The response also carries `grabs` and `bonusResets`, as `GET` does.

Ticking a **bonus chore** follows its rules. The person must be someone it is open to. An up-for-grabs chore can be finished once each time it comes round, and only by whoever grabbed it, if anyone has. A refusal is a `409` with a `reason` (`not-yours`, `taken` or `grabbed`) and, for `taken` and `grabbed`, the `memberId` who has it. An everyone-can chore already done this time round is a no-op (`changed: false`). A bonus chore is also refused (`not-today`) on a day it does not show up, and a tick for any day of the round someone is holding today is refused while they hold it. A refusal carries `completions`, `grabs` and `bonusResets` as they stand. Finishing an up-for-grabs chore in today's round ends its grab; ticking an earlier round (yesterday's daily chore) leaves today's grab alone; un-ticking one that finished the person's own grab today gives the grab back, unless they now hold as many grabs as the household allows, when it goes back up for grabs. A completion that finished a grab carries `endedGrab`, the date of that grab, and an un-tick hands the grab back with that same date. Ticking a chore marked "not today" replaces the mark.

An un-tick that would go ahead can be guarded by the [grown-up code](#grown-up-code): without a session or a live unlock it answers `403` with `needsGrownUpCode: true` and `action: "untick"`, and nothing is written.

`changed` reports whether this call actually flipped anything, `false` means the directional request found the chore already in the requested state (and no points moved). `rewards` is the full updated reward state and is included <!-- unreleased: the rest of 1.18 -->whenever the call moved any points, so the client doesn't have to re-fetch `/api/rewards`. It is omitted otherwise.<!-- /unreleased --><!-- until released: the rest of 1.18 -->whenever the toggled chore is worth more than zero points, so the client doesn't have to re-fetch `/api/rewards`. It is omitted for zero-point chores.<!-- /until released --> `overspent` is only present in the deficit case described above.

### GET /api/chores/today

Returns the **resolved** per-member chore list for one day, who actually owes what, with rotation (daily/weekly/schedule grids) and frequency rules already applied server-side, plus each chore's completion state. This is what the chore chart renders; use it instead of re-deriving assignments from `/api/chores/data`. Powers the "what chores does Alice have left?" question in the [Voice Control guide](/docs/voice-control). Display access.

| Parameter | Type | Description |
|---|---|---|
| `date` | string | Optional `YYYY-MM-DD`. Defaults to today (hub-local). Invalid or impossible dates return `400`. |

**Response:**
```json
{
  "date": "2026-08-03",
  "members": [
    {
      "id": "member-1",
      "name": "Alice",
      "chores": [
        { "id": "chore-1", "name": "Make bed", "points": 2, "timeOfDay": "morning", "completed": true }
      ]
    }
  ]
}
```

Every member appears, including those with no chores that day (empty `chores` array). A chore marked "not today" for someone is left out of their list.

Bonus chores are owed by nobody, so they are not in any member's list. They come in their own `bonus` array: each has `id`, `name`, `points`, `kind` (`up-for-grabs` or `everyone-can`) and `openTo` (member IDs). An up-for-grabs one has `state`: `{ "status": "open" }`, `{ "status": "grabbed", "memberId": ... }` or `{ "status": "done", "memberId": ..., "date": ... }`. An everyone-can one has `doneBy`, the member IDs who have done it this time round.

### POST /api/chores/grab

Grabs an up-for-grabs bonus chore for someone, or lets their grab go. Public on the LAN like `POST /api/chores`, so the kids' page and the wall can grab. A grab is always for the hub's today, whatever day the asking screen thinks it is.

**Body:** `{ "choreId": "chore-9", "memberId": "member-2", "action": "grab" }` (or `"action": "let-go"`). A new grab is the only one on its chore.

A grab is refused with `409` and a `reason`: `not-bonus` (not an up-for-grabs chore), `not-yours`, `not-today` (it does not show up today), `taken` or `grabbed` (with the `memberId` who has it), or `limit` (the person already holds as many as the household allows; only chores that show up today count). A refusal carries the current lists, like a tick's. Letting go works for anyone's grab. **Response:** `{ "completions": [...], "grabs": [...], "bonusResets": {...} }`.

### POST /api/chores/skip

Marks a chore "not today" for some of the people who have it that day, or takes the mark away. Requires a valid session. **Body:** `{ "choreId": "chore-1", "memberIds": ["member-1"], "date": "2026-03-08", "skipped": true }`. The date must be within the last 90 days, and everyone listed must have the chore that day (a bonus chore is refused). Someone who already did the chore that day keeps it done. **Response:** as `POST /api/chores/grab`.

### POST /api/chores/put-back

Opens a done "when I put it back" bonus chore up again. Requires a valid session. **Body:** `{ "choreId": "chore-10" }`. The completions that paid for it stay; they just stop counting. **Response:** as `POST /api/chores/grab`.

### PUT /api/chores/settings

Saves the household chore settings. Requires a valid session. **Body:** `{ "grabLimit": 1, "grabHold": "day" }`. `grabLimit` is how many up-for-grabs chores one person can hold at once: `1`, `2`, `3`, or `0` for no limit. `grabHold` is how long an unfinished grab lasts: `day` (until the end of the day) or `until-back` (until the chore comes back). Anything else is answered with `400`. **Response:** `{ "settings": {...} }`.

### GET /api/chores/data

Returns `{ "chores": [...], "settings": {...}, "revision": "..." }` from `data/chores.json`. Display access. `settings` are the household chore settings (see `PUT /api/chores/settings`); the `revision` covers the chore list only. A save has to quote the `revision` back. Each definition contains `id`, `name`, `emoji`, `points`, frequency fields, `assigneeIds`, an optional `assigneeGroupIds`, rotation and, for a scheduled chore, a `schedule` map of member ID to days plus an optional `groupSchedule` map of group ID to days. A bonus chore carries `bonus: { "claim": "first" | "each", "comesBack": "daily" | "weekly" | "manual" }` and is always `frequency: "daily"` and `rotation: "fixed"`; a save that breaks that is refused with a `400`. A save is refused with a 400 when a `groupSchedule` row names a group that is not in the chore's `assigneeGroupIds`. Member IDs and group IDs refer to the `members` and `groups` returned by `/api/family`. `GET /api/chores/today` already expands groups for you.

### PUT /api/chores/data

Replaces the chore definitions. Requires a valid session. Send `{ "chores": [...], "revision": "..." }` with the revision the edit started from; a save without one is answered with `400`. An empty replacement of non-empty chore data requires `force: true`. Payloads containing the former `members` field are rejected with a refresh-required error; use `/api/family` for family edits. Assignments must refer to current family members and groups; one that does not is answered with `409`. A list built from an older copy is also answered with `409`, with `reason: "revision"` and the current list, so reload and apply the change again.

**Response:** The saved `{ "chores": [...], "revision": "..." }`, where `revision` is the one to quote on the next save.

---

<!-- unreleased: ask a grown-up first -->
## Asking a grown-up first

With **Ask a grown-up first** on, `POST /api/rewards` from anyone who is not signed in asks for the reward instead of taking it. The answer then has `asked: { "id" }` next to the numbers. The tickets are set aside at once, so `balances` has what can still be spent. `GET /api/rewards` has `askFirst` and `requests`, each with `id`, `rewardName`, `emoji`, `cost`, `memberId`, `memberName`, `askedAt` and `status` (`waiting`, `yes` or `notYet`). A request nobody answers for seven days ends, and its tickets go back.

### PUT /api/rewards/ask-first

Turns it on or off. Session required. **Body:** `{ "on": true }`. **Response:** `{ "askFirst": true }`. Requests that are waiting can still be answered after it is turned off.

### POST /api/rewards/requests/[id]

A grown-up's answer. Session required. **Body:** `{ "answer": "yes" }` or `"notYet"`. **Response:** the `request` and the numbers after it. Of two different answers the first one counts: the other gets `409` with `rewards.alreadyAnswered`, and a request that has ended gets `404` with `rewards.requestGone`. Both carry the current numbers.

---

<!-- /unreleased -->
## Grown-up code

An optional four-number code that keeps little hands off the bigger jobs. The wall, the kids' `/chores` page and a phone that is not signed in ask for it before any job the household ticked under **Settings > Family**; a signed-in session is never asked. It is a speed bump, not a lock: the password is the lock. The code is kept hashed in `data/grown-up-code.json` and is never sent anywhere.

The jobs, as the API names them: `redeem` (spending tickets), `untick` (unticking a chore), `todoist-close` (closing a Todoist task), `calendar-remove` (removing a calendar event), `calendar-change-series` (changing every day of a repeating event) and `menu-change` (planning a meal from the wall). A first code guards `redeem` only.

### GET /api/grown-up-code

Whether a code is set, which jobs ask for it, and how long a right code unlocks. Public on the LAN with no authentication, since the wall and the kids' page label their buttons from it; it never carries the code. Answers with `Cache-Control: no-store`.

**Response:**
```json
{ "set": true, "actions": ["redeem", "untick"], "unlockMinutes": 5, "signedIn": false }
```

`signedIn` is `true` for a signed-in caller, who is never asked. `lockedSeconds` is added while the whole hub is waiting after too many wrong codes, and only for a caller that may end the wait (a session, or anyone on a hub with no password).

### PUT /api/grown-up-code

Sets or changes the code, or what it guards. Requires a valid session. **Body:** any of `{ "code": "4821", "actions": ["redeem", "untick"], "unlockMinutes": 5 }`. `code` must be four numbers, else `400` with `code: "bad_code"`; a new code ends every unlock given for the old one. `actions` must be a list (`400` otherwise), and names it does not know are dropped. `unlockMinutes` is `1`, `5` or `15` (`400` otherwise). Changing `actions` or `unlockMinutes` with no code set answers `409` with `code: "no_code"`. **Response:** `{ "set", "actions", "unlockMinutes" }` as saved.

### DELETE /api/grown-up-code

Removes the code, so nothing asks for it. Requires a valid session. **Response:** `{ "set": false, "actions": [], "unlockMinutes": 5 }`.

### POST /api/grown-up-code/unlock

Checks a code. Public on the LAN like `POST /api/chores`: the code is the proof, and wrong tries are limited. **Body:** `{ "code": "4821" }`.

**Response:**
```json
{ "token": "<unlock>", "expiresAt": 1709914200000 }
```

Send `token` in the `x-hs-grown-up` header on a guarded request. It works until `expiresAt` (`unlockMinutes` after the check), and only while the code it was given for is the hub's code.

**Errors:** `400` (`code: "bad_code"`) when `code` is not four numbers; `409` (`no_code`) when no code is set, so every job goes ahead without one; `422` (`wrong_code`, never `401`) for a wrong code; `429` (`rate_limited`, with `retryAfterSeconds` and a `Retry-After` header) after five wrong codes from one address within a minute, which waits out that minute, or 30 from everywhere together within ten minutes, which makes the whole hub wait out those ten. A right code clears its address's count. The counts are kept in memory, so a hub restart forgets them.

### DELETE /api/grown-up-code/unlock

Ends the hub-wide wait after too many wrong codes, so the walls, `/chores` and signed-out phones take the code again. Each address's own minute stays. Requires a valid session. **Response:** `{ "lockedSeconds": 0 }`.

### The refusal

A guarded job sent with no session and no live unlock answers `403`:

```json
{ "error": "This needs the grown-up code.", "needsGrownUpCode": true, "action": "untick" }
```

The guarded routes: `POST /api/chores` when it would untick (`untick`), `POST /api/rewards` (`redeem`, asked after the balance check, so a redeem that would fail anyway says why first), `POST /api/todoist/close` (`todoist-close`), <!-- unreleased: hide an event -->`DELETE /api/calendar/events/:id` and `POST /api/calendar/hidden` (`calendar-remove`)<!-- /unreleased --><!-- until released: hide an event -->`DELETE /api/calendar/events/:id` (`calendar-remove`)<!-- /until released -->, `PATCH /api/calendar/events/:id` with `scope: "series"` (`calendar-change-series`) and `POST /api/meals/plan/wall` (`menu-change`). With no password set nobody counts as signed in, so the code is asked of every caller, the family remote included.

---

## Lists

The family's shared to-do lists (see [Lists](/docs/lists)), kept in `data/todos.json`. A To-Do module only names the list it shows (`listId`) and never carries items; these routes are the only way in. Every write answers `{ "lists": [...] }`, every list as it stands after the change, plus the fields named below. A refusal answers `{ "error", "code" }` with `code` one of `lists.*`: `404` for a list or item that is gone (`lists.listGone`, `lists.itemGone`), `400` for anything not valid. Up to 64 lists, 500 items a list, 200 characters an item and 60 a list name.

### GET /api/todo/lists

Every list, with any due repeat applied. Display access.

**Response:**
```json
{
  "lists": [
    {
      "id": "3f0c…",
      "name": "Shopping",
      "slug": "shopping",
      "color": "#22c55e",
      "repeat": "never",
      "items": [
        { "id": "9a1e…", "text": "Milk", "completed": false, "createdAt": "2026-11-20T15:02:00.000Z", "dueDate": "2026-11-26", "assigneeIds": ["member-1"] }
      ],
      "createdAt": "2026-10-01T12:00:00.000Z",
      "updatedAt": "2026-11-20T15:02:00.000Z"
    }
  ]
}
```

`repeat` is `never`, `daily` or `weekly`: a repeating list unticks every item at the start of each day, or each week on `repeatDay` (`0` is Sunday, `6` Saturday), in the household's time zone. A ticked item is dropped 30 days after it was ticked.

`?onWall=1` adds `"onWall": { "all": false, "ids": ["3f0c…"] }`, the lists a wall shows: `all` is true while a Board view is on some screen, and `ids` names the lists a To-Do List module shows and the one a meal planner's grocery list shows for **Other things to buy**. The phone's **On the wall** line reads it.

### POST /api/todo/lists

Creates a list. Requires a valid session. **Body:** `{ "name": "Shopping", "color": "#22c55e", "repeat": "weekly", "repeatDay": 6 }`; only `name` is required. **Response:** `{ "lists": [...], "created": { ... } }`, `created` being the new list.

### PATCH /api/todo/lists/:listId

Renames, recolours or changes the repeat (`name`, `color`, `repeat`, `repeatDay`), reorders the items (`itemOrder`, a list of item ids), or tidies up with `action`: `uncheck-all` or `clear-completed`. Requires a valid session.

### DELETE /api/todo/lists/:listId

Removes the list and everything on it. First the hub saves a backup among its automatic backups (no pictures, not sent to the storage folder), whether or not automatic backups are on, unless one was saved in the last ten minutes and nothing but removals has been saved since. When another backup is running, the hub waits up to a minute for it and lets its copy count. The delete goes ahead even if no backup can be saved. `PUT /api/family` with a non-empty `removedIds`, and a `PUT /api/family/groups` that drops a group, do the same. Requires a valid session.

### POST /api/todo/lists/:listId/items

Adds an item. Display access. **Body:** `{ "text": "Milk", "dueDate": "2026-11-26", "assigneeIds": ["member-1"], "position": "top" }`; only `text` is required, and `"position": "top"` puts it first instead of last. A list keeps one of each thing: words already on it (ignoring capitals, extra spaces and accents) change nothing while that item is still to do, and put it back if it was ticked. **Response:** `{ "lists": [...], "created": { ... }, "outcome": "added" }`, where `created` is the item the add landed on and `outcome` is `added`, `already` or `putBack`. `"restore": true` (the phone's Undo after a remove) always makes a new item.

Display access without a session (a display that has been let in, or the display key) is held back to what a wall's Add row needs. It may send `text` only (any other field needs a session), at most 80 characters (`400` with `code: "lists.textTooLong"`), and only to a list some card on some wall offers Add for: a To-Do card in the List or Compact view showing that list, a To-Do card in the Board view, or a Meal Planner in the grocery view adding to the list picked for the other things to buy. Any other list answers `403` with `code: "lists.wallAddOff"`.

### PATCH /api/todo/lists/:listId/items/:itemId

Changes an item: any of `completed`, `text`, `dueDate` and `assigneeIds`. Display access, but a body with anything other than `completed` needs a session, so a wall can only tick. **Response:** `{ "lists": [...] }`.

### DELETE /api/todo/lists/:listId/items/:itemId

Removes one item. Requires a valid session, except that display access may remove an item the hub added for a wall in the last 5 minutes (the wall's **Undo**). **Response:** `{ "lists": [...] }`.

---

## Meals

### GET /api/meals/data

Returns saved meals, weekly plan, grocery checked state, and shared meal-planner settings from `data/meals.json`. Display access.

**Response:**
```json
{
  "savedMeals": [
    { "id": "meal-1", "name": "Tacos", "emoji": "🌮", "tags": ["quick"], "prepTime": 20, "difficulty": "easy" }
  ],
  "plan": [
    { "date": "2026-04-04", "slot": "dinner", "mealId": "meal-1" }
  ],
  "groceryChecked": { "2026-03-30": ["tortillas"] },
  "familyRatings": [
    { "mealId": "meal-1", "memberId": "member-1", "rating": 4, "updatedAt": "2026-04-04T23:10:00.000Z" }
  ],
  "settings": {
    "enabledSlots": ["breakfast", "lunch", "dinner"],
    "weekStartDay": "monday",
    "defaultSlotTimes": { "breakfast": "07:30", "lunch": "12:00", "dinner": "18:00" },
    "timeFormat": "12h"
  },
  "globalTimeFormat": "12h",
  "mealieConnected": false,
  "revision": "..."
}
```

<!-- unreleased: typed meals on the wall -->
`typedMeals`, when there is one, is what the pickers offer without a recipe: `{ "recent": ["Pizza night", "Leftovers"], "forgotten": ["Takeout"] }`. `recent` holds the meals the family typed as a main dish, the last one used first (at most 20, of up to 60 characters); `forgotten` the ones taken off the list. The hub adds to it by itself as meals are typed.
<!-- /unreleased -->

Planned meals can carry `courses`: the sides, desserts, drinks and other main dishes served with them, as `[{ "kind": "side", "mealId": "meal-2" }, { "kind": "dessert", "customText": "Ice cream" }]` (`kind` is `main`, `side`, `dessert` or `drink`). `mealieConnected` says whether a Mealie address and token are saved.

While the plan lives in Mealie (`settings.planSource` is `"mealie"`), the answer also carries a `mealie` block: Mealie's plan for the week before the current one through three weeks after, in the same shape as `plan`, and the Mealie recipes it uses as `meals`. Each entry read from Mealie has a `sourceId` (`mealie:<entry id>`), on the meal and on each course. Meals Mealie holds for a week with no day chosen are not in that `plan`: they come as `weekMeals`, each `{ "start", "end", "slot", "kind", "mealId" or "customText", "sourceId" }` with `start` and `end` its first and last day, and are read only (`PUT /api/mealie/plan` cannot change one). `status` is `ok`, `stale` (Mealie is not answering; this is the last copy, from `fetchedAt`) or `failed` (no copy at all). The top-level `plan` is still the one kept in `data/meals.json`, unused until the household switches back.

```json
{
  "mealie": {
    "status": "ok",
    "plan": [{ "date": "2026-10-31", "slot": "dinner", "mealId": "mealie:0f1e2d3c-...", "sourceId": "mealie:96", "courses": [{ "kind": "side", "customText": "Salad", "sourceId": "mealie:97" }] }],
    "meals": [{ "id": "mealie:0f1e2d3c-...", "name": "Lasagne", "prepTime": 20, "photoUrl": "/api/mealie/image/0f1e2d3c-...?v=dKYT" }],
    "range": { "start": "2026-10-25", "end": "2026-11-28" },
    "fetchedAt": 1793405803558,
    "baseUrl": "http://192.168.1.20:9925"
  }
}
```

`settings.timeFormat` is optional, when absent, meal times follow the household `GlobalSettings.timeFormat`, which the top-level `globalTimeFormat` field mirrors so clients can resolve "follow global" without a second config fetch. The `plan` array uses ISO date strings (e.g. `"2026-04-04"`) for multi-week support. Entries older than 12 weeks are pruned on write. `groceryChecked` holds each week's ticked items separately, keyed by the date that week starts on (per `settings.weekStartDay`), so an item bought this week is still on next week's list.

### PUT /api/meals/data

Partial update, every writable field is optional, and omitted fields are preserved from the existing on-disk data. The request must include at least one of `savedMeals`, `plan`, `groceryChecked`, or `settings`, or the server returns `400`. Requires a valid session. Each saved meal needs an `id` and a `name`, and each of its `ingredients` is an object with a `name` (and optional `amount` and `category`), never a bare string; anything else returns `400` with a plain message. Only meals with an ingredient or notes appear in the recipe book.

The entire read-modify-write cycle runs inside the meal-data store queue, so cross-surface writers (editor settings sheet, `/remote`, grocery checks) cannot interleave and silently lose each other's edits.

**Body (all fields optional):**
```json
{
  "savedMeals": [ ... ],
  "plan": [ ... ],
  "groceryChecked": { "2026-03-30": [ ... ] },
  "settings": { "enabledSlots": ["breakfast", "lunch", "dinner"], "weekStartDay": "monday", "defaultSlotTimes": { "dinner": "18:00" }, "timeFormat": "12h" },
  "revision": "...",
  "force": false
}
```

When `settings` is present it replaces the stored settings object: include `"timeFormat": "12h"` or `"24h"` for an explicit override, or omit the key to follow the household `GlobalSettings.timeFormat`.

When present, `savedMeals` and `plan` must be arrays, and `groceryChecked` must map the date each week starts on (`YYYY-MM-DD`) to that week's ticked item names; weeks with nothing planned are dropped, and a `plan` write drops the stored ticks of any week it leaves with nothing planned, so a cleared week starts its list over. When `settings` changes the week start day, the stored ticks move to the matching new weeks. An empty-overwrite guard fires when every `savedMeals` / `plan` field present in the body is `[]` and the existing data is not empty; the write is refused with `409` and you can resend with `force: true` to override. If the body sends both fields and only one of them is empty, that is a normal write and the guard stays out of the way. Settings-only and grocery-only writes skip the guard entirely.

A `plan` holding entries read from Mealie (anything with a `sourceId`) is refused with `400`: those are saved with `PUT /api/mealie/plan`.

A write that sends `savedMeals` or `plan` replaces that whole list, so it must also send the `revision` from the copy it was built from (from `GET` or the previous save); without one the answer is `400`. If the meals or the plan changed since that copy, the answer is `409` with `"reason": "revision"` and the meals as they are now, so make the change again on top of them and send the new `revision`. Settings-only and grocery-only writes need no revision and never move it.

**Response:** the same shape as GET, including the `revision` to quote on the next save.

### GET /api/meals/grocery

Returns one week's grocery checked state. `?week=YYYY-MM-DD` picks the week holding that date; without it, the household's current week (the same one `/api/meals/grocery/list` shows).

**Response:** `{ "week": "2026-08-02", "groceryChecked": ["tortillas", "cheese"] }`: `week` is the date that week starts on.

### GET /api/meals/grocery/list

Returns the **resolved** grocery list for the current week, ingredients aggregated from every meal planned this week, grouped by aisle, with each item's checked state. While the meal plan lives in Mealie, the list does too: the answer is the Mealie shopping list the family shops from, with `"source": "mealie"` and `"list": { "id", "name" }`, one category per Mealie label (`category` is the label's name, `null` for items with none) and one item per thing, checked only when every line of it is: `name` is how the line says it ("eggs"), `alsoCalled` the food's own name when that differs ("egg"). `total` and `checked` count lines, as the Grocery tab does, so two lines of flour are one name but two to get. This is what the remote's Grocery tab shows; the aggregation runs server-side with the same generator, so external callers don't have to re-derive it from the meal plan. "Current week" follows the shared week-start meal setting. Powers "what's on the grocery list?" in the [Voice Control guide](/docs/voice-control). Display access.

**Response:**
```json
{
  "week": { "start": "2026-08-02", "end": "2026-08-08" },
  "categories": [
    { "category": "bakery", "items": [ { "name": "Tortillas", "amount": "12", "checked": false } ] }
  ],
  "total": 4,
  "checked": 1
}
```

When the household has picked a list for the other things to buy (`settings.groceryExtrasListId`, while the plan is kept in Home Screens), that to-do list comes last as one more category named after the list, holding what is still on it and what was ticked this week (`amount` is always `""`). Its items count in `total` and `checked`. They are to-do items. [`POST /api/meals/grocery`](#post-api-meals-grocery) ticks one by its name, or tick it by id through [`PATCH /api/todo/lists/:listId/items/:itemId`](#patch-api-todo-lists-list-id-items-item-id).

### POST /api/meals/grocery

Toggles a grocery item's checked state on one week's list. If the item is already checked, it is unchecked; otherwise it is checked. Display access, the display key works, so an automation or voice assistant can check items off. The item name is matched the way lists match items, ignoring capitals, extra spaces and accents, so senders can use the display-cased name from `/api/meals/grocery/list`.

**Body:**
```json
{
  "item": "tortillas",
  "direction": "check",
  "week": "2026-08-05"
}
```

`week` is optional: any date in the week whose list the tick belongs to. Omitted, it is the household's current week, which is what "check off the tortillas" means. Ticks never carry over to another week's list.

`direction` is optional. Omitted, the call is the historical flip. Set to `"check"` or `"uncheck"`, the call only ever moves the item in that direction and is a no-op when it's already there, so a repeated voice "check off milk" can never silently un-check it. Any other value is rejected with `400`.

**Response:** `{ "week": "2026-08-02", "groceryChecked": [...], "changed": true }`: that week's ticks after the call. `changed` reports whether this call actually flipped anything.

On this week's list, a name on the list picked for the other things to buy ticks (or puts back) that to-do item instead, and is not added to `groceryChecked`. A name that is both a meal ingredient and on that list is ticked on both. `changed` counts either.

While the meal plan lives in Mealie, the tick goes to the Mealie shopping list the family shops from instead, on every item with that `name` or `alsoCalled` (salt from two recipes is two items), and `week` is not used. **Response:** `{ "changed": true, "matched": 2, "source": "mealie" }`: `matched` is how many items carry the name, so `0` means it is not on the list.

### POST /api/meals/favorite

Puts the heart on a recipe or takes it off. Display access, so a touch wall's Recipe book can heart recipes.

**Body:**
```json
{
  "mealId": "mealie:0f1e2d3c-4b5a-4968-8776-655443322110",
  "favorite": true
}
```

A Mealie recipe (`mealie:<recipe id>`) is hearted in Mealie, among the favorites of the Mealie user whose token is saved, so it shows in Mealie's own pages too. Any other `mealId` is one of the family's own saved meals, marked in `meals.json`; one that is not there is `404`. `favorite` sets the heart rather than flipping it, so sending it twice is still one heart.

**Response:** `{ "mealId": "mealie:0f1e2d3c-...", "favorite": true }`

### POST /api/meals/plan/wall

One change to the menu, made at a wall. Display access, held back to the least a wall needs: only while some Meal Planner module has **Plan meals on the wall** on (`403` with `"code": "meals.wallPlanOff"` otherwise), only a recipe (a saved meal with ingredients or notes, or a Mealie recipe while the plan lives in Mealie), only today to the end of next week, and only a meal of the day the household plans. When the household ticked **Changing the menu** for the grown-up code, a caller without a session or an unlock gets `403` with `"needsGrownUpCode": true`.

**Body:**
```json
{
  "action": "put",
  "date": "2026-11-26",
  "slot": "dinner",
  "mealId": "meal-1",
  "kind": "main"
}
```

`action` is `put` (plan it; refused when the meal already has a different main dish), `swap` or `both` (the answers to that refusal, with `expect` naming the main dish the wall saw: `m:<mealId>` or `t:<typed words>`), or `off` (take the recipe off that meal). `kind` is `main`, `side`, `dessert` or `drink`; anything but `main` joins a meal that is already there. `{ "undo": "<ticket>" }` instead puts the meal back as it was before an earlier change.

<!-- unreleased: typed meals on the wall -->
`text` in place of `mealId` plans typed words, such as `"text": "Leftovers"`: up to 60 characters, always the main dish (`kind` is `main`), and never with `both`. In Mealie they become a note.
<!-- /unreleased -->

**Response:** the same body as `GET /api/meals/data`, read after the change, plus `wall`: `{ "outcome": "planned" | "joined" | "swapped" | "both" | "off", "changed": true, "undo": "<ticket>" }`. A change that cannot be made is a `409` with `reason` and the same meals body, nothing written: `taken` (the meal got a main dish meanwhile), `changed` (the dish the wall asked about is no longer the one there), `full` (the meal holds no more dishes) or `moved` (an Undo that came too late, or after the meal changed again).

<!-- unreleased: typed meals on the wall -->
### POST /api/meals/typed

Takes a typed meal off the ones the pickers offer, or puts it back. Body `{ "text": "Leftovers", "keep": false }`; with `"keep": true`, `at` may say where in the list it goes (first when left out). Meals already planned stay. Requires a valid session.

**Response:** `{ "typedMeals": { "recent": [...], "forgotten": [...] } }`, or `null` in place of the lists when both are empty.
<!-- /unreleased -->

### POST /api/meals/ratings

Saves one person's stars for one recipe, or takes them back. Display access, so a touch wall can rate dinner.

**Body:**
```json
{
  "mealId": "meal-1",
  "memberId": "member-1",
  "rating": 4
}
```

`rating` is a whole number from 1 to 5, or `null` to clear that person's rating. Each person has one rating per recipe, so sending another replaces the first. `mealId` is one of the family's saved meals or a Mealie recipe (`mealie:<recipe id>`); the stars for a Mealie recipe stay in `meals.json` and are not sent to Mealie. A person who is no longer in the family, or a saved meal that is not there, is `404`.

The votes are read with the rest of the meals, as `familyRatings` in `GET /api/meals/data`.

## Mealie

The hub talks to the household's [Mealie](https://mealie.io) with the address and token saved on Settings > API keys. Errors from Mealie come back as `{ "error": "...", "failure": "..." }`, where `failure` is one of `not-set-up`, `bad-address`, `unreachable`, `not-mealie`, `too-old`, `key-rejected` or `upstream`.

### GET /api/mealie/validate

Checks the saved connection: whether Mealie answers at the address, is version 2.0 or newer, and accepts the token. Requires a valid session.

**Response:** `{ "ok": true, "version": "3.29.0", "household": "Family", "user": "Taylor", "url": "http://192.168.1.20:9925" }`, or `{ "ok": false, "failure": "key-rejected", "version": "3.29.0", "url": "http://192.168.1.20:9925" }`. `url` is the saved address, as the hub uses it; it is left out only when no address is saved.<!-- unreleased: the rest of 1.18 --> `linkUrl` is the address saved for phones, there only when one is.<!-- /unreleased -->

### GET /api/mealie/plan

Mealie's plan for `?start=YYYY-MM-DD&end=YYYY-MM-DD` (at most sixteen weeks), in the shape of the `mealie` block above, for weeks outside the ones `GET /api/meals/data` carries. Requires a valid session.

### PUT /api/mealie/plan

Writes changed meals to Mealie. Requires a valid session, and the plan must live in Mealie (otherwise `409`).

**Body:**
```json
{
  "cells": [
    {
      "date": "2026-10-31",
      "slot": "dinner",
      "before": ["mealie:96", "mealie:97"],
      "after": { "mealId": "mealie:0f1e2d3c-...", "sourceId": "mealie:96", "time": "18:30", "courses": [{ "kind": "dessert", "customText": "Ice cream" }] }
    }
  ],
  "range": { "start": "2026-10-25", "end": "2026-12-19" }
}
```

Each cell is one meal as it should read now (`after`, or `null` to clear it) and the `sourceId`s it held in the copy the change was made from (`before`). An entry with a `sourceId` from that meal is updated in place, anything else is created, and entries left out are deleted. A typed `customText` becomes a Mealie note. A `mealId` must be a Mealie recipe (`mealie:<recipe id>`); a meal from the Home Screens library is refused with `400`. Home Screens keeps `time` and the order of a meal's courses itself; which of two mains comes first follows Mealie's own order for the day (`position`, Mealie 3.32 on). `range` is optional: the days the sender has on screen, so the answer covers them.

If any meal's entries in Mealie are no longer the ones in `before`, nothing is written and the answer is `409` with `"reason": "revision"` and the current plan. If Mealie stops part way, the answer is `502` with `"reason": "partial"` and the plan as Mealie now has it.

**Response:** the same shape as `GET /api/meals/data`.

### GET /api/mealie/recipes

One page of the household's Mealie recipes as saved meals, searched in Mealie on every call. `?search=` (one or two letters match the start of a word in a recipe's name; longer searches use Mealie's own search, and recipes whose name holds every word come first), `?filter=favorites` or `?filter=recent` (most recently made), `?page=`. Display access. `isFavorite` says whether each recipe is one of the favorites of the Mealie user whose token is saved.

**Response:** `{ "items": [{ "id": "mealie:...", "name": "Lasagne", "prepTime": 20, "photoUrl": "...", "isFavorite": true }], "page": 1, "totalPages": 29, "total": 848 }`

### GET /api/mealie/recipes/revision

A short string that changes whenever the household's Mealie recipes do: one added, deleted, renamed or edited, a heart, or a category or cookbook added, renamed or removed. A wall showing the recipe book asks once a minute and reads its recipes again only when this changes. Kept half a minute on the hub. Display access.

**Response:** `{ "revision": "3f9c0a1b7d2e4c58" }`

### GET /api/mealie/shopping

The household's Mealie shopping lists and one of them in full: `?list=<id>`, else the list the family shops from, else the one made first. Display access.

**Response:**
```json
{
  "status": "ok",
  "lists": [{ "id": "a32f…", "name": "Costco run", "left": 15 }, { "id": "930a…", "name": "Groceries", "left": 45 }],
  "list": {
    "id": "930a…",
    "name": "Groceries",
    "groups": [
      { "label": null, "items": [{ "id": "f57f…", "text": "Milk", "name": "Milk", "checked": false, "recipes": [] }] },
      { "label": "Baking", "items": [{ "id": "a168…", "text": "140 grams flour", "name": "flour", "checked": false, "recipes": ["Yorkshire Puddings"] }] }
    ]
  },
  "fetchedAt": 1793462400000,
  "baseUrl": "http://192.168.1.20:9925"
}
```

Groups follow the list's own label order in Mealie, items with no label first. `text` is the line as Mealie writes it, `note` (when there is one) the note under it, `name` the line without its amount and unit ("eggs"), `alsoCalled` the food's own name when that differs ("egg"), `recipes` the recipes it is on the list for. `left` counts what is still to get. `status` is `stale`, with a `failure`, while Mealie isn't answering and this is the last copy the hub had (kept a day). `list` is `null` when the household has no lists. When Mealie has never answered, the error carries the saved address as `baseUrl` too.

### PUT /api/mealie/shopping

The list the family shops from, for the phone, the editor and voice alike. Body `{ "list": "<id>" }`. Answers like `GET`, with that list; `404` when Mealie has no such list. Requires a valid session.

### POST /api/mealie/shopping/items

Puts a typed item on a list, the way Mealie's own box does. Body `{ "list": "<id>", "text": "Milk" }` (up to 200 characters). The list keeps one of each thing, the way every list does: words already on it (ignoring capitals, extra spaces and accents) add nothing if the item is still to get, and put it back if it was ticked off. Answers like `GET`, with the list read fresh, plus `outcome` (`added`, `merged`, `already` or `putBack`), `item`: the id of the item the add landed on (`null` when Mealie merged the words into an item already on the list), and `added`: the new item's id, or `null` when nothing new was made. `404` with `"reason": "gone"` when Mealie no longer has the list. A session may add to any of the household's lists. Display access without a session (a display that has been let in, or the display key) may add only to the list the family shops from, only while a Meal Planner in the grocery view has **Add on the wall** on, and at most 80 characters; otherwise `403`.

### POST /api/mealie/shopping/recipe

Puts a Mealie recipe's ingredients on the list the family shops from, the way Mealie's own "Add to list" does. Body `{ "mealId": "mealie:<recipe id>" }`. Answers like `GET`, with the list read fresh. Only while the plan lives in Mealie. Display access without a session (a display that has been let in, or the display key) works while some Meal Planner module has **Plan meals on the wall** on; `403` with `"code": "meals.wallPlanOff"` otherwise.

With a session, the body can instead name several recipes at once, each with how many batches to shop for: `{ "recipes": [{ "mealId": "mealie:<recipe id>", "times": 2 }] }` (up to 40 recipes; `times` is 1 when left out and at most 20). They go on together or not at all. `{ "undo": [{ "mealId": "mealie:<recipe id>", "times": 2 }] }` takes those batches back off; items the family typed or ticked stay. Both need a session: display access answers `403`.

### PATCH /api/mealie/shopping/items/:itemId

Ticks an item or puts it back. Body `{ "checked": true }`; nothing else can change. One-way: **Response** `{ "changed": false }` when it was already that way. `404` with `"reason": "gone"` when the item is no longer in Mealie. A session may tick on any of the household's lists. Display access without a session (a display that has been let in, or the display key) may tick only on the list the family shops from; an item on another list answers `404` the same way.

### DELETE /api/mealie/shopping/items/:itemId

Takes an item off its list, for Undo right after adding it. Answers `{ "ok": true }`, also when the item was already gone. Requires a valid session, except for an item the hub added for a display in the last five minutes, which that display's token may take off (the wall's Undo).

### GET /api/mealie/image/:recipeId

A recipe's photo, fetched from Mealie by the hub so a display never needs to reach Mealie itself. `?size=tiny|min|full` and `?v=` (the version the plan's `photoUrl` carries). Display access. Copies are kept under `data/thumbnails/mealie/` and are not part of backups.

---

## Timers

Visual timers and routines, managed from the remote's Timers tab. Routines are family data like meals and chores, they live in `data/routines.json`, not in the display config. A running timer is a **session**: a snapshot of the steps plus epoch timestamps, so clients derive the countdown locally and editing a routine mid-run can't corrupt it. There is at most one active session household-wide.

### GET /api/timers/routines

Returns the saved routine list. Display access.

**Response:** `{ "routines": [ { "id": "...", "name": "...", "icon": "...", "view": "ring", "sound": true, "steps": [ { "id": "...", "label": "...", "icon": "...", "durationSec": 120, "waitForTap": true } ] } ], "revision": "..." }`

`revision` names this copy of the list. A save sends it back.

`view` is one of `ring`, `face`, `cascade`, or `path`. A step with `waitForTap: true` holds at 0:00 with a "Done!" tap target instead of auto-advancing.

### PUT /api/timers/routines

Replaces the routine list wholesale (the list is capped at 50, so replace-the-list avoids partial-update merge rules). Validation is all-or-nothing: one bad routine rejects the whole write with `400`. An empty list is a legitimate write, it's how the last routine is deleted. Requires a valid session.

**Body:** `{ "routines": [ ... ], "revision": "..." }`: the list in the same shape as the GET response, and the `revision` of the copy it was built from (from GET or the previous save). A save with no revision is a `400`.

When someone else saved first, the answer is a `409` with `"reason": "revision"` and the current `routines` and `revision`. Make the change again on top of that list and send it with the new revision.

### GET /api/timers/session

Returns `{ "session": ..., "now": ... }`: the active session with elapsed auto-advancing steps already applied, or `null` when nothing is running, and the hub's own time as it answered, in milliseconds. A session's times are the hub's, so count down against `now` rather than the device's own clock, which may be off. A session's `status` is `running`, `done` or `cancelled`: a finished timer stays readable as `done` for 10 minutes (the wall's **Time's up!**), and a stopped one as `cancelled` for 15 seconds, so an automation asking "is a timer running?" should check `status`, not only whether `session` is there. A quick timer's session carries `quickSec`, the length it was started with (its step's own `durationSec` moves with every minute added or taken off), and `fullScreen: false` when it stays in its box. Displays fetch this when their 3-second heartbeat says the session changed, and compute the live countdown, step changes and the end locally from the returned timestamps, so request latency only delays the start, it never affects countdown accuracy. Display access.

### POST /api/timers/session

Starts a session or controls the running one, selected by `action`:

- `start`: begin a timer. For a routine: `{ "action": "start", "kind": "routine", "routineId": "...", "targets": "all" }`. For a quick timer: `{ "action": "start", "kind": "quick", "durationSec": 300, "targets": "all" }` (5 seconds to 4 hours), with optional `view`, `sound` and `fullScreen` (`false` keeps the timer out of the full-screen takeover, as a Quick Timer module set to stay in its box sends). `targets` is required and picks which displays the timer takes over: `"all"` or a non-empty array of display IDs. Starting while a session is already running replaces it, one active session at a time is the intended family-display behavior.
- `pause`, `resume`: pause and resume the countdown
- `skip` and `step-done`: the same transition (advance to the next step now); both names exist because remotes skip and touch displays tap Done
- `add-minute`: add a minute to the current step
- `subtract-minute`: take a minute off the current step, only while two minutes or more are left, so it always leaves at least one; with less left it changes nothing
- `toggle-sound`: turn the session's chimes off or on. The sound belongs to the session, so it changes on every wall showing it
- `cancel`: stop the session. It also ends a `done` session, which clears **Time's up!** from every wall

Every action but `cancel` needs a `running` session; on a `done` one, or with nothing running, the hub answers `404` with code `timers.notRunning`. Every action but `start` may also send `sessionId` (the `id` of the session the button was pressed on) and `stepIndex` (the step it was on). When the running session is a different one by then, or has moved to another step, the hub answers `404` with code `timers.notRunning` and changes nothing. Wall displays and the remote's Timers tab send them, so a press never lands on a timer started a moment earlier from somewhere else and two quick Done or Skip taps move on one step. Without them the action applies to whatever is running.

Display access on purpose: a touch wall sends every one of these actions from its own buttons, from `step-done` when a kid taps Done to a held Stop. Every mutation runs through an atomic queue, so overlapping taps from multiple displays can't interleave.

**Response:** `{ "session": { ... } }` with the updated session.

---

## Notes

The family notes board (see [Notes](/docs/notes)), written from the remote's Notes tab and drawn by the Notes module. Like lists and chores it is family data: it lives in `data/notes.json`, not in the display config.

A note is `{ id, text, drawing?, authorId?, pinned, important, life, createdAt, updatedAt, expiresAt }`. `text` is plain text, trimmed, at most 500 characters, and empty for a note drawn on the wall, which has `drawing` in its place: `{ "lines": [{ "c": "red", "w": 1, "p": [x0, y0, x1, y1, ...] }] }`. Each line has a pen colour `c` (`ink`, `red`, `orange`, `green`, `blue` or `purple`; `ink` is whatever the view writes in), a pen `w` (`0` thin, `1` thick) and its points `p` as whole numbers on a page 1000 wide and 750 tall. A drawing holds at most 400 lines and 6000 points. `authorId` is a member ID from `/api/family`, absent for a note from nobody. `life` is how long it stays on the wall: `12h`, `1d`, `3d`, `7d` or `keep`. `expiresAt` is the instant it leaves the wall, or `null` for `keep`. A note whose `expiresAt` has passed is gone: off the wall and kept for the phone's Gone group for 7 days, after which the next write drops it. The board holds at most 200 notes.

### GET /api/notes

Returns `{ "notes": [...] }`, unsorted: every note the 7-day sweep has not dropped, live and gone. `?live=1` returns only the notes on the wall right now, which is what the wall and the Notes module ask for. Display access.

**Caching:** the answer carries an `ETag` and `Cache-Control: no-cache`. A request whose `If-None-Match` matches gets an empty `304`. The `ETag` is the same with and without `live`, and changes when the board is saved or after an update. The display heartbeat names the same value (`revisions.notes`), so a wall asks again only when a phone changed the board. A note running out of time does not change the `ETag`, so a caller that keeps a `?live=1` answer should drop notes whose `expiresAt` has passed itself, as the wall does.

**Response:**
```json
{
  "notes": [
    {
      "id": "8c1f2a4e-...",
      "text": "Dentist tomorrow at 3:40. I am picking you up.",
      "authorId": "member-1",
      "pinned": false,
      "important": true,
      "life": "1d",
      "createdAt": "2026-10-26T14:02:00.000Z",
      "updatedAt": "2026-10-26T14:02:00.000Z",
      "expiresAt": "2026-10-27T14:02:00.000Z"
    }
  ]
}
```

### POST /api/notes

Posts a note. A session may post words or a drawing. Display access without a session (a display that has been let in, or the display key) may post a drawing or a short typed note, as the wall's **Draw a note** and **Write a note** do.

**Body:** `{ "text": "...", "authorId": "member-1", "life": "1d", "pinned": false, "important": true }`, or `drawing` in place of `text`. One of the two is required, never both. `life` defaults to `1d`, `pinned` and `important` to `false`, and an absent, empty or `null` `authorId` posts the note from nobody. The body is capped at 96 KB. Empty or overlong text, a drawing that is not sound, an unknown `life`, or a flag that is not `true` or `false` is answered with `400`. When the board already holds 200 notes, the oldest gone notes make room; a board of 200 live notes is answered with `409`.

**Drawings:** a drawing from anyone is answered with `403` unless some Notes module on some display has **Draw on the wall** on and shows the button. The board keeps at most 12 drawings up: one more takes down the oldest drawing that is not pinned, which moves to Gone, and the answer's `madeRoom` says how many came down. Deleting the new drawing within five minutes puts them back.

**From display access without a session:** only `drawing` or `text`, `authorId` and `life` are taken, and `life` may not be `keep`; anything else is answered as needing a session. Typed `text` is taken only while some Notes module on some display has **Write on the wall** on and shows the button (`403` otherwise), and may be 200 characters at most (`400`).

**Response:** `{ "notes": [...], "created": { ... } }`: every note, live and gone, so a phone can reconcile in one step, and the note just made. A drawing's answer also carries `madeRoom`.

### PATCH /api/notes/:noteId

Changes a note, or takes it down or puts it back. Requires a valid session.

**Body:** any of `text`, `authorId` (`null` clears it), `pinned`, `important` and `life`. Sending `life`, even the one the note already has, starts its time on the wall again from now; leave it out to keep the expiry. Or send an `action` instead:

- `{ "action": "take-down" }` sets `expiresAt` to now, so the note leaves the wall and moves to Gone. A note that is already gone is left as it is.
- `{ "action": "repost" }` puts a note back on the wall as if just posted: `createdAt` becomes now and `expiresAt` is worked out again from its `life`.

Any other `action` is answered with `400`, and an unknown `noteId` with `404`. **Response:** `{ "notes": [...] }`.

### DELETE /api/notes/:noteId

Removes the note for good. Requires a valid session, except that display access (a display that has been let in, or the display key) may remove a drawing or typed note the hub posted for a wall in the last five minutes (the wall's **Undo**). An unknown `noteId` is answered with `404`. **Response:** `{ "notes": [...] }`.

A copy in [Saved notes](#saved-notes) stays. The one exception is `?undo=1`, which the wall's **Undo** sends: when the note was posted in the last five minutes, the copy the hub made of its drawing goes with it. A copy saved by hand is never removed this way.

---

## Saved notes

The notes and drawings a family keeps after they leave the board, in `data/saved-notes/`. Every route here requires a valid session; a wall never reads them.

A saved note is `{ id, kind, text, authorId?, authorName?, postedAt, savedAt, how, bytes }`. `id` is the board note's id. `kind` is `drawing` or `text`. `authorName` is the person's name when it was saved, kept after the person is removed. `how` is `auto` for a drawing the hub copied as it was posted and `hand` for one a person chose to keep. `bytes` is how much room it takes.

`POST /api/notes` answers a drawing with `saved: true` when the hub copied it. It does so unless **Keep every drawing** is off or Saved is full; the post succeeds either way.

### GET /api/saved-notes

Returns one page of saved notes, newest first, with how full Saved is: `{ keepDrawings, count, usedBytes, maxBytes, fullness, room, months, notes, next? }`. `fullness` is `ok`, `nearly` (four fifths full) or `full`; `room` is about how many more drawings fit; `months` is `[{ "month": "2026-12", "count": 9 }]` in the household's time zone. Each drawing in `notes` carries its `drawing`. `?cursor=<n>` starts at the n-th note and `?limit=` sets the page size (48 unless given); `next` is the cursor for the page after, absent on the last.

### PATCH /api/saved-notes

**Body:** `{ "keepDrawings": false }`. Turns **Keep every drawing** off or on. **Response:** the summary fields above.

### POST /api/saved-notes

**Body:** `{ "noteId": "..." }`. Saves a note from the board, live or gone, as it is now; saving again replaces the copy. An unknown note is answered with `404`, and a full store with `409` (`savedNotes.full`). **Response:** the summary fields and `saved`, the copy.

### GET /api/saved-notes/summary

What the Board page needs to label its buttons: `{ keepDrawings, count, fullness, onBoard }`, where `onBoard` lists each board note that has a copy as `{ id, state }`. `state` is `saved` when the copy matches and `changed` when the words were edited since.

### POST /api/saved-notes/remove

**Body:** `{ "ids": ["..."] }`, or `{ "before": "2026-03" }` to delete everything posted before that month in the household's time zone. Deleting more than one note saves a backup copy on the hub first. **Response:** the summary fields and `removed`, how many went.

### GET /api/saved-notes/export

The download: a zip with a PNG of every drawing under `drawings/` and `Our notes.html`, one page of all of them.

| Query | Meaning |
|---|---|
| `what` | `all`, `year` (with `year=2026`), `before` (with `month=2026-03`) or `ids` (with `ids=a,b,c`) |
| `look` | The page the drawings are drawn on: `paper` (when left out), `chalk`, `marker` or `card` |
| `estimate=1` | Answer `{ notes, drawings, bytes, name }` instead of the zip, for "about 14 MB" |

The zip answers with `Content-Disposition: attachment` and `X-Saved-Notes-Bytes`, the same guess at its size. Nothing to download is answered with `404`. The pictures are made one at a time as the zip is sent, so a large download takes a while to finish.

### GET /api/saved-notes/:id/picture

One drawing as a PNG, 2240 by 1740, with the day it was drawn written into the file. `?look=` as above; `?download=1` names the file for saving. A typed note or an unknown id is answered with `404`.

---

## Calendar events

Adding, changing and removing events on Google and iCloud calendars from the phone and the wall (see [Add and change events](/docs/calendars#add-events)). Nothing here works until **Settings > Calendar > Adding events** is on; each calendar must also be ticked there and shown. Every route takes display access (a session, a display that has been let in, or the display key). Without a session a write is accepted only while the walls may add (`settings.calendarWallEntry` is not `false`, or some display turned it on for itself); the hub does not ask which wall wrote, so each wall checks its own switch. On a hub with no password every caller counts as signed in, so the walls' switch is enforced on the wall itself and nowhere else. Writes count against a limit of 20 a minute per address.

Events in `GET /api/calendar` that may be changed carry `canEdit: true`, plus `etag` (the version to send back), `repeats` and `seriesId` for one day of a repeating Google event, and `sourceRef` for an iCloud event. Every other event has none of them.

An event is sent as a draft on the household's clock: `{ "title", "date": "YYYY-MM-DD", "allDay", "startTime": "HH:MM", "endTime": "HH:MM", "lastDate": "YYYY-MM-DD", "location", "repeat": { "frequency", "until": "YYYY-MM-DD" } }`. `startTime` and `endTime` are for timed events, and an end earlier than the start is the next day; `lastDate` is the last day of an all-day event, inclusive. `frequency` is `daily`, `weekdays`, `weekly`, `biweekly`, `monthly` or `yearly`, and `until` is the last day it may happen. Titles are at most 80 characters and places 200 (an emoji counts as one); an event may start at most 5 years from today either way, an all-day event may run at most 366 days from first day to last, and a repeat's `until` may be at most 10 years after its first day.

A refusal answers `{ "error", "code" }`, with `code` one of `calendarWrite.*`: `400` for a draft that is not valid (`titleRequired`, `endsWhenItStarts`, `repeatNeedsEveryTime` and the rest), `403` when adding is off or the calendar is not ticked (`notOffered`, `calendarNotTicked`, `notEditable`), Google or iCloud refused (`notAllowed`) or Google needs a new sign-in (`signInNeeded`), `404` for an event that was already removed (`gone`), `409` when it changed since the form loaded it (`changedElsewhere`), `429` past the limit, and `502` when Google or iCloud could not be reached (`unreachable`). Every write moves the calendar revision, so walls read the change within seconds.

### GET /api/calendar/entry

What the forms offer: `{ "enabled", "google", "calendars": [{ "id", "name", "color", "source": "google" | "icloud" }], "defaultCalendarId", "defaultMinutes", "timezone", "wallDefault" }`. `calendars` lists the calendars a new event can go on now; empty means no "Add event". `google` is where Google stands: `ready`, `off`, `needsSignIn`, `scopeMissing` (Google's "View and edit events" box was left empty), `needsWebClient` (an own Google app with no web sign-in saved), `notOffered`, or `null` on a hub with no Google calendars. `googleIfOn` is where Google would stand with adding switched on, whatever is saved now, so Settings can show the sign-in step the moment the switch flips. `googleUnreachable: true` means Google is signed in but could not be asked about the calendars ticked for adding, so none of them is listed. `readOnlyShown` names the shown calendars left out of `calendars` because they can only be read: `links` (calendar links), `readOnly` (a read-only Google calendar or iCloud's birthdays), or `both`; it is absent when there are none.

<!-- unreleased: events follow the module -->
`?module=<id>` narrows `calendars` and `defaultCalendarId` to the calendars that calendar module shows (its Calendars choice and "Show only these people"), and leaves `readOnlyShown` out once that narrows the list. The phone's form asks this way when a wall's "Type on your phone" code opened it. An id that is not a calendar module on any screen answers as with no `module`.
<!-- /unreleased -->

### POST /api/calendar/events

Adds an event. **Body:** `{ "calendarId", "draft" }`. **Response:** `201 { "id" }`, the event's id as `/api/calendar` carries it.

### GET /api/calendar/events/:id

One event ready for the Change form: `{ "calendarId", "eventId", "etag", "seriesId", "seriesEtag", "draft", "repeat" }`. `repeat` is `{ "kind": "none" }`, `{ "kind": "known", "rule" }`, or `{ "kind": "other" }` for a repeat set up elsewhere that the forms cannot change.

### PATCH /api/calendar/events/:id

Changes an event. **Body:** `{ "draft", "etag", "scope", "seriesId", "dayWas", "timeWas", "repeatChanged", "timesChanged" }`. `scope` is `instance` (this event, or this one day of a series) or `series` (every time); `etag` is the version the form loaded (the series' for `series`); `dayWas` is the day the form opened on, so moving a series by a day moves every time by a day, and `timeWas` is that day's own times as loaded (`{ "allDay": false, "startTime", "endTime" }` or `{ "allDay": true, "lastDate" }`), so a new time moves every time by the same amount. `timesChanged: false` says the day and times were left alone: none are written, and the event keeps exactly the times its calendar holds. An event of 24 hours or more comes back from `GET` with `draft.endDate`, and its times can only be left alone. A new repeat can only change every time. With `scope: "series"` the [grown-up code](#grown-up-code) can guard the change: without a session or a live unlock it answers `403` with `needsGrownUpCode: true` and `action: "calendar-change-series"`. **Response:** `{ "ok": true }`.

### DELETE /api/calendar/events/:id

Removes an event. **Body:** `{ "scope", "seriesId" }`, as for `PATCH`. An event that is already gone counts as removed. The [grown-up code](#grown-up-code) can guard removing: without a session or a live unlock it answers `403` with `needsGrownUpCode: true` and `action: "calendar-remove"`. **Response:** `{ "ok": true }`.

<!-- unreleased: hide an event -->
### GET /api/calendar/hidden

The events the family chose not to show (see [Hide an event](/docs/calendars#hide-events)). They live in `data/hidden-events.json`; the calendar each one is on is never touched, and `GET /api/calendar` simply leaves them out. **Response:** `{ "hidden": [...] }`, each `{ "id", "scope", "key", "title", "start", "allDay", "lastDay", "sourceId", "sourceName", "color", "hiddenAt" }`. `scope` is `"event"` for one day or `"series"` for every time; `lastDay` is the day an `"event"` entry ends on, and the entry is dropped six weeks after that day. Events on a calendar that has since been removed or switched off are left out, and come back when it does. Requires a valid session.

### POST /api/calendar/hidden

Hides an event. **Body:** `{ "scope": "event" | "series", "event" }`, where `event` is the event as `GET /api/calendar` sent it (`id`, `title`, `start`, `end`, `allDay`, `sourceId` are read, with `sourceName`, `calendarColor`, `seriesId` and `repeats` when it has them). `"series"` needs an event that repeats; anything else answers `400`. Hiding what is already hidden answers the entry that was there. A home holds up to 300 hidden events, after which it answers `409` with `code: "hiddenEvents.tooMany"`. Where the [grown-up code](#grown-up-code) guards removing events it guards hiding too (`action: "calendar-remove"`). **Response:** `{ "hidden": { ... } }`, the entry. Display access (a session, a display that has been let in, the display key, or an allowed network).

### DELETE /api/calendar/hidden/:id

Shows a hidden event again. **Response:** `{ "ok": true }`, also when it was not hidden. A signed-in phone or editor can show any of them again; a wall can only take back a hide made in the last five minutes (its Undo) and gets `403` after that.

<!-- /unreleased -->
### POST /api/calendar/appearance

Changes a calendar's color from the wall. **Body:** `{ "sourceIds": ["..."], "color": "#rrggbb" }`. Every id must be a calendar that is set up (a Google calendar that is ticked, a calendar link, or an iCloud calendar); one that is not refuses the whole request with `400`. A calendar link's own color changes; a Google or iCloud calendar gets the same color override the pencil in Settings writes. **Response:** `{ "ok": true, "color", "sourceIds" }`. Display access (a session, a display that has been let in, or the display key). A config with no calendar settings at all answers `409` ("This hub has no calendars set up.").

### GET /api/auth/google/web, POST /api/auth/google/web

The Google web sign-in that lets Home Screens add events, for the editor. `GET ?origin=` answers `{ "url", "returnsToHub" }`; `POST { "code" }` redeems a code pasted from the sign-in page and answers `{ "connected": true, "canAddEvents" }`. Requires a valid session.

### POST /api/auth/google/return

Where the hub's return page (`/editor/connect/google`) hands a Google web sign-in back: `{ "code", "state" }`. The waiting sign-in that `state` names says whether it was for Google Photos import or for adding calendar events, and the code is redeemed into that one. **Response:** `{ "connected": true, "purpose": "photos" | "calendar", "canAddEvents" }`. Requires a valid session.

---

## Day notes

Short lines for a day that every calendar draws on that day (see [Day notes](/docs/calendars#day-notes)), written from the remote's Calendar tab, or the Notes tab's Calendar page. They live in `data/day-notes.json`, not in the display config. Each note is `{ "id", "date", "text" }`: `date` is `YYYY-MM-DD` on the household's calendar (the time zone in Settings, or the hub's own), and `text` is plain words, trimmed, with runs of spaces and line breaks made one space, at most 60 characters (an emoji counts as one). A day holds up to 3 notes. Notes are kept for 42 days after their day; the next write drops older ones.

### GET /api/day-notes

Returns `{ "notes": [{ "id": "…", "date": "2026-11-04", "text": "Picture day" }, ...] }`: every kept note, past days included, in the order they were written. Display access.

**Caching:** the answer carries an `ETag` and `Cache-Control: no-cache`, and a request whose `If-None-Match` matches gets an empty `304`. The display heartbeat names the same value (`revisions.dayNotes`), so a calendar asks again only when a note changed.

### POST /api/day-notes

Adds a note to a day. Requires a valid session; display access is not enough, because the wall only reads day notes.

**Body:** `{ "date": "2026-11-04", "text": "Picture day" }`. A day before today, a day more than a year out, a date that is not a real day, empty text or text over 60 characters is answered with `400`; a day that already has 3 notes with `409`. **Response:** `{ "notes": [ ... ], "created": { "id", "date", "text" } }`, every kept note plus the new one with its id, so a phone can reconcile in one step.

### PATCH /api/day-notes/:id

Changes one note's words. Requires a valid session. **Body:** `{ "text": "Picture day, wear blue" }`. Empty text removes the note. A note that is gone answers `404`; text over 60 characters, or a note whose day has passed, answers `400`. **Response:** `{ "notes": [ ... ] }`.

### DELETE /api/day-notes/:id

Removes one note. Requires a valid session. A note that is already gone answers the notes unchanged. **Response:** `{ "notes": [ ... ] }`.

---

## School timetables

The school week of each child, edited from the timetables window in the editor and drawn by the School Timetable module. Like chores and meals this is family data: it lives in `data/timetables.json`, not in the display config. One document holds every school's bell schedule, the subject list everyone shares, and one week per person, keyed by the `memberId` of a person in `/api/family`. See [School timetable](/docs/school-timetable).

### GET /api/timetables

Returns the whole document and the revision a save has to quote back: `{ "data": { "schools": [...], "subjects": [...], "timetables": [...] }, "revision": "..." }`. Display access, so the wall and the editor read the same thing. A household that has never saved gets an empty document carrying the default subject catalogue for its language; nothing is written until the first real save.

### PUT /api/timetables

Replaces the whole document. Requires a valid session. Send `{ "data": { ... }, "revision": "..." }` with the revision the edit started from, capped at 2 MB.

Every member ID is checked against the family roster inside the same locked section as the write, so somebody cannot be removed between the check and the file landing. Validation is all-or-nothing, and the store caps a household at 16 schools, 16 slots per school, 64 subjects, 64 timetables and 64 special days per school.

**Response:** the saved `{ "data": ..., "revision": ... }`, so the editor reconciles in one step. A save that started from an older copy comes back `409` with `"reason": "revision"` and the same two fields alongside the error, which is what lets the editor say somebody else changed this and offer to reload it.

### GET /api/timetables/holidays

School and public holidays from openholidaysapi.org, for the wall and for the editor's region picker. Display access.

- `?region=DE-NW` answers with `{ "regions": { "DE-NW": { region, year, schoolHolidays, publicHolidays, ok, fetchedAt } } }` for the school year running now; add `&year=2026` for the one starting September 2026. Every row carries its names in every language the source has, so one cached answer serves a household in any language.
- Several regions can be asked about at once, repeated (`?region=DE-NW&region=LU`) or comma-separated (`?region=DE-NW,LU`), because holidays belong to the school and one wall can show schools in several places. The answer is always that map, keyed by the normalized region code, whether one region was asked for or sixteen, so nothing branches on the count. Sixteen is the cap, the most schools one timetables document can hold; more than that comes back `400`.
- `?country=DE` answers with `{ country, subdivisions, regionCategory, hasSchoolHolidays, fetchedAt }`: the regions to choose from, what that country calls one of them in every language the source carries it in (`Bundesland`, `comunidad autónoma`), and whether the country has school holidays at all, so the editor can say so instead of showing an empty picker. A region wins when both are asked for.

A failed lookup is not an error here: that region's saved copy from `data/school-holidays.json` comes back with `ok: false` and a `messageKey` the caller phrases, so an offline display keeps showing the right thing. Coverage is partial and it moves, so read it from the answer rather than from a list: as this is written, only Germany, France and the Netherlands have school holiday dates, Spain has subdivisions and no dates, and the United States, Denmark and Brazil have neither. The upstream API answers an unknown country or region with an empty list rather than an error, so every code is validated here before a URL is built.

### POST /api/timetables/import/check

Reads a pasted Google Sheets link and previews it. Session required. Send `{ "url": "https://docs.google.com/spreadsheets/d/..." }`.

Nothing is written: applying an import is an ordinary `PUT /api/timetables`. The reply lists the tabs (up to 16) with the week read out of each one, which subject codes are new, and which family member each tab's name looks like it belongs to, or `{ "ok": false, "messageKey": "..." }` when the sheet cannot be read at all. A tab that will not download is reported on its own rather than failing the whole check.

The server builds every URL it fetches from the ID in the pasted text and addresses a tab by `gid`, never by name, so a link cannot send the hub anywhere else and a renamed tab cannot quietly import the wrong child's week.

---

## Backups

Take and restore a full household backup, the same thing **Settings > Backups & data** does, and read or clear the backup reminder.

### GET/POST /api/backup

Full household backup bundle, exports `config`, `family`, `chores`, `choreCompletions`, `meals`, `rewards`, `routines`, `todos`, `notes`, `dayNotes`<!-- unreleased: hide an event -->, `hiddenEvents`<!-- /unreleased --> and `timetables` as a single JSON file with a `_type: "home-screens-backup"` envelope and a `_version` marker (currently `2`). POST accepts the same shape (plus a legacy config-only format) to restore everything at once. Session required.

GET never returns credentials or icon pictures. A bundle can carry an optional `credentials` section, but only `POST /api/backup/credentials` produces one. It can also carry an optional `customIcons` section, the pictures the family added as icons: the editor and the phone fetch it from `GET /api/backup/custom-icons` (session required; `?summary=1` answers only `{ "count": ..., "bytes": ... }`) and add it when **Include your icons** is on. Restoring a bundle without it keeps the icons already on the hub, and anything pointing at an icon the hub does not have shows a standard icon. This is what **Save a backup** and **Restore from a file** in **Settings > Backups & data** use, and it is distinct from the upgrade-time config-only snapshots under `/api/system/backups`.

GET also adds a `plugins` section when any plugin is installed: `{ "plugins": [{ "id", "name", "version", "moduleType", "enabled", "source", "channel", "externalUrl", "settings", "archive" }] }`. `archive` is the plugin's folder as a gzipped tar in base64, the shape an install takes. Any plugin an install accepts (up to 50 MB packed) is carried. `archive` is left out only when adding it would take the bundle past the 100 MB a restore accepts; the smallest plugins go in first, and the editor, the phone and the automatic backup's status all name the ones left out. `GET /api/backup/plugins` (session required) answers `{ "count", "bytes" }`, how many plugins a backup carries and the size of their folders. `source` is present only as `"external"` (a link or a file) and `channel` only as `"beta"`. Plugin secrets and sign-ins are not here; they are in `credentials`. On restore each `archive` goes through the checks every plugin install runs, and the backup's version replaces the one installed. A plugin listed without usable files keeps the copy the hub has, with the backup's settings. Plugins the bundle does not mention are left installed.

To restore a bundle whose `credentials` section is encrypted, add a transient `_passphrase` field to the POST body (it is stripped before anything is written and never stored). Credential failures come back as machine codes so the editor can localize them: `400 { "error": "passphrase_required" }` when the section is locked and no password was sent, `400 { "error": "bad_passphrase" }` when it was wrong, and `400 { "error": "invalid_credentials" }` when the section is damaged. None of these write anything, dropping the `credentials` field and re-posting restores everything else.

A restore body is capped at 100 MB, room for a full icon library. The config inside it is checked for shape and for a valid display registry before anything is written, and if a later part of the bundle fails partway through, the parts that already landed are put back the way they were, so a failed restore doesn't leave a mix of old and new data.

**POST response:** `{ "restored": { "config": true, "chores": true, "choreCompletions": true, "meals": false, "rewards": false } }`, one flag per section, including `family` and `customIcons`, `true` for the ones the bundle actually contained. `missingIcons` counts the icons the restored data points at that this hub does not have, which happens only when the bundle was made without its icons. A modern bundle replaces the roster when `family` is present. Older bundles without it retain the current roster and fold legacy chore and calendar identities into it by ID first. When the bundle carried credentials, a `credentials: { applied: [...], skipped: [...] }` object is included too, `applied` naming the sections written, `skipped` naming anything deliberately held back (for example `auth.ipRestrictAccess`, when restoring it would lock the requesting device out). `missingPictures` counts the pictures and folders the restored screens point at that the library does not hold. `plugins` is `{ "restored": 2, "awaiting": [{ "moduleType": "radar", "name": "Weather Radar" }] }`: how many plugins the bundle put back, and the ones the restored setup needs that the hub still does not hold (`name` is absent for a bundle from before plugins were listed, where only the cards' type is known). Those are kept as `awaiting` in `GET /api/plugins/installed` until each is installed (the install takes the row off and gives the plugin the backup's `settings` unless it has its own) or dismissed with `PATCH /api/plugins/install` `{ "forgetAwaiting": "<moduleType>" }`. Each restore replaces the list. Once the bundle is written the restore always answers `200`: if a step after that fails (moving a picture into place, counting what is missing), the answer carries `warnings`, a list naming each such step such as `["pictures"]`, and the hub's log has the reason. `warnings` is absent when every step worked. A body that is neither a backup bundle nor a bare configuration returns `400 { "error": "Unrecognized backup format", "code": "backup.notABackup" }`. A zip whose pictures will not fit on the hub returns `400` with `code: "backup.noRoomForPictures"`, and nothing is written.

To restore a backup the hub saved by itself, post `{ "_auto": "<name>" }` instead of a bundle, with a name from `GET /api/backup/auto`. A JSON copy and a zip copy (pictures included) restore exactly as an uploaded one does, and the copy is never removed afterwards. Add `"_useSavedPassword": true` to unlock its keys with the backup password saved on the hub, which never leaves it; `"_passphrase"` and `"_withoutKeys": true` work as they do for a bundle. A name that is not an automatic backup's returns `400` and touches nothing.

A zip backup from a computer goes up first through [`POST /api/backup/upload`](#post-api-backup-upload), then restores with `{ "_archive": "<id>" }` in place of a bundle; `_passphrase` and `_withoutKeys` work the same way. An id that is no longer staged returns `400` ("That backup is no longer on the hub. Pick the file again."). The staged zip is removed once the restore is over, whatever the outcome, except a refusal about its saved keys (`passphrase_required`, `bad_passphrase`, `invalid_credentials`): the same id can then be posted again with the password or with `_withoutKeys`, and a zip nobody comes back for is removed after 15 minutes. A zip restore's answer also carries `pictures`: `{ "added", "replaced", "kept", "skipped", "failed" }`, where `skipped` counts zip entries that are not library pictures, and `failed` ones written but not moved into place. A picture that is not in the backup is left alone.<!-- unreleased: a copy before a restore --> A picture already on the hub that is the same file is left alone (`kept`). A different one of the same name stays in the library under the next free name (`beach.jpg` becomes `beach-2.jpg`) before the backup's takes its name; `keptBeside` counts those. `picturesNotInBackup` is `true` when the backup held no pictures and the restored screens show some of the hub's own.<!-- /unreleased --><!-- until released: a copy before a restore --> A picture already on the hub with the same name is kept when it is the same size and replaced when it is not.<!-- /until released -->

<!-- unreleased: a copy before a restore -->

Once a restore has passed its checks, the hub saves a copy of what it is about to replace among its automatic backups (no pictures, not sent anywhere, `before-restore-` in its name). When that cannot be saved, nothing is replaced and the answer is `409` with `code: "backup.noCopyBefore"`: post the same backup again with `"_withoutCopy": true` to go on without a copy (a staged zip waits for it as it does for a password); `noRoom` says whether a lack of room was the reason. When another backup was still being written after a minute, the answer is `409` with `code: "backup.stillSaving"`: nothing is replaced, and a restore a moment later works (a staged zip has to be uploaded again). The answer's `copySaved` says whether there is one.

<!-- /unreleased -->

### POST /api/backup/upload

Stages a zip backup on the hub, so a wrong password costs a re-post, not a re-upload. Session required. **Body:** the zip file itself, as the raw request body. **Response:** `{ "id", "hasCredentials", "credentialsEncrypted", "hasCustomIcons", "usesCustomIcons", "pictures": { "count", "bytes", "skipped" }<!-- unreleased: a copy before a restore -->, "holds": { "screens", "family", "lists" }, "savedAt"<!-- /unreleased --> }`, enough for the same prompts a JSON backup gets (the password, missing icons, plaintext keys); then post `{ "_archive": "<id>" }` to `/api/backup`. A staged zip that is not used is removed after 15 minutes. A file that is not a Home Screens backup returns `400` with `code: "backup.notABackup"`; a zip bigger than the room on the hub (less 200 MB kept free for the pictures to be copied out) returns `413` with `code: "backup.noRoom"`.

### POST /api/backup/archive

Builds a backup with pictures, as a zip. Session required. **Body:** `{ "bundle": { ... }, "pictures": "used" }`: the bundle exactly as the JSON backup would be written (from `GET /api/backup`, plus any icons and keys), and which pictures go with it, `used` (the ones the bundle's screens use) or `all` (the whole library). **Response:** an `application/zip` stream holding `backup.json` and the chosen pictures, or `204` when that set holds no files, in which case the JSON file is the backup. A body without a backup bundle, or `pictures` missing or `"off"`, returns `400`.

### GET /api/backup/pictures

Counts and sizes for the **Pictures** choice. Session required. Only `?summary=1` is answered (`400` otherwise): `{ "used": { "count", "bytes" }, "all": { "count", "bytes" }, "missing": 3 }`, where `missing` counts the files and folders the screens point at that the library does not hold, which no backup can carry.

### POST /api/backup/credentials

Builds the optional credential section of a backup bundle: `data/secrets.json`, iCloud app passwords, the Google Calendar / Google Photos / OneDrive grants, per-plugin secrets and OAuth tokens, and `data/auth.json`. The response is `Cache-Control: no-store`.

**Requires an editor password to be set**, not merely a session: `requireSession` is a no-op on an install with no password, and this is the only route that returns raw secret *values*. With no password configured it returns `403 { "error": "editor_password_required" }` and logs a `credential_backup_denied` audit entry.

**Body:** `{ "passphrase": "…" }` to seal the section (scrypt + AES-256-GCM, minimum 8 characters), or `{}` for a plaintext one. A password shorter than the minimum returns `400 { "error": "passphrase_too_short" }`.

**Response:** `{ "encrypted": false, "data": { … } }`, or `{ "encrypted": true, "kdf": "scrypt", "kdfParams": {…}, "salt": "…", "iv": "…", "tag": "…", "ciphertext": "…" }`. Sections this device has nothing for are omitted. The caller merges the result into a bundle from `GET /api/backup` as its `credentials` field.

### GET /api/backup/reminder

Returns when you last took a backup and when you last dismissed the reminder about it, which is how the editor decides whether to nudge you, plus how automatic backups are doing. Display access.

**Response:**
```json
{
  "lastBackupDate": "2026-03-08T12:00:00.000Z",
  "lastDismissedDate": null,
  "reminderStartedDate": "2026-03-01T10:00:00.000Z",
  "auto": { "enabled": true, "failed": null, "failedAt": null, "offsiteAt": "2026-03-08T09:00:04.000Z" }
}
```

`lastBackupDate` is set only by downloading a backup (`GET /api/backup`), and both it and `lastDismissedDate` are `null` until that has happened. `reminderStartedDate`, present once the reminder has started counting on a hub with no backup yet, is what it counts from until there is one; it is never a backup. `auto.failed` is `"backup"` when the last automatic backup did not work, `"offsite"` when it was saved but could not be sent to the storage folder, and `null` otherwise; `failedAt` is when. `offsiteAt` is the last time a copy left the hub, sent to the storage folder or fetched through the download link. A copy that never leaves the hub does not count as a backup for the reminder.

### POST /api/backup/reminder

Updates that state. Requires a valid session, so a wall cannot put the reminder off.

**Body:** `{ "action": "dismiss" }` to put the reminder off, or `{ "action": "start-counting" }` to start it counting on a hub with no backup yet (a date it already has stands). Any other `action` returns `400 { "error": "Invalid action" }`.

**Response:** the updated state, the same shape the `GET` returns.

### GET/POST /api/backup/auto

Automatic backups (the `settings.autoBackup` setting decides when they run). Session required.

GET answers the status: `lastOkAt`, `lastAttemptAt` and `lastError` (`"no-room"` or `"failed"`), `keysLeftOut` (`"no-backup-password"` or `"no-editor-password"`), `picturesLeftOut` (`{ "neededBytes": …, "freeBytes": … }`), `pluginsLeftOut` (names of plugins the last backup listed without their files because they did not fit or could not be read, or `null`), `offsite` (`lastOkAt`, `lastAttemptAt`, `lastError`, `pending`), `lastPulledAt`, `nextRun` (`{ "date": "2026-11-17", "time": "03:00" }` on the household's clock, `null` when off), `copies` (newest first: `name`, `bytes`, `savedAt`, `withKeys`, `withPictures`, `beforeRemoval`<!-- unreleased: a copy before a restore -->, and `beforeRestore` when it was saved before a restore<!-- /unreleased --><!-- unreleased: raspberry pi updates -->, and `beforeUpdate` when it was saved before an update of the Raspberry Pi itself<!-- /unreleased -->), and what is set up: `hasBackupPassword`, `destination` (`{ "kind": "webdav", "url": …, "username": … }` or `{ "kind": "smb", "host": …, "port"?: …, "share": …, "folder": …, "username": …, "domain"?: … }`), `hasLink`, `editorPasswordSet`. No password or link secret is ever in it.

POST saves one now and answers the same status once it has finished. A run already in flight, or an update being installed, returns `409` with `code` `"busy"` or `"updating"`. A run that fails is still a `200`; the status says why.

Copies are named `home-screens-auto-backup-<date>-<time>.json` (`.zip` with pictures, `with-keys-` before the date when they carry keys, and `before-removal-` before that for the copy saved just before a removal<!-- unreleased: a copy before a restore -->, or `before-restore-` for the one before a restore<!-- /unreleased --><!-- unreleased: raspberry pi updates -->, or `before-update-` for the one before an update of the Raspberry Pi itself<!-- /unreleased -->) and kept in `data/auto-backups/`. **Keep the last** counts only the scheduled and **Back up now** copies; a copy saved before a removal is kept for at least seven days, at most 30 of them, and after that while it is among the newest **Keep the last** of its kind. Keys in a copy are always locked with the saved backup password.

### PUT /api/backup/auto/secrets

Sets what automatic backups keep secret. Session required; the values are never sent back.

**Body:** any of `{ "backupPassword": "…" }` (at least 8 characters, and only once an editor password is set, otherwise `403 { "code": "editor_password_required" }`), `{ "backupPassword": null }` to forget it, `{ "destination": { "kind": "webdav", "url": "https://…/Backups/", "username": "…", "password": "…" } }` or `{ "destination": { "kind": "smb", "address": "\\\\nas.local\\Backups\\home-screens", "username": "…", "password": "…" } }` for the storage folder, or `{ "destination": null }` to stop sending. An empty `password` keeps the saved one, but only for the same kind on the same server (the same origin for WebDAV, the same host and port for a share). A WebDAV address must be `http` or `https`; a share address may be `\\server\share\folder` or `smb://server[:port]/share/folder`. Neither may carry a name or password. A share's `username` may be `DOMAIN\name` (a JSON string writes it `"DOMAIN\\name"`). A refused body answers `400` with a `code`: `url_invalid`, `url_scheme`, `url_credentials`, `address_invalid`, `address_no_share`, `address_credentials`, `address_bad_character`, `kind_invalid`, `username_required`, `password_required` or `password_too_long`.

**Response:** `{ "hasBackupPassword": true, "destination": { "url": "…", "username": "…" } }`

### POST /api/backup/auto/test

"Check it works": saves `home-screens-test.txt` in the storage folder and removes it again. Session required. With a body in the same shape as `destination` above (the form before it is saved) it checks those values; with `{}` it checks the saved folder. Answers `{ "ok": true }` or `{ "ok": false, "code": "…" }`, where `code` is `sign-in`, `not-found`, `no-room`, `too-big`, `unreachable`, `timeout`, `redirect`, `certificate` or `refused`, and for a network share also `share-not-found` (with `shares`, the names the storage offers, when it would list them), `no-write` or `too-old`. The same codes describe a failed upload in the status.

### GET/POST/DELETE /api/backup/auto/link

The private download link. Session required. GET answers `{ "token": "…" }` (`404` when there is no link), POST makes a new one (the old one stops working) and answers its token, DELETE removes it.

### GET/DELETE /api/backup/auto/files/[name]

One copy kept on the hub. Session required. GET downloads it; `?summary=1` answers what it holds instead (`hasCredentials`, `credentialsEncrypted`, `hasCustomIcons`, `usesCustomIcons`, `pictures: { count, bytes, skipped }`<!-- unreleased: a copy before a restore -->, `holds: { screens, family, lists }`, `savedAt`<!-- /unreleased -->). DELETE removes it from the hub. Any name that is not an automatic backup's is a `404`.

### GET /api/backup/latest

The newest automatic backup, for a NAS task or home server. **No session**: the link's secret is the proof, sent as `Authorization: Bearer <token>` or `?token=<token>`. No link, a wrong secret and no backup yet all return `404`; ten wrong tries from one address within 15 minutes return `429` for the rest of that time. It only serves a copy that already exists and never makes one. The IP allowlist still applies.

```bash
curl -fsS -H "Authorization: Bearer YOUR-LINK-SECRET" -OJ http://home-screens.local:3000/api/backup/latest
```

### GET /api/system/backups

Lists available configuration backups. Requires a valid session.

**Response:**
```json
{
  "backups": [
    { "name": "config-v0.9.0-20260308-120000.json", "size": 4096, "date": "2026-03-08T12:00:00Z" }
  ]
}
```

Pass `?download=config-v0.9.0-20260308-120000.json` to download a specific backup file.

### POST /api/system/backups

Restores a configuration backup. Requires a valid session.

**Body:** `{ "name": "config-v0.9.0-20260308-120000.json" }`

**Response:** `{ "ok": true }`

---

<!-- unreleased: plugin storage -->
## Plugin storage

What a plugin saved on the hub. Plugins use the [SDK calls](/docs/plugin-development#saving-data-and-pictures), which also explain the limits and the `code` values. The plugin must be installed, switched on and declare the `storage` permission, or the answer is `404 not-installed` or `403 no-permission`. The first three need display access, the last a sign-in.

| Endpoint | Method | Description |
|---|---|---|
| `/api/plugins/data/:pluginId` | GET | `?key=` answers `{ "entry": { "value", "revision" } }`, with `null` when nothing is saved. Without it, `{ "entries": [...] }`, narrowed by `?prefix=` |
| `/api/plugins/data/:pluginId` | PUT, DELETE | Save `{ "key", "value", "ifRevision"? }`, or remove `?key=` |
| `/api/plugins/images/:pluginId` | GET, POST, DELETE | List the pictures, download one from `{ "key", "url", "replace"? }`, or remove `?key=` |
| `/api/plugins/images/:pluginId/serve` | GET | The picture itself, at the `url` the list gives |
| `/api/plugins/storage` | GET, DELETE | How much each plugin has saved, or clear one plugin's data and pictures with `{ "pluginId" }` |

<!-- /unreleased -->
## Service health

### GET /api/secrets/attention

The services that are set up but not working right now, which **Settings > API keys** marks **Needs attention**. Session required.

**Response:** `{ "attention": { "google": "signIn", "immich": "unreachable" } }`, keyed by service id, and `{ "attention": {} }` when all is well. `signIn`: Google Calendar has calendars picked (`settings.calendar.googleCalendarIds`) and no Google sign-in that works. `unreachable`: the hub's last request to that server got no answer at all, or a `502`, `503` or `504` (Immich only, so far); any other answer, a refusal included, counts as reached, except that `GET /api/immich/validate` counts any ping that is not `ok`. The outcome is kept in the hub's memory, so a restart forgets an outage until the next request finds it again, and saving a new `immich_url` or `immich_api_key` clears it. The same object is `app.attention` in `GET /api/system/stats`, which **Settings > Status** reads.

---

<!-- unreleased: phone app -->
## Today

### GET /api/today

One whole day in one answer, for the Today page of the phone pages. `?day=tomorrow` answers for the day after; anything else is today.

**Response:** `{ at, day, date, timeZone, calendar, dinner, chores, due }`, and `missing` naming any part that could not be read.

| Field | Meaning |
|---|---|
| `calendar` | `{ events, out, unread }`, or `null` for a household with no calendars. Each event is `{ id, title, start, end, allDay, color, place, person, kind, age }`, with those already over still in. `out` names each calendar that did not answer as `{ name, lastReadAt }`. `unread` is true when no calendar answered and there is nothing to show. |
| `dinner` | `{ meal }`, or `null` where no meals are planned at all. `meal` is `{ name, emoji, startCookingAt }`, or `null` for a night with nothing planned. |
| `chores` | Each person who owes a chore as `{ id, name, emoji, color, done, owed }`. `null` when nobody does, and always for tomorrow. |
| `due` | `{ items, more }`. Each item is `{ id, listId, listName, text, dueDate, late }`: what is due that day, and for today also what was due before and is not done. `more` counts those past the first 12. |

`?part=more` gives the small answer the tab bar asks for every minute instead: `{ dinner, notes, timer, rewardsWaiting }`.

## Phone app

The Home Screens app signs in once, with the password or through the family's account, and then holds a key of its own, sent as `Authorization: Bearer hsp_<id>_<secret>`. The key works in that header only, never in the address, and only on the `/api/phone` routes below. Changing the password, turning it off, **Sign everyone out** and removing the phone under **Settings > Security** all end it at once. A key that is not good any more gets `401` with `"code": "phone.unknown"`. After 10 wrong keys in 15 minutes from one address, more wrong ones get `429` with a `Retry-After` header.

### GET /api/phone/hello

Whether this hub knows the app: `{ "app": 1 }`. Open, and the same for every household. An older hub has no such route.

### POST /api/phone/hello

Shows a phone that is signed in that this is still its own hub, before it sends its key. Open, and answered only at the hub's address on the internet; at home it is `403` with `phone.onlyFromOutside`. **Body:** `{ "phone": "<id>", "nonce": "<32 random bytes, base64>" }`. **Response:** `{ "app": 1, "proof": "<base64>" }`, an HMAC-SHA256 only that phone can check, over the nonce, the phone's id and the address asked. `401` with `phone.unknown` for a phone that is not signed in.

### POST /api/phone/keys

Signs a phone in. Needs the `hs-session` cookie from `POST /api/auth/login`; a sign-in that came from a phone key is refused with `403`. **Body:** `{ "name": "Kitchen iPhone", "platform": "ios" }`. **Response:** `{ "id", "key", "sealKey", "hubName" }`. The key is shown once, and the hub keeps only its hash. The answer clears that cookie. A password sent by the app itself makes a sign-in that is good for this route only, for 10 minutes. `409` with `phone.noPassword` when the hub has no password, or `phone.tooMany` at 50 phones.

### POST /api/phone/sign-in

Signs a phone in through the family's account, with no password. The app gets a pass for this hub from the account's service, and the hub asks that service whether it is good, so it works only on a hub that is linked for remote access and has a password. **Body:** `{ "pass", "name": "Kitchen iPhone", "platform": "ios" }`. **Response:** `{ "id", "key", "sealKey", "hubName", "view" }`. A pass works once.

A phone that is already on the list, because it came with the same account sign-in or sent the key it has here in the `Authorization` header, gets a new key and keeps its place: its person, its choices and its view stay, and its old key stops. `403` with `phone.passRefused` when the pass is not good, or `phone.signInAgain` when a grown-up removed this phone, signed everyone out or changed the password since; the phone then has to sign in to the account again. `409` with `phone.noPassword` or `phone.tooMany`, and `503` with `phone.accountUnreachable` when the hub is not linked or cannot reach the service. Wrong passes are limited like wrong passwords, and counted apart from them: `429` with a `Retry-After` header.

### POST /api/phone/session

Trades the key for an `hs-session` cookie that lasts a day, for the family pages. It works only at the address it was asked for at, and stops working the moment the phone is removed or its view changes.

The cookie opens `/remote`, `/chores` and exactly what those pages ask for. Anything else, at home and from outside, gets `403` with `auth.passwordSignInNeeded`: the config, plugins, keys, backups, updates, the network, restarting, letting displays in, the grown-up code and the list of phones among them. A page goes to `/login?needs=password` instead; the password typed there opens everything for an hour. For a phone in kid view the cookie opens only `/chores` and what it asks for, for the children the phone is for, and the rest gets `403` with `phone.kidView`.

### GET, PUT, DELETE /api/phone/me

What the phone says about itself: `{ "id", "name", "memberId", "people": [{ "id", "name", "emoji" }], "choices": { "rewards", "allDone", "notes", "timers" }, "quiet": { "from": "21:00", "to": "07:00" }, "view": { "kind": "grownUp" } }`. `quiet` is `null` when it is off. In kid view `people` holds only whom the phone is for, and `PUT` takes only `quiet` and the `allDone` and `timers` choices. `PUT` takes any of `name`, `memberId`, `choices`, `quiet`, `summary` and `reminders`, and leaves out what you leave out. `DELETE` signs the phone out.

A grown-up's phone is also answered `summary`, `reminders` and `calendars`:

- `summary` is `{ "at": "07:00", "about": "today" | "tomorrow" }`, or `null` when the daily summary is off. `at` is in the household's time.
- `reminders` is `{ "minutes": 45, "calendarIds": ["<id>"] }`, or `null` when event reminders are off. `minutes` is one of 10, 15, 30, 45, 60 and 120. A calendar that is gone is left out when it is saved, not refused.
- `calendars` is the household's calendars to pick from: `[{ "id", "name", "color", "suggested" }]`. `suggested` is `true` for a calendar added with a link, which the app ticks until the person says otherwise. A calendar's address is never answered.

A phone in kid view is answered none of the three and may set neither.

### PUT /api/phone/view

Switches the phone to kid view, or back. **Body:** `{ "view": { "kind": "kid", "memberId": "<id>" } }`, `{ "view": { "kind": "kid", "everybody": true } }` or `{ "view": { "kind": "grownUp" } }`, with `"password"` for any change away from a kid view. **Response:** `{ "view": { "kind", "memberId", "everybody" } }`. Every sign-in the phone had on the family pages ends, and none is made. `403` with `phone.kidView` when the password is missing, `401` with `invalid_password` when it is wrong, and `429` after too many wrong ones, counted together with the sign-in page's.

In kid view the key works only here and on `me`, `push`, `today` and `session`. When its person leaves the family, the phone stays in kid view for nobody until a grown-up changes it.

### PUT /api/phone/push

Where notifications for this phone go. **Body:** `{ "token": "<text>", "environment": "sandbox" | "production" | "android", "widgets": true }`. `widgets` can be left out. For an iPhone, `environment` is which of Apple's two services the token belongs to, and the token is hex. For an Android phone it is `android`, and the token is the one Firebase Cloud Messaging gives the app: 20 to 4,096 letters, digits, `_`, `-` and `:`, kept exactly as it came. The token is stored and never answered.

With an address stored and a choice switched on, the hub tells the phone when somebody asks for a reward (`rewards`), when the last chore of the day is done (`allDone`, once a day), when there is a new note (`notes`), and when a timer is over or a step waits for a tap (`timers`). It never tells the phone that made the change, and in the `quiet` hours, which are in the household's time, only timers come through. Each message is locked on the hub for that one phone.

A grown-up's phone that asked for them is also sent two messages at times of its own:

- **The daily summary** (kind `summary`), once a day at `summary.at`: the day's events, then birthdays, dinner, the chores left and the to-dos that are due. It lists six events and counts the rest. A calendar that did not answer is named. Nothing is sent for a day with nothing at all on it. A hub sends up to four minutes early, the same every day. A summary that could not be sent at its time is sent up to two hours late, and then not at all. Quiet hours do not hold it back. A tap opens Today, on Tomorrow for a summary about tomorrow (`tab` is `tomorrow`).
- **Event reminders** (kind `event`), `reminders.minutes` before an event on one of `reminders.calendarIds` starts. Events that last all day, birthdays and holidays are in the summary only. The message carries `startsAt`, and is not worth showing once the event has begun. A reminder that would fall in the quiet hours comes five minutes before they start, and says the day and the time. A reminder is sent at most five minutes late, each event once, and at most 30 a day to one phone.

The hub reads no calendar for these beyond what its walls read already, except while no wall is reading: then once an hour for reminders, and once for a summary.

An Android phone sends `"widgets": true` when its widgets show this home. Once it has, the hub sends it a locked message of the kind `today`, with no words in it, a few seconds after something on them changes: chores, events, dinner or shopping. The app shows nothing and asks for `GET /api/phone/today` again. These go out at most once a minute, and after 20 in a day at most every 20 minutes. A change made in the calendar itself is noticed when a wall next reads the calendars.

### GET /api/phone/today

Everything the app's first page and its widgets show, in one answer that is never more than 32 KB: `at`, `date`, `timeZone`, `hubName`, `language`, `people` (with `choresDone` and `choresOwed`), `events` (what is left of today), `dinner`, `shopping`, `requests` (rewards waiting for a grown-up) and `timer`. In kid view only `people` is filled in, with whom the phone is for. Times are milliseconds since 1970. A part that could not be read is `null` or an empty list, and its name is in `missing`. A calendar that takes longer than three seconds counts as one that could not be read, unless an earlier answer from it is still at hand.

`dinner` is `{ "name", "emoji", "photo", "startCookingAt" }`. `photo` names the picture of a dinner that comes from Mealie, and changes when the picture does. It is `null` when there is none.

`ahead` is the next six days, each `{ "date", "events", "dinner" }` in the same form as today's, with at most four events. Events go no further ahead than the household reads its calendars. In kid view it is empty.

### GET /api/phone/dinner-photo

The picture of a dinner, as a small WebP image. **Query:** `photo`, the name that `GET /api/phone/today` gave for it. `404` with `phone.noPhoto` when no dinner of the next seven days has that one, and `403` with `phone.kidView` on a phone in kid view.

### POST /api/phone/requests/[id]

A grown-up's answer to a reward somebody asked for. **Body:** `{ "answer": "yes" }` or `"notYet"`. **Response:** `{ "request": { "id", "status" } }`. The same answer twice is fine. `409` with `phone.alreadyAnswered` when another grown-up said something else first, with the `request` as it stands, and `404` with `phone.requestGone` when it ran out.

### POST /api/phone/shopping

Adds a thing to the family's list. **Body:** `{ "listId", "text", "clientId" }`. `listId` can be left out. **Response:** `{ "item": { "id", "text" } }`. Something already on the list is not added again.

### POST /api/phone/shopping/[itemId]

Ticks a thing, or puts it back. **Body:** `{ "listId", "done": true }`, with the ids that `GET /api/phone/today` gave. **Response:** `{ "item": { "id", "done" } }`.

### POST /api/phone/timer

**Body:** `{ "id", "action", "clientId" }`, where `action` is `pause`, `resume`, `addMinute` or `stop`. **Response:** `{ "timer": {...} }` as in `GET /api/phone/today`, or `{ "timer": null }` when none is running. `409` with `phone.timerChanged` when another timer has started since.

### GET /api/phone/walls

Where a picture can go: `{ "walls": [{ "id", "name" }], "albums": [{ "path", "name" }] }`. The first album is the library itself, with an empty `path`.

### POST /api/phone/photos

Saves one JPEG of up to 10 MB in the photo library, sent as a form with `file`, `album`, `wallId`, `showNow` (`1`) and `clientId`. With `showNow` the picture also shows on that wall for a minute. **Response:** `{ "path", "shown" }`. `shown` is `false` when the wall is off; the picture is saved all the same.

A `clientId` (1 to 64 letters, digits, `-` or `_`) makes a repeat safe: the same one within an hour gets the first answer again and nothing is done twice.

### GET /api/phones

The signed-in phones, for **Settings > Security**. Needs a sign-in made with the password. **Response:** `{ "phones": [{ "id", "name", "memberId", "createdAt", "lastSeenAt", "notifications", "view" }] }`. `lastSeenAt` is kept to within about 10 minutes across a restart.

### PUT /api/phones/[id]

Changes what a phone is for. Needs a sign-in made with the password. **Body:** `{ "view": ... }` as in [PUT /api/phone/view](#put-api-phone-view). **Response:** `{ "view": ... }`. `404` with `phone.notFound` when it is not signed in any more.

### DELETE /api/phones/[id]

Signs one phone out. One that came through the account has to sign in to the account again before it can come back. Needs a sign-in made with the password. `404` when it is not signed in any more.

---

<!-- /unreleased -->
## All endpoints

Every route the hub serves, generated from the route files, with the access each method needs:

- **Open**: nothing, even once a password is set.
- **Session**: a signed-in browser (the `hs-session` cookie).
- **Display**: display access: a session, a display that has been let in, or the display key (see [Access](#access)).
- **Media**: display access, or a signed link to one photo or video.
<!-- unreleased: phone app -->
- **Phone**: the key of a phone signed in with the Home Screens app (see [Phone app](#phone-app)).
<!-- /unreleased -->
- **Adopted display**: no token, but the `display` ID has to be one the hub has adopted (see [Display-only Pis](/docs/raspberry-pi#display-only-pis)).

With no password set, only the adopted-display check applies<!-- unreleased: phone app -->, and a phone still needs its key<!-- /unreleased -->.

{% endpoint-list /%}

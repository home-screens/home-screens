---
title: Module Reference
nextjs:
  metadata:
    title: Module Reference
    description: Every configuration option for all 48 built-in Home Screens modules, clocks, weather, calendars, sports, news, chore charts, meal planners, and more.
    alternates:
      canonical: /docs/module-reference
---

Exhaustive per-module option tables for every built-in module. If you're new to the module system, start with the [Modules guide](/docs/modules), this page assumes you already know which module you want and are looking for the exact field names.

Home Screens includes {% $stats.moduleCount %} built-in modules organized into {% $stats.categoryCount %} categories. Each module can be dragged onto the canvas from the module palette in the editor.

One of those categories, **Health & fitness**, has no built-in modules yet. It is reserved for add-ons such as Strava and Garmin, stays hidden in the module palette until you install one, and so has no section below.

Where a module has a `refreshIntervalMs` option, its default comes from that module's fetch cache lifetime rather than a value written into the module itself, so it stays in step with how long the server caches the same data. The numbers below are the current defaults; you can always override them per module.

{% module-reference %}

{% category name="Full Screen" %}
These modules are designed to fill the entire display as ambient, always-on screens. They use the `fillsCanvas` flag, position, size, and style controls are hidden in the editor since the module always occupies the full display area.

**Themes:** all six full-screen modules share one `theme` field with twelve color palettes: `linen`, `paper`, `mist`, `sandstone`, `vellum`, and `bloom` (light), `charcoal`, `midnight`, `slate`, `aurora`, `obsidian`, and `horizon` (dark). Leave `theme` unset to inherit the display-wide default from **Settings > Screen** (`fullscreenTheme`); with neither set, the photo viewer paints Midnight, the chore chart Charcoal, and the others Linen. Anything that isn't one of the twelve ids falls back to Linen.

The six newer themes (`sandstone`, `vellum`, `bloom`, `aurora`, `obsidian`, `horizon`) additionally carry their own accent color and, on the Full-Screen Calendar only, an event style deciding how event blocks are painted: a faint tint (`linen` and the other original themes), a translucent card, a solid color fill, or a plain surface with a colored edge. All but `vellum` also paint a static gradient behind the module. On the calendar, chore chart, meal planner, and news, setting `accentColor` overrides the theme's own accent and leaving it empty follows the theme. On Full-Screen Weather an empty `accentColor` follows the weather (amber for clear, blue for rain, violet for storms), the Forecast and Conditions views draw no accent, and the theme only shows when `skyLayer` is `still` or `off`, since the living sky paints its own colors. The photo viewer has no accent.

With neither `theme` nor the display default set, the Full-Screen Chore Chart paints Charcoal and the Full-Screen Calendar Linen. The older `darkMode` boolean those two carried was retired in schema 17: a module whose boolean picked the other palette, and that was not already following a display default, had that palette written into `theme`.
{% /category %}

{% module type="fullscreen-calendar" %}
A fullscreen ambient calendar display inspired by Skylight, designed to fill the entire screen. Automatically sizes to the display dimensions and pins to position (0,0). Pulls from any iCal feed, Google Calendar (via iCal URL or OAuth), or iCloud (app-specific password), see [Calendar setup](/docs/calendars).

{% fields /%}

In the schedule and day timeline views, descriptions only draw when the event block is tall enough to fit them, so short events show the title alone even with the toggle on.

The up next view is a fixed box, so when descriptions would push its last row off the bottom, the listed events drop theirs first, then the big card, until everything fits. In the family grid a cell only reserves room for the descriptions its events actually have, so plain events still fit next to described ones.

**View details:**

- **schedule**: Multi-day time grid with events positioned by start/end time. Shows a "now" line and supports configurable hour range.
- **week-list**: Day-by-day vertical list of the current week's events with collapsible past days.
- **month-grid**: Traditional month calendar grid with event dots/names in each cell and today highlighted.
- **day-timeline**: Single-day vertical timeline with event blocks, location details, and hour markers.
- **agenda**: Scrollable list of upcoming events across multiple days, grouped by date.
- **family-grid**: People as rows, the week as columns. Each person set up under **Settings > Family** gets a row; events on calendars that belong to nobody sit once on an Everyone row. Without people, every calendar with an event this week gets its own row.
- **up-next**: The next event, big: title, time, place, countdown (or progress while it is running), then short lists for later today, earlier today, and tomorrow.
- **free-time**: One track per person for today, busy blocks and free gaps side by side, with a card naming when everyone is free. Events on shared calendars count as busy for the whole household.
- **rolling**: The next few weeks as a grid whose top-left cell is always today. Weekday columns shift one left each midnight, weekends are shaded, and each new month is marked on its first day. `rollingWeeksToShow` sets the week count (1–8, default 6).
- **multi-week**: Whole weeks as a grid, starting with the week today is in. The weekday columns stay put, so today moves along the top row through the week and the days behind it fade (with `dimPastEvents` on); the grid moves up a row when a new week starts. `weeksToShow` sets the week count (2–12, default 6), `startDay` the first column, and `showWeekNumbers` prints a week number beside each row.

**Looking ahead:** with `eventTapDetails` on, every view but **up-next** and **free-time** has arrows on the right of its header that step it a week (a month on **month-grid**, a day on **day-timeline**, its columns on **schedule**) forward or back, up to eight weeks either way (two months back and six ahead on a month); a sideways swipe on it does the same instead of changing screens.<!-- unreleased: the rest of 1.18 --> On a card that fills the screen the swipe changes screens instead, if there is another screen to go to.<!-- /unreleased --> While away the title names the period, a tag says which (Next week, In 3 weeks), past days are not faded or collapsed, and **Back to this week** (**Back to this month** on **month-grid**, **Back to today** on **day-timeline** and on a **schedule** showing fewer than seven days) goes straight back; a minute after the last touch on the screen it slides back by itself.

**People:** the family grid and free time views read the household list under **Settings > Family**. Choose each person’s calendars under **Settings > Calendar > Whose calendars?** A calendar picked for nobody is shared.

**On the wall:** with `eventTapDetails` on, `wallViews` puts view buttons under the heading: the calendar's own `view` plus up to three more, in the editor's order (new modules get **week-list** and **month-grid**). `showOnePerson` adds a person button that shows one person's or one family group's events, with the shared calendars and holidays; it needs at least two people with calendars of their own. A minute after the last touch the calendar goes back to its own view and everyone. When the color key lists calendars, it becomes a **Calendars** button: **Show** hides a calendar from this browser only (kept in the browser's storage as `hs.calendar.hiddenSources`), and **Color** recolors it for every wall through `POST /api/calendar/appearance`. On a day with more events than fit, the calendars listed in `calendarOrder` (**Settings > Calendar > Calendar order**) keep their rows first. See [On a touchscreen](/docs/calendars#touch).
{% /module %}

{% module type="fullscreen-chore-chart" %}
A fullscreen ambient chore chart display designed to fill the entire screen. Reads members from `data/family.json` and chores from `data/chores.json` so the fullscreen display, module views, and remote Chores tab all share the same source of truth. Automatically sizes to the display dimensions and pins to position (0,0).

{% fields /%}

**Layout details:**

- **Portrait**: Header with date and completion percentage, horizontal member chips with progress bars, stacked time-of-day bands (morning/afternoon/evening/anytime), and a star chart grid at the bottom for weekly tracking. By person, the chips give way to one section per person.
- **Landscape**: Top bar with date and member chips, one column per time of day (or per person), and a horizontal star chart in the footer.
- Only people with a chore today get a chip. Someone with chores on another day of the week is named in a "Day off" line under the chips; someone with no chores at all this week is left off the chart.

**Rewards store view:**

The `rewards-store` view displays a fullscreen rewards browsing and redemption interface. It opens on **Tap your name**: the people with chores this week first, then anyone else holding tickets or with a reward on record, and nobody with nothing to spend (everyone, when no one qualifies yet). The pick is forgotten a minute after the last touch or once a reward is redeemed. A member picker at the top shows each member's ticket balance. The main area shows a grid of available rewards with ticket costs and eligibility indicators. Members can redeem rewards directly from the display when they have enough tickets. When the [grown-up code](/docs/chores#what-kids-can-and-cannot-do) guards spending tickets, the confirm button reads **Ask a grown-up** and takes the code first. When `showRewardsButton` is enabled, a toggle button in the chore board header lets users switch between the chore board and rewards store without changing the module config; a store opened that way goes back to the chore board a minute after the last touch.

**Reward history views:**

Three read-only views of what the family has redeemed, newest first, covering the 90 days the hub keeps. When the history runs past the screen the list scrolls by touch and says how many more are below.

- **reward-history**: Grouped under Today, Yesterday, This week and Earlier. Each row leads with the reward, with the person under it.
- **reward-totals**: Three tiles for the last 30 days (tickets spent, rewards redeemed, the family's favorite) over a one-line list, which fits the most history. The rewards store's **History** button opens this view and returns to the store after a minute without a touch.
- **reward-spotlight**: The newest redemption as a large card, with the rest listed under it.
{% /module %}

{% module type="fullscreen-meal-planner" %}
A fullscreen ambient meal planner display that shows the weekly meal schedule at a glance. Reads from the same meal data as the standard meal planner module. Supports light/dark themes with multiple color palettes.

{% fields /%}

Enabled slots, week start day, default slot times, and 12/24h formatting are **household-level settings** stored in `data/meals.json`: edit them once under `/remote` > Meals > Settings and every meal-planner module on every display picks up the change. The time format defaults to the household **Time format** setting (**Settings > Location & language**); pick an explicit 12- or 24-hour option in meal settings only if meals should differ from it.

**View details:**

- **week**: Full 7-day grid with meal cards organized by slot, today highlighted.
- **today**: Focused view of today's meals with large cards and details. Once the day's last meal is over it shows tomorrow's.
- **menu-board**: Restaurant-style board layout for displaying the week's menu.
- **next-meal**: Large display of the next upcoming meal with context label.
- **recipe**: The next meal's recipe, big enough to read across the kitchen: its photo or emoji, prep and cook time, how many it serves, the other dishes of that meal, the ingredients and numbered steps (a Home Screens meal shows its notes instead of steps). It shows the next meal that has a recipe, skipping meals typed straight into the plan like "Eating out", and moves to tomorrow once today's meals are over. A long recipe splits into pages that turn every 30 seconds; later pages drop the ingredients so the steps get the whole screen. With `interactive` on, **Back** and **Next step** move through the steps (the screen stays put while someone is cooking along), tapping a step jumps to it, and tapping a side or dessert opens its own recipe. In landscape the ingredients sit on the left and the steps on the right.
- **grocery**: The grocery list the family uses, in two columns (three in landscape): the Mealie shopping list while the meal plan lives in [Mealie](/docs/meals#mealie), otherwise this week's list built from the planned meals, the same one the phone shows. Only what is still to get is drawn; the header counts what is left and what is ticked. With `interactive` on, tap an item to tick it off: it is crossed out where it is for a moment, so a wrong tap can be undone, then leaves the list.
- **recipes**: The recipe book, for cooking from the wall instead of a book on the counter. Every recipe as a tile with its photo (or emoji), name and cooking time, three across (six in landscape), under chips for Favorites, Recently made and All, then the household's cookbooks and categories; chips that do not fit in two rows sit behind a **+ N more** chip. With [Mealie](/docs/meals#mealie) connected the book is Mealie's recipes, whether or not the plan lives there; otherwise it is the meals saved with ingredients or notes. With `interactive` on, the tiles scroll with a finger (and go back to the top a minute after the last touch), tapping the search box brings up a keyboard on the wall in the household's language, and tapping a recipe opens it on the recipe card. It never turns pages by itself.

**Tapping a meal:** `tapRecipeAction` works as on the [Meal Planner](#meal-planner), with the recipe card drawn in this module's theme.

**Family ratings:** a rated recipe shows its family average as stars. With `interactive` on, **week**, **today**, **menu-board** and **next-meal** carry a **Rate dinner** button, and **recipe** and the recipe card a **Rate meal** button; each opens a dialog where a person picks their name and taps one to five stars, and it closes after two minutes with nobody touching it. `showFamilyRatings: false` hides the stars and the buttons on this module only. See [Rate dinner as a family](/docs/meals#family-ratings).

**Scrolling:** with `interactive` on, the grocery list scrolls with a finger instead of turning its pages, and a week or today too long to fit even at the smallest text scrolls too. Each slides back home a minute after the last touch.

**Looking ahead:** with `interactive` on, the **week** view has arrows (or a sideways swipe) to step to next week's plan and back, eight weeks either way (three ahead and one back while the plan lives in Mealie), with **Back to this week**; a minute after the last touch it slides back by itself.<!-- unreleased: the rest of 1.18 --> On a card that fills the screen the swipe changes screens instead, if there is another screen to go to.<!-- /unreleased -->

**Planning from the wall:** with `interactive` and `wallPlan` on, the recipe card (opened from a meal or the recipe book) carries **Put on the menu**, and the **week** view a plus on each empty meal. Planning works as on the [Meal Planner](#meal-planner).

**Adding to the grocery list:** with `interactive` and `wallAdd` on, the **grocery** view has an Add button that opens the wall's keyboard. It adds as on the [Meal Planner](#meal-planner).
{% /module %}

{% module type="fullscreen-weather" %}
A fullscreen weather dashboard with eight views. **Panorama** stacks the current conditions, an optional next-hour rain strip, a temperature curve, a 7-day outlook with range bars, and a row of stats. **Wide strip** is Panorama's parts side by side, for a module that spans the width of a landscape screen but not its height: the current conditions, then the temperature curve over the stats, then the outlook, with the text sized to the module's area rather than its height. In a portrait box the three columns stay, each in a tall form: the hours run down the middle column as rows and each forecast day gets a band of its own. **Almanac** is a grid of instrument cards: sun arc, moon phase, wind, humidity, pressure, UV, and visibility, plus the next 12 hours. **Ambient** is a large, plain read for across the room. **Week ahead** gives each forecast day its own band (or, on a landscape display, its own column) with the day's icon, description, rain chance, wind (when the weather source reports a daily figure), and a high/low bar on a shared scale. **Hour by hour** draws the next 24 hours as a timeline (48 on sources that report every three hours): a temperature curve through every hour, with rain chance and wind beside it. It runs down the page on a portrait display and across it on a landscape one. **Forecast** is the whole forecast on one page, laid out like a phone weather app: the temperature over the sky, an hour strip, the day list with range bars, the rain radar in a card (its **Map style** is Light by default, a faded map with grey names so the rain is the only colour; Standard and Dark are the plain and the night-time maps), and the first two cards on the module's card list. On a landscape display it takes the tablet arrangement: the hour strip beside the map, the day list, and up to six cards (eight with the map off) filled from the top of the card list, the short middle row first. **Conditions** is the rest of that page: air quality, wind compass, sunrise and sunset, the moon, UV, feels like, humidity, rainfall, visibility, pressure and the next hour's rain, two across (four on a landscape display), in the card list's order. The cards are one list, `cards`: the cards that are on, in the order they show, edited as a list with a switch per card, drag handles and **Reset order**; air quality keeps its wide shape wherever it sits. A card on the list still hides itself when the weather source does not send what it shows, and the air quality card needs an OpenWeatherMap key whichever weather source you use.

The **Sky** setting picks the background: **Living** paints an animated sky that follows the weather and the time of day (clear, golden hour, night, partly cloudy, overcast, fog, rain, thunderstorm, snow), **Still** tints the theme background by the conditions, and **Off** leaves the plain theme. Living uses white text over translucent cards; Still and Off keep the theme's colours.

Every view has a portrait and a landscape layout, picked automatically from the display's shape.

Some panels depend on what your weather source provides, and hide themselves when it has nothing to show:

- **Next-hour rain** needs minute-by-minute data, which only Pirate Weather offers today.
- **Weather warnings** need alerts, available from Pirate Weather and NOAA.
- **Feels like** comes from every source except SMHI and Environment Canada.
- **Pressure** comes from every source except WeatherAPI and Environment Canada.
- **Dew point** comes from Pirate Weather, NOAA, Open-Meteo, and the UK Met Office.
- **UV index** comes from Pirate Weather, the UK Met Office, WeatherAPI, and Open-Meteo.
- **Visibility** comes from Pirate Weather, NOAA, and the UK Met Office.

The temperature curve draws however many hours your source returns, and its heading says how many. Most sources give 48 hours; OpenWeatherMap gives 5 days in 3-hour steps; NOAA gives about 6 days hourly.
{% /module %}

{% module type="fullscreen-photo" %}
A fullscreen digital photo frame that cycles through photos from any photo source (a library folder, Immich, an iCloud shared album, OneDrive, Unsplash, NASA or [paintings from museums](/docs/backgrounds#paintings-from-museums), with [Google Photos available as an import](/docs/backgrounds#google-photos)), **or displays a single pinned photo** as a static wallpaper. Supports transitions, shuffle, and an optional clock overlay, and can mix in videos from a library folder, Immich or iCloud.

The editor's **Mode** dropdown chooses between Slideshow, Collage and Single photo. Single-photo mode simply sets the `file` field, picked in the [Pictures & videos window](/docs/backgrounds#choosing-a-picture) from any of its tabs; the source, interval, transition, and shuffle controls are hidden while `file` is set. "Single photo" is only an editor UI label, nothing stores a "mode" setting on the module itself. The slideshow's source is `photoSource`, described under [PhotoSource](/docs/configuration#photo-source).

**Collage** scatters several photos across the screen at once, like prints dropped on a table: each at its own angle, some overlapping. You choose how many are out at a time (4 to 24), whether each is a Polaroid, has a white border or no frame, how far they may tilt, and whether they pile up over the whole screen or spread out with gaps between them. **Background** is what shows between them: the theme's own color, or one of three corkboards. **New pictures** is how often the collage changes, from every minute to once a day, and it follows the clock, so every hour changes on the hour and once a day changes at midnight. **What changes** swaps either the whole collage at once or one picture at a time, spread evenly across that time. Every photo in the source is shown once before any comes round again, and a wall that restarts lays out the same collage it had. **Layout** is who places them. **Scattered for you** deals a new scatter with every change. **Arranged by you** lets you place them yourself: press **Arrange pictures**, then drag a picture on the screen to move it, turn it with the round handle and resize it with the square one, or use the sliders for the picture you clicked. Each picture can keep the photo's own shape or always be tall, wide or square, **Bring to front** and **Send to back** change which lies on top, and **Size of all pictures** makes them all bigger or smaller together. The photos still change on the clock; each one appears in the place you made. Press **Done** or Escape when you are finished, and **Start again from a scatter** throws your arrangement away for a fresh one. A collage is photos only: videos and Live Photos in the source are skipped. On a touch display, **Next** deals a new collage right away and **Pause** keeps the one that is up. It stores `collage: true` and the `collage*` fields below.

{% fields /%}

{% callout type="note" title="Immich source" %}
Until both **Server URL** and **API key** are saved on the Immich card in Settings > API keys, the Immich option in the **Photo source** list says it needs setting up. Album and person filters are mutually exclusive, selecting one clears the other. The key needs `asset.read` and `asset.view` to show photos, plus `album.read` and `person.read` for the album and person lists; see [which boxes to tick](/docs/backgrounds#immich-key).
{% /callout %}

{% callout type="note" title="OneDrive source" %}
Until a Microsoft **Application (client) ID** is saved in Settings > API keys, the OneDrive option in the **Photo source** list says it needs setting up. Signing in happens in the module itself: click **Sign in with Microsoft** and enter the shown code at the link on any device. Photos shuffle on every refresh; very large folders use a random sample of 1,000 photos. The full walkthrough is in [OneDrive photos](/docs/modules#one-drive-photos).
{% /callout %}

**Touch:** with `interactive` on (unset counts as on), a tap on the photo brings up back, pause and next for six seconds after the last touch, with where the show is ("3 of 12") and, for a library folder, the folder's name. The tap itself never moves the photo. A pause from the wall plays again a minute after the last touch, with a small pause mark in the corner once the bar is gone. A sideways swipe still changes screens. The family remote's Photos tab sends the same back, pause and next. A single pinned photo has no bar, and the editor shows none.
{% /module %}

{% module type="fullscreen-news" %}
The News Headlines feeds on the whole canvas: one story at a time with its photo, or a newspaper-style front page. Follows the same feed list, shorthands, and filters as [News Headlines](#news-headlines).
{% /module %}

{% module type="clock" %}
Displays the current time with optional date information. Supports {% $stats.clockViewCount %} visual styles.
{% /module %}

{% module type="calendar" %}
Shows upcoming events from any iCal feed, Google Calendar (via iCal URL or OAuth), or iCloud (app-specific password), with multiple view modes.

{% fields /%}

Configure sources in **Settings > Calendar**: see [Calendar setup](/docs/calendars). Supports multiple calendars with color-coding: each calendar starts in its own color (Google's, Apple's or the one set on a link), which **Settings > Calendar** can replace (`calendarOverrides`).

**Colored event style:** In `colored` mode, timed events drop the dot and pill and render their start time plus title in the calendar's own color, the time prefix is constant-width and zero-padded (e.g. `08:05 AM`) and follows the household **Time format** setting. All-day events render as solid calendar-color pills with white or near-black text depending on the color's brightness. Day cells list all-day events first, then timed events by start time, in both styles.

**Grid themes:** The multi-week and month views share one grid and one theme. `banner` is the original look. The three newer themes share a cleaner grid, a month heading at the top, small day numbers with a filled badge on today, a ring around today's cell, and multi-day events drawn as one connected bar, and differ in how events render: `clean` shows a short colored time next to a bold title, `minimal` drops times so full titles always fit (best at 6+ weeks or across the room), and `vivid` fills every event with its calendar color for maximum pop. In the month view the days before and after the month are dimmed; in the multi-week view the days already passed this week are dimmed and each new month is marked on its first day. Calendar modules start on `banner`; switch the theme under the View mode picker. The rolling weeks view (`viewMode: "rolling"`, 1–8 weeks via `weeksToShow`) uses the same themes; its top-left cell is always today, weekend cells are shaded under every theme (banner included), and each new month is marked on its first day.

<!-- unreleased: the rest of 1.18 -->
**Multi-day events:** `multiDayEvents: "bars"` draws an event over several days as one bar with its title once a week, in the multi-week, month and rolling views under every theme (a tint of the calendar color under `banner` with the `classic` event style, solid otherwise). `each-day`, which is also what an unset value means, repeats it on every day. See [Trips, camps and other long events](/docs/calendars#multi-day-events).
<!-- /unreleased -->

**Looking ahead:** with `eventTapDetails` on, arrows in the header step the view forward or back: the **daily** view by its own run of days (`daysToShow`), **month** by a month, and **agenda**, **week**, **multi-week** and **rolling** by a week, up to eight weeks either way (two months back and six ahead on a month). A sideways swipe on the card does the same instead of changing screens, **Back to this week** (**Back to this month**, **Back to today**) goes straight back, and a minute after the last touch it slides back by itself.<!-- unreleased: the rest of 1.18 --> On a card that fills the screen the swipe changes screens instead, if there is another screen to go to.<!-- /unreleased -->

**On the wall:** with `eventTapDetails` on and a card at least 400 px tall, `wallViews` and `showOnePerson` work as on the [Full-Screen Calendar](#full-screen-calendar): view buttons for the card's own `viewMode` plus up to three more (new cards get **week** and **month**), and a person button for one person's or one family group's events, both back to normal a minute after the last touch. The **Calendars** button on the color key, and `calendarOrder` for the grid views, work the same way too.

{% /module %}

{% module type="countdown" %}
Counts down to one or more future events with visual progress rings. Each event can have a picture, chosen in the [Pictures & videos window](/docs/backgrounds#choosing-a-picture) from your library, the built-in drawings, Immich, Unsplash, NASA or the Art tab. By default the next event's picture fills the whole screen behind every module. A countdown set to **Show on every screen** keeps its picture behind the countdown instead, because each screen keeps its own background; turning that off brings the full-screen picture back. Turn **Fill the whole screen** off to keep it behind the countdown only, with dimming, size and position sliders like a calendar day's picture. When the countdown lists every event, the picture sits behind the next event's rows and not the others. A new picture on a yearly event or holiday starts with **Fill the whole screen** off, so a repeating picture doesn't take over the screen all year. With **Fill the whole screen** on, **Only near the event** keeps the picture behind the countdown until a set number of days before the event (**Days before**, 14 to start), then lets it fill the screen.
{% /module %}

{% module type="quick-timer" %}
A kitchen timer on the wall for touchscreens: a few lengths, one tap each. A tap starts the same family timer the phone's Timers tab runs, so the phone can pause, add a minute or stop it.

{% fields /%}

**Behavior:** With `fullScreen` on (the default) the timer covers the display until it ends; a tap brings up Pause, one minute less (only while two minutes or more are left, so a few quick taps cannot run the timer down), one minute more, the sound switch and Stop, which has to be held. With it off the timer stays in the module's box with Pause (Resume while paused), one minute less (on the same terms), one minute more and a held Stop, but no sound switch; a routine step that waits for a tap shows just **Done** and Stop. The box says "Time's up!" until a tap puts it away; if the rotation is on another screen when the time runs out, "Time's up!" comes up full screen instead. While a timer runs the box offers no lengths, so a tap cannot replace a running timer or routine. A box whose timer belongs to another display only (`timerTarget` set to `this` there) dims its lengths until that timer is over. In a small box the minute buttons and then the words on the buttons drop out so Pause and Stop stay big enough for a finger. In the editor and its preview window a tap starts nothing.
{% /module %}

{% module type="date" %}
A dedicated date display module with multiple visual layouts and optional metadata (week number, day of year).

{% fields /%}

**View details:**

- **full**: Large centered day number with month name and optional day name.
- **minimal**: Compact single-line format with custom date formatting.
- **stacked**: Vertically stacked layout with decorative divider lines.
- **editorial**: Horizontal layout with large day number on left and details on right.
- **banner**: Horizontal all-caps banner with elements separated by bullets.
{% /module %}

{% module type="year-progress" %}
Visual progress bars showing how far through the current time periods you are.
{% /module %}

{% module type="multi-month" %}
Displays multiple months in a vertical or horizontal layout with today highlighted.
{% /module %}

{% module type="weather" %}
Unified weather module with {% $stats.weatherViewCount %} views and {% $stats.weatherProviderCount %} provider options.

{% callout type="note" title="Set your location first" %}
Every weather view needs a location. Set it once in **Settings > Location & language**. Without one the module says **Location not set** instead of showing a forecast.

Five providers work with no API key at all: **Open-Meteo**, **NOAA** (US only), **Yr.no**, **SMHI**, and **Environment Canada**. Four need a free key added on the provider's own card under **Settings > Weather**: **OpenWeatherMap**, **WeatherAPI**, **Pirate Weather**, and **UK Met Office**.
{% /callout %}

{% fields /%}

**Switches that follow the source:** **Feels like**, **Precipitation amount**, **Pressure**, **Visibility**, **Dew point** and **UV index** appear in the module's settings only while its weather source sends that figure. Feels like comes from every source except SMHI and Environment Canada, and the precipitation amount from every source except NOAA and Environment Canada; the others follow the list under [Full-Screen Weather](#full-screen-weather).

**View details:**

- **current**: Large current temperature with conditions, high/low, and optional stats.
- **hourly**: Horizontal scrolling hourly forecast.
- **daily**: Multi-day forecast with high/low temperatures.
- **combined**: Current conditions with hourly and daily sections in one view.
- **compact**: Minimal current temperature and icon, fits small spaces.
- **table**: Tabular hourly data with columns for each stat.
- **precipitation**: Minute-by-minute precipitation chart for the next 60 minutes. Requires Pirate Weather provider for minutely data. The editor offers this view only while the module's weather source is Pirate Weather.
- **alerts**: Active weather alerts with severity levels. Needs a provider that publishes alerts: **Pirate Weather** or **NOAA** (US only, no API key needed). Other providers return no alerts. The editor offers it only while the module's weather source is one of those two.
- **ribbon**: The Panorama temperature curve on its own: the next `hoursToShow` hours as a line colored by temperature, night hours shaded, sunrise and sunset marked, the warmest and coldest hours labelled, and rain chance as bars under it.
- **week**: Full-Screen Weather's Week ahead in a tile: each day's icon, description, details and a high/low bar on the week's shared scale, with today's bar marked at the current temperature. Days stand as columns in a box wider than tall and lie as bands in a taller one; a wide box too short for columns gets the Panorama day list instead.
- **timeline**: Full-Screen Weather's Hour by hour in a tile: each hour's icon, the temperature curve with a dot per hour, rain chance and wind. Time runs across a box wider than tall and down a taller one; a tall box under 480 px wide drops the icon and wind columns.
- **stats**: The Panorama stats row: wind, humidity, UV, pressure, sunrise and sunset, each cell dropping out when the weather source has no figure. A squarish box adds a note under each number (dew point, UV advice, pressure trend, day length), a wide shallow box gets one row, and a narrow one a list.
- **sun**: The Almanac's sun and moon cards in one: day length with the sun's place on today's arc and the sunrise and sunset times, beside the moon's phase name, lit share and disc. Stacked in a box taller than wide; a small box drops the moon.
- **narrative**: One row per day with its icon, name and high/low. On **NOAA** each row carries the forecast the US National Weather Service writes for that day; every other source shows the day's conditions, rain chance and wind instead.
{% /module %}

{% module type="moon-phase" %}
Current moon phase with visual representation.

{% fields /%}

Uses the `suncalc` library for calculations based on your configured latitude/longitude.
{% /module %}

{% module type="sunrise-sunset" %}
Today's sunrise and sunset times with visual arc.

{% fields /%}

Uses the `suncalc` library based on your configured latitude/longitude. With `showAstroDark` on, the dark times always describe tonight: darkness starting this evening paired with its end tomorrow morning. On summer nights when the sky never gets fully dark, the dark rows are simply hidden. The `circle` view draws a 24-hour ring with noon at the top and midnight at the bottom, shading daylight, twilight, and full darkness to scale. In the `circle` view, the `sky` theme replaces those flat segments with a smooth gradient from sunrise through noon and sunset into the night, dotted with stars while full darkness lasts. Under the midnight sun the ring holds its daylight color with the sun always up; through a polar night the `sky` theme turns the whole ring dark with stars all around, while `simple` keeps its twilight shading (flat twilight when the sky never gets fully dark).
{% /module %}

{% module type="air-quality" %}
Air quality index and pollutant levels.

{% fields /%}

Requires an **OpenWeatherMap** API key (on its card under Settings > Weather) and a location set in **Settings > Location & language**. The location is checked first, so a missing location shows **Location not set** even when the key is in place.
{% /module %}

{% module type="rain-map" %}
Animated precipitation radar map over an OpenStreetMap base map. Shows the past two hours of radar and the next hour of nowcast frames. Radar comes from [LibreWXR](https://github.com/JoshuaKimsey/LibreWXR), a free community server; a household running its own LibreWXR points the hub at it under **Settings > Weather > Rain radar**.

The editor's **Only show when rain is likely** button appends `{ "kind": "numeric", "sourceKey": "weather.precip_chance_today", "above": 30, "aboveInclusive": true }` to the module's `visibility.conditions` (once; any numeric condition on that key counts as already there) and opens the Conditions section. It is offered only once a household location is set, because the weather keys are published only then. See [Weather](/docs/weather#show-the-rain-map-only-when-rain-is-likely).
{% /module %}

{% module type="news" %}
Headlines from any RSS 2.0, RSS 1.0 (RDF), Atom, or JSON feed, several feeds merged into one list. The [News guide](/docs/news) walks through picking feeds, local news, topics, and filters.

Feeds are a list. Each entry is `{ "id", "url", "label"?, "color"?, "homeNetwork"?, "maxItems"? }`. `url` is a real feed address or one of the shorthands `local` (news near the household location in Settings), `topic:<keywords>`, `youtube:<channelId>`, or `reddit:<subreddit>`.
{% /module %}

{% module type="stock-ticker" %}
Real-time stock prices from Yahoo Finance.

{% fields /%}

Each chart is colored by its own period's move (the day chart by today's change, the week chart by the week's change) in both themes; the price-change text always shows today's change. In the `shaded` theme the day chart's width represents that symbol's full regular trading session on its own exchange (for example 9:30 to 16:00 Eastern for US stocks), so during the session the line stops at the current time and the empty part of the chart is the remaining trading time. Outside the session, or when the session bounds are not available, the points are spread evenly across the full width. The `classic` theme always spreads points evenly. The `single` view's chart honors `sparklineTheme`, `sparklineMode`, and `sparklineLabels` (its captions read `1-day` / `5-days`); when both charts are shown they share one vertical scale.
{% /module %}

{% module type="crypto" %}
Cryptocurrency prices from CoinGecko. The line on each card is the past seven days, green when the coin ended the week higher than it began and red when lower; the percentage beside it is the last 24 hours. A coin worth less than a cent shows its real price, not $0.00.
{% /module %}

{% module type="sports" %}
Live and recent scores from ESPN for the leagues you turn on. College teams in the AP top 25 show their rank in front of the abbreviation.

{% fields /%}

**Supported leagues ({% $stats.standingsLeagueCount %}):** NFL, College Football, NBA, Men's College Basketball, WNBA, Women's College Basketball, MLB, NHL, MLS, Premier League (EPL), La Liga, Bundesliga, Serie A, Ligue 1, Liga MX.

**Favorite teams:** each entry in `favoriteTeams` is the league id and ESPN's team abbreviation joined by a colon, for example `nfl:MIN` or `ncaaf:MINN`. The editor's **My teams** search fills this in from the league's roster, so you never type an abbreviation by hand. Games with a favorite come first, in the order the teams are listed, and carry a thin bar in the team's color; `favoritesOnly` hides every other game. The list holds at most eight teams.

**View details:**

- **scoreboard**: One game at a time with logos, records and the score or kickoff, moving on every `rotateIntervalMs` (10 seconds by default; **Next page every** in the editor).
- **cards**: A two-column grid of compact game cards. When the games do not all fit, the grid is cut into pages of whole rows that turn every `rotateIntervalMs`, with page dots underneath (a count such as 3 / 12 past eight pages), so no game is clipped.
- **list**: One line per game, league code first, for many games at once. It pages the same way as **cards** when the games do not fit.
- **ticker**: A scrolling marquee of games; `tickerSpeed` sets seconds per game. A game that has not started shows its start time where the score goes, a live one its score with ESPN's clock and period beside a pulsing dot, and a finished one Final (Final/OT after overtime). Each game leads with its league code once the line mixes leagues, and a favorite's game carries the strip in its team's color.
- **team**: One card per favorite team showing its record, standing line, the live or next game with broadcast and venue, and the last result. Several favorites take turns every `rotateIntervalMs`. A team whose league is switched off in **Leagues** gets no card.
{% /module %}

{% module type="standings" %}
League standings from the ESPN standings API with team logos and colors. Supports automatic rotation through division/conference groups, and a group with more teams than fit turns pages before the next group comes up. Column headings follow the hub's language. A team listed in `favoriteTeams` (same `league:abbreviation` form as Sports Scores, picked with the **My teams** search) gets its row tinted in the team's color, and college teams in the AP top 25 show their rank after the name. To show only some divisions or conferences, tick them under **Show only** (saved as `onlyGroups`): one ticked gives a table that stays put, several turn through just those, and none shows every one.

{% fields /%}

**Supported leagues ({% $stats.standingsLeagueCount %}):** NFL, College Football, NBA, Men's College Basketball, WNBA, Women's College Basketball, MLB, NHL, MLS, Premier League (EPL), La Liga, Bundesliga, Serie A, Ligue 1, Liga MX. College leagues group by conference; the division grouping falls back to conferences for them.

**View details:**

- **table**: Full standings table with W-L record, winning percentage, games back, streak, and more. Rotates through groups automatically.
- **compact**: Condensed single-column layout showing team logo, abbreviation, and record. Rotates through groups.
- **conference**: Side-by-side conference view showing two groups simultaneously with team rankings.
{% /module %}

{% module type="dad-joke" %}
Displays a random dad joke that refreshes periodically.
{% /module %}

{% module type="quote" %}
Daily inspirational quote from ZenQuotes.
{% /module %}

{% module type="word-of-day" %}
Displays a vocabulary word with its part of speech and definition. Words come from a built-in list in your configured language (every shipped language has its own list), and the word is picked from the date, so every display shows the same word on the same day.
{% /module %}

{% module type="history" %}
Historical events that happened on today's date. Fetches from two data sources, Wikipedia "On This Day" and MuffinLabs, in parallel, deduplicates by year (preferring Wikipedia's richer text), and shuffles. Each source degrades gracefully if the other fails. Both sources return English text (the Wikipedia feed this module uses is English-only), and each contributes up to 10 events per day.
{% /module %}

{% module type="todo" %}
Shows one of the family's shared lists (see [Lists](/docs/lists)). Items live in `data/todos.json`, not on the module, so the same list can sit on any number of screens and the phone, the wall and the editor always agree.

{% fields /%}

When every item is done the heading shows a green tick and "All done" in every view. A list with a repeat schedule says when it starts fresh.

**Scrolling:** a **list** or **compact** view longer than the module's box shows the rows that fit and says "and N more". With `interactive` on, a finger scrolls on to the rest, **Back to the top** shows while the list is away, and it slides back to the top a minute after the last touch. With it off, the rows that do not fit are left out.
{% /module %}

{% module type="notes" %}
Shows the family notes board (see [Notes](/docs/notes)). Notes live in `data/notes.json`, not on the module, so one board can sit on any number of screens, each in its own view. They are written from the family remote's Notes tab or from the editor's **Family notes** window (`NotesBoardModal`, opened with **Edit notes** at the top of the module's settings), which has the phone's fields: post with From, Show for, Pin to top and Important, edit a live note's text, author and life, take it down, and post again or delete from Gone. The module reads them, and with `wallDraw` on it also posts drawings: a **Draw a note** button on a touchscreen wall, in the views that list notes (Board, Cards, Sticky, Bubbles, Timeline, Focus, By person, Pinned and new, Chalkboard, Whiteboard, Fridge, Notebook, Receipt, Headline), unless `filter` hides new notes (`pinned` or `important`). A drawing is a note whose `drawing` holds its lines in place of `text`; each view draws it in its own ink, and the one-line views say "Drawing". With `wallWrite` on, the same views show a **Write a note** button that opens the wall's keyboard for a note of up to 200 characters (`WALL_NOTE_MAX_LENGTH`); with both on, one **Leave a note** button opens a sheet with a Draw / Write switch. On a touchscreen wall a tap on any note opens it large with its whole text.

{% fields /%}

Every view takes the live notes (no expiry, or one still ahead), applies `filter`, and sorts them pinned first, then newest first. Views that read `maxNotes` draw that many and say "and N more" for the rest. In the layouts, important notes are drawn in the danger colour and pinned notes carry a pin; the materials mark them their own way. Neither has a colour setting. A board with nothing on it shows "Nothing on the board. Write a note on your phone and it shows up here." (or, with the Draw a note button showing, "Nothing on the board. Draw a note here, or write one on your phone."; with Write a note, "Nothing on the board. Write a note here or on your phone."; with Leave a note, "Nothing on the board. Draw or write a note here, or write one on your phone."), and a filter with nothing matching says "No pinned notes right now." or "No important notes right now."

**View details** (the fourteen layouts, which take the card's style):

- **board**: One row per note: the author's initial in their colour, name and age, and up to two lines of text. The default.
- **cards**: A card per note. One column under 400 px wide, two up to 900 px, three above; a pinned note spans the row.
- **sticky**: Paper notes in a lightened version of each author's colour with dark ink, each at a small fixed lean worked out from the note, never animated. Important notes keep their writer's paper and get a red band across the top with a warning sign and the word Important (the sign alone on a narrow note).
- **bubbles**: A read-only family chat: avatar, name in the author's colour and a speech bubble, newest at the bottom.
- **spotlight**: One note in large type with dots and "2 of 6". Steps every `stepSeconds` with a plain swap and no transition; a pinned or important note gets two turns in a row.
- **compact**: One line per note, cut with an ellipsis, the age on the right.
- **count**: The number of live notes, a stack of author bubbles ("+N" past four) and how many are important. An empty board shows 0 with the empty line under it instead of the empty state.
- **strip**: A one-line bar: author, one note and "3 of 6". Steps like spotlight; a long note is trimmed, never scrolled.
- **ticker**: Every live note in one continuous crawl, a dot between notes, at `tickerSpeed` seconds per note.
- **timeline**: Notes under day headings (Today, Yesterday, then earlier days), strictly newest first, so pinned notes do not jump the queue.
- **focus**: The first note large, the next two as single lines, then "and N more".
- **by-person**: One row per family member in roster order with their newest note and a count; a member with none shows "No notes". Notes with no author, or whose author was removed, get a trailing "Someone" row only when there are any.
- **pinned-new**: Two columns: pinned notes on the left, the rest newest first on the right. With nothing pinned the left column says "Nothing pinned" and keeps its width.
- **latest**: The newest note alone, large, with no stepping and no counter.

**Materials:** eight more views, grouped as Materials under the layouts in the view picker. A material draws its own surface, colours and typeface from the faces the app already bundles, so it owns the card's `backgroundColor`, `textColor`, `borderColor`, `borderWidth`, `fontFamily` and `backdropBlur`: the editor hides those Style controls while one is picked, and the material's own look wins if they are set. The registry's `ownsStyleFields` is a function of the instance config for this. Font size, padding, radius, opacity and shadow still apply. Nothing animates.

- **chalkboard**: Slate in a wooden frame with a chalk tray. Chalk handwriting (Caveat), names in the member colour lightened, the pinned note starred and an important one in yellow chalk. Rows; reads `maxNotes` and the heading.
- **letterboard**: Black felt in an oak frame with white plastic letters (Bebas Neue) and a letter tag for the author. One note at a time, stepping every `stepSeconds` like spotlight.
- **whiteboard**: Glossy white with a marker tray. Each note in its author's marker colour (the member colour darkened), a magnet as the author bubble, an important one underlined in red. Rows; reads `maxNotes` and the heading.
- **fridge**: Brushed steel with white paper scraps under magnets in the author's colour, each at a slight lean. Two magnets for a pinned note, pink paper for an important one. Cards; reads `maxNotes`.
- **notebook**: A spiral page with blue rules and a red margin; notes in blue pen (Caveat) with the author's initial in the margin, red pen for important, a star for pinned. Reads `maxNotes`.
- **receipt**: Thermal paper in monospace capitals (JetBrains Mono) with dashed rules, a total line and a barcode; pinned rows are marked `[PIN]` and important rows `***`. Rows; reads `maxNotes` and the heading.
- **neon**: A dark wall with the note as a glowing tube sign (Pacifico) in the author's colour inside a tube frame, the glow drawn with text shadow only. One note at a time, stepping every `stepSeconds`.
- **headline**: A newspaper front page: the masthead is `title` ("The Family Times" when empty), the pinned note is the headline (Playfair) with a byline, the rest run in two columns (Lora) with a red "Important:" kicker. Reads `maxNotes`.

The materials honour `filter`, `showAuthor` and `showAge` like the layouts. Only chalkboard, whiteboard, receipt and headline draw a heading.

**State keys:** every display publishes `notes.count`, `notes.important` and `notes.pinned` (counts of live notes) on the shared state bus, whether or not a Notes module is on the screen, so a module's conditions, a display rule or a Text module's `{notes.count}` token can use them. An empty board publishes 0 rather than nothing.

A note whose author is removed from the family keeps its text and loses its author, and shows as from "Someone".
{% /module %}

{% module type="sticky-note" %}
A colored note card for freeform text.
{% /module %}

{% module type="greeting" %}
Displays a time-aware greeting (Good morning/afternoon/evening). When weather-aware mode is enabled and location is configured, the greeting also shows a short contextual subtitle like "Rainy day ahead" or "Storm rolling in."<!-- unreleased: the rest of 1.18 --> On the [birthday](/docs/family#birthdays) of the family member whose name it greets, it says "Happy birthday" all day.<!-- /unreleased -->
{% /module %}

{% module type="todoist" %}
Displays tasks from the Todoist API with filtering, grouping, and multiple view modes.

{% fields /%}

Requires a Todoist API token in settings. Markdown formatting in task content and descriptions (links, bold, italic, code, images) is stripped before rendering so kiosks don't show raw `[Watch](url)` syntax.

**View details:**

- **list**: Grouped task list with priority bars, due date badges, project/label metadata, and subtask nesting.
- **board**: Kanban-style columns (up to 3) grouped by the selected `groupBy` option.
- **focus**: Shows only today's and overdue tasks with a count of remaining items.
{% /module %}

{% module type="garbage-day" %}
Trash and recycling collection schedule. Highlights when collection day is approaching based on your chosen trigger mode.

{% fields /%}

Supports up to 3 collection types: trash, recycling, and a customizable third type (e.g. yard waste, compost). Each type can run on its own weekly or biweekly schedule.
{% /module %}

{% module type="affirmations" %}
Displays rotating positive affirmations with multiple visual styles. Time-aware selection adjusts messages based on time of day, day of week, and season. Weather-aware scoring quietly boosts entries that match the current conditions without hiding anything, so a rainy morning is more likely to surface a cozy gratitude entry and a snow day is more likely to surface a mindfulness entry tagged `snow`. The day-of-week and season rules are stricter than the weather one: an entry tagged for a specific day or season is held back entirely outside it, rather than just ranked lower.

{% fields /%}

**View details:**

- **elegant**: Large centered text with a subtle gradient backdrop.
- **card**: Rounded card with accent-colored left border.
- **minimal**: Simple text with no decoration.
- **typewriter**: Typewriter-style animation that types out each affirmation.
{% /module %}

{% module type="meal-planner" %}
A meal planning module for organizing daily meals across configurable slots (breakfast, lunch, dinner, snack). Time-aware slot detection highlights the current or next meal.

{% fields /%}

**Tapping a meal:** With `card`, tapping a meal shows its recipe on a card over the wall: the ingredients, the numbered steps with **Back** and **Next step**, the meal's other dishes (tap one to see its recipe), and, for a meal with a recipe link, a QR code to open the recipe on your phone. It works for every Mealie recipe and for any meal saved with ingredients or notes, even without a recipe link. It is made for cooking along: tap an ingredient to tick it off (nothing is saved). From the first tick, step or dish tapped, the screen does not dim or go to sleep while the card is open (a sleep schedule still does), and the card closes after an hour with nobody touching it; a card nobody uses closes after 10 minutes. New meal planners open the card when a meal is tapped; one added before stays as it was set. The card uses the display's full-screen theme (Settings > Screen). Meals saved with a recipe link (added from `/remote` > Meals) can also open that link: with `qr`, tapping the meal shows a fullscreen QR code you scan with your phone; with `iframe`, the recipe page opens in an overlay on the display itself (some recipe sites block embedding, and a Mealie page asks the display to sign in, so the QR option or the card work better). With either, a meal with no link but with ingredients or notes opens the card instead. In the editor preview, tapping opens the recipe link in a new browser tab instead.

Enabled slots, week start day, default slot times, and 12/24h formatting are **household-level settings** edited once under `/remote` > Meals > Settings, every meal-planner module across every display picks them up from `data/meals.json` automatically. The time format defaults to the household **Time format** setting (**Settings > Location & language**); pick an explicit 12- or 24-hour option in meal settings only if meals should differ from it. Meal data (saved meals and weekly plan) lives in the same file and is shared across the standard widget, fullscreen display, editor, and remote via `/api/meals/data`. The plan uses ISO date strings (e.g. `"2026-04-04"`) to support multi-week planning with week navigation. Old day-of-week configs are auto-migrated. Entries older than 12 weeks are pruned automatically.

**View details:**

- **week**: Grid showing all 7 days and meal slots at a glance with today highlighted.
- **today**: Vertical stack of slot cards for today with active slot highlighted.
- **next-meal**: Large display of the next upcoming meal with context label (Now/Coming up/Tomorrow).
- **compact**: Two-column layout showing Today and Tomorrow side-by-side.
- **list**: Full week listed vertically with day headers, showing only days with meals.
- **grocery**: The grocery list the family uses: the Mealie shopping list while the meal plan lives in [Mealie](/docs/meals#mealie), otherwise this week's list built from the planned meals. Only what is still to get is shown, grouped like the phone shows it, with pages that turn every 15 seconds when the list is long. With `interactive` on, tap an item to tick it off; the pages hold still for a minute after a tick.
- **recipes**: The family's recipes, one per row with a photo, the family's stars and the cooking time, under a search button and the first chips (Favorites, Recently made, All, cookbooks, categories). The same recipes as the Full-Screen Meal Planner's recipe book: Mealie's whenever [Mealie](/docs/meals#mealie) is connected, otherwise the meals saved with ingredients or notes. With `interactive` on, the rows scroll with a finger, tapping one opens its recipe card, and the search button (or the **+ N** chip) opens the whole recipe book over the screen with a keyboard to search.

**Family ratings:** a rated recipe shows its family average as stars; **compact** and the small **week** grid, which are tight on space, show one star and the average. With `interactive` on, a **Rate dinner** button sits at the bottom of the module and the recipe card has **Rate meal**. The button stays under a week with nothing planned yet, so last night's dinner can still be rated on Monday morning. `showFamilyRatings: false` hides the stars and the buttons on this module only. See [Rate dinner as a family](/docs/meals#family-ratings).

**Scrolling:** with `interactive` on, a **list** or **week** that runs past the module's box scrolls with a finger, shows **Back to today** while it is away, and slides back to today a minute after the last touch. The grocery list scrolls instead of turning its pages.

**Looking ahead:** with `interactive` on, the **week** and **list** views get a heading row with arrows (or a sideways swipe) that step to next week's plan and back, eight weeks either way (three ahead and one back while the plan lives in Mealie), and **Back to this week** while away; a minute after the last touch they slide back by themselves.<!-- unreleased: the rest of 1.18 --> On a card that fills the screen the swipe changes screens instead, if there is another screen to go to.<!-- /unreleased -->

**Planning from the wall:** with `interactive` and `wallPlan` on (new modules have both; a module saved before `wallPlan` existed has it off), the recipe card carries **Put on the menu** (**Change the menu** for a recipe already on that meal), the **week** view a plus on each empty meal, and the **list** view a **Plan a meal** row on a day with nothing planned, which opens the recipe book for that day. Anyone at the wall can then put a recipe on the menu for this week or next, one meal at a time. It is always a recipe, never typed words, and one that lives where the plan does: Mealie's recipes for a plan kept in Mealie, otherwise the saved meals with ingredients or notes. A day that already has a different main dish asks whether to swap it or have both, a side, dessert or drink joins the meal already there, and a recipe already on that day can be taken off. Days gone by can't be planned. When the grown-up code guards **Changing the menu**, the wall asks for the code first. The hub takes the change only while some meal card on a wall has `wallPlan` on.

**Adding to the grocery list:** with `interactive` and `wallAdd` on, the **grocery** view has an Add row under the list that opens the wall's keyboard for one thing at a time, up to 80 characters. While the plan lives in Mealie it goes on the Mealie list the family shops from; otherwise it goes on the to-do list picked as **Other things to buy go on** (`groceryExtrasListId` in the meal settings, shared by every grocery card), whose open items also show at the end of the grocery list. With no list picked there is no Add row. Apart from **Undo** on something just added, changing and removing stay with the phone.
{% /module %}

{% module type="chore-chart" %}
A chore tracking module for families or housemates. Assign chores to members with tickets, streaks, rotation schedules, and multiple visual layouts. Includes a **rewards system** where members earn tickets from completed chores and can redeem them for parent-defined rewards (managed via the remote's Chores tab).

{% fields /%}

**Members and chores are shared household data**, not module options. Members live in `data/family.json` and chores in `data/chores.json`. The family roster is available under **Settings > Family** even without a chore chart. Both are also edited from the editor's **Edit chore chart** button or from `/remote` > Chores, so every chore module on every display shows the same people and the same list. Each member has an `id`, `name`, `emoji`, and `color`. Each chore has an `id`, `name`, `emoji`, `points`, `frequency` (`daily`, `weekly`, `biweekly`, or `once`), `daysOfWeek`, `timeOfDay`, `specificDate` (YYYY-MM-DD, required when `frequency` is `once`), `assigneeIds`, an optional `assigneeGroupIds`, `rotation`, and, when `rotation` is `schedule`, a `schedule` map of member ID to days-of-week plus an optional `groupSchedule` map of group ID to days-of-week.

**View details:**

- **board**: Kanban-style board grouping chores by status or member.
- **star-chart**: Kid-friendly star chart showing earned tickets per member.
- **today**: Today's chores only, grouped by time of day.
- **progress**: Progress bars showing completion rates per member.
- **compact**: Condensed view for small module sizes.
- **reward-history**: The latest rewards the family has redeemed, newest first: who, what, how many tickets, and how long ago. `historyLimit` sets how many to list (1 to 50). The type shrinks so the list fits the card, down to a readable floor; past that the card says how many more are below.
- **rewards-store**: Spend tickets from the card itself. `storeLayout` picks how it looks: `list` (pick a person, then one reward per row with a **Get it** button or how many more tickets to go), `tiles` (the same, as a grid of tiles), or `price-list` (every reward with how many people can afford it; tapping one asks who it is for). Redeeming always asks first, and when the [grown-up code](/docs/chores#what-kids-can-and-cannot-do) guards spending tickets the confirm button reads **Ask a grown-up** and takes the code. A wide, short card moves the person picker to the side. With `allowDisplayComplete` off the view is a price list with nothing to tap. The **History** button in the title opens the reward history in place, which goes back to the store a minute after the last touch.

**Bonus chores:** the **board**, **today** and **compact** views list today's [bonus chores](/docs/chores#5-bonus-chores-and-up-for-grabs) after the regular ones. An everyone-can chore has a dot per person to tick; an up-for-grabs chore is read-only here, since grabbing it needs the Full-Screen Chore Chart or a phone.

**Rotation modes:**

A chore goes to the people in `assigneeIds` plus everyone in the [family groups](/docs/family#groups) named by `assigneeGroupIds`, each person counted once. Groups are looked up every time the chore is resolved and are never copied into `assigneeIds`, so somebody added to a group later gets its chores without the chore being edited. People named directly come first in their saved order, then each group's members.

Each chore has a `rotation` field that controls how that combined list is resolved each day.

- **fixed**: Everyone on the list is responsible for the chore every time it appears. Use this for chores a single person always owns.
- **rotate-daily**: Cycles through the list one day at a time, so Alice handles it today, Bob handles it tomorrow, and so on.
- **rotate-weekly**: Same as daily rotation but the handoff happens on Monday, whatever day the chart's week starts on.
- **schedule**: Per-day assignment via a `schedule` map of `memberId → number[]` (days-of-week, 0 = Sunday through 6 = Saturday). Lets you say "Alice on Mon/Wed, Bob on Tue/Thu, everyone on Fri–Sun" without creating separate chores. The editor and the remote both render a weekly grid UI for editing the schedule, and any day not covered by the schedule simply has no one assigned. A [family group](/docs/family#groups) can have a row of its own: `groupSchedule` is the same kind of map keyed by group ID, and everyone in the group has the chore on those days, including somebody who joins the group later. Every group with a row is also listed in `assigneeGroupIds`. A person who has their own row and is also in a scheduled group has the chore on either set of days. A chore in schedule mode also shows a small **(schedule)** label in the board when resolved to a single assignee, so you can tell it apart from a fixed one-person chore at a glance.

Chore ticket values can be any non-negative integer, `0` is allowed and is useful for tracking routines that do not earn rewards.
{% /module %}

{% module type="timetable" %}
One week card per child: the school week as a grid, the day that is on now widened and lit, and the rest of the week beside it. Nothing about a person is stored here, a card is drawn from the family roster in `data/family.json` and the week in `data/timetables.json`, joined by member ID. See [School timetable](/docs/school-timetable) for the parent-facing walkthrough.

{% fields /%}

**Timetables are shared household data**, not module options. `config.memberIds` only says whose cards this module draws; the weeks themselves, the schools they hang off and the subject list they paint from live in `data/timetables.json` and are edited in the timetables window (**Edit timetables** in the module's settings panel). Every timetable module on every display therefore shows the same weeks, and a member ID with no timetable is skipped rather than drawn empty.

A school owns the bell schedule (numbered periods and named breaks in `HH:MM`), the optional after-school care times, the A/B week cycle, whose holidays it follows and its own dated exceptions, so siblings at one school are typed in once. Subjects are shared by every timetable: one has a short code for narrow cells, a full name, a colour, an icon name and an optional `bring` note. A household that has never saved gets the default subject catalogue for its language to paint with; nothing is written until the first save.

**Detail levels:**

- **less**: short subject codes everywhere, full names in the focus column only, no rooms. Meant for three or more cards side by side.
- **some**: full subject names in every column, the room on focus-column lessons, and the going-home time under the last lesson of the focus day.
- **more**: rooms on every lesson, a late-start line, the week letter on lessons that differ between A and B (with a footer note naming them), an after-school care row, and a footer line collecting what to pack that day.

The period gutter carries start times while `showStartTimes` is on, as a `start–end` range at the **more** level and the start alone below it.

`layout` is never chosen for you. A module never rearranges itself by box aspect, so five cards in a wide box stay side by side and narrow themselves instead. Within that, the card derives its own afternoon fold, focus-column width and narrow-cell rules from its measured box.

**Which day is lit:** today, when school is open and the week is not over. Once the last lesson of the school week has finished, the card turns to next week unless `nextWeekFromFriday` is `false`. At the weekend it shows next week with Monday to the front. A day closed by a school holiday, a public holiday or one of the school's own special days is marked closed, and a holiday running right now sends the card straight to the week school starts again.

**Holidays** belong to the school, not to the module. `TimetableSchool.holidayRegion` holds an OpenHolidays region code such as `DE-NW`, or a bare country code such as `LU` for the countries that publish one set of dates and no regions. It sits on the school because a school is in a place: one setting shared by every card on a wall can only ever be right about one of a household's schools. The module dedupes the regions of the schools it is drawing, asks `GET /api/timetables/holidays?region=A,B` about all of them in one request, and closes each card's days from its own school's answer. A wall where no school names a region makes no holiday request at all, and with `holidayRegion` unset a card loses the closed days and the back-to-school line and nothing else.

The control is `SchoolHolidaysEditor`, in the timetables window under **Schools & times**, between the A/B week control and `specialDays`. It resolves the country from `settings.calendar.holidayCountry` first, then from the saved location through `/api/geocode`, then from the region part of `GlobalSettings.locale`, and asks the route what that country has. Whether a country has subdivisions and whether it has school holiday dates are read as two independent answers, which is what gives the row its six states:

- **list**: subdivisions with school holiday dates behind them, offered as a `<select>`. A country with dates but no subdivisions lands here too, with its own code as the single option.
- **public-only**: subdivisions but `hasSchoolHolidays` false. The same `<select>`, with a sentence saying only public holidays close a day.
- **no-holidays**: neither subdivisions nor dates. No control at all, and a sentence pointing at **Days that are different**, because there is no code anybody could type that would ever answer. A region saved earlier brings the `<select>` back for the one job of setting it to None.
- **failed**: the lookup did not answer. A free-text box for the code, committed on blur.
- **no-country**: nothing resolved to ask about. The same box, with a sentence naming Settings > Calendar.
- **resolving**: the same box, disabled and silent, since a message replaced half a second later reads as a fault.

The word the sentences use for a subdivision comes from `regionCategory` on the country answer and is localized ("Bundesland", "comunidad autónoma"), falling back to a plain "Region". Coverage is live data, so any list of countries is only as of its date: as this is written, Germany, France and the Netherlands have school holiday dates, Spain has subdivisions and no dates, and the United States, Denmark and Brazil have neither. US school closures are set district by district with no national source, so that one is not a gap an upstream fix will close. Answers are cached in `data/school-holidays.json`, and a failed lookup falls back to the saved copy so an offline display keeps showing the right thing.

**A and B weeks** are a property of the school (`weekCycle`), read off the ISO week number: odd weeks take the letter you pick, even weeks the other. A person's `weeks.B` exists only when their two weeks really differ. Dated exceptions a single school knows about (a carnival Monday off, a morning ending after period 3) are its `specialDays`.

**Importing** reads a Google Sheet: `POST /api/timetables/import/check` previews it without saving anything, and applying the import is an ordinary save of the whole document. The server builds every URL it fetches from the sheet ID in the pasted link and addresses a tab by `gid`, never by name. Days go across the top, one row per lesson, times down the left; rows named as a break become breaks and `Math / A107` carries the room. A tab is matched to a family member by name, on the whole name or at least the first name turning up among the tab's words, and two people matching equally well suggests nobody rather than guessing. A code no subject matches leaves that period empty rather than guessing at one. A sample sheet is served at `/samples/timetable-example.csv`.

**Importing a file** reaches the same screen through `POST /api/timetables/import/file`, which reads CSV text instead of fetching anything. The browser reads the picked file and posts its text, so the file itself never leaves the machine and nothing is written anywhere; the reading is server-side because it needs the household's subject list and the family roster, and both live there. `readTimetableFiles` matches a file to a person by the same name rule, applied to the filename with its extension dropped, so `Taylor.csv` is Taylor's week, and the filename stands in for `gid` since there is no tab. One post carries at most sixteen files and 2 MB of text. A file import records no `source`: there is no link to go back to, so there is nothing to sync against, and a file replacing a week that used to follow a sheet takes that week off the sheet rather than leaving a link that no longer describes it.

**Keeping a week in sync** hangs off the `source` a sheet import records on the timetable: the link, when it was read, and the bookkeeping a re-read needs. `TimetableSource` carries `sync` (follow this sheet, re-reading it hourly), `tab` (the tab the import took, so a re-read goes to the same one rather than guessing), `codes` (the subject the household said each of the sheet's own codes means, saved folded so a re-read finds it however the sheet spells it that day), `lastCheckedAt` (when the sheet was last looked at, whatever the answer) and `lastError` (why the last look failed, as one of the import message keys, absent when it worked). There is no scheduler to hang the hourly check on, deliberately: the app is a single `node server.js` process. The check rides the read the walls already make instead, so `timetableRead` starts it from the display-authed `GET /api/timetables` and does not wait for it, the answer that route serves is always what is on disk, and a new week arrives on a later poll. A timetable is due when `sync` is on and `lastCheckedAt` is at least an hour old (`SYNC_INTERVAL_MS`); one round runs at a time for the whole process however many walls are polling, with a five-minute stall guard so a hung fetch cannot wedge the check off for the life of the process. `POST /api/timetables/sync` with a `memberId` is the forced check the timetables window offers for one person: it skips both the due test and that guard, and it waits for the answer, because somebody pressed it to find out. A household with no wall up and no editor open polls nothing and so checks nothing.

Three rules govern the write-back. A failed check never replaces a week: only `lastCheckedAt` and `lastError` are written and the saved week stands, and a sheet that answers but holds no readable week counts as a failure rather than as an empty week. A hand edit takes the week off the sheet: `stopFollowingEditedWeek` compares the person's weeks either side of every edit and clears `sync`, rather than asking the component that made the edit, so a new way of editing a week cannot forget the rule; the window names whose week it let off, and the switch puts it back. Only `weeks.A` is replaced, because that is all an import writes, so a `B` week built by hand is never the sheet's to touch. The write-back also checks that the saved `source.url` is still the one the answer came from, so a link corrected while a fetch was in the air does not have the old sheet's week written onto it.

The store caps a household at 16 schools, 16 slots per school, 64 subjects, 64 timetables and 64 special days per school, and saves are revision-checked: a save that started from an older copy is refused with the saved document attached.
{% /module %}

{% module type="text" %}
Rich text block with multiple display modes, effects, and styling options.

{% fields /%}

**Text effects:**
- **typewriter**: Types out the text character by character
- **fade-in**: Fades the text in smoothly
- **gradient-sweep**: Animated gradient sweep across the text
- **glow**: Pulsing glow effect
- **outline**: Hollow, stroked letters
- **shadow**: Offset drop shadow behind the letters
- **3d**: Layered letters for a raised, extruded look
- **neon**: Neon-tube style glow with a bright core
- **wave**: Letters ripple up and down one after another
- **bounce**: Letters bounce in sequence
- **shake**: Letters jitter in place
- **color-cycle**: Letters cycle through `colorCyclePalette`

**Template variables:** When enabled, seven placeholders are replaced with live data: `{{time}}` (24-hour), `{{time12}}` (12-hour), `{{date}}`, `{{day}}` (weekday name), `{{month}}`, `{{year}}`, and `{{greeting}}`. Anything else stays on screen exactly as typed, so watch the spelling: it is `{{day}}`, not `{{dayOfWeek}}`. The greeting words are currently English only.

**Shared-state tokens:** Single-brace `{<key>}` (separate from the double-brace template variables above) inserts a live value from the shared state bus: one Home Screens publishes itself, such as `{weather.temperature}` or `{calendar.next_event_title}`, or one an add-on publishes, e.g. `{plugin:ha:sensor.temp}`. Add a filter after a `|` to format it: `|round:1` rounds a numeric value to a set number of decimal places, and `|default:TEXT` supplies placeholder text for a key that hasn't published a value yet, e.g. `{plugin:ha:sensor.temp|round:1|default:n/a}`. Unknown keys render as an en dash with no filter.

**Content rotation:** Split content by a separator (default `---`) and rotate through the chunks at a set interval, useful for rotating quotes, tips, or announcements.

**Looks:** rules that change the text's color, border, background, icon or words while a live value matches, so one module can print a temperature in green, amber or red. See [Text looks](#text-looks) below.
{% /module %}

{% module type="image" %}
Displays a static image: a link, or a picture from the [Pictures & videos window](/docs/backgrounds#choosing-a-picture) (your library, Immich, Unsplash, NASA or the Art tab's paintings; pictures from the last four are copied into your library first). **Upload image** adds a picture from your computer straight to the top of your library. **Frame** puts the picture in a white border or a Polaroid, a Polaroid can carry a short handwritten **Caption** under the picture, and **Tilt** turns it up to 45° either way, so a few Image cards placed over one another make a collage you arrange yourself. A tilted picture is drawn a little smaller so its corners stay inside the card's box.
{% /module %}

{% module type="video" %}
Plays a video clip, a file from your media library, a direct video URL, or a YouTube link. In the editor the module shows a still frame with a play badge; the video only plays on the actual display.

{% fields /%}

{% callout type="note" title="Best format for Raspberry Pi" %}
MP4 videos with H.264 encoding play smoothly on Raspberry Pi hardware. An upload the wall can't play, such as an iPhone recording in HEVC (the iPhone's default), is turned away with a note naming the file, so convert it to MP4 (H.264) first. A pasted direct link is not checked: if a linked clip shows a black box, convert it the same way. If a video fails to load or stalls, playback stops cleanly instead of freezing the screen, and in a photo slideshow the show advances to the next slide.
{% /callout %}

**Sound:** Videos are silent by default. To play sound, turn on the module's sound toggle. Sound also needs a setting on the display itself, which every install and upgrade turns on automatically. If sound stays off on an older Pi, re-run the upgrade.

**YouTube links:** Paste any YouTube link (`youtube.com/watch`, `youtu.be`, or a Short) into the URL field and the module plays it with YouTube's own player, autoplaying, without on-screen controls, using the privacy-friendly no-cookie player. The sound and repeat toggles work; the time limit doesn't apply (YouTube controls its own playback). Needs internet access on the display, and the video must allow embedding.
{% /module %}

{% module type="photo-slideshow" %}
Rotates through images from any photo source: a library folder, Immich, an iCloud shared album, OneDrive, Unsplash, NASA's picture of the day or [paintings from museums](/docs/backgrounds#paintings-from-museums). A library folder, Immich and iCloud can mix in videos; videos play muted, advance to the next slide when they finish, and use a hard cut instead of a crossfade. Google Photos works too, as an import: the **Import from Google Photos** button under a library folder downloads photos you choose into your library, see [Google Photos](/docs/backgrounds#google-photos). The source is `photoSource` and the per-refresh count is `count`, described under [PhotoSource](/docs/configuration#photo-source); a library folder always plays every picture in it, so it has no count.

**Frame** and **Tilt** work as they do on the [Image module](#image): the frame stays still, tilted or not, and the photos change inside it.

{% fields /%}

When using Immich as the source, the editor shows a connection status indicator, album and person dropdowns, a favorites toggle, a photo count slider, and a live preview strip of 4 photos matching the current filters. Album and person filters are mutually exclusive. If the album or person list is empty with a note above it, your Immich key is missing `album.read` or `person.read`; see [which boxes to tick](/docs/backgrounds#immich-key).

When using iCloud as the source, paste a public shared album link from the Photos app (**Share > Copy iCloud Link** on a shared album). No Apple account or API key is needed: the hub fetches the photos from Apple and passes them to the display. The album must have a public website link enabled.

When using OneDrive as the source, the module signs in to your Microsoft account once with a short code, and then you pick a folder. That folder's photos feed the slideshow, subfolders included. The full walkthrough is in [OneDrive photos](/docs/modules#one-drive-photos). Photos shuffle on every refresh; very large folders use a random sample of 1,000 photos.

A library folder plays in name order, so `2.jpg` comes before `10.jpg`. Turn on **Shuffle order** to mix it. The slideshow has the same transitions as the Full-Screen Photo Viewer (fade, slide, zoom or none) and the same slow **Ken Burns Effect**.

When using Unsplash as the source, type the search words. The slideshow shows Unsplash's own photos, up to 30 fresh ones an hour, with each photographer's name in a corner as Unsplash asks. When using NASA, it shows the newest Astronomy Pictures of the Day.

**Mixing in videos:** Set **Show** to *Photos + videos* (or *Videos only*) to include video clips. Photos advance on the slide interval; videos play to the end (or the video time limit) and then advance. Videos in slideshows are always silent. Immich mixed albums work out of the box; library videos are any MP4/WebM/MOV files in the same folder.

**Touch:** `interactive` works as on the [Full-Screen Photo Viewer](#full-screen-photo-viewer): a tap brings up back, pause and next for six seconds without moving the photo, and a pause from the wall plays again a minute after the last touch. On the card a sideways swipe on the photo moves to the next or previous one instead of changing screens.
{% /module %}

{% module type="qr-code" %}
Generates a QR code from any text, URL, or Wi-Fi network credentials.
{% /module %}

{% module type="iframe" %}
Embeds any web page or dashboard. Acts as a universal adapter for Home Assistant, Grafana, Google Sheets, Notion, and any embeddable web content.

{% fields /%}

**About the sandbox list:** what you type is checked before it is applied. Only the 13 standard sandbox tokens are recognized and anything else is ignored. `allow-same-origin` is also dropped whenever `allow-scripts` is set, because that pair lets an embedded page step outside its own sandbox, so if a self-hosted dashboard needs same-origin access, turn the sandbox off entirely rather than combining the two. Only `http` and `https` addresses can be embedded; anything else shows an error in place of the page.

**Note:** Some websites (e.g. YouTube, Yahoo Finance, Twitter) set `frame-ancestors` or `X-Frame-Options` headers that prevent embedding. Self-hosted services, published Google Docs/Sheets, and sites that explicitly support embedding will work.

**Embedding video pages:** Pages that host a video player (a YouTube *embed* URL, a self-hosted stream page) can be shown through this module too. If the player doesn't start with sandbox enabled, the default sandbox permissions (`allow-scripts allow-forms allow-popups`) may need adjusting for that player, or turn the sandbox off. For plain video files, the dedicated **Video** module is simpler.
{% /module %}

{% module type="icon" %}
A single icon rendered at any size with rotation, flip, and optional animation. Useful as a visual accent or status badge alongside other modules. The picker offers emoji, the full Free Font Awesome 7 set (solid, regular, brands) and your own pictures (see [Your icons](/docs/editor#your-icons)). Color and style apply to Font Awesome icons.

{% fields /%}

**Note:** `style: 'regular'` only renders icons that ship in the regular outline set. If a chosen icon is not in the regular set the codepoint falls back to text, keep `style: 'solid'` unless you've confirmed the icon ships in `fa-regular-400`.
{% /module %}

{% module type="shape" %}
Decorative shapes and dividers for layout polish, the visual equivalent of a horizontal rule, a callout frame, or a star sticker. The `view` field switches between {% $stats.shapeViewCount %} distinct renderers; most options apply only to a subset of views (line variants vs. geometric vs. atmospheric vs. frame).

{% fields /%}

**Sizing:** Default size is 400×80, which gives a comfortable touch/grab target on the editor canvas. The visible glyph (e.g. a 2-px divider line) renders inside that box, the wrapper provides hit area, the line stays thin.
{% /module %}

{% module type="display-control" %}
Touch-friendly on-screen controls for putting a display to sleep or waking it, advancing screens, and adjusting brightness. Dispatches the same commands used by `/remote`: useful for bedside or hallway touchscreens where you want a physical control surface without pulling up a phone. Every button carries a word next to its icon (Previous screen, Next screen, Sleep with "hold for 1 second", Wake, Brightness). The `nav` layout is the pared-back one: only Previous and Next, filling the whole widget. The `dock` layout is one button per screen of this display, like the dock on a Mac: tap one to jump straight to that screen.

{% fields /%}

**Behavior:** The `dock` layout lists the screens in this display's rotation, each on a coloured tile with the icon of its biggest module and its name underneath; the screen showing now carries a small dot. The dock is a centred frosted pill, as wide as its screens, and a tall widget turns it into a side dock. Names drop out when the tiles get small, and `compact` hides them at any size. A tap jumps this display at once; with another display as the target it sends that display a `goto-screen` by the screen's name. With `dockExtras` on, Sleep and Brightness follow a divider at the end. With `showTimers` on, a Timers button comes last: it opens a sheet with the family's routines (made in the family remote's Timers tab) and the six quick lengths, and a tap starts one on this display only. If a timer is already running on another display, it asks before replacing it, as the phone does. The `panel` layout takes `showTimers` too and puts the Timers button in a row under its four buttons. In the editor's preview window the sheet opens so you can see it, but nothing starts from there. `dockButtons` makes the list the dock's own: which screens get a button, in what order, each with an optional `label`, `icon` (an emoji, a Font Awesome pick or one of your own pictures) and `color`; anything unset falls back to the screen's name, its biggest module's icon and the palette. A button for a screen that is not rotating right now (off its schedule, condition not met, outside the active profile) still works: a tap shows that screen for one turn, or until the next tap when rotation is off. In the editor, **Choose which screens get a button** under the Dock layout builds this list, and a line under it says how many buttons fit at the module's size before the names go and before the dock scrolls. Pair it with **Automatic rotation** switched off (Settings > Screen) for a display you flip through by hand, and turn on **Show on every screen** under Visibility to keep the dock on every screen.

The `nav` layout puts its two buttons side by side, and stacks them with up and down arrows when the widget is much taller than it is wide. Sleep requires a 1-second hold to confirm; a shorter tap flashes "Keep holding to sleep" over the button. Prev/next buttons are debounced at 200ms to collapse rapid taps. The brightness slider starts at the brightness the target display last reported (a dash until it has reported, or when "All displays" disagree) and commits on release so dragging doesn't spam the hub.

`defaultTarget` is resolved when the module mounts. A display id that doesn't match anything in the registry **silently falls back to `self`**: there's no error, so a typo here looks like the buttons are controlling the wrong screen rather than a broken setting.
{% /module %}

{% module type="system-health" %}
How the computer behind the wall is doing: its temperature, how busy it is, its memory and storage, whether its power supply is strong enough, and how long it has been on. Ten views: `gauge` (one reading on a coloured arc, with its trend), `compact` (a small chip that adds the other readings as room allows), `tiles` (a ring per reading), `chart` (the last 6 or 24 hours as a line), `displays` (every display, the ones that need a look first), `thermometer`, `list` (a row per reading, each with its own trend), `face` (one friendly face that sums everything up, for the kids), `hours` (the last day as 24 coloured hours) and `number` (big type, for a plain wall with the card's background turned off).

{% fields /%}

**Which computer:** `self` is the computer the wall runs on. A display-only Pi reports its own readings every 30 seconds; the hub's own screen shows the hub's. A display that is a browser on something else, such as a smart TV, cannot share readings, so its card says so; set `computer` to `hub` there, or to `display` with a `displayId` to show one particular display. With no displays set up there is only one computer, and the setting is not offered.

**Temperature bands** follow what a Raspberry Pi can take: **Cool** under 50 °C (122 °F), **Normal** to 70 °C (158 °F), **Warm** to 80 °C (176 °F), and **Too hot** from 80 °C, where a Pi 4 or 5 starts slowing itself down to cool off. A Pi that reports it is already slowing down for heat counts as too hot at any temperature (an older Pi 3 B+ does that from 60 °C). The Stats page in Settings uses the same bands.

**Something needs a look** when the computer is too hot or slowing down for heat, its power supply is too weak, memory is 85% used or more, storage is down to 15% free, or a display that used to report has gone quiet for two minutes. `onlyWhenAttention` hides the card on the wall until then; the editor keeps drawing it, faded.

`temperatureUnit` follows Settings > Weather when unset. The trend lines come from readings the hub keeps for the last 24 hours, in memory: after the hub restarts they start over, and the card says since when.
{% /module %}

{% module type="traffic" %}
Shows estimated travel times for configured routes.

{% fields /%}

Supports Google Routes API or TomTom as providers. Origins and destinations are address strings.

{% callout type="warning" title="Requires an API key" %}
Add either a **Google Maps** key or a **TomTom** key under **Settings > API keys**. Google is used when both are present.

Without a key the module still shows travel times, but they are randomly generated placeholders rather than real ones. The response is marked `mock: true` if you ever need to confirm which you are looking at.

With TomTom, each origin and destination address is looked up on a map first, so addresses need to be specific enough to find.
{% /callout %}
{% /module %}

{% /module-reference %}

## Event and day rules

The **Calendar** and **Full-Screen Calendar** modules share two small rules engines that change how the calendar looks without touching the events themselves. Both are off until you add a rule, and both are edited under the module's settings in the editor.

**Event rules** (`eventRules`) restyle or hide individual events. Each rule is a match plus the changes to apply:

| Field | Type | Description |
|---|---|---|
| `id` | string | Stable identifier for the rule |
| `name` | string | Shown in the editor only |
| `match` | object | What the rule applies to (see below) |
| `hide` | boolean | Drop matching events from the view entirely |
| `color` | string | Replace the calendar's color for these events |
| `opacity` | number | 0.1–1, multiplied with whatever fade the view already applies |
| `icon` | string | An emoji or short string shown in place of the color dot |
| `title` | string | Replace the displayed title |

**Day rules** (`dayRules`) tint whole days and add badges to them, on the views that draw days as cells or columns:

| Field | Type | Description |
|---|---|---|
| `id` | string | Stable identifier for the rule |
| `name` | string | Shown in the editor only |
| `match` | object | Which days the rule applies to (see below) |
| `background` | string | A color, or `auto` to tint the day from its own events' colors |
| `backgroundImage` | string | A picture painted on the day, under its number and events: a built-in path such as `/starter-day-art/birthday.svg`, or the serve URL of a picture in the media library (usually its `calendar-art` folder) |
| `backgroundDim` | number | 0–0.9, how far the picture fades; default 0.4 |
| `backgroundScale` | number | 10–100, picture size; 100 (the default) fills the day, smaller values span that percent of the day's longer side |
| `backgroundPositionX` | number | 0–100, where the picture sits left to right when it is smaller than the day; 0 is the left edge, 100 the right, 50 (the default) centered |
| `backgroundPositionY` | number | 0–100, where the picture sits top to bottom; 0 is the top edge, 100 the bottom, 50 (the default) centered |
| `opacity` | number | 0.1–1, applied to the day |
| `borderColor` | string | Outline color for the day |
| `badgeIcon`, `badgeText`, `badgeColor` | string | A small marker drawn on the day |

**Specific days** narrows a rule to fixed dates: a day of every month (payday on the 15th), a fixed date each year (October 31), every day of one month, the last day of the month (any month, or just one), or the nth weekday of the month, 1st through 5th or the last, so "the 4th Thursday of November" works. Days that don't exist in a month never match: the 31st simply skips shorter months. A rule's other choices (a badge, an outline, a background) then apply to exactly those days.

A day rule's background can also be a **picture**: **Choose a picture** opens the [Pictures & videos window](/docs/backgrounds#choosing-a-picture) on the art that ships with Home Screens (birthdays, Halloween, Christmas, and other quiet patterns), or on your library's `calendar-art` folder, where you can upload your own image or SVG. Immich, Unsplash and NASA pictures work too. The picture is painted on the day cell exactly as it otherwise renders, above the cell's own fill and under the day's number and events, everywhere the calendar draws days. **Art dimming** fades the picture itself: transparent parts of a PNG leave the cell untouched, so the cell keeps its normal look with the art laid in. **Picture size** shrinks the picture inside the day (at 100 it fills the day as before), and **Horizontal position** and **Vertical position** choose which corner or edge a smaller picture sits against. An SVG you add needs a `viewBox` (or a fixed width and height) so it keeps its shape at every size; the library says so if one is missing.

**Matching an event**: every field you set has to hold (they combine with AND), and a rule with an empty match applies to everything:

| Field | Type | Description |
|---|---|---|
| `text` | string | Matched against the title, case-insensitively |
| `textMatch` | string | How `text` is compared: `contains` (default), `exact`, or `regex` |
| `sourceIds` | array | Any of these calendar sources (a Google calendar id, an iCal or iCloud source id, or `holidays`) |
| `location` | string | Case-insensitive substring of the event's location |
| `allDay` | boolean | All-day events only, or timed events only |
| `past` | boolean | `true` = already finished, `false` = upcoming or running now |
| `kind` | string | `birthday`, `holiday`, or `event` |

**Matching a day** uses the same idea:

| Field | Type | Description |
|---|---|---|
| `when` | string | `today`, `past`, or `future` |
| `daysOfWeek` | array | Day numbers where 0 is Sunday; empty or unset means every day |
| `months` | array | Month numbers where 0 is January; empty or unset means every month. On its own it matches every day of those months |
| `dayOfMonth` | number | 1 to 31. Months without that day never match; combine with `months` for a fixed date each year |
| `lastDayOfMonth` | boolean | The final day of the month, whatever its length |
| `weekdayOfMonth` | object | `{ "week": 1..5 or "last", "weekday": 0..6 }`, so the last Friday is `{ "week": "last", "weekday": 5 }` |
| `withEvents` | string | `any` (at least one event), `none` (an empty day), or `matching` (has an event matching `eventMatch`) |
| `eventMatch` | object | An event match, used when `withEvents` is `matching` |

Rules run from the top of the list down, and **the first rule to set a property wins for that property**: so list order is priority, and a later rule can still fill in something an earlier one left alone.


## Text looks

The **Text** module has a small rules engine of its own, under **Looks** in its settings. A look is a set of conditions over the shared state bus, the same conditions a module's Visibility panel offers, plus the changes to make while they hold. The classic use is a thermometer that turns red above 24, amber between 22 and 24, and green between 20 and 22, in one module instead of three stacked ones.

| Field | Type | Description |
|---|---|---|
| `id` | string | Stable identifier for the rule |
| `name` | string | Shown in the editor only |
| `when` | array | Conditions that must all hold, in the same shape as a module's `visibility.conditions` (`state`, `numeric`, `time`, `and`, `or`, `not`). Empty means always |
| `textColor` | string | Text color while the look holds |
| `borderColor` | string | Border color. A card with no border gets a thin one so the color shows |
| `backgroundColor` | string | Card background |
| `icon` | string | An emoji, a Font Awesome token or a custom icon shown before the text, in place of the module's own |
| `text` | string | Words shown in place of the content. Shared-state tokens and template variables still work |
| `opacity` | number | 0.1 to 1, how solid the whole module looks, words and card together; the card part multiplies the card's own setting |

Looks follow the calendar rules' order: they run from the top of the list down and **the first look to set a property wins for that property**. A look whose conditions are unknown, because a key it reads has not been published yet, changes nothing, and with no match the module keeps its own style, so there is no default row to write. The keys a look reads are demanded from add-ons the same way a `{token}` in the content is, so a Home Assistant entity used only in a look is published without checking it in any widget.

In the editor each look's card shows the conditions in a few words, the colors it sets and whether it is showing right now, judged on the display's last-reported values. The module's status chip on the canvas names the look in effect.


## Module Styling

Every module supports these style properties, configurable in the Property Panel, except the full-screen modules and Display Control, which paint their own look and have no Style section:

| Property | Type | Default | Description |
|---|---|---|---|
| `opacity` | number | `1` | Module opacity (0–1) |
| `borderRadius` | number | `12` | Corner rounding in pixels |
| `padding` | number | `16` | Inner padding in pixels |
| `backgroundColor` | string | `"rgba(0, 0, 0, 0.4)"` | Background color |
| `textColor` | string | `"#ffffff"` | Text color |
| `fontFamily` | string | `"inter"` | Font id from the built-in font list: `inter`, `roboto`, `poppins`, `system-ui`, `playfair`, `lora`, `dm-serif`, `georgia`, `jetbrains`, `mono`, `bebas`, `caveat`, `pacifico`. Raw CSS font stacks saved by older versions still work |
| `fontSize` | number | `16` | Text size in pixels: the size on most modules, the smallest size on the ones that fit their text to their box (clock, countdown, date, greeting, weather, news, quote, dad joke, word of the day, this day in history, affirmations, sticky note, to-do list, notes board, school timetable, multi-month calendar). Not edited directly any more: the editor's **Text size** slider is a percent, and a module with only this value shows it as a percent of what it shows on its own |
| `textScale` | number | unset | **Text size**, a percent (10–450) of what the module shows on its own: the fitted size on the modules that fit their text to their box, the registry base `fontSize` everywhere else. Unset = the stored `fontSize` stands. Setting it in the editor resets `fontSize` to the base |
| `fontWeight` | number | unset | Forces every piece of the module's text to one weight (100–900). Unset = each module keeps its own designed weights. Not available for plugin modules |
| `backdropBlur` | number | `12` | Backdrop blur in pixels |
| `borderWidth` | number | `1` | Border width in pixels |
| `borderColor` | string | `"rgba(255, 255, 255, 0.15)"` | Border color |
| `shadowSize` | number | `8` | Box shadow size in pixels |

The **Sticky Note** paints its own paper and ink: its background is the module's `noteColor` setting and its text is always dark, so the editor does not offer `backgroundColor` or `textColor` for it.

These are the values a newly added module starts with. A few modules override some of them on add: the six full-screen modules and **Shape & Divider** start transparent with no padding, blur, border, or shadow; **Icon** does the same but starts with 12 px of padding; **Video** and **Web Embed** start with no padding or blur and with square corners; **Image**, **Photo Slideshow** and **Rain Map** start with no blur and with square corners (a moving picture under a blur or a rounded edge is heavy work for a Raspberry Pi); and **Multi-Month Calendar** and **Chore Chart** start at a larger base font size.

## Settings every module shares

Alongside the options above, every module on a screen carries four instance settings that decide *whether* it renders: an on/off switch, a day-and-time schedule, conditional visibility driven by live values that Home Screens itself (weather, calendar and notes facts) or add-ons publish, and a background-provider flag that keeps a module's data loop running while other screens are showing. See the [Configuration reference](/docs/configuration#module-instance) for their exact shape, and the [Editor guide](/docs/editor) for how to set them.

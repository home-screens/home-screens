---
title: Editor Guide
nextjs:
  metadata:
    title: Editor Guide
    description: Drag-and-drop visual editor for Home Screens, add modules, customize styles, manage screens, and configure schedules.
    alternates:
      canonical: /docs/editor
---

The editor is where you design what the wall shows. Open it at `/editor` on a laptop; it needs a wide window. New here? [Your first screen](/docs/first-screen) walks through the first ten minutes. {% .lead %}

## Layout

{% screenshot name="editor-areas" caption="1 screens, 2 modules, 3 your screen, 4 settings for what you picked, 5 the toolbar." /%}

- **Screen tabs** (top): one tab per screen. The wall cycles through them in order.
- **Module palette** (left): every module you can add, in groups. Drag one onto the screen.
- **Canvas** (middle): the screen you are designing, at the wall's own shape.
- **Property panel** (right): settings for whatever you clicked. Click empty canvas and it shows the screen's own settings and its background instead.
- **Toolbar** (top right): **Plugins** opens the plugin browser, **Settings** opens the settings pages, and **Preview** opens the screen you are editing in a new tab at full size. A small indicator beside them reads **Unsaved changes**, **Saving…**, **Saved**, or **Couldn't save** with the reason and a **Retry** button.
- **Find a screen** (the magnifier after the add-screen button, or `Cmd+K` / `Ctrl+K`): type a screen name or a module like "weather" or "chore chart" and it lists every matching screen across all your displays. Picking one switches to it.

If someone saves from another editor or phone while you are editing, the toolbar says so and offers **Load their changes** or **Keep mine**. Auto-save waits until you pick one. An editor left open notices outside changes too and offers a reload.

## Appearance

The settings header has a **theme toggle** that cycles through **Dark**, **Light**, and **System** (follow the OS preference). The choice is remembered on that browser. The editor and the family remote each remember their theme separately, so setting the editor to Light does not change what the remote looks like on your phone.

## Display Switcher (multi-display)

As soon as you add a second display, a **Display Switcher** pill appears in the editor toolbar showing the current display's name and size. (Adding a display also creates a **main** display alongside it, holding what you had before, so you will usually see two entries right away.) Click it to switch to any display; the canvas, screen tabs, and property panel all switch to that display's screens. The pill is hidden while you have one display. See the [Multi-display guide](/docs/multi-display).

## Canvas Controls

The editor canvas includes a floating toolbar with controls for zoom, undo/redo, snap-to-grid, and [locking the screen's layout](#locking-modules-and-screens).

### Zoom & Pan

The canvas supports zooming from 20% to 400% in fixed steps (20, 25, 30, 40, 50, 75, 100, 125, 150, 200, 300, 400):

- **Trackpad pinch** or **Ctrl+Scroll**: zoom in/out centered on the cursor, stepping through the same fixed increments
- **Zoom buttons**: use the **+** and **−** buttons in the floating toolbar
- **Keyboard**: `Cmd+=` / `Ctrl+=` to zoom in, `Cmd+-` / `Ctrl+-` to zoom out, `Cmd+0` / `Ctrl+0` to fit
- **Fit to screen**: click the fit button to reset zoom so the entire canvas is visible. The button only appears while you are zoomed in or out; at 100% there is nothing to fit
- The current zoom percentage is displayed in the toolbar

When zoomed in beyond the viewport, the canvas becomes scrollable.

### Undo & Redo

All canvas changes (moving, resizing, adding, deleting, and configuring modules) are tracked with a 50-step history:

- **Undo**: `Cmd+Z` (macOS) or `Ctrl+Z` (Windows/Linux), or click the undo button in the toolbar
- **Redo**: `Cmd+Shift+Z` / `Ctrl+Y`, or click the redo button in the toolbar

Rapid edits of the same type (e.g., dragging a module) are coalesced into a single history entry so undo steps feel natural.

### Snap to Grid

A toggle button in the floating toolbar controls grid snapping:

- **Enabled** (default), modules snap to a 20px grid when dragging and resizing; a dot grid overlay is shown on the canvas
- **Disabled**: modules snap to pixel-level precision; the grid overlay is hidden

### Minimum Width

The editor requires a minimum viewport width of 768px. On smaller screens, a message prompts you to use a wider window or device.

## Adding Modules

1. Open the **Module Palette** on the left
2. Browse by category or use the search bar to find a module
3. Click and drag a module onto the canvas
4. Drop it where you want it, modules snap to a 20px grid (when snap is enabled)

Categories in the palette are collapsible. Click a category header to expand or collapse it.

## Selecting & Moving Modules

- **Click** a module on the canvas to select it
- **Drag** a selected module to reposition it
- **Resize** by selecting the module first, then dragging the small square handle at its bottom-right corner. That handle is the only way to resize, and it appears only while the module is selected. Modules can't be made smaller than 40 × 40
- **Delete** by selecting the module and pressing `Delete` or `Backspace`, or clicking **Delete module** at the bottom of the Property Panel. Either way you'll be asked to confirm first
- **Keyboard**: with a module selected, the arrow keys nudge it one pixel (hold `Shift` for one grid step), `Cmd+D` / `Ctrl+D` duplicates it, and `Escape` deselects it. The shortcuts stay quiet while you are typing in a field or a dialog is open
- Position and size can also be set precisely using the X, Y, W, H fields in the Property Panel

When modules overlap, a plain click keeps whatever is selected. **Alt-click** (Option-click on a Mac) the same spot to cycle through the modules stacked under it, so a covered module is always reachable, or right-click a module and choose **Select the module behind**. That right-click menu also has **Bring to front**, **Send to back**, **Duplicate**, **Hide on display** (the same switch as the Visibility section), **Lock in place**, and **Delete module**. The Bring to front and Send to back buttons near the bottom of the Property Panel do the same, each disabled once the module is already at that end of the stack. Dropping a dragged module raises it above anything it lands on; typed X/Y values and arrow nudges keep the layering you chose.

While you drag, the module's edges and center snap to its neighbours and alignment guides appear, so lining modules up needs no arithmetic.

### Locking Modules and Screens

Once a layout is the way you want it, a lock keeps it from being nudged, resized or deleted by accident.

- **One module**: right-click it and choose **Lock in place**, or switch **Lock in place** on at the top of **Position & size** in the Property Panel. A small padlock appears in the module's corner. To let it go again, right-click it and choose **Unlock**, or switch it off in the panel
- **A whole screen**: click the padlock in the floating toolbar, or right-click the screen's tab and choose **Lock layout**. The toolbar button lights up and reads **Layout locked**, and the tab carries a padlock. Nothing on that screen can be moved, resized or deleted, and no module can be added to it, until you click the padlock again or choose **Unlock layout** on the tab's menu. Other screens are not affected

A locked module can still be selected, and every setting in the Property Panel still works: its options, style, schedule and conditions, **Hide on display**, **Bring to front** and **Send to back**. Its X, Y, W, H fields and the **Delete module** button are greyed out. Dragging it, the arrow keys and the Delete key do nothing, and a short message says why, with an **Unlock** button (**Unlock layout** when the whole screen is locked). **Duplicate** on a module with its own lock gives a copy you can move. On a locked screen **Duplicate** is greyed out, since nothing can be added there.

Locks are saved with your layout, so they are still there after you close the editor or restart Home Screens. They only affect the editor: the display keeps showing and refreshing everything as usual.

## Configuring Modules

Select a module to open its settings in the **Property Panel** on the right. Related fields are grouped into labeled blocks sharing a visual container, so the panel stays scannable even on dense modules like the clock or chore chart. Each block is a collapsible section, so the panel shows only what you're actively editing.

### Property Panel

The panel has two operating states:

- **Module selected**: collapsible sections in this order: **Position & size**, **Style**, **Module settings** (the module's own options), then for plugins **Connection** and **Secrets**, then **Open a screen**, and finally **Visibility**, **Schedule**, and **Conditions**. A **Delete module** button sits at the bottom. The Background picker is hidden while a module is selected, so the panel stays focused on the module's own fields.
- **No module selected**: the panel shows the Background picker for the current screen and **Background effects** (the shade and the picture adjustments, see the [Backgrounds guide](/docs/backgrounds#shading-a-background)), followed by **Screen settings** (the screen's name and module count, then **In the wall's rotation now** or why it isn't on the wall right now, such as its schedule or the profile that is showing, then **Rotation** with a rotation-duration override, **Art mode**, and a schedule and conditions for the screen itself). You can set rotation, screen schedules and conditions, and backgrounds without first dropping a module on the canvas.

The six full-screen modules (full-screen calendar, weather, news, chore chart, meal planner, and photo) always fill the whole screen, so they have no Position & size or Style sections at all. They sit in their own palette group, **Full-screen views**, and are framed on the canvas with a tinted border and their name.

### Module Settings

Each module type has its own configuration options. For example:

- **Clock**: toggle 24-hour format, seconds, date display
- **Countdown**: add/remove events with labels and dates
- **To-Do**: add/edit/check off items
- **Notes**: **Edit notes** opens the **Family notes** window to post notes, change them, take them down and post them again, the same things the phone's Notes tab does (see [Notes](/docs/notes#4-write-notes-from-the-editor))
- **News**: pick the feeds it shows, from the built-in list or your own links (see [News](/docs/news))
- **Stock Ticker**: enter comma-separated stock symbols
- **Display Control**: pick layout (Bar / Pad / Panel / Arrows / Dock), default target (self / all / specific display), allow runtime retargeting; the Dock layout adds **Also show sleep and brightness** and **Also show timers**, and the Panel layout adds **Also show timers**

See the [Module Reference](/docs/module-reference) for all available options.

### Style Settings

Every module can be styled except the full-screen ones and Display Control, which draw their own look and have no Style section. The controls are grouped into four blocks:

**Shape**

- **Corner rounding**: round the corners (0–50)
- **Space inside**: add room between the module's edge and its content (0–64)
- **Border width**: draw an outline around the module (0–4)

**Effects**

- **Solid**: how see-through the module is, from 0 (invisible) to 1 (fully solid), in steps of 0.05
- **Frosted glass**: blur whatever is behind the module (0–40)
- **Shadow size**: drop a soft shadow behind the module (0–48)

**Color**

- **Background**: set the module's background colour. The **Color strength** slider under it makes the background see-through
- **Border color**: the color of the outline set by Border width
- **Text color**: set the text color

The sticky note has no Background or Text color here: its paper colour is the note's own **Note color** setting, and its ink is always dark so it reads on any paper.

The Notes module's eight material views (Chalkboard, Letterboard, Whiteboard, Fridge, Notebook, Receipt, Neon and Headline) bring their own surface, colours and lettering, so while one is picked there is no Background, Text color, Border color, Border width, Frosted glass or Font family here. Everything else, such as Text size, Corner rounding, Space inside, Solid and Shadow size, still works. The fourteen other Notes views take every setting.

**Text**

- **Text size**: a percent of the size the module shows on its own, from 10% to 450%. The clock, date, countdown, greeting, weather, news, quote, dad joke, word of the day, this day in history, affirmations, sticky note, to-do list, notes board, school timetable and multi-month calendar fit their text to their box, so 100% is that fitted size and the slider makes it smaller or larger from there. Every other module's 100% is its base size. A module that was given a pixel size in an older version shows that size as a percent of what it shows on its own, so nothing changes until you move the slider
- **Text thickness**: make all of the module's text lighter or bolder (100–900). Leave it on Default to keep the module's built-in look, and use Reset to default to go back. The title always stays at its normal weight
- **Font family**: choose from available fonts

**Use this look on**

At the foot of Style, two buttons give the module you are looking at to the others in one go: **Every module on this screen** and **Every module on every screen**. Each says how many modules it would change. They copy the font, text thickness, colours, border, corners, frosted glass, shadow and opacity. Each module keeps its own place, size, text size, space inside and title, since those fit what that module shows. Full-screen views, sticky notes, the Notes module's material views and Display Control paint themselves, so they are left as they are. The first button just does it; the second asks first, because it changes screens you are not looking at. Either way one **Undo** takes it all back. With more than one display, "every screen" means the screens of the display you are editing.

A module's title is set under **Module settings > Title**, not here: **The module's own title** (for modules that have one), **My own words**, or **No title**. With **My own words** you type the **Title words** and can set a **Title size** (8–72); the title is centered on the module card above its content and cut off with an ellipsis when it is too long to fit.

## Managing Screens

The display can rotate through multiple screens automatically. Most screen actions are on the menu you get by right-clicking a screen tab.

{% screenshot name="editor-screen-tab-menu" caption="Right-click a screen tab." /%}

### Adding a Screen

Click the **+** button in the screen tabs and choose **Blank screen** to start from scratch, **From template…** to start from a pre-built layout, or **From file…** to bring in a layout someone shared with you (or one you exported earlier) as new screens on the current display. Importing this way only adds screens; the ones you already have are left alone. Each screen has its own set of modules and background.

### Enabling and Disabling a Screen

Right-click a screen tab to open the context menu and choose **Switch off** or **Switch on**. Switched-off screens remain fully configurable in the editor but are excluded from display rotation: the display skips them entirely.

- Switched-off tabs show a crossed-out **Off** pill next to the name
- Profile screen lists show an amber "(disabled)" label for disabled screens
- Switching a screen off is non-destructive: all modules and settings are preserved and the screen can be switched on again at any time

This is useful for temporarily hiding a screen (e.g., a seasonal or holiday screen) without deleting it.

### Renaming a Screen

Right-click a screen tab to open the context menu and choose **Rename**, or double-click the tab name.

### Reordering Screens

Drag screen tabs left or right to reorder them. You can also right-click a tab and choose **Move left** or **Move right** from the context menu. Screen order determines the rotation sequence on the display.

### Exporting a Single Screen

Right-click a screen tab and choose **Export this screen** to save just that screen's layout to a file. Useful for sharing one screen with someone else without handing over your whole configuration.

### Removing a Screen

Right-click a screen tab and choose **Delete**, or click the small **x** on the tab itself. Either way you are asked to confirm. You must have at least one screen, so the last one can't be deleted.

### Scheduling a Screen

A whole screen can come and go on a schedule, the same way an individual module can:

1. Click an empty area of the canvas to deselect any module
2. Open **Screen settings** in the Property Panel
3. Set the days of the week and the time window

Outside that window the display skips the screen in rotation, exactly as if you had disabled it, but it turns itself back on automatically. A scheduled tab shows a small clock icon, and hovering it says "scheduled". Handy for a school-morning screen or a weekend-only photo screen.

### Screen Rotation

The global rotation interval lives in **Settings > Screen > Rotation & appearance**. Screens cycle in order at this interval. The display view shows small indicator dots at the bottom, unless **Screen dots** is turned off.

**Automatic rotation** on the same page turns the cycling off altogether: the wall stays on whatever screen it is showing until someone taps the dots or a Display Control button, swipes, or uses the family remote. Each display can have its own setting under **Per display**. With rotation off, a screen's own time (below) has no effect. This is the setting for a touchscreen you flip through by hand, for example with the Display Control module's **Dock** layout, which shows one button per screen, or only the screens you choose, each with its own name, icon and color if you like.

Any screen can have its own time. Click an empty area of the canvas, then under **Screen settings** click **Use a different time** and set it, or reset to go back to the shared default. A screen with its own time shows a small pill on its tab (for example `10s`) so you can see it at a glance.

Setting a screen's time to **0** makes it **sticky**: the wall stays on that screen until something moves it along (the family remote, a Display Control module, or a swipe). The tab shows an amber **Stays** pill. Useful for a dinner timer or a guest-mode photo frame.

### Screen Transitions

Screen transitions control the visual effect when cycling between screens. There are seven transition effects, plus None:

- **Fade**: smooth opacity crossfade (default)
- **Slide**: horizontal slide left/right
- **Slide up**: vertical slide upward
- **Zoom**: scale in/out
- **3D flip**: 3D card flip
- **Blur**: blur out and in
- **Crossfade (overlap)**: overlapping crossfade
- **None (instant)**: instant switch with no animation

The transition effect and duration are configurable in **Settings > Screen**. The default duration is 0.6 seconds.

## Backgrounds

Click an empty area of the canvas to deselect any module; the **Background** section appears in the right sidebar only when no module is selected.

### Choose a background

1. Under **Picture**, click **Choose a picture**. The **Pictures & videos** window opens
2. Pick a tab: **Built-in** (the backgrounds that ship with Home Screens), **Pictures & videos** (your own library, with **Upload pictures**), **Immich**, **Unsplash**, **NASA** or **Art** (paintings from museums)
3. Click a picture, then **Use this picture**. **None** removes the background

A picture from Immich, Unsplash, NASA or the Art tab is copied into your library first, so the wall doesn't need that service to show it. Backgrounds are still images only; videos live in the same library but are used by the Video module and slideshows. The **Pictures & videos** tab can also add everything from an iCloud link or pick photos from Google Photos, into the folder you have selected. See [Choosing a picture](/docs/backgrounds#choosing-a-picture) for every tab.

The **Built-in** tab lists **Colors**, **Patterns** and **Theme walls**. Theme walls are made to sit behind full-screen views, and half of them are light. A new module has white text on dark glass, which is hard to read on a light wall, so the window says so before you choose one. Afterwards a note under **Picture** offers **Switch to dark text**: one press gives every hard-to-read module on that screen dark text on a light card, and one **Undo** takes it back. Only the walls that come with Home Screens are checked, never your own photos.

### The same background on every screen

Under **Background effects**, **Use this background on every screen** gives every other screen this one's picture, the sources it rotates through, its shade, its picture adjustments and evening light. It asks first and can be undone in one step. A screen with nothing on it is left as it is. When the background rotates, each screen picks its own picture from the same sources, so two screens can show different pictures at the same time.

### Rotating backgrounds

Under **Sources**, tick what the screen should rotate through: the walls that come with Home Screens, your library, Immich, an iCloud shared album, OneDrive, Unsplash, NASA's picture of the day or paintings from museums, in any mix. Each source's settings are the same ones the photo modules use. See [Background rotation](/docs/backgrounds#background-rotation).

### Per-Screen Backgrounds

Each screen can have its own background image. Select a screen tab, deselect any module, then choose a background.

## Global Settings

Open the **Settings Panel** to configure system-wide options. Pages are grouped under four headers:

- **Screen**: Screen (rotation, appearance, sleep, and alerts) and Location & language
- **Content**: Weather, Calendar, Family, Meals, On your phone, API keys, Pictures & videos, Your icons, and Saved notes
- **Automation**: Profiles, Rules, and Live values (three tabs on one page)
- **Account & system**: Security, Network, System & updates, Backups & data, and Status

{% screenshot name="settings-screen" caption="Settings, with the four groups in the sidebar. The search box at the top finds any field by name." /%}

Rather than documenting every field here, the fastest way to find one is the **search box at the top of the sidebar**: it matches individual setting names as well as page titles, so searching "brightness" or "timezone" jumps straight to that field and briefly highlights it, even if you don't know which page it lives on. What follows is the behaviour you can't infer from the labels.

### Defaults vs Per display

As soon as you register a second display, the sidebar splits into two groups:

- **Defaults**: the same pages as above, holding the shared source-of-truth values that apply to *every* display until a specific one overrides them. Each Defaults page shows a backlink banner listing which displays currently override its fields, with one click to jump there.
- **Per display**: one page per registered display, plus an **All displays** landing page holding the adoption card grid. Each display page has two sub-tabs: **Overview** (profile, identity, adoption info) and **Overrides** (screen, sleep, and alert settings). Every field that can inherit shows an **Override** button, and once overridden a **Reset to default** button, so you can always tell whether a value is this display's own or borrowed.

Resolution, rotation, and flip are the exception: every display has its own physical screen, so those are plain inputs with nothing to inherit. For the same reason, the orientation, resolution and flip controls sit on the **Settings > Screen** page only while you have one display. Once you add a display, each display's own page has them instead.

Multi-display features (the sidebar split, the Display Switcher pill, the remote's **Send to** row) stay hidden until you add a display. Until then, **Settings > Displays** says your home has one display so far and offers **Add display**, with the steps for another Pi under **Setting up the other Raspberry Pi**. See the [Multi-display guide](/docs/multi-display) for the full setup.

### Screen

Three tabs: **Rotation & appearance**, **Sleep & dimming**, and **Alerts**. Most controls are self-explanatory sliders and dropdowns; these are the ones that aren't:

- **Touch alignment** (on the Rotation & appearance tab, next to the rotation), for a touchscreen plugged into this display. Taps follow the screen rotation by default; pick **Leave touch as it is** if they already land in the right place, or enter six numbers of your own if they land mirrored or a little off. See [Taps land in the wrong place](/docs/troubleshooting#taps-land-in-the-wrong-place).
- **Touch** (on the Rotation & appearance tab), for a touchscreen. **All on** and **All off** flip every tap, swipe and on-screen button on every screen in one go. It asks first and lists what will change, and **Undo** puts things back afterwards. The list below goes screen by screen, each with its own **On** and **Off**; open a screen to flip a single switch. After **All off**, new modules start with touch off.
- **Sleep & dimming** is grouped into four sections, inactivity dimming ("Dim after a few quiet minutes"), the daily schedules ("Dim in the evening" and "Turn off overnight"), the dimmed appearance, and what happens while the screen is turned off, with a 24-hour preview bar showing when the display will be bright, dimmed, or off. Turn the inactivity toggle off to keep full brightness all day while a schedule handles the night.
- **Dim and sleep schedules** support overnight spans, `23:00–06:00` works and wraps past midnight as you'd expect.
- **After a wake-up, stay on for (minutes)** (shown when a schedule is on), how long the display stays awake when someone touches it or wakes it from the remote during a scheduled dim or sleep window, before the schedule takes over again. Defaults to 5 minutes; set it to the minimum for the old behavior of going right back to sleep.
- **Screensaver** picks what shows while the display dims by itself (after a few quiet minutes or during the evening dim), before full sleep: a drifting clock, blank, or one of your screens (see [Screensaver](/docs/profiles#screensaver)). Turning the brightness down from the remote never shows it; the screen just gets darker.
- **Switch the screen's power off too** (under "While turned off") cuts the screen's power whenever the display is asleep, instead of only painting it black. It works on Raspberry Pi displays set up by the installer, and it follows every way a display can go to sleep: the overnight schedule, idle time, the remote, and rules. The screen takes a few seconds to come back when someone wakes it. Leave it off if your screen does not come back on by itself after losing its signal.
- **Screen dots** (on by default), the row of dots at the bottom of the display that shows which screen is up and lets you tap to jump to another. Turning it off also removes **Allow pause on touchscreen** and the progress line, since both live on the dots, so their settings are hidden while no display shows dots. The editor stops drawing the dots outline on the canvas too.
- **Allow pause on touchscreen** (on by default, needs Screen dots), double-tapping the active pagination dot on the display pauses screen rotation; double-tap again to resume. An optional auto-resume timeout (default 5 minutes) restarts rotation on its own.
- **Swipe to change screens** (on by default), flick left anywhere on the display for the next screen, or right for the previous one. Vertical swipes are left alone so scrolling content like the chore chart keeps working.
- **Theme** sets the color scheme used by the full-screen modules, not the editor.
- **Protect the screen from burn-in** (off by default) moves everything on the display a few pixels once a minute, so nothing sits on the same spot for long. Turn it on for an OLED or any other screen that can burn in; you will not notice it from across the room, and it steps rather than glides so a Raspberry Pi has nothing extra to draw. The picture is enlarged by about one percent so its edges stay filled while it moves. The Full-Screen Photo Viewer's clock and the Full-Screen News Story clock also drift a little inside their own space, a pixel a minute, since a clock is the thing most likely to leave a mark. A Display Control dock does the same inside its module, a little up and down and further side to side when the module is wider than the dock needs.

Out of the box, sleep and dimming draw a black layer over the page rather than powering the panel down, so a dimmed or sleeping display is still backlit. **Switch the screen's power off too** is what changes that for sleep; dimming always keeps the screen lit. The distinction matters when [diagnosing a black screen](/docs/troubleshooting#display-is-blank).

### Location & language

- **Your town or zip code**: type it and click **Look up**, or click **Use my internet location** to guess from your connection. Every module that needs a location (weather, sunrise, moon, air quality, rain map, local news) uses this one. **Edit coordinates manually** takes exact numbers.
- **Time zone**: looking up a town fills it in if none is picked yet; after that it only changes when you change it. Every clock, schedule and "today" on the wall, the phone and the editor follows it. Until one is picked, this page shows **Pick your time zone** and your screens use the hub's own clock. **Clock check** shows the time on your screens, on this computer and on the hub side by side. If the hub's own clock is on a different zone, **Set the hub to** matches it; that is optional and only makes its log files easier to read.
- **Language** sets the words on the editor, every display and the family remote. **More options** holds a separate **Formatting locale** for how dates, times and numbers are written, for English text with European date order. Times are written the way the language writes them, for example 08.05 in Danish.
- **Time format** picks 12-hour or 24-hour for every time the display shows: calendar events, weather, sports, sunrise and sunset, moon rise and set, the full-screen photo clock and Todoist due times. Until you pick one, it follows the usual clock for the household's language. It is also the default the meal planner follows. New clocks follow it too; a clock can pick its own 12-hour or 24-hour under its **Hour format** setting, and clocks added before that setting existed keep the choice they had.

### Weather

Units are a segmented control at the top; each of the {% $stats.weatherProviderCount %} providers is a card below with its own inline key field, a **Test** button, and a **Set as default** action. The status pill reads **Ready**, **Configured**, or **Needs setup**, with **Default ·** in front of the active one.

Which provider to pick, and which need a key, is covered on the [Weather](/docs/weather) page.

### Calendar

Three areas. **What to show** has **Days ahead**, the furthest any calendar module looks, and **Hide events you declined** (Google and iCloud calendars, and any feed you have added your email to). **Where events come from** lists the ways in, and every calendar and feed in use shows **Updated** or **Not updating** beside it, so a source that quietly broke is visible here:

- **Google Calendar**: **Sign in with Google**, type the short code at google.com/device on your phone or computer, then tick the calendars you want. Nothing has to be set up on the API keys page first.
- **iCloud Calendar**: **Add iCloud account** with an app-specific password, pick calendars, and optionally **Birthdays** from your contacts.
- **iCal / ICS feeds**: **Add feed**, paste the link, name it, pick a colour.
- **Public holidays** for a country.

**Whose calendars?** says which calendars belong to each person in your family list. The full-screen calendar's family grid and free time views use it, and so do the calendar modules' **Name tags**, their colour key when it lists people or groups, and **Show only these people**.

The walkthroughs for all three ways in, and how to choose, are on the [Calendars](/docs/calendars) page.

### Family

The people in your home, each with a name, a colour and an optional icon, and **Groups** of them. Chores, rewards, calendars, lists and school timetables all use this one list. **Bonus chores** sets how many a person can grab at once and when a grab ends. See [Family](/docs/family).

### Meals

The household's meal-planner settings: **Meal slots**, **Week starts on**, **Time format** and **Default serving times**. They are the same settings the family remote shows, and every meal planner module follows them. See [Meals](/docs/meals).

### On your phone

The two phone addresses (the kids' chores page and the family remote) with QR codes, a **Print** button, and the switch that puts a password on the family remote. The kids' chores page turns on once a chore chart is on a screen. See [On your phone](/docs/remote-control).

### API keys

Keys and logins that unlock extra content, one card per service, each showing whether it is set up. They stay on the Pi. The one thing that leaves it is a Google sign-in made with Home Screens' built-in app, which renews through the Home Screens sign-in helper; the helper keeps nothing. Weather keys are the exception and live on their provider's card under **Settings > Weather**.

A service that is set up but not working right now shows **Needs attention** on its card instead, opens by itself, and says what to do: a Google Calendar sign-in that lapsed links to **Settings > Calendar** to sign in again, and an Immich server the hub could not reach asks you to check that it is switched on and that its address is right. The top of the page says how many need attention. See [Settings says Needs attention](/docs/troubleshooting#settings-says-needs-attention).

The Google card needs nothing for Google Calendar or Google Photos: both sign in with Home Screens' own Google app. It holds the Maps key for traffic and, folded under **Use your own Google app**, the fields for running your own Google Cloud project instead (see [for the calendar](/docs/calendars#own-google-app) and [for Google Photos](/docs/backgrounds#use-your-own-google-app)).

Which service needs which key is listed under [API keys](/docs/calendars#api-keys). One gotcha worth repeating: for **TomTom**, the Geocoding, Reverse Geocoding, and Routing APIs must be enabled **on the key itself**, not just on your account, or the traffic module shows "The TomTom key isn't working".

### Pictures & videos

Everything uploaded to this hub, in one place: upload, sort into folders, move and delete. A file a screen depends on can't be deleted, and a slideshow always keeps its last picture. See [Managing your library](/docs/backgrounds#managing-your-library). When an iPhone photo and its video are uploaded side by side, **Pair Live Photos** pairs them so the photo moves on the wall; see [Live Photos](/docs/backgrounds#live-photos).

### Your icons

Pictures your family added to use as icons for meals, chores, rewards, people, routines and screens. Add them here, or with **Add your own** in any icon picker in the editor or on the phone: PNG, JPG, WebP or GIF (moving pictures work too), up to 5 MB each and 300 in all. Before a picture is kept you see it on a light and a dark background, and a very wide or tall one can be cut down with **Crop to a square**. The page shows how much space the icons use and where each one is used. Renaming one is safe; removing one puts everything that used it back to a standard icon. Backups carry them when **Include your icons** is on.

### Saved notes

The notes and drawings your family keeps, by month: the same ones the phone's Saved page shows. Switch **Keep every drawing** on or off, click a note to see it large, download them as pictures and a page you can print, and clear out old ones. While selecting, hold Shift and click to pick everything in between. See [Saved notes](/docs/notes#saved-notes).

### Security

The editor has no password until you set one. Once set, it covers the editor and the family remote; each display is remembered once it has been [let in](/docs/networking#which-displays-are-let-in), and the kids' chores page deliberately stays open.

- **No password yet** and a **Set a password** button is the starting state. With a password on, the page offers **Change password**, **Turn the password off**, **Sign out**, and **Sign everyone out**, which ends every session on every device<!-- unreleased: phone app -->, phones with the Home Screens app included<!-- /unreleased -->.
<!-- unreleased: phone app -->
- **Phones** lists the phones signed in with the Home Screens app: the name, whose it is, and when it was last used. The list beside each says what the phone is for: **Grown-up**, or **Kid view** for one child or for everyone's chores, which shows only chores and rewards. Switching back on the phone itself takes the password. **Remove** signs that one phone out right away. The list shows once there is a phone on it.
<!-- /unreleased -->
- Ticking **Remember me for 90 days** on the login page keeps you signed in for 90 days instead of 30.
- **Display key** is the long string Home Assistant, shortcuts and bookmarked commands use instead of the password. **Reveal**, **Copy**, or **Make a new key**; anything using the old key stops until you give it the new one. Your displays do not use it and keep working.
- **Forgot the password?** Run `home-screens-reset-password` on the Pi that runs Home Screens (not a display-only Pi) and set a new one. The login page says the same, and says what to do instead when Home Screens runs in [Docker](/docs/docker#what-is-different-from-a-raspberry-pi).

#### Allowed networks

Two switches over one list of network ranges (most home networks are `192.168.1.0/24`). **Let displays on these networks in without asking** lets a display on them show the wall without being let in by hand (the editor and the family remote still ask for the password); **Only allow these networks** blocks everything else, apart from the login page. Your own address is shown above the list, and turning on the second switch without your address in the list gets a **You may lock yourself out** warning with **Save anyway**.

Two things to know: addresses with colons (IPv6) never match, so add the IPv4 range and connect over IPv4; and behind a reverse proxy the check reads the proxy's forwarded-for header, so make sure the proxy sets it rather than passing a client's own through.

### Backups & data

<!-- unreleased: the new backups page -->
The card at the top says how your backups are doing: when the last one was made, when the next one is due, and a mark for each of the last 14 days. **Back up now** saves one straight away. While automatic backups are off, the card has **Back up every night** to turn them on, and **Just save one file now**.

With automatic backups on, the tiles below the card show where your backups are kept. **On this hub** is always one of them. **Storage folder** sends a copy of each backup to your own storage: a network share on a NAS, Windows PC or Mac, or Nextcloud and other WebDAV storage. Click **Set up** to fill it in ([details](/docs/configuration#automatic-backups)).

**Get something back** is where you restore. It lists the backups on the hub, each with **Download**, **Delete** and **Restore**. **Restore from a file** puts back a backup you saved yourself; a locked one asks for its password and offers **Restore without my keys**.

The rest of the page is a list of rows. Click one to open it:

- **Schedule**: **Back up by itself** saves a backup on the hub every day, week or month (**How often**) at the **Time** you pick, keeps the last few (**Keep the last**), and can carry **Pictures** and your keys (locked with a backup password the hub keeps).
- **Save a file to keep**: **Save a backup** downloads everything, chores and meals included. Tick **Include my keys and connected accounts** to add them, and **Protect them with a password** to lock them inside the file ([details](/docs/configuration#backing-up-your-keys)). **Include your icons** adds the pictures your family added as icons; each computer and phone remembers the choice. **Pictures** picks **Leave them out**, **Only the ones your screens use** or **Everything in Pictures & videos**; a backup with pictures is saved as a zip file. **Backup reminder** is here too: **Remind me if I haven't backed up**, with **Remind after** a number of days.
<!-- /unreleased -->
<!-- until released: the new backups page -->
The page has these parts:

- **Save or restore a file**: **Save a backup** downloads everything, chores and meals included. Tick **Include my keys and connected accounts** to add them, and **Protect them with a password** to lock them inside the file ([details](/docs/configuration#backing-up-your-keys)). **Include your icons** adds the pictures your family added as icons; each computer and phone remembers the choice. **Pictures** picks **Leave them out**, **Only the ones your screens use** or **Everything in Pictures & videos**; a backup with pictures is saved as a zip file. **Restore from a file** puts a backup back; a locked backup asks for its password and offers **Restore without my keys**. **Backup reminder** is here too: **Remind me if I haven't backed up**, with **Remind after** a number of days.
- **Automatic backups**: **Back up by itself** saves a backup on the hub every day, week or month at the **Time** you pick, keeps the last few (**Keep the last**), and can carry **Pictures** and your keys (locked with a backup password the hub keeps). **Back up now** saves one straight away. **Send a copy somewhere else** sends each one to a **Storage folder** (a network share on a NAS, Windows PC or Mac, or Nextcloud and other WebDAV storage) or offers a **Private download link** for a home server to fetch. **Backups on this hub** lists them with **Download**, **Restore** and **Delete** ([details](/docs/configuration#automatic-backups)).
<!-- /until released -->
- **Earlier saves** keeps your screens and settings as they were each time you start changing them in the editor. Changes less than ten minutes apart count as one, and the last 20 are kept, so a change can be undone days later. Press **Go back to this** beside one to return to it. Chores, lists, meals and pictures are not touched, and how things were is added to the list, so you can come back.
- **Undo an update** lists the snapshots taken before every update, each with **Download** and **Restore**. Nothing to set up.
<!-- unreleased: the new backups page -->
- **Private download link** makes a secret address a home server can use to fetch the newest backup ([details](/docs/configuration#private-download-link)).
- **Share layout**: **Export layout** writes only screens and modules, with no personal data, and is the safe one to hand to someone else. **Import layout** brings one in as new screens. To start a screen from a ready-made layout, use **From template…** on the **+** beside the screen tabs.
<!-- /unreleased -->
<!-- until released: the new backups page -->
- **Layouts and templates**: **Export layout** writes only screens and modules, with no personal data, and is the safe one to hand to someone else. **Import layout** brings one in as new screens. **Browse templates** starts a screen from a ready-made layout while keeping your settings.
<!-- /until released -->

### Status

A live page: the display's state, current screen, browser (with a note when that browser is too old for the wall) and last check-in (a display that has gone quiet shows **Offline**, when it was last seen and on which screen, and what to check; one whose wall has not checked in yet says so); **Storage** and **Memory**; **CPU & thermal** (Pi model, load, throttling and temperature, from the hub itself or a display's reporter); **Home Screens Data**; **Configuration** counts with a **Module breakdown**; and **Integrations**, where a service that needs attention is marked and explained under the list, with a link to **Settings > API keys**. **CPU & thermal** is the first place to look if the display feels sluggish; it says whether the Pi is throttled by heat or a weak power supply. It also lists **Display programs**, the versions of the programs the wall runs, and under **Programs checked**, when Home Screens last looked for newer ones.

Under **Getting help**, **Diagnostics bundle** saves the logs and settings in one file, with passwords and keys left out, for whoever is helping you or for a bug report. With **Show advanced options** on (under **System & updates**), the page also shows the technical readings: **Display hardware**, **Saved data** (the display's cache, behind **Show details**) and **Server** (the device's name, platform, Node.js version and uptime). **Anonymous telemetry** holds the **Send anonymous usage data** switch and **What we collect**, the list of exactly what is sent.

### System & updates

- **Version** says **You're on version** so-and-so, with a **Release candidate**, **Beta build** or **Test build** tag when that is what is running. **Check for updates** looks for a newer release and offers **Update now**; the update downloads a pre-built release, swaps it in and restarts, with no build step on the Pi.
- **Restart to finish the update** shows after an update that changed part of the Pi's own setup, such as the program that starts the wall or a new program the wall runs. Those only take effect after the device restarts, so until then the page says so and offers **Restart now**, which asks the same question as **Restart the whole device**. It goes away by itself once the device has restarted. Automatic updates never restart the device on their own: when one of them changed something like this, it restarts the screen instead once the new version is up, which is enough, and the note does not appear. After an update you started yourself the note waits here, and on the family remote, until someone restarts.
- **Which updates to get**: **Normal** (tested releases only), **Early access** (release candidates, finished and lightly tested), **Beta** (feature complete, still being shaken out) or, with **Show advanced options** on, **Test builds** (a fresh build from the latest code most nights; things break). Each choice also sees everything below it. Test builds can change your saved settings in ways a normal release can't read, so a copy from before your first test build is kept on the Backups & data page.
- **Automatic updates** (with **Show advanced options** on): **Install updates automatically** installs any new version of the updates you picked, once a day at the **Time of day** you choose (4:00 AM unless you change it, in the time zone set on **Location & language**). The screen restarts, which takes about a minute. It only ever moves forward, only installs ready-made releases, and never tries a version again after it failed to start; the display goes back to the version it had instead. **Last check** and **Next check** say what it did and when it looks again. Hiding the advanced options does not switch it off.
- **Update notification**: **Notify me when an update is available** shows a note in the editor and on the family remote. Off by default; a dismissed note stays dismissed for that release only. This only turns the note on or off: the small counts on the **Plugins** and **Settings** buttons always show when an update is waiting.
- **Changelog**: **View changelog** for each release's notes.
- **If an update caused trouble** lists earlier versions with **Go back to this** on each. Going back downloads that release again, so it needs an internet connection; older versions may not understand newer settings.
- **If something seems stuck**: **Restart Home Screens** (a few seconds) and **Restart the whole device** (a minute or two).
- **Advanced**: **Show advanced options** reveals the **Test builds** choice and the commit and branch under the version here, the Developer tab in the Plugins panel, and the hub's own reason when it refuses a plugin file.
- **In Docker** the version carries a **Docker** tag, and a new version shows a notice with **How to update in Docker** instead of **Update now**. **Which updates to get**, **Automatic updates**, **If an update caused trouble** and **Restart the whole device** are left out; see [Running in Docker](/docs/docker).

### Automation

Three tabs on one page:

- **Profiles**: named groups of screens that activate on a schedule or manually. See [Profiles](#profiles) below.
- **Rules**: make a display react to live conditions instead of just the clock, for example jumping to a camera screen when a doorbell sensor fires. See the [Display Rules guide](/docs/profiles#display-rules).
- **Live values**: the values your installed plugins are publishing. **Watching** lists what this display is actively using; **Available** is a searchable catalogue of everything your plugins could share, grouped by plugin, whether or not anything uses it yet.

### Help & docs

The sidebar footer (not a settings page) has three links that open in a new tab: **Help & docs** for this documentation, **GitHub** for the source and issue tracker, and **Discord** for the community.

## Profiles

Profiles let you define named groups of screens that activate based on a schedule or manually.

### Creating a Profile

1. Open **Settings > Automation > Profiles**
2. Click **Add a profile** and give it a name; the page suggests **School mornings**, **Evening**, **Weekend** and **Guests**
3. Add screens from **Available** and drag to set their order

### Schedule-Based Activation

Turn on **Auto-activate on schedule** for a profile and set the days of the week, **From** and **Until** (overnight windows such as 23:00 to 06:00 work). **Invert** hides the profile during the window instead. When two profiles are due at once, the one higher in the list wins.

### Manual Activation

**Showing right now** at the top of the Profiles tab picks a profile by hand, and the family remote has the same pills. A profile picked by hand is used while no scheduled profile is due. When a profile's schedule says it is that profile's time, the scheduled one takes over, and the one you picked comes back when the schedule ends.

## Module Scheduling

Individual modules can be shown or hidden based on a schedule:

1. Select a module on the canvas
2. In the Property Panel, expand **Schedule**
3. Turn on **Only show at certain times**, then set the days and time window
4. Optionally turn on **Hide during these hours instead** to hide the module during those times rather than show it

This is useful for showing a commute module only on weekday mornings or a sports scores module only on game days.

## Open a screen

Every module can carry a button in its bottom corner that opens another screen of the same display. Pick the screen under **Open a screen > Opens**; the button takes that screen's name, filled in the card's own text colour, with the full-screen module's icon when the screen holds one and an arrow otherwise. A module with **Tap on the wall** switched off draws no button, and the section says so. The list holds every screen of the display the button can open, so never the module's own screen and never one that is switched off. On a touch display a tap on the button shows that screen. This is how a small meal planner opens a full-screen Recipe book, or a small calendar opens the full-screen calendar: make a screen holding the full-screen module in the view you want, and point the button at it. Deleting the screen removes the button, and the delete question says so.

**Open it with** picks how a tap gets there. **The button** is the pill described above. **A tap on the card** draws no button: a tap anywhere on the card opens the screen, and a small arrow in the card's corner shows that it can be tapped. Switch off **Show the arrow in the corner** for a card that already looks like something to tap, such as a picture used as a button; the whole card still opens the screen. A sideways swipe that starts on the card still changes screens. It is offered only for cards that use no taps of their own (weather, clock, date, countdown, text, picture and the other cards that only show things); a calendar, a list, a chore chart, a meal planner, the notes board, a quick timer, the news or a photo card keeps its button, so one touch never means two things. Together with the one-click **Add a Weather screen** below, this is how a weather card opens the full forecast with a tap.

When the display has both kinds, the list is in two groups, screens that show only when opened and screens in the rotation. Under the list the section says what the picked screen shows and which full-screen theme it is drawn in. For a Meal Planner, Calendar, Weather, Chore Chart, News or Photo Slideshow with no full-screen twin on the display yet, the section offers a one-click screen (**Add a Recipe book screen** for the meal planner, then Calendar, Weather, Chores, News and Photos): it makes that screen with the full-screen module on it, keeps it out of the rotation, and points the button at it. **Open its screen settings** takes you to that screen's tab and its Rotation settings; select the full-screen module there to style it. If the picked screen still takes its turn in the rotation, the **Shows only when opened** switch right there keeps it out of the rotation, and the screen's own Rotation group follows. Pointing the button away from a screen that shows only when opened, so that nothing opens it any more, makes the section warn with **Pick it again** and **Let it take its turn**, and that screen's tab says **Nothing opens it**. A click on the button on the canvas opens this section. When the target is switched off, outside its hours or behind conditions, or the module's **Tap on the wall** is off, the section says so (with a button to put it right) and the canvas draws the button dimmed. Deleting a screen shows a toast with **Undo**.

Pair it with **Shows only when opened** on the target screen (see [Screens that show only when opened](/docs/profiles#screens-that-show-only-when-opened)) so that screen never takes a turn of its own. The button's section then shows that screen's **Go back after**, the number of minutes it stays with nobody touching it before the display returns to where it was (two unless you change it; whole or half minutes, up to a day). It is the screen's own number, the same one its Screen settings show, so a dock button, a rule or a phone command that opens the screen waits the same time. Any touch on the screen starts the count again. An open recipe card keeps the screen up until the card closes, at most ten minutes. Set it to **0** to stay until someone taps Back. If the picked screen still takes its turn in the rotation, the section says so: a tap then shows it for its usual time and the rotation carries on.

## Module Visibility

Beyond scheduling, the Property Panel has two separate sections that control when a module appears. **Visibility** sits just above Schedule, and **Conditions** sits just below it.

### Visibility

- **Show on display**: turn a module off without deleting it. A hidden module disappears from the display (and stops fetching data) but stays visible, dimmed, in the editor so you can turn it back on later.
- **Show on every screen**: draws the module on every screen of this display, on top of whatever is there, and keeps it in place while the screens change. It stays on the screen you placed it on, which is where you move, resize and style it; every other screen shows it as a ghost with a tag that takes you back there. The schedule and conditions still apply. This is how a Display Control dock, a clock or a ticker follows the whole rotation. Duplicating the screen or the module gives the copy an ordinary module, so the display never draws two.
- **Run hidden in the background**: keeps a module's data running behind the scenes without ever drawing it on screen, so the values it shares stay fresh across screen rotation. This one is background-only: if you want the widget visible too, add a second copy without this turned on. It only shows up on modules that can share values in the first place.

### Conditions

Conditions show a module only when live values match rules you define. Values come from plugins that share state, for example the Home Assistant plugin publishing sensor readings, and from Home Screens itself: the display's own calendar (the next event, how many events are on today) and its weather (the weather right now, the temperature, the chance of rain or snow now, in the next six hours and today, and, when your weather comes from NOAA or Pirate Weather, whether a weather warning is in force). The built-in values appear in the key picker as soon as a calendar source or a location is set up; see [Weather](/docs/weather#show-the-rain-map-only-when-rain-is-likely) for a worked example.

- **Show only when conditions match**: the master switch for this section. Leave it off and the module ignores conditions entirely. Turn it on with no conditions added and the module always shows.
- **Conditions**: add one or more rules. There are six kinds:
  - **Value matches**: a value is (or is not) something, like "front door is open". You can list several values separated by commas to match any of them
  - **Number is in range**: a number is above and/or below a bound, like "temperature above 30"
  - **Time of day**: a plain clock and day-of-week window, with no sensor involved. Useful for fencing the rest of the rules to daytime hours
  - **All of…**, **Any of…**, **None of…**: group other conditions together
- **Before data arrives**: what to do while a value hasn't been reported yet: **Hide the module** (the default) or **Show the module**. This is worth knowing about, because it applies whenever *any* value your conditions mention is missing, and it decides the outcome before the rules are even looked at. If a plugin restarts, its values briefly go missing and, on the default setting, the module disappears until they come back. Switch this to **Show the module** if you'd rather it stay put.

When you have more than one condition at the top level, all of them must match for the module to show. A condition you have not finished, with nothing picked to check yet, is skipped rather than hiding the module, and the same goes for a screen's conditions.

While you're editing, each condition shows a badge saying whether it is **Met**, **Not met**, or **Waiting** on the display right now, along with the display's current value for that key. If the value you typed differs only by capitalization, a warning points it out, since matching is case-sensitive. A summary line at the top of the section says whether the module is shown or hidden right now and why.

## Saving

There is no Save button. Every change is saved about a second after you stop editing, the toolbar shows **Saved**, and the wall picks it up a few seconds later.

## Import & Export

See [Backups & data](#backups-and-data) for sharing a layout, saving a full backup and putting one back. To start a screen from a ready-made layout, use **From template…** on the **+** beside the screen tabs.

## Next steps

- [Modules](/docs/modules): what every module shows and needs
- [Screen schedules](/docs/profiles#screen-level-scheduling): a screen only on some days or hours. [Profiles](/docs/profiles) swap whole sets of screens
- [Photos and backgrounds](/docs/backgrounds): your own photos on the wall

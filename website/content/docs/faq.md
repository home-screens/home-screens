---
title: FAQ
nextjs:
  metadata:
    title: Frequently Asked Questions
    description: Common questions about Home Screens, hardware requirements, Raspberry Pi setup, customization, MagicMirror comparison, and more.
    alternates:
      canonical: /docs/faq
---

## General

### What is Home Screens?

Home Screens is an open-source smart display system that turns a Raspberry Pi and any HDMI monitor into a customizable information dashboard. It replaces commercial products like Dakboard and MagicMirror with a self-hosted, web-based solution featuring a drag-and-drop editor, {% $stats.moduleCount %} built-in modules, and a fullscreen kiosk mode.

### Is it free?

Yes. Home Screens is free and open source under the MIT license. There are no subscriptions, no cloud accounts, and no usage limits. It will always be free.

### Does Home Screens collect any data?

Home Screens ships with **anonymous telemetry on by default**. It sends one message per 24 hours, and this is the whole of it:

- An anonymous install ID (a random UUID, not tied to you or any account)
- App version and platform (operating system and processor type)
- Display resolution and orientation, plus the same for each display if you run more than one
- How many displays, screens, modules, and profiles you have
- Which module types are in use (e.g. clock, weather), as counts
- Which weather provider and screen transition effect you picked
- Whether sleep, alerts, and a password are switched on (the on/off setting only, never the password itself)
- Whether a calendar is connected (Google or an iCal feed), but never anything in it
- Installed plugins (marketplace names and versions; plugins from outside the marketplace are counted but never named)

The report itself carries no location and no network address, and it never contains your calendar events, notes, photos, file names, display names, or API keys. Sending it does reveal where the request came from to the server that receives it, the same as any website you visit.

Disable it at any time in **Settings > Status > Anonymous telemetry**, which shows the same list, so you can always check it against this page. Everything else (your config, meals, chores, photos, calendars) stays on your Pi.

If you sign in with Google using Home Screens' own app, the sign-in, and each renewal of its keys (at most about once an hour), pass through Home Screens' sign-in helper at auth.homescreens.dev, which keeps nothing; your events and photos come straight from Google to your Pi. The [privacy policy](/privacy) has the details.

### How do I give my kids access to check off chores?

Home Screens has a separate kid-friendly view at `/chores`. It is **not password-protected**, even when you have set a password for the editor: anyone on your home network who opens that address can use it. That is deliberate, so a kid never has to log in, and it is worth knowing before you open your network up to guests.

Bookmark `http://<your-pi>:3000/chores` on a kid's tablet or old phone, or scan the code on **Settings > On your phone**. They can check off today's chores and spend the tickets they have earned. They cannot add or change chores, adjust anyone's ticket balance, change settings, or check off a chore for an earlier day. All of that lives on the family remote, which does ask for the password once you have set one. To make spending tickets or unticking a chore wait for a grown-up, set a [grown-up code](/docs/chores#what-kids-can-and-cannot-do) under **Settings > Family**. See [Chores and rewards](/docs/chores) for the whole setup.

### What hardware do I need?

- A **Raspberry Pi 4 or 5** (2 GB+ RAM recommended)
- Any **HDMI display** (a thrift store monitor or repurposed TV works great)
- A network connection (Ethernet or Wi-Fi)

That's it. See [What to buy](/docs/what-to-buy) for the shopping list and [Install](/docs/getting-started) for the setup.

### Can I run it without a Raspberry Pi?

Yes. Home Screens runs on any machine with **Node.js 22+**. You can run it on a laptop, desktop, NUC, or any Linux/macOS/Windows server. The Raspberry Pi is just the most common deployment target for a dedicated wall display.

There is also a [Docker image](/docs/docker) for a home server, with any browser on your network, or a small display-only Raspberry Pi, as the display. Home Screens knows when it runs in Docker: updates, Wi-Fi and network settings and restarting the computer are done on the computer running Docker, screen rotation on the device that shows the display, and the editor says so in place of those controls. The setup steps and the full list of differences are in [Running in Docker](/docs/docker).

### Can I open the wall in my smart TV's own browser?

On an LG or Samsung TV from 2022 or later, yes. A TV's built-in browser can't be updated, so an older TV can't show the wall. The TV's browser also won't open by itself when the TV turns on. Plugging a Raspberry Pi into the TV's HDMI socket works on any TV and starts by itself. See [the wall looks wrong in a TV's own browser](/docs/troubleshooting#the-wall-looks-wrong-in-a-tvs-own-browser).

### What display orientation is supported?

The default is **portrait at 1080x1920**, which works well for wall-mounted displays. You pick portrait, landscape, inverted, or counter-clockwise portrait during installation, and can change it any time under **Settings > Screen**; the picture turns straight away, with no reboot.

The same page sets the resolution. On the Pi that runs Home Screens it is the size of the canvas your modules are laid out on, and the Pi also sets the screen to it when the screen offers that size, so pick the one that matches your screen. A size the screen cannot show is safe: the screen keeps its own resolution and the wall is scaled to fit, which can leave dark bars at the sides. With more than one display, each display's resolution and rotation are on its own page under **Per display**, and a display-only Pi keeps the rotation and resolution it was installed with.

---

## Setup

### How do I update to the latest version?

Go to **Settings > System & updates** and click **Check for updates**, then **Update now**. The update downloads a pre-built release from GitHub, swaps it in, and restarts. No build step is needed on the Pi.

Some updates change parts of the Pi's own setup that only take effect after the whole device restarts. When one does, the page says **Restart to finish the update** and offers **Restart now**. The family remote's Settings sheet shows the same note.

You can also drive it from the command line; see [Upgrade and rollback via API](/docs/raspberry-pi#upgrade-and-rollback-via-api).

Running in Docker? The editor tells you a new version is out, and you get it on the computer running Docker; see [Running in Docker](/docs/docker#update). Going back a version and automatic updates are not offered there.

### How do I rollback after a bad update?

Go to **Settings > System & updates**. Under **If an update caused trouble**, click **Go back to this** next to the version you want.

Going back downloads that version from GitHub and installs it the same way an update does, so it needs an internet connection and takes about as long. Your settings are saved before every update, so they come through intact.

### How do I backup my configuration?

Go to **Settings > Backups & data**, <!-- unreleased: the new backups page -->open **Save a file to keep** and click<!-- /unreleased --><!-- until released: the new backups page -->under **Save or restore a file**, click<!-- /until released --> **Save a backup**. This downloads a file containing your screens, modules, settings, location, calendars, family list, chores and rewards, meals, lists, the notes board, day notes, timers and school timetables. Your installed plugins are in every backup too, at the exact versions you have, so a new hub gets them back without you finding them again. The grown-up code is never in a backup, so set it again under **Settings > Family** after restoring onto a new hub. Other programs you run next to Home Screens, such as a server one of your plugins talks to, are not part of Home Screens and need saving separately. **Include your icons** adds the pictures your family added as icons; each computer and phone remembers your choice. **Pictures** decides whether your picture library comes too: only the pictures and videos your screens use, everything in the library, or none, with the size shown beside each. A backup with pictures is a zip file. You can also back up from the [family remote](/docs/remote-control) by tapping the gear and choosing **Back up everything**.

Your API keys and connected accounts are left out unless you ask for them. Tick **Include my keys and connected accounts** to add them, and **Protect them with a password** to lock them inside the file. You will need an editor password set first (Settings > Security). See [Backing up your keys](/docs/configuration#backing-up-your-keys) for what that covers and what happens if you forget the password.

**Backup reminder**, in the same place, nags you when you have not backed up in a while; pick how many days under **Remind after**. A new install starts with it on, set to a week. A hub set up before version 1.17 keeps it the way you left it.

### Can Home Screens back up by itself?

Yes, and a new install already does: every day at 3:00 AM, keeping the last seven. A hub set up before version 1.17 keeps the setting it had, which is off unless you switched it on. <!-- unreleased: the new backups page -->Open **Settings > Backups & data** and click **Back up every night**. To pick how often and at what time, open **Schedule** further down the page.<!-- /unreleased --><!-- until released: the new backups page -->Under **Settings > Backups & data > Automatic backups**, switch on **Back up by itself** and pick how often and at what time.<!-- /until released --> The hub keeps the newest few backups (**Keep the last**) and lists them under <!-- unreleased: the new backups page -->**Get something back**<!-- /unreleased --><!-- until released: the new backups page -->**Backups on this hub**<!-- /until released -->, with **Download**, **Delete** and **Restore**.

A backup that stays on the hub is lost if the hub's memory card fails, so send each one somewhere else too: a **Storage folder**, which is a network share on a NAS, Windows PC or Mac (SMB) or a folder on Nextcloud or other WebDAV storage, or a **Private download link** that a home server or NAS fetches on its own schedule. Until a copy has left the hub, the backup reminder keeps reminding you. NFS and SFTP are not built in: NFS needs the hub to mount the share with administrator rights, so point a NAS task at the download link instead. [All the details](/docs/configuration#automatic-backups).

**Share layout** exports just the screens and modules, with no personal data such as keys or location, which is safe to share with others.

### How do I restore a backup?

Go to **Settings > Backups & data** and, <!-- unreleased: the new backups page -->beside **Get something back**<!-- /unreleased --><!-- until released: the new backups page -->under **Save or restore a file**<!-- /until released -->, click **Restore from a file**. Pick a backup you saved earlier, a zip or a plain file. (Do not confuse this with **Import layout** under **Share layout**, which only brings in screens and modules.) Your configuration is replaced with the backup's contents, and any pictures and plugins in the backup are put back. If a plugin could not be put back, the restore says which one, and **Plugins** in the editor lists it under **Plugins to install again**, with a button to install it. If a backup made without pictures points at ones this hub does not have, the Pictures & videos page lists them under Missing. The family remote's gear has **Restore a backup** too.

<!-- unreleased: a copy before a restore -->

Home Screens shows when the backup was made and asks before it changes anything. It saves a backup of how things are now first, marked **Before a restore**, so you can go back if you picked the wrong one. That backup has no pictures in it, but none are lost: a picture whose name the restored one needs is kept beside it, with a number added to its name.

<!-- /unreleased -->

If the backup has a password on its keys, you are asked for it. If you cannot remember it, choose **Restore without my keys** and everything else still comes back.

A backup the hub saved by itself is in the list under <!-- unreleased: the new backups page -->**Get something back**<!-- /unreleased --><!-- until released: the new backups page -->**Backups on this hub**<!-- /until released -->: click **Restore** beside it. It stays in the list afterwards, and **Use the saved backup password** unlocks its keys.

### How do I reset to factory defaults?

Delete (or rename) the `data/config.json` file and restart the server. Home Screens will regenerate a fresh default configuration on startup.

```bash
# On a Raspberry Pi
sudo systemctl stop home-screens
mv /opt/home-screens/current/data/config.json /opt/home-screens/current/data/config.json.bak
sudo systemctl start home-screens
```

### How do I get early builds?

By default Home Screens only offers tested releases. **Settings > System & updates** has a **Which updates to get** choice:

- **Normal**: tested releases only. The right choice for most homes.
- **Early access**: release candidates a week or two before they become normal releases. Finished, lightly tested.
- **Beta**: betas of the next version while it is still being shaken out. Feature complete, but expect rough edges.
- **Test builds** (only shown with **Show advanced options** on): a fresh build from the latest code, most nights. Things break, and test builds can change your saved settings in ways a normal release can't read. A copy of your settings from before your first test build is kept on the **Backups & data** page as `last-stable-config.json`; restore it if you go back to a normal release and it can't read your settings.

Each choice also sees everything above it in that list, so someone on Early access or Beta is still offered the next normal release when it comes out. Test builds are different: they run ahead of the next release, so a device on them is not offered that release, only the next test build. Pick **Normal** again to be offered the newest tested release, even though its version number is lower than the test build you are on.

### Can Home Screens install updates by itself?

Yes. Turn on **Show advanced options** at the bottom of **Settings > System & updates**, then switch on **Install updates automatically** and pick a **Time of day** when nobody is looking at the screen. Once a day at that time it installs any new version of the updates you picked under **Which updates to get**, and the screen restarts for about a minute. If an update changed something the screen only picks up after a restart, it restarts the screen for you once the new version is up, so there is nothing left to finish. The device itself is never restarted.

It is careful about what it installs:

- It only moves forward. Going back to an older version is always something you do yourself.
- If a new version does not start, the display goes back to the one it had, and that version is not tried again. The next one is.
- If the device was switched off at the chosen time, it catches up when it is switched back on, as long as that is within six hours. Later than that it waits for the next day, so a screen plugged back in at dinner time does not restart itself.

The status under the switch says when it last looked, what it did, and when it will look next.

### How do I remove Home Screens?

If you used the pre-built image, flash the card with plain Raspberry Pi OS. If you used the install script and want the Pi back the way it was, take a backup from **Settings > Backups & data** first, then run these over SSH:

```bash
sudo systemctl disable --now home-screens
sudo rm -rf /opt/home-screens
sudo rm /etc/systemd/system/home-screens.service
sudo rm /etc/systemd/system/getty@tty1.service.d/autologin.conf
sudo systemctl daemon-reload
rm -rf ~/.config/labwc
```

Then open `~/.bash_profile` and delete the Home Screens block near the bottom, which is what launches the kiosk at login. To get the Raspberry Pi desktop back, run `sudo systemctl set-default graphical.target` and re-enable your display manager.

### Can I run multiple displays from one server?

Yes. One Pi (the hub) can drive any number of other displays, each with its own screens, layout, orientation and profile. The extra Pis only run the browser, so a cheap Pi Zero 2 is enough. After the install, the new display shows up in the editor under **Settings > Displays** as waiting to be added; click **Add** and design its screens. See the [Multi-display guide](/docs/multi-display).

### How do I change the port?

Most users don't need to. Home Screens runs on port 3000 and is accessed at `http://<your-pi>:3000/editor` (or `http://home-screens.local:3000/editor` if you used the pre-built image). If port 3000 is already taken on your network, pass `--port 8080` when running the installer, or see [Advanced Networking](/docs/networking#custom-port-configuration) for other options.

---

## Modules

### How many modules can I add to a screen?

There is no hard limit. In practice, performance depends on your hardware. A Raspberry Pi 4 with 2 GB RAM handles 10 to 15 modules per screen comfortably. More powerful hardware can handle more. If you notice sluggishness, try reducing the number of modules that make frequent API calls (weather, stocks, news).

### Does it work with Home Assistant?

Yes, both ways. The **Home Assistant plugin** puts your lights, thermostats, sensors, switches and media players on the wall as cards you can tap. Install it from the **Plugins** button in the editor and paste in a token; the steps are in [Plugins > Home Assistant](/docs/plugins#home-assistant).

If you want Home Assistant to drive the wall instead (wake it, change screens, send an alert, or do it by voice), see the [Voice Control](/docs/voice-control) guide.

### Can I create custom modules?

Yes, two ways. [Plugins](/docs/plugin-development) add modules without touching the core, which is the usual route. If you're forking Home Screens and want a module built in, the [Development Guide](/docs/development#adding-a-new-module) walks through the registry pattern with code.

### Why isn't my weather, calendar, or stocks data updating?

The most common cause is a missing location or a missing key. Check the following:

1. For weather, open the editor and go to **Settings > Weather**. Each provider has its own card there, with its key field inside. Then check **Settings > Location & language**: without a location there is nothing to forecast. Stocks and news need no key at all.
2. For services that do use a key (Immich, Todoist, traffic, Google Maps), go to **Settings > API keys** and check the key is entered and correct
3. For calendars, check **Settings > Calendar**. If you're using an iCal feed, confirm the URL loads in a browser (most providers allow anonymous fetch). If you're using Google or an iCloud account, confirm the sign-in has been completed. See [Calendars](/docs/calendars) for all the options.
4. Open **Settings > Status** in the editor, which says what each service last answered, and see [Modules are not updating](/docs/troubleshooting#modules-not-updating)

Some modules also have a refresh interval, and their data won't update more often than that.

### Which weather provider should I choose?

Regional providers (NOAA, Yr.no, SMHI, UK Met Office, Environment Canada) are usually the most accurate option within the area they cover. Of those, only the UK Met Office asks you to sign up for a key. For global coverage with no signup at all, use **Open-Meteo**, which is what a fresh install starts on. For the most features (minute-by-minute rain, weather warnings, UV index, visibility), go with **Pirate Weather**. Air quality needs an OpenWeatherMap key whichever provider you pick.

All {% $stats.weatherProviderCount %} providers, their coverage, and which ones need a key are listed on the [Weather](/docs/weather) page.

Whichever provider you pick, set your location first at **Settings > Location & language**. Until you do, the weather module says **Location not set** and links you there.

### What photo sources are supported?

The **Photo Slideshow**, the **Full-Screen Photo Viewer** and a screen's rotating background all offer the same seven photo sources (a rotating background also takes the walls that come with Home Screens, and can mix any number of sources at once):

- **Pictures & videos** (your library): a folder of photos and videos you upload from the editor or the phone, or import from Google Photos or an iCloud link, or a few pictures chosen one by one; manage them under **Settings > Pictures & videos**
- **[Immich](https://immich.app)**: a self-hosted Google Photos alternative; show photos from your Immich library filtered by albums, people (face recognition), people to leave out and favorites, or picked one by one
- **iCloud shared album**: paste a public shared album link from Apple Photos; no account or API key needed
- **OneDrive**: photos straight from a folder and its subfolders in your personal OneDrive, after a one-time Microsoft sign-in (see [OneDrive photos](/docs/modules#one-drive-photos))
- **Unsplash**: free stock photos for the search words you type, from collections you name, or picked one by one, credited to each photographer
- **NASA picture of the day**: the newest Astronomy Pictures of the Day
- **Paintings from museums**: landscapes, seascapes, city views and still lifes from open museum collections; no account or API key needed (see [Paintings from museums](/docs/backgrounds#paintings-from-museums))

To put one picture somewhere (a background, the Image module, a countdown), the **Pictures & videos** window has tabs for your library, Immich, Unsplash, NASA and museum paintings (the Art tab), and copies the picture you pick into your library. See [Choosing a picture](/docs/backgrounds#choosing-a-picture).

To use Immich, enter your server URL and API key in **Settings > API keys**. The API key is generated from Immich's Account Settings > API Keys page; [these are the boxes to tick](/docs/backgrounds#immich-key). To use OneDrive, save the **Application (client) ID** from a free Microsoft app registration and sign in once from the module, the steps are in [OneDrive photos](/docs/modules#one-drive-photos). iCloud shared albums need no setup, just a shared album link with the public website option enabled.

---

## Display

### How do I hide the mouse cursor?

The cursor hides on its own after a few seconds without movement. **Hide cursor after** under **Settings > Screen > Rotation & appearance** sets how long. Move the mouse to bring it back.

### How do I prevent screen burn-in?

Several built-in features help prevent burn-in:

- **Protect the screen from burn-in**: under **Settings > Screen > Rotation & appearance**, moves everything on the display a few pixels once a minute. The Full-Screen Photo Viewer's clock, the clock on Full-Screen News's Story view and a Display Control dock also drift a little inside their own space. Each display can have its own setting under **Per display**
- **Screen rotation**: cycle through multiple screens at a set interval so no single layout stays on screen indefinitely
- **Sleep schedule**: configure hours when the display is fully blanked (e.g., overnight) at **Settings > Screen > Sleep & dimming**
- **Dim schedule**: reduce brightness during certain hours without fully blanking the screen
- **Screensaver**: when the display dims by itself (after a few quiet minutes or during the evening dim), before it fully sleeps, a minimal clock can drift slowly around the screen so nothing sits in one place. It can show one of your screens instead, such as a screen of paintings or family photos (see [Screensaver](/docs/profiles#screensaver)). Once the display is fully asleep the screen is blank, which protects it even better
- **Background rotation**: change a screen's background every so often, drawn from any mix of the walls that come with Home Screens, your library, Immich, an iCloud shared album, OneDrive, Unsplash, NASA and paintings from museums

### Can I control the display remotely?

Yes, four ways: the [family remote](/docs/remote-control) on a phone, a **Display Control** module placed on a touchscreen, a small keyboard, button pad or remote plugged into the display (see [Keys on a keyboard or remote](/docs/profiles#keys-on-a-keyboard-or-remote)), or the `/api/display/*` endpoints from any script or home-automation system.

The endpoints cover wake, sleep, brightness, next/previous screen, profile switching, and pushing alerts. See [Display Control](/docs/api#display-control) in the API reference for the full list, and [Remote display control](/docs/networking#remote-display-control) for the auth and Home Assistant setup.

### How do I use profiles for different times of day?

Profiles let you show different sets of screens based on a schedule:

1. Go to **Settings > Automation > Profiles** and click **Add a profile**
2. Give it a name (e.g., "Morning", "Work Hours", "Evening")
3. Select which screens to include
4. Set the days of the week and a time window (e.g., Monday to Friday, 6:00 to 9:00)

The display will automatically switch to the matching profile at the scheduled time. You can also activate profiles manually from the settings or via the API. See the [Editor Guide](/docs/editor#profiles) for more details.

---

## Development

### How do I contribute?

Home Screens is open source and welcomes contributions. Visit the [GitHub repository](https://github.com/home-screens/home-screens) to file issues, suggest features, or submit pull requests.

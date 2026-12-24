---
title: Plugins
nextjs:
  metadata:
    title: Plugins
    description: Add Home Assistant, Garmin, Strava and more to your Home Screens display. Install a plugin in a few clicks, sign in, and drag its modules onto a screen.
    alternates:
      canonical: /docs/plugins
---

Plugins are extra modules made for Home Screens: Home Assistant, Garmin, Strava, and whatever comes next. Installing one takes a few clicks in the editor, and from then on its modules sit in the same list as the built-in ones. {% .lead %}

Browse every plugin, with pictures and version notes, at [homescreens.dev/plugins](/plugins).

## Install a plugin

1. In the editor, click **Plugins** in the top right.
2. The **Browse** tab lists every plugin. Click **Install** on the one you want, check what it can do, and click **Install** again.
3. Close the panel. The plugin's modules are now in the module list on the left, with a small **Plugin** badge, under whichever group the plugin chose. Drag one onto a screen like anything else.

{% screenshot name="editor-plugins" caption="The Plugins panel. Browse, Installed and Updates." /%}

**Show beta plugins** reveals early versions that are still being tested. **Install from URL…** takes a plugin someone shares with you as a link, and **Install from file…** takes one you have as a `.tgz` or `.tar.gz` file on your computer. Either way you see what the plugin is and what it can do; with a file, that comes before anything is installed.

A plugin marked **Community** was made by someone in the community, and the Home Screens team has not checked it itself.

## Where a plugin's settings live

Click one of the plugin's modules on a screen and its settings open on the right, the same as any module. Two extra blocks can appear there:

- **Connection** is where you sign in to a service, such as Garmin or Strava. It shows whether you are connected, and has the sign-in and any ID or key the sign-in needs.
- **Secrets** is where a plugin keeps a token or key it needs, such as a Home Assistant token. Secrets are stored on your Pi and never sent to the display.

Settings that apply to the whole plugin rather than one module are under the **Installed** tab of the Plugins panel, on the plugin's row.

## Home Assistant {% #home-assistant %}

The Home Assistant plugin shows your lights, thermostats, sensors, switches, media players, covers and locks as cards on the wall, and lets you tap them on a touchscreen: toggle a light, nudge a thermostat, pause the music, lock the door.

1. In Home Assistant, open your **Profile**, then **Security**, and create a **Long-Lived Access Token**. Copy it; it is shown once.
2. In the editor, click **Plugins** and install **Home Assistant**.
3. In the Plugins panel's **Installed** tab, open the Home Assistant row and enter your Home Assistant address (such as `http://homeassistant.local:8123`).
4. Drag a Home Assistant module onto a screen, click it, and under **Secrets** paste the token.
5. In the module's settings, pick the entities or the area to show. No YAML, no templates, no icon mapping; each entity gets a card that suits what it is.

Every request goes through your Pi, so the token never reaches the browser on the wall.

If you want it the other way round, with Home Assistant driving the wall (wake it, change screens, send an alert, or do it all by voice), see the [Voice Control](/docs/voice-control) guide.

## Garmin and Strava

Both show your activity on the wall: steps, sleep, Body Battery and your latest workout from Garmin; recent activities, goal progress, a route map and a year poster from Strava.

Install the plugin from the **Plugins** panel, drag its module onto a screen and click it. The sign-in is under **Connection** in the settings on the right, and it is different for each.

**Garmin:**

1. Type the **Email** and **Password** you use for Garmin Connect, and click **Sign in**.
2. If Garmin sends you a code, type it in and click **Verify**.

**Strava** connects through a small app you make on Strava's website. Making one is free, but Strava only lets subscribers do it, so you need an active Strava subscription.

1. Go to [strava.com/settings/api](https://www.strava.com/settings/api) and fill in the form. For **Authorization Callback Domain**, type the address you open the editor at, without `http://` and without the `:3000`, such as `home-screens.local`. The full address is shown above the **Connect** button.
2. Strava then shows a **Client ID** and a **Client Secret**. Paste each one into its box under **Connection**, and click **Save** beside it.
3. Click **Connect**. A Strava window opens; sign in there and approve.

Always connect from that same address: Strava turns down any other.

Once you are signed in, the Connection block says **Connected** and the module fills in. Pick a view in the module's settings. The sign-in is remembered on your Pi. If it ever stops working, sign in again in the same place.

{% screenshot name="plugin-garmin-summary" caption="Garmin's daily summary." /%}

{% screenshot name="plugin-strava-latest" caption="Strava's latest activity." /%}

## Updates and removal

The **Updates** tab of the Plugins panel lists plugins with a newer version and updates them in place; your settings and sign-ins stay. To remove a plugin, open the **Installed** tab and click **Uninstall** on its row. Its modules come off every screen on every display, and its saved settings and sign-ins are deleted.<!-- unreleased: plugin storage --> Some plugins save things on the hub, such as messages or pictures. The **Installed** tab shows how much, and **Clear saved data** empties it while the plugin stays. Uninstalling deletes it too. Either way a backup is made first, but it does not hold the plugin's pictures.<!-- /unreleased -->

## Plugins in a backup

Every backup from **Settings > Backups & data** carries your plugins and their settings, including ones you installed from a link or a file, and restoring it puts them back. Their sign-ins come back too when the backup includes your keys. If a restore could not bring a plugin back, its cards say "This card needs its plugin again", and the **Plugins** panel opens on **Installed** with it under **Plugins to install again**. Click the button next to it and its settings from the backup come back with it; **Not needed** takes it off the list. See [Plugins in a backup](/docs/configuration#plugins-in-a-backup) for the details.

## Values plugins share

Some plugins publish live values, such as a door sensor or the current house mode from Home Assistant. Any module can hide or show itself based on those values through **Conditions** in its settings, and the **Live values** tab under Settings > Automation lists everything your plugins are sharing. See [Conditions](/docs/editor#conditions).

## Writing your own

The [Plugin development](/docs/plugin-development) reference covers the bundle, the manifest, the SDK, secrets, sign-in adapters and shared state.

## Next steps

- [Modules](/docs/modules): everything built in
- [Editor](/docs/editor#conditions): showing a module only when a value matches
- [Voice Control](/docs/voice-control): Home Assistant driving the wall

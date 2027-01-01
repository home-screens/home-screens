---
title: Running in Docker
nextjs:
  metadata:
    title: Running in Docker
    description: Run the Home Screens hub in Docker on a home server, NAS or spare computer, with any browser or a small Raspberry Pi as the display.
    alternates:
      canonical: /docs/docker
---

Home Screens is made for a Raspberry Pi, and that is still the easy road. If you already keep a home server, a NAS or a spare computer running, the hub can live there in Docker instead, and anything with a browser becomes a display. {% .lead %}

The image is published with every release. The Raspberry Pi install is still the one tested on real hardware each time.

## Start it

You need Docker with Compose on the computer that will run the hub. Save the [example compose file](https://github.com/home-screens/home-screens/blob/main/compose.example.yaml) as `compose.yaml`, set your time zone in it, then:

```bash
mkdir data backgrounds
docker compose up -d
```

Make the two folders yourself before the first start: if Docker has to make them, on Linux they belong to the system, and Home Screens can't save anything. Home Screens saves as user 1000 (the first account on most Linux computers), so if the folders belong to someone else, see [Your two folders](#your-two-folders).

Open `http://<your-server>:3000/editor` from any computer on your network.

The image is `ghcr.io/home-screens/home-screens`, for Intel and AMD computers (amd64) and for ARM ones (arm64).

| Tag | What you get |
|---|---|
| `latest` | Normal releases |
| `rc`, `beta` | Early versions, for people who like to try things first. The editor tells you when a newer one is out; see [Update](#update) |
| A number, such as `1.18.0` | That version until you change it |

## Your two folders

Everything you make is in two folders next to the compose file. Keep both.

| Folder | Holds |
|---|---|
| `data` | Screens, family, chores, meals, lists, passwords and keys |
| `backgrounds` | Your pictures and videos |

If you start the container without a `data` folder, Home Screens still runs, and the editor and the phone warn you that nothing will be kept. There is no warning for a missing `backgrounds` folder, so check that both are in the compose file.

<!-- unreleased: modules file -->
To limit which modules a container offers, mount a modules file read-only and name it in `HS_MODULES_FILE`, for example `- ./modules.json:/config/modules.json:ro` under `volumes:` and `HS_MODULES_FILE: /config/modules.json` under `environment:`. A container started with a file it cannot use stops with the reason in `docker compose logs`. See [Choosing which modules a hub offers](/docs/configuration#choosing-which-modules-a-hub-offers).
<!-- /unreleased -->

Home Screens runs inside the container as user 1000. If the folders belong to someone else, nothing can be saved, and the editor and the phone tell you so. Either make the folders belong to user 1000, or set `user:` in the compose file to their owner (on Unraid that is usually `99:100`).

## Put it on a screen

A hub in Docker has no screen of its own. Each display is something else on your network:

- **A browser.** Open `http://<your-server>:3000/display` on a tablet, an old laptop or a TV's own browser and make it full screen. A TV's browser works on LG and Samsung TVs from 2022 on; see [the wall looks wrong in a TV's own browser](/docs/troubleshooting#the-wall-looks-wrong-in-a-tvs-own-browser).
- **A small Raspberry Pi.** A display-only Pi starts by itself, stays full screen and keeps its own software up to date from the hub. Follow [Multi-display](/docs/multi-display) and give it your server's address. Adding your first Pi also makes a display called **Main display**, which keeps the screens you designed so far and is what a browser opening `/display` shows. The Pi starts with no screens of its own; open it in the editor and it offers to copy the screens from Main display.

With a password set, each new display asks to be let in once, even a browser on the Docker computer itself: click **Let in** next to it under **Settings > Displays**. A display-only Pi is let in when you click **Add**.

Rotation, touch alignment and switching the screen off at night belong to the device that shows the display. A display-only Pi does all three; a plain browser leaves them to the TV or tablet.

## What is different from a Raspberry Pi

Home Screens knows it runs in Docker. It leaves out what only a Pi can do and says where to do it instead.

| On a Pi | In Docker |
|---|---|
| Update from the editor | The editor still tells you a new version is out. You get it on the Docker computer (below) |
| Automatic updates, going back a version | Not offered |
| Restart Home Screens | Works: the app stops and Docker starts it again. Keep `restart: unless-stopped` in the compose file |
| Restart the device | Done on the Docker computer |
| Wi-Fi, device name, network settings | Belong to the Docker computer |
| The hub's clock | Comes from `TZ` in the compose file |
| Forgot the password | In the folder with your compose file, run `docker compose exec home-screens bash scripts/reset-password.sh`, then open Home Screens and set a new password in Settings > Security. Your display key and allowed networks stay as they are |

## Update

Copy `data` and `backgrounds` somewhere safe first. Then:

```bash
docker compose pull
docker compose up -d
```

On the `beta` or `rc` tag, the editor also tells you when the next kind of version is out: a release candidate after the betas, then the normal release. `docker compose pull` doesn't move you to it. Change the tag in the compose file to `rc` or `latest` first.

Your settings bring themselves up to date the first time the new version starts. Don't go back to an older version without putting the copy back: an older version can't always read what a newer one saved. If you do, Home Screens says so, keeps showing your screens and refuses to change your settings until you get the newer version again or put the copy back.

## Addresses

Two things about addresses are different in a container.

**Phone links and codes.** When you open the editor at your server's address, the links and codes it shows for your phone use that same address and just work. If you open the editor on the Docker computer itself, at `localhost`, Home Screens cannot know what the rest of the house calls it. Tell it in the compose file:

```yaml
environment:
  HS_PUBLIC_URL: http://192.168.1.20:3000
```

**Limits by network address.** Settings > Security can limit who gets in by their address. Some Docker setups (Docker Desktop, rootless Docker, Podman) pass every visitor on as one and the same address, so those limits would let everyone in or no one. The Security page shows the address it sees for you: check it is really your device's before you build a list on it. A proxy in front, named in `HS_TRUSTED_PROXIES`, or running the container on the computer's own network (`network_mode: host`) gives Home Screens the real addresses.

Names ending in `.local` (such as `homeassistant.local`) often don't work from inside a container. Use the IP address in module and plugin settings instead.

## When something is wrong

- **"Home Screens can't save anything right now because it isn't allowed to write to its data folder"** in the editor or on the phone: the `data` or `backgrounds` folder is not writable by the container. See [Your two folders](#your-two-folders). If the message says the storage is full instead, free up space on the Docker computer.
- **"These settings were saved by a newer version of Home Screens, so this version can't change them"** in the editor or on the phone: this image is older than the one that last saved your settings. See [the editor says the settings were saved by a newer version](/docs/troubleshooting#the-editor-says-the-settings-were-saved-by-a-newer-version).
- **Diagnostics bundle** on Settings > Status includes the last 500 lines Home Screens printed since it started. The full log is `docker compose logs` on the Docker computer.
- **Restart did not come back:** the compose file is missing `restart: unless-stopped`. Start it again with `docker compose up -d`.

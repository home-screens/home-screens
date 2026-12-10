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
docker compose up -d
```

Open `http://<your-server>:3000/editor` from any computer on your network.

The image is `ghcr.io/home-screens/home-screens`, for Intel and AMD computers (amd64) and for ARM ones (arm64).

| Tag | What you get |
|---|---|
| `latest` | Normal releases |
| `rc`, `beta` | Early versions, for people who like to try things first |
| A number, such as `1.18.0` | That version until you change it |

## Your two folders

Everything you make is in two folders next to the compose file. Keep both.

| Folder | Holds |
|---|---|
| `data` | Screens, family, chores, meals, lists, passwords and keys |
| `backgrounds` | Your pictures and videos |

If you start the container without these folders, Home Screens still runs, and the editor and the phone warn you that nothing will be kept.

Home Screens runs inside the container as user 1000. If the folders belong to someone else, nothing can be saved, and the editor and the phone tell you so. Either make the folders belong to user 1000, or set `user:` in the compose file to their owner (on Unraid that is usually `99:100`).

## Put it on a screen

A hub in Docker has no screen of its own. Each display is something else on your network:

- **Any browser.** Open `http://<your-server>:3000/display` on a TV, tablet or old laptop and make it full screen.
- **A small Raspberry Pi.** A display-only Pi starts by itself, stays full screen and keeps its own software up to date from the hub. Follow [Multi-display](/docs/multi-display) and give it your server's address.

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
| Forgot the password | Delete `auth.json` from your `data` folder |

## Update

Copy `data` and `backgrounds` somewhere safe first. Then:

```bash
docker compose pull
docker compose up -d
```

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

- **"Home Screens can't save anything right now"** in the editor or on the phone: the `data` folder is not writable by the container. See [Your two folders](#your-two-folders).
- **The report from Settings > Status** includes the last lines Home Screens printed. The full log is `docker compose logs` on the Docker computer.
- **Restart did not come back:** the compose file is missing `restart: unless-stopped`. Start it again with `docker compose up -d`.

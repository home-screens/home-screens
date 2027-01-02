---
title: Install
nextjs:
  metadata:
    title: Install Home Screens
    description: Install Home Screens on a Raspberry Pi with the pre-built image or the install script. Free, self-hosted smart display with a drag-and-drop editor.
    alternates:
      canonical: /docs/getting-started
---

Most people install Home Screens by flashing a ready-made image onto a memory card. That takes about 10 minutes of your time and around 30 minutes end to end, most of it waiting. If you already have a Pi running Raspberry Pi OS, the install script is quicker. {% .lead %}

| Method | When to use it | Time |
|---|---|---|
| **Pre-built image** (recommended) | A fresh Pi, or one you are happy to wipe | about 30 min, 10 hands-on |
| **Install script** | A Pi that already runs Raspberry Pi OS | about 15 min |

Need the hardware first? See [What to buy](/docs/what-to-buy). Want to try it on a laptop before buying anything? The [development setup](/docs/development#setup) runs it on a Mac, Windows, or Linux machine. Already run a home server or NAS? The hub can live there in [Docker](/docs/docker) instead, with any browser or a small Pi as the display.

---

## Pre-built image {% .lead %}

Download a ready-to-boot SD card image, flash it, and power on. The image contains Raspberry Pi OS Lite with Home Screens already installed and set to start on its own.

Every release has an image. Once you are running, new versions arrive through the built-in updater.

### Requirements

- Raspberry Pi 4 or 5 (2 GB or more)
- A microSD card (16 GB or more)
- [Raspberry Pi Imager](https://www.raspberrypi.com/software/) on your computer
- A screen connected over HDMI

<!-- unreleased: imager list -->
### Flash the card

1. Install [Raspberry Pi Imager](https://www.raspberrypi.com/software/) on your computer, version 2.0.3 or later, and put the card in.
2. Click this button, and let your browser open Imager:

{% imager-link /%}

3. Imager asks whether to **switch to a custom repository**, and shows the address `homescreens.dev/imager.json`. That is our list. Click **Switch repository**.
4. Pick your Raspberry Pi model, then **Home Screens**, then your card.
5. Imager asks a few questions. What you type is used when the Pi first starts:

| Imager asks for | What to type |
|---|---|
| **Hostname** | `home-screens`, or any name you like. It becomes the address, like `http://kitchen.local:3000`. Give each Pi its own. |
| **Time zone** | Where you live. Your screens use it too. |
| **Username and password** | Any username, and a password you will remember. They are for [the Pi's own login](#the-pis-own-login), not for the editor. |
| **Wi-Fi** | Your home network and its password. Skip it if the Pi is on a cable. |
| **SSH** | Leave it off unless you know you want it. |

6. Click **Write** and wait for it to finish. Then go to [First boot](#first-boot).

Imager goes back to its usual list the next time you open it.

### Or download the image yourself

Use this if the button does nothing, or if you have an older Imager.

<!-- /unreleased -->
<!-- until released: imager list -->
### Download and flash

<!-- /until released -->
1. {% latest-image-link /%}. You do not need to unzip it. Older images are on the [releases page](https://github.com/home-screens/home-screens/releases).
2. Open **Raspberry Pi Imager**.
3. Click **Choose Device** and pick your Raspberry Pi model.
4. Click **Choose OS**, scroll to the bottom, and pick **Use custom**. Select the `.img.xz` file you downloaded.
5. Click **Choose Storage** and pick your microSD card.
6. Click **Next**. Imager skips its **Customisation** step for this image and goes straight to writing the card. That is expected: the image is already set up.

{% callout type="note" title="Imager does not ask for your Wi-Fi" %}
<!-- unreleased: imager list -->When you pick a file you downloaded, Imager cannot ask for your Wi-Fi name and password.<!-- /unreleased --><!-- until released: imager list -->With other Raspberry Pi systems, Imager lets you type in your Wi-Fi name and password. It does not offer that for this image.<!-- /until released --> Ethernet works with no setup at all; for Wi-Fi, use the `wifi.txt` file described next<!-- unreleased: first-time setup -->, or choose your Wi-Fi on the wall itself after the first boot if it has a touchscreen or a mouse<!-- /unreleased -->. If you have an older Imager that asks whether to apply OS customisation, click **No**.
{% /callout %}

### Wi-Fi setup

<!-- unreleased: first-time setup -->
With a touchscreen, or a mouse plugged into the Pi, you can skip this part and choose your Wi-Fi on the wall itself after it starts; see [First boot](#first-boot).
<!-- /unreleased -->
If the Pi will be on Wi-Fi rather than a cable, tell it your network before the first boot:

1. After flashing, take the card out and put it back in so the boot drive (labelled `bootfs`) shows up on your computer.
2. Find `wifi.txt.example` on that drive and rename it to `wifi.txt`.
3. Open `wifi.txt` in a text editor and fill it in:

```
SSID=Your Network Name
PASSWORD=your-wifi-password
COUNTRY=US
```

| Line | Required | Meaning |
|---|---|---|
| `SSID` | Yes | Your Wi-Fi network name |
| `PASSWORD` | No | Your Wi-Fi password, exactly as typed, spaces included. Leave the line out for an open network. |
| `COUNTRY` | No | Two-letter country code such as `US`, `GB` or `DK` (defaults to `US`). Set it: it decides which Wi-Fi channels the Pi may use. |
| `HIDDEN` | No | `true` if your network is hidden (defaults to `false`) |

4. Save the file, eject the card, and put it in the Pi.

When it boots, the Pi reads `wifi.txt`, saves the network, and **deletes the file** so your password is not left sitting on the card. If something in the file could not be used (a missing `SSID` line, a password shorter than 8 characters), the file stays where it is: fix it and boot again.

### First boot

Put the card in the Pi and plug in the power. You will see:

1. A black screen for 30 to 90 seconds while the Pi starts up
2. The Raspberry Pi rainbow splash, briefly
3. The Home Screens splash while the card is prepared and Wi-Fi connects
<!-- unreleased: first-time setup -->
4. A dark screen with **"Let's set up your display"**, the address to open, and a QR code
<!-- /unreleased -->
<!-- until released: first-time setup -->
4. A dark screen with **"Nothing on this screen yet"**, the address to open, and a QR code
<!-- /until released -->

{% screenshot name="display-fresh" caption="A brand-new display. Scan the code or type the address on any phone or laptop on your home Wi-Fi." /%}

<!-- unreleased: first-time setup -->
That last screen means the Pi is done and is waiting for you. Total time is 2 to 3 minutes. If it is still black after 5 minutes, see [the screen is still black](/docs/troubleshooting#i-flashed-the-sd-card-but-the-screen-is-still-black-after-5-minutes).

Scan the code with your phone, or type the address on a laptop. The first time, it opens **Welcome to Home Screens**: a few quick questions about your screen, where you live, who lives with you and what the wall shows. It takes about two minutes, and [Your first screen](/docs/first-screen) walks through it.

If the Pi has no network cable and no Wi-Fi yet, that last screen says **"Not on your home network yet"** instead, with no QR code and a **Set up Wi-Fi** button. You can do the rest right there on the wall:

1. Tap **Set up Wi-Fi**. No touchscreen? Plug a mouse into the Pi and click it.
2. Choose your Wi-Fi from the list. If yours is not there, tap **My Wi-Fi isn't in the list** and type its name.
3. Type the password on the on-screen keyboard, or on a keyboard plugged into the Pi. You can see what you type; **Hide** covers it.
4. Tap **Join**. It can take half a minute, and then the wall shows the address and the QR code.

A wrong password brings you back to the password page with what you typed still there, so you can fix it. With no touchscreen and no mouse, plug in a network cable, or put a `wifi.txt` file on the card and boot again; the wall says so under the button. See [Wi-Fi did not connect on first boot](/docs/troubleshooting#wi-fi-did-not-connect-on-first-boot). Once the Pi is connected, the wall shows the address by itself within half a minute.

**Screen lying on its side?** The picture starts standing up, for a screen hung tall. Setup asks which way your screen stands, and the wall turns as soon as you choose **Lying down**. To change it later, open **Settings > Screen** in the editor.
<!-- /unreleased -->
<!-- until released: first-time setup -->
That last screen means the Pi is done. Nothing is wrong; you have not designed a screen yet. Total time is 2 to 3 minutes. If it is still black after 5 minutes, see [the screen is still black](/docs/troubleshooting#i-flashed-the-sd-card-but-the-screen-is-still-black-after-5-minutes).

If the Pi could not get onto your network, that last screen says **"Not on your home network yet"** instead, with no QR code. Plug in a network cable, or put a corrected `wifi.txt` on the card and boot again; see [Wi-Fi did not connect on first boot](/docs/troubleshooting#wi-fi-did-not-connect-on-first-boot). Once the Pi is connected, the wall shows the address by itself within half a minute.

**Screen lying on its side?** The picture starts standing up, for a screen hung tall. If yours is wide, open **Settings > Screen** in the editor and choose **Landscape** before you pick a template.
<!-- /until released -->

### Finding your Pi on the network

The address is on the wall. On the pre-built image it is:

```
http://home-screens.local:3000
```

Open it from any phone or laptop on the same Wi-Fi. <!-- unreleased: first-time setup -->The first time, it opens setup, on a phone as well as a laptop. Setup is offered once. After you finish it or skip it, a laptop lands in the editor.<!-- /unreleased --><!-- until released: first-time setup -->A laptop lands in the editor.<!-- /until released --> A phone gets a short menu instead: the family remote, the wall's own page, and the editor address to send to a laptop, because the editor needs a wide screen. The kids' chores page joins the menu once a chore chart is on one of your screens.

If `home-screens.local` does not open (a few routers do not support these names), look at the address printed on the wall, or find a device called `home-screens` in your router's admin page and use its IP address instead, like `http://192.168.1.50:3000`.

### The Pi's own login

The image switches on SSH, the way to reach the Pi from a terminal, with these details:

| | |
|---|---|
| **Username** | `hs` |
| **Password** | `screens` |
| **Hostname** | `home-screens` |

<!-- unreleased: imager list -->
If you typed a password into Raspberry Pi Imager, that one is used instead of `screens`, and the username is still `hs`, whatever you typed there. SSH is then on only if you turned it on in Imager. The hostname is the one you typed.

<!-- /unreleased -->
You will not need it for everyday use; everything is done in the editor. If you do use it, change the password right away with `passwd`, or switch SSH off with `sudo systemctl disable --now ssh`. Until you do, anyone on your network who knows these details can log in to the Pi.

---

## Install script {% .lead %}

If you already have a Pi running Raspberry Pi OS, the install script sets everything up: Node.js, the app, Chromium in kiosk mode, and a service that starts on boot.

### Requirements

- Raspberry Pi 4 or 5 (2 GB or more). The Pi 5 is much smoother with large screens and animations.
- [Raspberry Pi OS Lite 64-bit (Trixie)](https://www.raspberrypi.com/software/operating-systems/). Desktop works too. In Raspberry Pi Imager, Lite is under **Raspberry Pi OS (other)**.
- A screen connected over HDMI
- A network connection (cable or Wi-Fi)

### Install

```bash
curl -fsSL https://raw.githubusercontent.com/home-screens/home-screens/main/scripts/install.sh | bash
```

Or download the script first if you want to read it before running it:

```bash
sudo apt install git
git clone https://github.com/home-screens/home-screens.git
~/home-screens/scripts/install.sh
```

Running Pi OS **Desktop** rather than Lite? Add the `--desktop` flag. When you pipe the script through `bash`, flags go after `-s --`:

```bash
curl -fsSL https://raw.githubusercontent.com/home-screens/home-screens/main/scripts/install.sh | bash -s -- --desktop
```

The script asks how your screen is mounted (portrait or landscape) and picks up its resolution on its own. Every flag is listed under [Installer flags](/docs/raspberry-pi#installer-flags).

When it finishes, reboot. <!-- unreleased: first-time setup -->The display starts by itself. Open `http://<pi-ip>:3000` on a phone or computer on your home network (the script prints the address when it is done). The first time, that starts setup; after that it opens the editor on a laptop.<!-- /unreleased --><!-- until released: first-time setup -->The display starts by itself, and the editor is at `http://<pi-ip>:3000/editor` from any other device on your network.<!-- /until released -->

---

## Next steps

- [Your first screen](/docs/first-screen): <!-- unreleased: first-time setup -->answer the setup questions, find your way around the editor, add a calendar and a chore chart<!-- /unreleased --><!-- until released: first-time setup -->pick a template, set your location, add a calendar and a chore chart<!-- /until released -->
- [On your phone](/docs/remote-control): the family remote and the kids' chores page
- [Troubleshooting](/docs/troubleshooting) if something on this page did not go to plan

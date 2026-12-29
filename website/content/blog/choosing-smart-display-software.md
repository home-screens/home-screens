---
title: How to Choose Smart Display Software for Your Raspberry Pi (2026)
description: How MagicMirror, Dakboard, and Home Screens compare on cost, setup time, privacy, and running more than one display.
date: '2026-04-29'
category: Guides
author: Bryan
image: /images/blog/choosing-smart-display.webp
slug: choosing-smart-display-software
layout: blog
nextjs:
  metadata:
    title: How to Choose Smart Display Software for Raspberry Pi (2026)
    description: How MagicMirror, Dakboard, and Home Screens compare on cost, setup time, privacy, and running more than one display.
    alternates:
      canonical: /blog/choosing-smart-display-software
---

## Quick answer

For most households, we'd suggest **Home Screens**. We make it, so weigh that accordingly. It has a visual editor, costs nothing per month, runs several displays, and keeps your data on your Pi. Pick **MagicMirror** if you like editing config files and want the largest community widget library. Pick **Dakboard** if you want someone else to host it and don't mind paying $6/month for two screens.

## What matters most to you?

- If it's cost, MagicMirror is free, but you'll spend hours in config files.
- If it's getting something on the wall quickly, Dakboard only needs you to sign up and open a URL in a browser. You pay for it every month.
- If you want a drag-and-drop editor without the monthly bill, Home Screens is free and runs on your own Pi.

The rest of this post goes through cost, setup time, privacy, and adding more displays.

## What does each option cost?

| Software   | Cost                                                  | Where data lives          | Subscription?      |
|------------|-------------------------------------------------------|---------------------------|--------------------|
| MagicMirror | Free (open source, donations welcome)                | Local on your Pi          | No                 |
| Dakboard    | Free (1 screen, branded) or $6/mo for 2 screens      | Dakboard cloud servers    | Yes (paid tiers)   |
| Home Screens | Free (open source)                                  | Local on your Pi          | No                 |

Dakboard's free tier limits you to 1 screen, displays Dakboard branding, and refreshes calendars only every 60 minutes. The Essential tier at $6/month (or $5/month billed annually) includes 2 custom screens, all integrations, and custom CSS. Each additional screen costs extra. The Plus tier ($10/month, or $8/month annual) gets you 3 screens, unlimited calendars, and a 500 MB media library.

MagicMirror and Home Screens are both open source and have no paid tiers. You only pay for the Pi itself (~$50–$80 for a Pi 4 or 5 with 2GB or more memory).

## How long does setup take?

**MagicMirror** typically takes 2–6 hours the first time. You install the software, then set up each widget by editing a config file, and every widget has its own instructions and quirks. Expect to spend one evening on the layout and another on the widgets that don't behave. Later changes also mean editing config files from a terminal.

**Dakboard** typically takes 15–30 minutes. You sign up, drag widgets onto a canvas in their web editor, and load the URL on your Pi's display. It's a polished editor, and that's a lot of what you're paying for.

**Home Screens** typically takes 10–20 minutes of hands-on work, plus waiting for the download, SD card flash, and first boot. A one-line install script sets up the app and configures your Pi to show it full-screen. You then drag modules onto a canvas from any browser on your home network. The command is in the [installation guide](/docs/getting-started).

## Where does my data go?

This is worth checking before you connect family calendars and photos.

- **MagicMirror** keeps everything on your Pi, including calendar logins, account keys, and photos. Nothing leaves your home network unless a widget needs to fetch outside data, like a weather forecast or a sports score.
- **Dakboard** stores your screen layout, widget configuration, and (depending on tier) media in their cloud. Your displays talk to Dakboard's servers, which talk to your Google Calendar, weather provider, and so on. If Dakboard goes down or you stop paying, your displays stop working.
- **Home Screens** stores everything on your Pi, and your displays talk to the Pi over your home network. No internet is required for normal use. Anonymous usage data is collected by default and can be turned off in settings.

If you want your data at home, or displays that keep working when the internet is out, choose MagicMirror or Home Screens.

## How much does adding more displays cost?

| Setup                | MagicMirror | Dakboard                                     | Home Screens |
|----------------------|-------------|----------------------------------------------|--------------|
| 1 display            | $0          | $0 (with branding) or $6/mo                  | $0           |
| 2 displays           | $0          | $6/mo (Essential covers 2)                   | $0           |
| 3 displays           | $0          | $10/mo (Plus covers 3) or $11/mo (Essential + 1 add-on) | $0           |
| 5 displays           | $0          | ~$20–$25/mo depending on tier and add-ons    | $0           |

With one display, price probably won't decide it, so go by which setup you'd rather do. The gap grows if you want a kitchen hub, a hallway display, and a chore screen for the kids. Extra displays cost nothing with Home Screens, and you manage them all from the same editor.

## Can I extend it later?

Yes, all three can be extended. How much you need to know varies.

| Software   | How you extend it                              | Skill required                       |
|------------|------------------------------------------------|--------------------------------------|
| MagicMirror | Write a custom widget in JavaScript           | Comfortable with code and a terminal |
| Dakboard   | Custom styling, embedded web pages, Zapier integrations | A little CSS for visual tweaks |
| Home Screens | Drop in a custom plugin                      | Basic JavaScript; a [starter template](https://github.com/home-screens/home-screens-plugin-template) is provided |

MagicMirror has the largest community library, with hundreds of third-party modules of varying quality. Home Screens comes with [{% $stats.moduleCount %} built-in modules](/docs/modules), including weather, calendars, news, sports, meal planning, and chore charts. Plugins can add more.

## What is each one best at?

- **Home Screens** is best if you want a visual editor without a subscription, several displays at no extra cost, or family features like chore charts, meal planning, and a chore page for kids.
- **MagicMirror** is best if you enjoy tinkering. It's free, you can change almost anything, and it has the most community widgets.
- **Dakboard** is best if you want the easiest start, or need to manage displays in places you can't easily get to.

## Frequently asked questions

### Is MagicMirror still actively maintained?

Yes. As of 2026, MagicMirror² (the current version) gets regular updates and has an active community of contributors. The project is free, open source, and run by volunteers.

### Why would I pay for Dakboard if free options exist?

Convenience. It's faster to set up than MagicMirror and has a more polished UI. An Essential plan is $72/year, which may be worth it to you for one or two displays if you don't enjoy editing config files. The monthly cost adds up at three or more.

### What's the difference between Home Screens and Dakboard?

Both have drag-and-drop editors and similar widgets. Home Screens is free and runs on your Pi, where your data stays. Dakboard is a paid cloud service, so your data and configuration live on its servers. Home Screens also includes chore charts, meal planning, and a kid-friendly phone remote, which Dakboard doesn't have.

### Can I switch between them later?

Yes, but you'll have to rebuild your screen layout, because none of them share a config format. You can keep using the same Raspberry Pi and monitor.

### Do I need a Raspberry Pi specifically?

No. The Raspberry Pi is the most common choice because it's cheap (~$50), low-power, silent, and fine being left on all the time. All three also work on any always-on computer: a mini PC, an old laptop, or a Mac or Windows desktop you leave running. Dakboard only needs a browser on the display side, so anything that opens a web page works.

## Getting started

- **Home Screens:** follow the [installation guide](/docs/getting-started), or look at the [full feature comparison](/vs) first.
- **MagicMirror:** start at [magicmirror.builders](https://magicmirror.builders/) and set aside an evening.
- **Dakboard:** start at [dakboard.com](https://dakboard.com/) and pick a tier based on screen count.

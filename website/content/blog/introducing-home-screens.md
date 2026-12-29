---
title: Introducing Home Screens
description: A free, open-source smart display for Raspberry Pi that we built for our own kitchen after trying MagicMirror and Dakboard.
date: '2026-04-11'
category: Updates
author: Bryan
image: /images/blog/home-display.webp
slug: introducing-home-screens
layout: blog
nextjs:
  metadata:
    title: Introducing Home Screens
    description: A free, open-source smart display for Raspberry Pi that we built for our own kitchen after trying MagicMirror and Dakboard.
    alternates:
      canonical: /blog/introducing-home-screens
---

## Why we built it

Our family wanted a display in the kitchen with the weather, a shared calendar, a meal planner, and a chore chart all in one place.

We started with MagicMirror, which took a lot of manual, time-consuming setup, and not everyone in the house could do it. Then we switched to Dakboard, which puts useful features behind subscriptions that aren't family friendly.

So we built our own. That's the image above. The larger display is a Samsung Frame TV that flips through all the main screens. The smaller one underneath is a touchscreen, so the kids can check off their chores and redeem rewards.

Home Screens is a free web app that runs on a Raspberry Pi and turns any monitor into a smart display. You lay out your screens in a drag-and-drop editor using {% $stats.moduleCount %} built-in modules, some of which can fill the whole screen.

## What you get

**A visual editor.** Drag modules onto a canvas, then move and resize them. It runs in your browser and saves changes instantly, so you don't have to touch a config file or a terminal to change a layout.

**{% $stats.moduleCount %} built-in modules.** These include weather (with {% $stats.weatherProviderCount %} providers), calendars, clocks, news, sports scores, stock tickers, meal planners, chore charts, and photo slideshows. Most come in several styles. The clock has {% $stats.clockViewCount %}.

**Your data stays on your Pi.** You don't need a cloud account or a subscription, and you can turn off the anonymous usage data. Your settings and data are plain JSON files in one folder, so you can back everything up by copying it.

**More than one display.** Run one Pi as the hub and connect other displays around your home. Each has its own layout, size, and rotation, they all share the same data, and you manage them from one editor.

**Plugins.** You can add your own modules as JavaScript plugins. They load at runtime, so you don't need to fork or rebuild the project.

## Use it from your phone

Open `/remote` in your phone or tablet's browser while you're on your home network. There's no app to install.

**Displays.** Switch screens, change profiles, or reload a display from anywhere in the house. If you have several, you can pick one or control them all at once.

**Chores.** Create chores, assign them to family members, set daily or weekly schedules, and see what's done. Kids get a simpler page at `/chores` where they can check off today's chores without logging in. Parents manage members, chores, and rewards from the remote.

**Meals.** Plan the week's meals, save recipes, and make grocery lists. Changes made on a phone show up on every display.

**Rewards.** Kids earn stars for finishing chores and trade them for rewards you choose.

## Getting started

Home Screens runs on any Raspberry Pi 4 or 5 with 2GB+ RAM. Installing takes about ten minutes of hands-on work with this command:

```bash
curl -fsSL https://raw.githubusercontent.com/home-screens/home-screens/main/scripts/install.sh | bash

```

If you'd rather read the script before running it, clone the repo first:

```
sudo apt install git
git clone https://github.com/home-screens/home-screens.git
~/home-screens/scripts/install.sh
```

You can also run it on any machine with Node.js:

```bash
git clone https://github.com/home-screens/home-screens.git
cd home-screens
npm install
npm run build
npm start
```

Then open the editor in your browser and start building your display.

## What's next

We release updates regularly. The [changelog](/changelog) lists what's new, and the [documentation](/docs) covers everything else.

Home Screens is open source under the MIT license. If something's broken or missing, please [open an issue](https://github.com/home-screens/home-screens/issues). If you find it useful, a star on the repo helps too.

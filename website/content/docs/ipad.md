---
title: Use an iPad as a display
nextjs:
  metadata:
    title: Use an iPad as a display
    description: Turn an iPad into a Home Screens display with nothing but Safari. Add a display in the editor, open its address on the iPad, put it on the Home Screen and keep it awake.
    alternates:
      canonical: /docs/ipad
---

An iPad you no longer carry around makes a good display for a kitchen counter or a bedside table. There is nothing to install on it: the iPad opens the display's address in Safari, and the hub you already have does the rest. {% .lead %}

## What you need

- A hub that is already running: a Raspberry Pi set up from [Install](/docs/getting-started), or the hub [in Docker](/docs/docker)
- An iPad on the same home Wi-Fi as the hub
- A charger and a stand or wall mount, since the iPad stays on all day

## 1. Add a display for the iPad

An iPad's screen is a different shape from a TV or monitor, so give it a display of its own with its own screens.

1. In the editor on a laptop, open **Settings > Displays** and click **Add display**.
2. Type a **Name**, such as "iPad". The **ID** fills itself in from the name (`ipad`); it becomes part of the address the iPad opens.
3. Under **Resolution**, set **Width** and **Height** to match how the iPad will stand:

   | How the iPad stands | Width | Height | Rotation |
   |---|---|---|---|
   | Upright | 1080 | 1440 | **90° clockwise (portrait)** |
   | On its side | 1440 | 1080 | **Normal (landscape)** |

4. Click **Add display**.

Pick the **Rotation** before you type the numbers if you can: changing it swaps the width and height so the longer edge matches.

If this is the first display you have added, the editor also makes one called **Main display** for the wall you already had, holding every screen you have designed so far. Nothing on that wall changes. [Multi-display](/docs/multi-display) explains how the two sit side by side.

The new display starts with no screens. Click it, then **Edit screens**, and design for it the same way as your first one.

## 2. Open it on the iPad

1. On the iPad, open **Safari** and type the hub's address followed by `/display/` and the ID from step 1. On the pre-built image that is:

   ```
   http://home-screens.local:3000/display/ipad
   ```

   If `home-screens.local` does not open, use the hub's number address instead, like `http://192.168.1.50:3000/display/ipad`. It is the same address you open the editor at, with `/display/ipad` on the end.
2. Tap the share button, then **Add to Home Screen**, then **Add**.
3. Close Safari and open the wall from its new icon on the Home Screen. From now on, always open it from that icon.

Do step 2 before anything else, even if Safari shows the wall waiting. The icon on the Home Screen keeps its own sign-in, apart from Safari's, so being let in while in Safari does not carry over to the icon.

## 3. Let it in

If you have not set a password, the iPad shows its screens right away and you can skip this step.

With a password set, the iPad shows **This wall needs to be let in** and waits. A grown-up lets it in once:

1. In the editor, open **Settings > Displays**. Once you have more than one display, that page is **Settings > Per display > All displays**.
2. Find the browser that is waiting to be let in, marked for the iPad's display, and click **Let in**.

The iPad notices by itself a few seconds later and shows its screens. It is remembered from then on, through restarts, updates and a new password.

If you opened the address in Safari first, there may be two browsers waiting. Let in the one that asked last, which is the icon, and check the iPad. The other can be left: it goes away by itself.

If the iPad says **This browser keeps forgetting it's a wall**, it is not keeping cookies for the hub's address. On the iPad, look at Safari's settings and make sure cookies are not blocked, then open the icon again.

[Which displays are let in](/docs/networking#which-displays-are-let-in) has the full rules.

## 4. Keep it on

An iPad left alone locks itself after a few minutes. Three things keep the wall showing:

- **Turn off Auto-Lock.** On the iPad, open **Settings > Display & Brightness > Auto-Lock** and choose **Never**.
- **Keep it plugged in.** A screen that is on all day empties the battery in hours.
- **Turn on Guided Access** to keep small hands inside the wall. Open **Settings > Accessibility > Guided Access**, turn it on, and set a passcode under **Passcode Settings**. Then open the wall from its icon and press the top button three times quickly (the Home button, on an iPad that has one) and tap **Start**. The iPad now stays on the wall until someone presses three times again and types the passcode.

The display has one shape, so stand the iPad the way you chose in step 1 and leave it that way. Turning on the rotation lock in Control Center stops it flipping when it is picked up.

## What an iPad cannot do

An iPad in Safari is a display like any other: touch works, the family remote can change its screen, and it follows its own profiles and sleep times. Two things a Raspberry Pi display does that an iPad does not:

- **The hub cannot switch the iPad's screen off.** When the display dims or sleeps, Home Screens draws black over the picture and the iPad's screen stays lit behind it. **Switch the screen's power off too**, under **Settings > Screen > Sleep & dimming**, only works on a Raspberry Pi. In a bedroom, turn the iPad's own brightness down, or press its top button at night.
- **It only works at home.** The wall shows only on your home network. Take the iPad out of the house and it cannot reach the hub until it is back on your Wi-Fi.

## If something goes wrong

**The iPad says "Display not added yet".** The ID in the address does not match a display on the hub. Check the spelling against the display's ID in **Settings > Displays**, or click **Add** next to it under **waiting to be added** to make a display with that name. The size is filled in from what the iPad reported, which is not one of the sizes above, so change **Width** and **Height** to the ones in step 1.

**The wall went dark.** If it is black but the iPad is still on, the display is asleep on its schedule: see [Display is blank](/docs/troubleshooting#display-is-blank). If the iPad itself locked, check that Auto-Lock is still set to **Never**.

**The iPad asks to be let in again.** The wall is remembered by a cookie, so clearing Safari's website data or deleting the icon and adding it again makes it a new browser. Click **Let in** once more.

**Everything looks too big or too small.** The display's size does not match the iPad's shape. Open the display's own page in Settings and check its width and height against the table in step 1.

## Next steps

- [Multi-display](/docs/multi-display): how several displays share one hub
- [Your first screen](/docs/first-screen): fill the iPad's display with a template
- [Profiles and schedules](/docs/profiles): dimming and sleep times for a bedside display

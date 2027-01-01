---
title: On your phone
nextjs:
  metadata:
    title: Home Screens on your phone
    description: Two addresses for the family. The family remote lets grown-ups run chores, lists, calendar, notes, meals, timers and photos and control the wall. The kids' page lets children check off today's chores. Nothing to install.
    alternates:
      canonical: /docs/remote-control
---

Home Screens has two phone pages. Nothing needs installing; both open in the phone's browser on your home Wi-Fi. **Settings > On your phone** in the editor shows the addresses and QR codes for both. {% .lead %}

{% screenshot name="settings-phone" caption="Settings > On your phone. Scan a code, or print both and stick them on the fridge next to the display." /%}

| | **Kids' chores** | **Family remote** |
|---|---|---|
| Address | `/chores` | `/remote` |
| Who | Children, or a shared tablet in the kitchen | Grown-ups |
| What it does | Today's chores and the rewards store. Nothing else can be changed. | Chores, lists, calendar, notes, meals, timers, photos, and control of the wall |
| Password | Never asks for one, on purpose | Asks once you set one |

Opening the plain address (`http://home-screens.local:3000` on the pre-built image) on a phone shows a menu with the family remote, the wall's own page and the editor's address.<!-- unreleased: first-time setup --> (On a brand-new display it opens setup first, which works on a phone too.)<!-- /unreleased --> The kids' chores page joins it once a chore chart is on one of your screens, and that is also when its code on **Settings > On your phone** turns on.

{% screenshot name="phone-launcher" phone=true caption="The plain address on a phone." /%}

## Put it on the home screen

The pages behave like apps once they have an icon:

- **iPhone or iPad:** open the address in Safari, tap the share button, then **Add to Home Screen**.
- **Android:** open the address in Chrome, tap the three-dot menu, then **Add to Home screen**.

Do this once per phone. A kid's tablet gets the chores page; a grown-up's phone gets the family remote.

## Ask for a password

Until you set one, anyone on your Wi-Fi can open the family remote and the editor. **Settings > On your phone** has **Home Screens password** at the foot, with **Set up**; it sets the same password the editor uses. After that the family remote and the editor ask for it, the wall keeps working, and the kids' page stays open. Sessions last 30 days, or 90 if you tick **Remember me for 90 days** when you sign in, so nobody is typing it every day.

---

## The family remote

The remote opens on **Today**: the whole day in one look. What is on the calendars (what is already over stays, faded), tonight's dinner and when to start cooking, the chores each person still has to do, and the to-dos that are due, which you can tick off right there. A calendar that could not be read is named, so "nothing on" is never a guess. Each part has a link into its own tab, and the switch at the top shows **Tomorrow** the same way.

Six tabs along the bottom: **Today**, **Control**, **Calendar**, **Chores**, **Lists** and **More**. More holds **Meals**, **Notes**, **Timers** and **Photos** as large tiles, each with a line saying what is going on in it, and **Settings** along the bottom. It carries a dot while a timer is running or somebody is waiting to hear about a reward. A wide window (a laptop, a tablet on its side) lists all nine down the left side instead. Chores, Notes, Meals and Photos come alive once the matching module is on a screen; until then they explain what to add. Calendar and Lists work from the start: a list made on the phone says **Only on phones** until a To-Do List module shows it.

### Control the wall

{% screenshot name="remote-control" phone=true caption="The Control tab: which screen is up, next and previous, sleep, alerts and brightness." /%}

- The card at the top says which screen the wall is showing and whether the display is **Active**, **Dimmed**, **Asleep** or **Offline**. It refreshes every few seconds, faster right after you tap something.
- **Arrows** move to the previous or next screen.
- **Put the wall to sleep** blacks the wall out (and cuts the screen's power, if that display has **Switch the screen's power off too** turned on); the same button, now **Wake the wall**, wakes it again.
- **Send alert** puts a message on the wall: an info, warning or urgent banner, with a title and how long it stays. **Until cleared** keeps it up until someone dismisses it.
- **Brightness** dims the wall from full down to off. The wall keeps that level until someone picks another: after dimming, sleeping or an alert it comes back to it, and tapping the wall never turns it up.
- **Slideshow** appears while the screen on show has a photo slideshow: go back a photo, pause on one, or skip ahead. A screen that rotates away and back starts playing again.
- **Calendar** appears while the screen on show has a calendar: turn the wall's calendar to next week or next month, go back, or tap **Today**. Handy for planning ahead on a wall nobody can touch. The wall goes back to today by itself a minute after the last press. [More about looking ahead](/docs/calendars#look-ahead-from-phone).
- With more than one display, a **Send to** row at the top picks which wall these controls talk to, or **Every wall** at once. Screen navigation works one wall at a time.

### Timers

The **Timers** tab starts a big countdown that takes over the whole wall, made for kids. Tap a preset (30 seconds to 15 minutes) or type a length up to 4 hours, pick a look (**Glow ring**, **Timer face**, **Color fall** or **Star path**), and start. A soft chime can play at the end.

A **routine** is a saved list of timed steps, each with its own emoji and length: get dressed, brush teeth, shoes on. Steps run one after another; a step can instead be set to **Wait for a Done tap** on the wall before the next one starts. While a timer runs, the tab shows pause, skip (in a routine), add a minute, and stop. One timer runs at a time for the whole house; starting another asks first. With more than one display, **Send to** picks which walls the timer takes over (it reads **Next timer shows on** while one is running).

On a touchscreen, the wall has its own buttons too: **Next step** (in a routine with a step still to come), **Pause** (**Resume** while paused), **-1 min** (only while 2:00 or more is left, so a few quick taps cannot run the timer down), **+1 min**, **Sound on** or **Sound off** (it says how the sound is now, and a tap changes it on every wall), and **Stop** (hold Stop for a second, so a passing tap cannot end bedtime). They show for a few seconds when a timer starts, then tuck away; a tap on the timer brings them back, and they stay up while it is paused. A step set to **Wait for a Done tap** still takes a tap anywhere as Done. **Time's up!** stays on the wall until someone taps it, so nobody misses the end, and goes by itself after 10 minutes; **Stop** on the Timers tab clears it from every wall at once. A [Display Control](/docs/module-reference#display-control) set to Dock or Panel can also start one from the wall: turn on **Also show timers** and its Timers button lists your routines and the quick lengths.

For a kitchen timer with no phone at all, put a [Quick Timer](/docs/module-reference#quick-timer) on a touchscreen: a few lengths, one tap each. It starts the same family timer, so the Timers tab can pause it, add a minute or stop it. It shows on every display unless **Show it on** is set to **This display** in its settings.

### Chores, Lists, Calendar, Notes, Meals, Photos

- **Chores** is where grown-ups add people, chores (from scratch or from a ready-made list) and rewards, and fix a missed day. See [Chores and rewards](/docs/chores).
- **Lists** holds the family's to-do lists: add, tick, reorder, give things a due day or a person, and make new lists. See [Lists](/docs/lists).
- **Calendar** lists the coming week day by day, with each day's events and day notes. The button under a day puts a short note on it. Once [adding events](/docs/calendars#add-events) is on, **Add event** sits beside **Add note**, and tapping an event changes or removes it. If a calendar stops updating, a card above the days says so, rather than leaving the week looking free. **Google Calendar needs a new sign-in** means signing in again in **Settings > Calendar** on a computer; a calendar that isn't updating for some other reason is tried again by itself. Day notes keep working either way.
- **Notes** is the family notes board. Type a note in the bar above the tabs and press return to put it up for a day, or tap **+** to say who it is from, how long it stays on the wall, and whether it is pinned or important. Tap a note to change it or take it down. Notes that came down sit in **Gone** for a week, where you can post them again or delete them. See [Notes](/docs/notes). The tab's **Saved** page keeps every drawing made on the wall and any note you choose to keep, and downloads them as pictures and a page you can print. See [Saved notes](/docs/notes#saved-notes). The tab's **Calendar** page holds day notes: tap a day to put a short line on it (up to three a day), and every calendar on the wall shows it on that day. See [Day notes](/docs/calendars#day-notes).
- **Meals** holds the meal library, the weekly plan and the grocery list, and **Rate dinner** lets everyone give last night's dinner their stars. See [Meals](/docs/meals).
- **Photos** appears when a photo slideshow is on a screen, and opens on the folder the wall shows. Folders a wall shows come first and say which wall. Add photos and videos from the phone (big photos are made smaller before they are sent), from an iCloud link, or from Google Photos once the hub is signed in to Google from a computer. Tap a photo to see it full size, delete it, move it to another folder, or put it on the wall for a minute; **Select** picks several at once. Folders can be made, renamed and deleted here too. It is the same library **Settings > Pictures & videos** manages. A slideshow always keeps its last picture, and a photo a screen uses on its own (a background) stays put.
  Videos recorded on an iPhone in the default High Efficiency format do not play on a Raspberry Pi, so the phone turns them away; on the iPhone, open the Settings app, then **Camera** and **Formats**, and choose **Most Compatible** to record videos the wall can play.

### The gear

The gear in the top corner opens a sheet with:

- the Pi's name, uptime, memory and storage
- **Family**, the same family list as Settings > Family in the editor
- **Add another grown-up's phone**, which shows a code another phone can scan: the **Family remote** for a grown-up, or **Kids' chores** for a kid or a sitter who only needs the chores. **Copy link** sends the address instead. The other phone has to be on your home Wi-Fi, and the password is never in the code, so tell them yourself
- **Grown-up code**, to set or change the four numbers the wall asks for before tickets are spent (see [what kids can and cannot do](/docs/chores#what-kids-can-and-cannot-do)). While no code is set, the rewards list shows a reminder, with **Don't show this again**
- **Your icons**, the pictures your family added as icons, to add, rename or remove
- **Back up everything** (with an **Include your icons** switch and a **Pictures in the backup** row that cycles between leaving them out, only the ones on screen, and your whole library) and **Restore a backup**
- a light, dark or system theme for the remote, separate from the editor's. It starts on **System**, which goes along with the phone
- **Restart Home Screens** and **Restart everything**, each of which asks you to confirm first (in Docker, only **Restart Home Screens**)
- **Sign out of this phone**, once a password is set. It signs out this phone only

After an update that needs the Pi restarted to finish, **Restart to finish the update** sits above those two, and its **Restart now** asks the same question as **Restart everything**. Everything on this sheet needs you signed in once a password is set.

After too many wrong tries at the [grown-up code](/docs/chores#what-kids-can-and-cannot-do) around the house, a **Too many wrong tries** card at the top of the sheet says how long the walls and the chores page will wait before taking the code again. **Let them try now** ends the wait.

Two banners can appear above the Control tab: a reminder when you have not backed up in a while (the interval is under Settings > Backups & data in the editor), and a note when a new version is out (switched on under Settings > System & updates).

---

## The kids' page

The kids' page shows the same **Today** list, with the family's names across the top, and a trimmed **Rewards** view with just **Get a reward** and **History**. It remembers which name was picked last time on that device, otherwise it opens on the first person with chores today. A **Yesterday** toggle lets a child look back a day, but yesterday cannot be changed from here. Un-checking takes a press-and-hold, so a stray tap cannot undo a sibling's work.

It stays open even when a password is set, so a bookmark on a tablet just works. That also means anyone on your Wi-Fi could open it, which is worth knowing before you hand out the Wi-Fi password. Nothing on it leads to the family remote or the editor, and added to a child's home screen it stays on the kids' page. If the hub can't save anything (a full card, say), a line at the top tells the child their ticks can't be saved and to ask a grown-up.

---

## Details

### What needs the password

| Control | When a password is set |
|---|---|
| Screens, sleep, brightness, alerts, profiles | Signed in, or a display key in the address |
| Timers: starting, pausing, changing or stopping one | Signed in, or the wall itself |
| The gear (backup, restore, restart, reboot) | Signed in |
| Chores: checking off today and spending tickets | Open to anyone on your network; the [grown-up code](/docs/chores#what-kids-can-and-cannot-do) can guard some jobs |
| Chores: adding or editing people, chores, rewards, balances, earlier days | Signed in |
| Lists: ticking an item | Signed in, or the wall itself |
| Lists: adding, editing, moving or removing, and making or deleting lists | Signed in, apart from the wall adding to a list from a card with **Add on the wall** on |
| Calendar: adding, changing or removing an event | Signed in, apart from the wall while **Let the wall add, change and remove events** is on (see [Add and change events](/docs/calendars#add-events)) |
| Notes: writing, changing, taking down or deleting a note, and day notes | Signed in, apart from the wall putting up a drawing or a short note while a Notes card allows it |
| Meals: ticking a grocery item, giving a recipe stars, and the heart on a recipe | Signed in, the wall itself, or with the display key, as [Voice Control](/docs/voice-control) does for grocery items |
| Meals: the plan, the library and meal settings | Signed in, apart from the wall putting a recipe on the menu while a meal planner has **Plan meals on the wall** on |
| Photos | Signed in |

Sending you to the login page and back is automatic. Sessions last 30 days, or 90 if you tick **Remember me for 90 days**.

### Bookmarks that work without signing in

For a bookmark or a home-automation button that wakes the wall, add the display key from **Settings > Security** to the address:

```
http://home-screens.local:3000/api/display/wake?token=TOKEN
```

With more than one display, that wakes the main one; add `&display=kitchen` (the display's ID, shown under **Settings > Per display > All displays**) to wake another, or `&display=all` for every one. The token works on `/api/display/` addresses only. The full list of one-word commands is under [Display Control](/docs/api#display-control) in the API reference, and the [Voice Control](/docs/voice-control) guide drives all of them from Home Assistant.

### Profiles from the phone

If you have [profiles](/docs/profiles), they appear as pills under the brightness slider. Tap one to switch the wall to that profile's screens, or tap **All screens** to go back to showing everything. When a scheduled profile is on, its pill is the one ticked and the phone says it is on a schedule; a pill you tap then takes over when the schedule ends. With more than one display, the pills follow the display picked under **Send to**.

## Next steps

- [Chores and rewards](/docs/chores)
- [Meals](/docs/meals)
- [Your first screen](/docs/first-screen) if the wall is still empty

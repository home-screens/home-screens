---
title: Calendars
nextjs:
  metadata:
    title: Calendar setup
    description: Put your family calendars on the wall. Paste a calendar link from Google, Apple, Outlook or Fastmail, or sign in with Google or iCloud for a calendar picker with the right colours.
    alternates:
      canonical: /docs/calendars
---

Three ways to get events onto the wall. Signing in with Google or iCloud gives you a list of every calendar on the account, and new events show up within a few minutes. Pasting a calendar link works with almost every other calendar service, such as a school or a sports team. {% .lead %}

## Which one should I use? {% #which-option %}

| | **Calendar link** | **Google sign-in** | **iCloud sign-in** |
|---|---|---|---|
| Works with | Google, Apple, Outlook, Fastmail, school and sports calendars, anything that offers an iCal or ICS link | Google Calendar | Apple calendars, plus birthdays from your contacts |
| Setup time | About 2 minutes | About 3 minutes | About 3 minutes |
| Picking calendars | One link per calendar | A pick-list of every calendar on the account | A pick-list of every calendar on the account |
| Colours | You choose one per feed | Google's own colours, or [your own](#names-and-colours) | Apple's own colours, or [your own](#names-and-colours) |
| How fresh | Google caches its links for a few hours; others vary | Near real time | Near real time |
| Shared family calendars | Yes, when the owner shares the link | Yes | Yes |

**Rule of thumb:** sign in with Google or iCloud. Use a link for calendars you don't own, like school or sports. A Google link also works, but Google only refreshes it every few hours, so a new event can take a while to show.

{% screenshot name="settings-calendar" caption="Settings > Calendar. Feeds show when they last brought in events, so a link that quietly stops working is visible here." /%}

## Paste a calendar link {% #ical-feeds %}

1. Get the link from your calendar service:
   - **Google Calendar:** on a computer, open Settings, then **Settings for my calendars**, pick a calendar, and copy the **Secret address in iCal format** ([Google's guide](https://support.google.com/calendar/answer/37648?hl=en)).
   - **Apple iCloud:** in the Calendar app, right-click the calendar, choose **Share Calendar**, and turn on **Public Calendar**.
   - **Outlook / Microsoft 365:** open Settings, then **Shared calendars**, then **Publish a calendar**, and copy the ICS link.
   - **Schools, sports teams, holidays:** look for "subscribe", "iCal" or "ICS" on their calendar page.
2. In the editor, open **Settings > Calendar** and click **Add feed** under **iCal / ICS feeds**.
3. Paste the link, give it a name and a colour, and save.

Repeat for each calendar. Every calendar module shows all of them together, and each feed can be switched off with its tick box without deleting it.

## Sign in with Google {% #google-sign-in %}

Nothing to set up first: Home Screens brings its own Google app.

1. In the editor, open **Settings > Calendar** and click **Sign in with Google**. You get a short code and a link to `google.com/device`.
2. Open the link on any phone or computer, enter the code, and approve. Home Screens asks to read your calendars and nothing else.
3. Tick the calendars you want on the wall.

The sign-in happens on your phone or laptop, so the Pi never needs a keyboard. **Hide events you declined** (under **What to show**) skips invitations you turned down. It works by itself for Google and iCloud calendars. A calendar link does not know who you are, so click **edit** on the feed and add your email address; events that address said no to are then left out too.

Your hub fetches events from Google directly. Only the sign-in itself, and the renewal of its keys about once an hour, passes through Home Screens' sign-in helper at auth.homescreens.dev, which adds the app's password on the way and keeps nothing. The [privacy policy](/privacy) has the details.

### Use your own Google app {% #own-google-app %}

If you would rather run your own Google Cloud project, you can. Open **Settings > API keys**, expand **Use your own Google app** on the Google card, and fill in the Calendar fields with a credential made like this:

1. Open the [Google Cloud console](https://console.cloud.google.com) and go to **APIs & Services > Credentials**.
2. Click **Create Credentials > OAuth Client ID**. For the application type, pick **TVs and Limited Input devices**, and name it anything, such as "Home Screens".
3. Copy the **Client ID** and **Client Secret** into those fields.
4. Still in the Cloud console, open **APIs & Services > Library** and enable the **Google Calendar API**.
5. Then open **Google Auth Platform > Audience** and click **Publish app**. Until you do, only accounts you list there as test users can sign in, and Google ends every sign-in after 7 days. When you sign in afterwards, Google may say it hasn't verified the app. It is your own app, so choose **Advanced** and carry on.

Then sign in on the Calendar page as above. A sign-in only works with the app it came from, so anyone already signed in with Google on this hub signs in again after you save your own app.

To go back to Home Screens' app later, flip the switch next to **Use your own Google app** off. Your details stay saved for whenever you want them again. The switch covers Google Photos too, so sign in with Google once more on the Calendar page, and in a photo module if your photo import used your own app.

## Sign in with iCloud {% #icloud-sign-in %}

Apple lets you make a password just for Home Screens, so your real Apple ID password is never stored:

1. Go to [account.apple.com](https://account.apple.com), open **Sign-In and Security > App-Specific Passwords**, and create one. Name it anything.
2. In the editor, open **Settings > Calendar**, click **Add iCloud account**, and enter your Apple ID email and that new password. You can add more than one account.
3. Tick the calendars to show. Apple's colours carry over.
4. Turn on **Birthdays** if you would like a calendar built from the birthdays saved in your contacts.

## Your own names and colours {% #names-and-colours %}

A Google or iCloud calendar arrives with the name and colour it has there, which can be an email address in a blue that clashes with the rest of the wall. To change them for your screens only, click the pencil next to a ticked calendar in **Settings > Calendar**, type a name and pick a colour. Every screen, every calendar picker in the editor and the add-event form use them, and Google and Apple keep their own. A card's list of calendars links straight to this page.

The first colour is the one the calendar came with: pick it to put that colour back and keep your name. The round box at the end picks any other colour. Leave the name empty to go back to the calendar's own name, or click **Reset** to put back both. An event you gave its own colour in Google keeps that colour, and the calendar's colour key still shows the colour you picked. Unticking a calendar, or signing out, keeps the name and colour you gave it, so ticking it again brings them back. Calendar links don't need this: you name them and pick their colour when you add them.

## Which calendars matter most {% #calendar-order %}

A day on the wall only has room for so many events. By default the earliest ones keep their rows, so a 7 AM bin collection can push a birthday dinner into "+3 more". Under **Settings > Calendar > Calendar order**, drag your calendars into the order you care about, most wanted first. On a full day the calendars at the top keep their rows and the ones at the bottom drop off first. The events that stay are still listed by time, all-day events first, and the colour key lists calendars in the order you chose. **Back to time order** undoes it.

The order matters wherever a day can run out of room: the month, multi-week, rolling weeks and family grid views of the Full-Screen Calendar, and the Week grid, Multi-week grid, Month grid and Rolling weeks views of the small Calendar module. Views that show a whole day, like the agenda and the week list, list everything by time.

<!-- unreleased: the rest of 1.18 -->
## Trips, camps and other long events {% #multi-day-events %}

In the month, multi-week and rolling weeks views of both calendars, an event over several days can be drawn as one long bar with its name once, instead of again on every day. Open the calendar's settings and, under **Event rows**, set **Multi-day events** to **One long bar** or **On each day**. New calendars start with the long bar; a calendar you already had keeps showing the event on each day until you change it.

An event that carries on into the next week ends in a point, and its name shows again at the start of that week. All-day events get a bar, and so do events with a start time that last a full day or more. One that only runs past midnight keeps its usual place on both days.

A bar shows on every day it covers or not at all. When a week is too full for all of them, the ones that include today stay, then your [calendar order](#calendar-order) decides, then whichever started first. The others are counted in "+2 more" on each of their days. Day notes move below the bars, and long event names stay on one line.

<!-- /unreleased -->
## Who is who

Add your household under **Settings > Family** (see [Family](/docs/family)), then return to **Settings > Calendar > Whose calendars?** and pick which calendars are theirs. The Full-Screen Calendar's **family grid** and **free time** views draw one row per person from this list. A calendar you do not give to anyone counts as shared by the whole house.

Removing a calendar link also takes it off whoever it belonged to. Unticking a Google or iCloud calendar, or signing out, keeps who it belongs to, so ticking it again puts it back with its owner, just as it keeps its name and colour. Either way the calendar comes out of the Calendar, Full-Screen Calendar and Multi-Month Calendar modules' own lists, and a module that showed only that calendar goes back to showing them all. Switching a calendar link off with its tick box keeps its owner and its place in those lists.

The same list drives three options on both calendar modules, under **Calendars** in the module's settings:

- **Name tags** puts each person's initials, in their colour, where the calendar dot goes, so two events called "Practice" read as Ella's and Noah's. Calendars nobody owns keep a plain dot.
- **Color key** can list calendars, people or [groups](/docs/family#groups). With groups, five kids collapse to one "Kids" row drawn as a stack of their avatars, then anyone in no group, then **Everyone** for shared calendars and holidays. Only people and groups with an event in view appear.
- **Show only these people** points a screen at a few people or a group. It follows the family list, so adding someone to "Kids" adds them to every screen that shows the Kids. Shared calendars and holidays stay visible unless you untick **Also show shared calendars and holidays**. It applies together with the calendar tick boxes above it.

## Day notes {% #day-notes %}

"Picture day." "Bring boots." "Late start, school at 10." A day note is a short line for a day, written on a phone and shown on that day in every calendar on the wall, above the day's events. It is not an event: it has no time, no calendar and no person, so it never needs a calendar account. It shows on a calendar that is set to one person's events, and on a calendar module before any calendar is picked.

To write one, open the family remote on a phone, tap **Notes**, then **Calendar** at the top (the Board page has a link to it too). The page lists today and the six days after it; the arrows move a week at a time, up to a year ahead. Tap **Add a note for this day** to write one, or tap a note to change it or remove it; a removed note can be put back with **Undo** for a few seconds. A note is up to 60 characters, and a day holds up to three, each its own line on the wall. A note shows once its day is on a calendar: a calendar that shows this week does not show next week's notes yet. The family remote's **Calendar** tab lists the same days with their events, and day notes are written there the same way (the button reads **Add note** once adding events is on).

Where the notes go depends on the view: under the date in the daily columns, the week grid, the schedule and the family grid; on their own lines under the day number in the month, multi-week and rolling grids (they take their room before the events are counted, so "+2 more" stays true); as the first rows under the day's heading in the agenda and the week list, where a day with only notes still gets its heading; beside the date on the full-screen calendar's Day timeline and Free time views, with tomorrow's at the top of Free time's Tomorrow list; and under the date and in the Tomorrow list on Up next.

The Calendar and Full-Screen Calendar modules have a **Day notes** switch under **Calendars**, on unless you turn it off. On the Multi-Month Calendar it sits under **Events**, appears once **Mark days with events** or **Tap a day to see its events** is on, and starts off. Notes from days that have passed stay on their day for six weeks, then are tidied away. Day notes are included in backups.

<!-- unreleased: hide an event -->
## Hide an event {% #hide-events %}

A shared calendar often carries things your family does not need on the wall: a meeting that is only for one person, a class nobody goes to any more. You can hide one without touching the calendar it is on. It stays in Google, iCloud or wherever it lives; Home Screens just stops showing it, on every screen and on the phone.

- **On the phone:** open the Calendar tab and tap the event. Tap **Hide this event** (or **Hide** next to **Remove**, for an event you can change).
- **On a touchscreen:** tap the event and tap **Hide**. **Undo** is right there until you close it.

For an event that repeats you are asked **Just this day** or **Every time**.

To bring one back, open the Calendar tab on the phone and tap **See them** on the line that says how many events are hidden, or open **Settings > Calendar > Hidden events** on a computer, and tap **Show again**. A hidden day leaves the list by itself a few weeks after the day has passed. If you remove a calendar, its hidden events leave the list too. Add the same calendar again and they are still hidden.

If your home asks for the grown-up code before an event is removed, it asks before one is hidden too.

<!-- /unreleased -->
## Public holidays

**Public holidays** adds a country's holidays to every calendar module. Pick the country and they appear alongside your own events, styled a little differently so they are easy to tell apart.

<!-- unreleased: the rest of 1.18 -->
## Family birthdays {% #family-birthdays %}

Give somebody a birthday in **Settings > Family** and it shows on every calendar by itself, with the age they turn if you added the year. See [Birthdays](/docs/family#birthdays).
<!-- /unreleased -->

## How much to show

**Days ahead** at the top of the page is the furthest any calendar module looks. A module can narrow it further in its own settings, but not widen it.

If all-day events crowd out the rest of the day, set **All-day events** to **Title only** in a Calendar module's settings (Daily and Agenda views). Each all-day event then takes a single line, and timed events keep every detail. Tapping a one-line event on a touchscreen still opens its place and description.

## On a touchscreen {% #touch %}

With **Tap an event to see details** on (it is on for new calendar modules), tapping an event opens its time, place and notes. On a busy day the grid views show **+N more**: tap it, or the day itself, and everything on that day opens in a list: the day's notes in full, then every event, each one tappable for its details. A day with only a note opens too, so a long note cut short in its square can be read whole. The full-screen Schedule and Day views show a small **+2** where events at the same time ran out of room side by side; tap it, or a day's heading in the Schedule, for the same list. Lists that hold more than fits, like the agenda, scroll with a finger and slide back to today on their own a minute after the last touch. With the setting off, the calendar is just a picture, the way a wall without a touchscreen shows it.

The **Multi-Month Calendar** can do the same for a whole season. Its **Mark days with events** switch puts up to three dots under each day that has something on it, one per event in the colour of its calendar, and **Tap a day to see its events** opens that same day list on a touchscreen. Both are on for new Multi-Month cards; a card added before them keeps its plain look until you switch them on. Its own calendar picker keeps, say, a work calendar off the family's months, and **Day notes** marks a day that only has a note and shows the note in the list.

The same setting puts two arrows at the top of the calendar to look ahead: **›** shows next week (next month on a month, the next few days on a view that shows a few days), and **‹** goes back. A sideways swipe on the calendar does the same, instead of changing screens.<!-- unreleased: the rest of 1.18 --> A calendar that fills the screen leaves the swipe to change screens, since there is nowhere beside it to swipe: use its arrows.<!-- /unreleased --> While you look, the top says which week it is ("Next week, November 8 – 14") and **Back to this week** comes straight back. A minute after the last touch anywhere on the screen, the calendar slides back to this week on its own, and the screen does not move on while someone is looking. A week you step back to is shown whole, not faded. The arrows reach eight weeks either way, or two months back and six ahead on a month; tap past the end and the calendar says how far it goes. The views about right now, Up next and Free time, have no arrows.

## Look ahead without touching the wall {% #look-ahead-from-phone %}

A wall with no touchscreen can look ahead too. Open the [phone remote](/docs/remote-control) while the wall shows a screen with a calendar on it, and the Control tab has a **Calendar** card: **›** turns the wall's calendar to next week (or next month, or the next few days, as the arrows above do), **‹** goes back, and **Today** comes straight back. The wall says which week it is showing, and a minute after the last press it slides back to today by itself. Nothing in your layout changes, and it works whether **Tap an event to see details** is on or off.

It reaches as far as the arrows do: eight weeks either way, or two months back and six ahead on a month view. So to look months ahead, use a calendar in a month view.

Home Assistant, a button or any other automation can do the same through the hub. See [moving a calendar](/docs/api#calendar-commands) in the API reference, and the [Voice Control guide](/docs/voice-control) for "move the calendar forward".

### Hide a calendar or change its colour {% #calendars-sheet %}

When a calendar shows its **Color key** as a list of calendars, the key is a button on the wall, marked **Calendars**. Tap it to open the list:

- **Show** hides a calendar from this wall, or brings it back. A hidden calendar stays in the key, crossed out, and other walls are not changed. A calendar screen with no colour key always shows every calendar.
- **Color** opens eight colours for that calendar and folds the list away, so you can see the wall behind. Tap a colour to see it on the wall straight away; it is saved for every wall when you close the sheet. **All calendars** brings the list back. To change which eight colours are offered, see **Settings > Calendar > Colors to choose from**.

Public holidays can be hidden but not recoloured.

### Switch views and show one person {% #switch-views %}

A calendar can also put a row of buttons under its heading. On the left, **Week**, **Month** and the other views you pick: tap one to see the calendar that way. On the right, **Everyone**: tap it, pick a person or a family group, and the calendar shows only their events, plus the family's shared calendars and holidays. Tap **×** to see everyone again. A minute after the last touch the calendar goes back to its own view and everyone, and the screen waits while someone is using it.

Under **Touch** in the calendar's settings, with **Tap an event to see details** on, pick the views under **Switch views on the wall**: its own view is always there, plus up to three more. **Show one person** turns on the person button. It needs at least two people with calendars of their own (set under **Settings > Calendar**, matching calendars to people). New calendars start with Week and Month and the person button. A calendar added before these settings keeps its look until you pick them. On a **Calendar** card, the buttons show only when the card is at least 400 pixels tall.

## Add and change events {% #add-events %}

Your family can add, change and remove events from a phone and from the wall, on Google and iCloud calendars. It is off until you turn it on.

1. In the editor, open **Settings > Calendar** and turn on **Let Home Screens add and change events** under **Adding events**.
2. For Google calendars, sign in once more: click **Sign in with Google**, and Google asks to let Home Screens "View and edit events on all your calendars". Showing your calendars works the same either way. iCloud calendars need nothing more, since the app-specific password you saved already allows it.
3. Tick the calendars events can go on. Only calendars the screens show are listed, and one you can only read, such as a shared calendar or Birthdays, can't be ticked.
4. Pick which calendar new events go on and how long they usually last.

On a phone, the family remote's **Calendar** tab lists the coming week with each day's events and day notes. Tap **Add event** under a day, or tap an event to change or remove it. <!-- unreleased: hide an event -->An event that can't be changed here looks a little fainter; tapping it shows its details and **Hide this event**.<!-- /unreleased --><!-- until released: hide an event -->An event from a calendar that can't be changed has no arrow.<!-- /until released -->

On the wall, with **Tap an event to see details** on (**Tap a day to see its events** on a Multi-Month Calendar), tapping a day opens it with **Add event**, even a day with nothing on it yet, and an event's details offer **Change** and **Remove**. The name is typed on the wall's own keyboard, or tap **Type on your phone** for a code that opens the phone's form for that day. Removing always asks first.

- **Repeats:** every day, every weekday, every week, every 2 weeks, every month or every year, and from the phone it can stop on a date. Changing or removing one day of a repeating event asks whether you mean **Just this day** or **Every time**. A repeat set up some other way in Google Calendar or Apple Calendar shows as it is and is changed there.
- **Late nights:** an end earlier than the start is the next day, for a sleepover. Anything longer than a day is an all-day event, which can cover several days.
- **Moving an event to another calendar** is done in Google Calendar or Apple Calendar; here an event stays on its calendar.
- **Changed somewhere else:** if someone changed the event in the meantime, saving shows you the newest version instead of overwriting it.

<!-- unreleased: events follow the module -->
### A screen for one calendar {% #one-calendar-screen %}

A new event is offered only the calendars its calendar module shows. So a screen set up for one calendar adds to that calendar and nothing else:

1. Select the calendar module and open **Calendars** in its settings.
2. Tick the one calendar this screen is for.

**Add event** on that screen then names the calendar, with nothing to pick, and **Type on your phone** opens the phone's form the same way. Tick several and only those are offered. **Show only these people** narrows the choice as well: a screen for one person offers that person's calendars.

A module with nothing ticked shows every calendar and offers every calendar, as before. A module that shows only calendars that can't take events, such as a calendar link or public holidays, has no **Add event**; **Change** and **Remove** still work on an event that allows it. The phone's own **Add event** always offers every calendar that takes events.
<!-- /unreleased -->

**Let the wall add, change and remove events** is on for every wall once adding is on. Turn it off here for all of them, or for one display: on its page in Settings, open **Overrides** and override **Add, change and remove events on this wall**. Each calendar module also has **Add events from a day** in its settings, on unless you turn it off.

To keep little hands off, tick **Removing a calendar event** or **Changing every day of a repeating event** under the [grown-up code](/docs/chores#what-kids-can-and-cannot-do) in **Settings > Family**. The wall then asks for the code first, and so does a phone when Home Screens has no password.

### Adding events with your own Google app {% #own-app-add-events %}

Google gives the "View and edit events" permission only to its web sign-in, not to the short code, so adding events signs in the way the Google Photos import does. If you already set up your own app for Google Photos, there is nothing to add. Otherwise, make the **Web application** credential described under [Use your own Google app](/docs/backgrounds#use-your-own-google-app) for Google Photos, and save it as the **Web sign-in client ID** and **Web sign-in client secret** under **Settings > API keys**.

## API keys {% #api-keys %}

Most of Home Screens needs no key at all. Keys that are needed live on **Settings > API keys**, one card per service, each showing whether it is set up. The two exceptions: weather keys go on the service's card under [Settings > Weather](/docs/weather), and the iCloud sign-in lives here on the Calendar page.

{% screenshot name="settings-api-keys" caption="Settings > API keys. Each card says what it unlocks." /%}

| Service | What it unlocks |
|---|---|
| Google | Nothing to add for the Calendar sign-in or the Google Photos import: both work out of the box. The card holds a Maps key for traffic and commute times (Routes), and the fields for [your own Google app](/docs/calendars#own-google-app) if you would rather use one. |
| TomTom | Traffic and commute times, as an alternative to Google. Turn on the **Geocoding**, **Reverse Geocoding** and **Routing** APIs on the key itself, not just the account. |
| Immich | Photos from your own Immich photo library. A key with every permission works; [the boxes Home Screens needs](/docs/backgrounds#immich-key) are listed with the Immich setup. |
| Mealie | Your Mealie recipes and meal plan on every meal planner (see [Plan with Mealie](/docs/meals#mealie)) |
| Microsoft OneDrive | Photos from a OneDrive folder, after a one-time sign-in from the photo module (see [OneDrive photos](/docs/modules#one-drive-photos)) |
| Unsplash | Free stock photo backgrounds (50 requests an hour on the free plan) |
| Todoist | The Todoist module |

## Next steps

- [Modules](/docs/modules#time-and-date): the calendar module's six views, and [the full-screen calendar's nine](/docs/modules#full-screen)
- [Calendar not syncing](/docs/troubleshooting#calendar-not-syncing) if events stop arriving
- [Chores and rewards](/docs/chores) to set up the family next

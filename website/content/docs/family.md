---
title: Family
nextjs:
  metadata:
    title: Manage your family
    description: Add the people in your household once for chores, rewards, calendars, school timetables and to-do lists.
    alternates:
      canonical: /docs/family
---

Add your household once. Each person's name, colour and optional icon or emoji follow them across chores, rewards, calendars, school timetables and to-do lists. You can manage your family even if you do not use a chore chart. {% .lead %}

## Add or edit someone

In the editor, open **Settings > Family** under Content. On a phone, open `/remote`, tap **Settings**, then **Family**. The Members section in a chore chart uses the same list.

Choose **Add person**, enter a name, choose a colour and an optional icon, then **Save**. You can also type an emoji instead of choosing an icon, or pick **Add your own** to use a picture of your own (see [Your icons](/docs/editor#your-icons)). On a phone, the form opens full screen with large colour swatches; leaving an edited form asks before discarding your changes. Use the pencil to edit someone or the arrows to reorder the list. Changes are shared with the other displays and phones.

You can add up to 64 people. Larger lists brought forward from an older version are kept in full and split into pages. You can still edit, reorder or remove those people.

If someone saves another change while you are editing, the current list appears with a message asking you to make your edit again. This protects changes made on another phone.

<!-- unreleased: the rest of 1.18 -->
## Birthdays {% #birthdays %}

When you add or edit someone, you can pick their **Birthday**: a month and a day, and the year if you like. It is optional.

- Their birthday then shows on every calendar by itself, in their colour, with a cake on the day. Nothing else needs setting up, and it works even if you have no other calendar.
- With the year, calendars also say how old they are turning ("turns 9"). Leave the year out for anyone who would rather not have their age on the wall.
- Somebody born on February 29 has their day on February 28 in other years.
- If the same birthday is already in one of your calendars (your contacts' birthdays, or an all-day "Mia's birthday" you typed in), it shows once, not twice.
- A [Greeting](/docs/module-reference) card set to that person's name says "Happy birthday" all day.

In a calendar module's settings the birthdays are listed as **Family birthdays** under the calendars to show, so one calendar can leave them out. On a touchscreen, the **Calendars** sheet can hide them on that wall.

Every display also shares a few birthday facts that screens, rules and Text cards can use:

| Value | What it holds |
|---|---|
| `family.birthday_today` | `true` on a day somebody has a birthday, otherwise `false` |
| `family.birthday_names` | Whose birthday it is today ("Mia", or "Mia and Leo") |
| `family.birthday_age` | The age they turn today, when it is one person and you gave their year |
| `family.next_birthday_name` | Whose birthday comes next |
| `family.next_birthday_in_days` | Days until then; `0` on the day |

For example, give a screen the condition `family.birthday_today` is `true` and it joins the rotation only on birthdays (see [conditions](/docs/profiles)). A Text card can say `Happy birthday {family.birthday_names}!` or `{family.next_birthday_in_days} days until {family.next_birthday_name}'s birthday`.
<!-- /unreleased -->

## Groups

Under the members list, **Groups** lets you put people together: "Kids", "Parents", "Older kids". A person can be in more than one group, and a group has no colour of its own; on screen it reads as a stack of its members' avatars. Choose **Add group**, give it a name, tick who is in it and **Save**. Removing someone from the family takes them out of every group. Removing a group removes nobody, and it saves a backup first, the same as [removing a person](#remove-someone).

Groups are used by the calendar modules: the colour key can list groups instead of every person, and a screen can be set to show only the people in a group. Adding someone to a group updates every screen that shows that group.

A [chore](/docs/chores) can go to a group too. Give a chore to a group and everyone in it gets it. Add somebody to the group later and they get it too. Removing a group leaves its chores in place with nobody on them until you pick someone new. Rewards still assign to people.

## Connect calendars

Open **Settings > Calendar > Whose calendars?** and tick the calendars that belong to each person. A calendar can belong to several people. Calendars assigned to nobody are shared with everyone.

The Full-Screen Calendar's family grid and free time views show people who have at least one calendar assigned. Adding someone to the family without choosing their calendars does not add an empty personal row. Shared events still appear under Everyone in the family grid and count as busy time for every person in the free time view. Add calendar sources first if there are no calendars to choose from. See [Calendars](/docs/calendars).

## Also on this page

**Settings > Family** in the editor holds more under the family list:

- **Bonus chores**: how many bonus chores one person can grab at once, and when a grab ends. See [Bonus chores](/docs/chores#5-bonus-chores-and-up-for-grabs).
<!-- unreleased: ask a grown-up first -->
- **Ask a grown-up first**: a kid's reward waits until a grown-up says yes. See [Rewards and tickets](/docs/chores#7-rewards-and-tickets).
<!-- /unreleased -->
- **Grown-up code for the wall**: four numbers the wall and the kids' page ask for before the jobs you tick, such as spending tickets. See [What kids can and cannot do](/docs/chores#what-kids-can-and-cannot-do).

## Remove someone

Choose the bin beside their name. The confirmation names the person, shows how many chores they are assigned to, and explains what will be deleted: chore assignments and schedules, completion history, ticket balance, reward access, calendar assignments and their meal ratings. Chores with no one left assigned are also deleted; chores still assigned to someone else, or to a group, stay. Confirm only when you intend to remove those records. Home Screens saves a backup on the hub just before, and the confirmation says so. If you removed the wrong person, open **Settings > Backups & data** on a computer and choose **Restore** next to that backup under <!-- unreleased: the new backups page -->**Get something back**<!-- /unreleased --><!-- until released: the new backups page -->**Backups on this hub**<!-- /until released -->. It is marked **Before a removal**. Everything goes back to that moment, so anything changed since then is undone too.

A [school timetable](/docs/school-timetable) belongs to one person, so theirs is deleted with them and the confirmation says so. The schools, bell times and subjects stay, because the rest of the family shares them.

[Notes](/docs/notes) they wrote stay on the board, because they belong to the whole family. The wall shows them as from "Someone".

## After upgrading

Existing chore members keep their identities, so their assignments, tickets and completion history stay connected. Calendar people join the same list. An existing identity is matched first; otherwise a calendar person merges with a single person whose name matches after ignoring case and extra spaces. Two distinct chore members named Alex stay separate. Ambiguous calendar names remain separate as well.

Check **Settings > Family** for the names and colours you want, then check each person's calendars. Existing chore details take precedence when a calendar person joins that identity. No existing person is dropped because the list exceeds 64 people.

Backups include the family list. Restoring an older backup without a family section keeps your current family and adds any legacy identities that are missing.

An older backup can contain reward access for someone who was already removed. Restore clears that person's reward access while preserving ticket balances and history. If a reward has nobody left who can claim it, it is turned off; edit its people and turn it back on when ready. The original reward details are kept in the migration record.

If chore or to-do assignments, or the writers of notes, name people or groups missing from the restored family, restore stops before changing files. The message lists each affected file, record and missing person ID together. Use a backup containing those family records, or remove the listed assignments and try again.

---
title: Meals
nextjs:
  metadata:
    title: Meal planning
    description: Plan the week's meals from your phone and show them on the wall. A meal library, a weekly plan, and a grocery list built from the ingredients.
    alternates:
      canonical: /docs/meals
---

Plan the week's dinners on your phone, see them on the wall, and take the grocery list to the shop. Meals live in one shared list, so the phone and every display always agree. {% .lead %}

## 1. Put a meal planner on a screen

In the editor, drag **Meal Planner** from the **Personal** group onto a screen. Its views are in the module's settings: the whole **week**, **today**, the **next meal**, a **compact** strip, a **list**, the **grocery list**, and your **Recipe book**. The **Full-Screen Meal Planner** fills the screen with a week, a day, a **menu board**, the next meal, the next meal's **recipe**, the grocery list, or a **recipe book**.

The planner is empty until you add meals, which you do on a phone or in the editor with **Edit meal plan** in the module's settings (the Full-Screen Meal Planner has it too).

On a touchscreen, the week and the list have arrows at the top (or a sideways swipe) to see next week's plan, and back: eight weeks either way, or, while the plan lives in Mealie, three weeks ahead and one back.<!-- unreleased: the rest of 1.18 --> When the meal planner fills the screen, a swipe changes screens instead, and the arrows change the week.<!-- /unreleased --> **Back to this week** comes straight back, and a minute after the last touch the planner slides back to this week on its own. The week your meal plan starts on is its own setting, apart from the calendars'.

{% screenshot name="display-meals" caption="The Full-Screen Meal Planner on the wall." /%}

## 2. Build a meal library

Open the family remote (Settings > On your phone shows the address), tap **Meals**, then **Library**. Add the meals your family actually eats: a name and an emoji are enough. Prep and cook time, difficulty, servings, a recipe link, notes, a favorite heart and tags (quick, healthy, vegetarian and more) are all optional, and ingredients are what feed the grocery list later. A meal shows its prep and cook time added together, so whoever cooks knows when to start.

## 3. Plan the week

Under **Plan**, tap a day and a slot and pick a meal from the library, or type one in ("Tacos") for a night that does not need a saved meal. Three shortcuts fill a week fast: **Copy last week**, **Suggest** (random picks from the library), and **Clear**.

**Week** shows the result, and arrows move to other weeks. The wall updates a few seconds after you save.

A meal is marked **Now** from a quarter of an hour before its serving time until an hour and a half after, on the phone and on the wall. A meal with no time of its own goes by the usual time for that meal from the meal settings, or 7:30 AM for breakfast, noon for lunch, 3:30 PM for a snack and 6 PM for dinner when none is set. Then the next meal takes over, so late in the evening the wall already shows tomorrow's breakfast.

{% screenshot name="remote-meals" phone=true caption="This week's dinners on the family remote. Today is marked and the next meal is highlighted." /%}

## Sides, desserts and drinks

A meal can have more than one dish. Tap a planned meal on the **Plan** tab to open it, then **Add a side**, **Add a dessert**, **Add a drink**, or **Add another main** for a night with two dinners. Each one is a meal from the library or something you type. The arrows move them up and down, and the cross takes one away.

On the wall, views with room list every dish under the main one ("Side: Garlic bread"). The full-screen Week and the List view name them on a line under the main dish ("with Garlic bread and Brownies"); the Week grid and Compact views, which are tight on space, show a count instead, like **+3**. Sides and desserts go on the grocery list like any other meal.

A meal saved as a side, dessert or drink (its **Kind of dish**) says so in the library, and the **Sides**, **Desserts** and **Drinks** filters there show only those.

## Rate dinner as a family {% #family-ratings %}

Everyone in the family can give a recipe one to five stars. Each person has one rating per recipe: rate it again to change your mind, or choose **Clear my rating** to take it back. Wherever the recipe shows, it carries the family's average and how many people voted.

- **On the phone**, **Rate dinner** at the top of the Meals tab opens the last dinner the family sat down to: tonight's from the time it is served, and last night's until then. On the first morning of a week that is the night before the week began, and the list of days starts with it. Pick who is rating, then tap the stars for each dish. To rate any other recipe, use the star button on it in the **Library**, or open a planned meal.
- **On a touch wall**, a meal planner with touch switched on shows **Rate dinner** too, and a recipe's card has a **Rate meal** button.
- **In the editor**, the meal planner window shows each recipe's rating and lets you set one.

A dish that was only typed into the plan ("Eating out") has no recipe to rate. Ratings work for [Mealie](#mealie) recipes as well; the stars are kept in Home Screens and are not sent to Mealie.

Ratings use the people under **Settings > Family**, so add your family there first. To keep the stars off one screen, switch off **Show family ratings** in that meal planner's settings. Nothing is deleted, and the phone can still rate.

## 4. The grocery list

**Grocery** builds a shopping list from the ingredients of every meal in the week you are looking at, grouped by aisle. Tap an item to tick it off; ticks show up on every phone and stay with that week's list, so next week's list starts fresh. **Share** sends the unticked items to your phone's share sheet, or copies them if sharing is not available.

Meal ingredients come from the meals: to change one, change the meal in the library. A planned meal with no ingredients adds nothing to the list, so on the phone the list names each one at the top. Tap **Add ingredients** to say what the meal needs, and it is on the list as soon as you save. A meal that was only typed into the plan ("Fish sticks") is named there too: **Save as a meal** adds it to your library with its ingredients and keeps it on the day you planned it. When nothing is planned yet, **Plan this week** takes you to the plan.

For the things no meal needs (paper towels, dog food), pick one of your lists under **Other things to buy**. It is in **Settings > Meals** on the computer and behind the gear on the phone's Meals tab, and **Pick a list** at the end of the phone's grocery list opens it for you. What is still on that list shows at the end of the grocery list, as **Also on Shopping**, on the phone and on the wall. On the phone you can add to it right there, and **Open in Lists** takes you to it.

Put the list on the wall with the **Grocery list** view of either Meal Planner module. On a touchscreen anyone can tick things off right there, and the ticks are the same ones the phone shows. With **Add on the wall** switched on in either Meal Planner's settings, an **Add** row under the list (a button by the list's name on the full-screen one) opens the wall's keyboard: what you type goes on the list you picked for other things to buy (you can pick it right there too).

## Settings

The gear on the Meals tab, and the **Meals** page in the editor's Settings, edit the same things: which slots you use (breakfast, lunch, dinner, snack), which day your week starts on, the default time for each slot, and whether times show as 12-hour or 24-hour (or follow the household setting under Location & language). They are shared, so a change on the phone changes every meal planner on every display.

{% screenshot name="settings-meals" caption="Settings > Meals. The same settings are behind the gear on the phone." /%}

## Plan with Mealie {% #mealie %}

If your family keeps its recipes in [Mealie](https://mealie.io), Home Screens can use them directly. Your recipe library stays in Mealie: nothing is copied over.

1. In Mealie, open your profile, then **API Tokens**, and make a new token. The meal plan Home Screens shows is the one for the household of the person who made the token.
2. In the editor, go to **Settings > API keys**, fill in the **Mealie** card with your Mealie address (for example `http://192.168.1.20:9925`) and the token, and press **Test**. It says which household it found.<!-- unreleased: the rest of 1.18 --> If phones open Mealie at another address, see [below](#mealie-address-for-phones).<!-- /unreleased -->
3. The card then asks **Use Mealie for your meal plan?** Press **Use Mealie**. You can also switch later, or switch back, in **Settings > Meals** (or the gear on the phone's Meals tab), under **Your meal plan lives in**.

From then on:

- Every meal planner on every display, and the full-screen calendar's meal rows, show the plan from Mealie, with each recipe's photo.
- Planning on the phone or in the editor writes straight to Mealie. The picker searches all your Mealie recipes as you type, with your favorites, recently made recipes and your Mealie cookbooks one tap away. Adding a side, dessert or drink opens on your Mealie category of that name when you have one. Anything you type instead of picking a recipe becomes a note in Mealie.
- The phone's **Library** shows your Mealie recipes, with your categories and cookbooks as filters. Tap the heart on a recipe to make it a favorite, and it is one in Mealie too; in the editor's meal planner, it's the **Favorite** button on a recipe's **Detail** tab. Mealie keeps favorites for each Mealie user, and Home Screens uses the favorites of the user whose token you saved, so the whole family shares one list.
- A meal planned in Mealie as a double batch (or any other amount) stays that way when you change it in Home Screens, and the wall's **Recipe** view and recipe card show the amounts and servings for that batch.
- Sides, desserts and drinks in Mealie show up as part of that day's dinner.
<!-- unreleased: the rest of 1.18 -->
- A meal planned in Mealie for the week, with no day picked (Mealie 3.30 and newer), shows on its own line, **Any day this week**. On the phone and in the editor's meal planner, it is above the days. On the wall, the Meal Planner shows it in every view of the plan, and the Full-Screen Meal Planner in its **Week** view only. Tap one to open its recipe. Picking its day is done in Mealie; Home Screens never moves or removes one.
<!-- /unreleased -->
- **Suggest** fills the week's empty dinners with your Mealie recipes and never replaces a planned meal. A night covered by a meal plan rule in Mealie ("Friday is pizza night") follows the rule; otherwise Home Screens picks from your Dinner or Main category if you have one, or else from anything that isn't in a dessert, drink, side, breakfast or starter category. **Undo** right after takes those picks back out of Mealie.
- A serving time set for one meal, and the order of a meal's dishes, are kept by Home Screens. Mealie will not show them.
- When a day has two dinners, the one Mealie lists first is the main one. Mealie 3.32 and newer let you drag a day's meals into order; with an older Mealie it is the one you added first.
- Each recipe shows its whole time from Mealie, prep plus cooking.
- Changes made in Mealie reach the wall within about two minutes.
- The **Grocery** tab on the phone and in the editor's meal planner shows your Mealie shopping list, sorted by the labels you set up in Mealie. Check things off as you shop and they are checked off in Mealie too; changes made in the Mealie app show up within about half a minute. Things checked off before you opened the tab fold away at the bottom, and anything put back on the list comes back up to its aisle.
- The **Grocery list** view on the wall shows that same Mealie list, and ticks made on a touchscreen go to Mealie too. With **Add on the wall** on, its **Add** puts what you type on that Mealie list, with **Undo** while the sheet is open.
- Type something in the box at the top of the Grocery tab ("milk") and it goes on the list in Mealie, with **Undo** for a few seconds in case it went on the wrong list. Something already on the list isn't added twice, and something checked off is put back instead.
- **This week's meals**, under that box on the phone, puts a whole week of planned recipes on the list in one go. It shows each recipe with the days it is planned for; untick one you already have everything for, and use the plus and minus to shop for more or fewer batches (a recipe planned twice starts at 2). Recipes already on the list are listed apart and left out unless you tick them. **Undo** takes them back off for a few seconds, and leaves what you typed or ticked yourself.
- For one meal, tap it on the phone's Week tab and choose **Add ingredients to** your list. If its ingredients are already there, the sheet says so and offers **Add again**.
- If you keep more than one list in Mealie, pick the one you shop from at the top of the Grocery tab. It is one choice for the whole family: the phone, the editor and voice ("what's on the grocery list?") all use that list, and the tab says so with an **Undo**. Until anyone picks, it is the list you made first.

If Mealie stops answering, the wall keeps showing the last plan it had, and planning waits until Mealie is back. Switching back to **Home Screens** brings back the plan you had before; nothing in it was changed while Mealie was in charge.

<!-- unreleased: the rest of 1.18 -->
### When phones open Mealie at another address {% #mealie-address-for-phones %}

Home Screens uses the server URL to talk to Mealie, and also for the links and QR codes that open a recipe or a list in Mealie. If Home Screens and Mealie run together in Docker, the server URL may be a container name such as `http://mealie:9000`, which a phone can't open. In the **Mealie** card, open **Phones open Mealie at a different address**, type the address you use on your phone (for example `http://192.168.1.20:9925` or `https://recipes.example.com`) and press **Save**. Links change to it within a couple of minutes. Leave it empty if your phones open Mealie at the server URL.
<!-- /unreleased -->

Mealie 2.0 or newer is needed. Only want the meals on your calendar? Mealie 3.29 and newer can share the meal plan as a calendar link, which you can add on the [Calendar page](/docs/calendars) like any other.

## Plan from the wall {% #plan-from-the-wall %}

On a touchscreen, anyone standing at the wall can put a recipe on the menu, with no phone and no typing. Turn on **Plan meals on the wall** in the settings of either Meal Planner module (it is on for a new one). There are two ways in:

- **From a recipe.** Open a recipe card (from the recipe book, a search or a planned meal) and tap **Put on the menu**. Pick the meal of the day, then tap a day: this week and next are shown, each day saying what is already on it. On a meal that is already planned the button reads **Change the menu**, and it is the way to move that meal to another day or take it off.
- **From a day.** In the week views, every meal your household plans shows a small plus while it is empty, even in a week that only has dinners so far, and the small planner's list view has **Plan a meal** on a day with nothing planned. Tap it and the recipe book opens for that day and meal; tap a recipe and it is planned.

<!-- unreleased: typed meals on the wall -->
Not every dinner has a recipe. **Without a recipe**, at the top when you plan from a day, has a button for each meal your family has typed before, like "Leftovers" or "Pizza night", the last one used first. A family that has not typed any yet starts with Leftovers, Eating out and Takeout. **Type a meal** opens a keyboard for something new, and a search that finds no recipe offers to put your words on the menu instead. Whatever you type for a main dish, on the wall, the phone or the computer, is remembered for next time. To take one off the list, open the picker on the phone and tap **Edit**. With Mealie, a meal without a recipe is saved in Mealie as a note, so you never need a blank recipe for it.

Plans change, too. Tap a meal that was typed in and the wall offers **Have something else** or **Take it off**. For a planned recipe, open it, tap **Change the menu**, then **Something else** and pick what to have instead. Its sides and serving time stay.
<!-- /unreleased -->

A free day is planned straight away. A day that already has a main dish asks first: **Swap it**, **Have both** or leave the day alone. A side, dessert or drink joins the meal that is already there (with Mealie, that is a recipe filed under your Side, Dessert or Drink category). Tapping the day a recipe is already on offers to take it off again. After every change there is an **Undo** for a few seconds.

<!-- unreleased: typed meals on the wall -->The wall plans today up to the end of next week. Making a new recipe and changing serving times stay on the phone.<!-- /unreleased --><!-- until released: typed meals on the wall -->The wall plans recipes only, for today up to the end of next week. Typing a meal like "Eating out", making a new recipe, and changing serving times stay on the phone.<!-- /until released -->

- If you plan in Home Screens, the recipe's ingredients are on that week's grocery list as soon as it is planned, like any planned meal.
- If you plan with Mealie, the meal goes into Mealie's plan, and the wall offers **Add ingredients to the shopping list**, which puts them on the list your family shops from.
- With Mealie connected but the plan kept in Home Screens, the recipe book shows Mealie's recipes, and those cannot go on a Home Screens plan: their cards have no **Put on the menu** button. The plus on an empty meal opens your own saved meals instead.

To keep little hands from rearranging the week, tick **Changing the menu** under the [grown-up code](/docs/chores#what-kids-can-and-cannot-do) in **Settings > Family**. The wall then asks for the code before it plans, swaps or takes off a meal.

## Recipes on the wall

The **Recipe** view of the Full-Screen Meal Planner shows the next meal's recipe big enough to cook from: the ingredients and the numbered steps, from Mealie or from the ingredients and notes saved with a meal. A long recipe turns its pages by itself; on a touchscreen, **Next step** moves through the steps and keeps the screen from moving on while you cook.

On a touchscreen, tapping a meal can do more too (*Tap meal to open recipe* in the module's settings): **Show recipe card** opens the same recipe on a card over the wall, with a QR code to take it along on your phone when the meal has a recipe link. **Show QR code** shows just the code, and **Open recipe on display** opens a meal's recipe link right there; a meal with no link but with ingredients or notes opens the recipe card instead. A new meal planner opens the recipe card.

The recipe card is made for cooking along: tap an ingredient to tick it off as it goes in, and step through with **Next step** or tap a page's dot. Once you tick an ingredient or tap a step, the screen stays awake and the card stays open until an hour goes by with nobody touching it. A card nobody uses closes after 10 minutes.

### A recipe book on the wall

For a kitchen that cooks from the wall instead of a cookbook, the **Recipe book** view of the Full-Screen Meal Planner shows every recipe as a tile with its photo and cooking time. Chips across the top pick Favorites, Recently made, All, or one of your cookbooks or categories. Without Mealie the chips are your own filters (Favorites, the kinds of dish and your tags), and only those with a recipe behind them show; **Quick** means tagged quick or ready in half an hour or less, prep and cook together. Only saved meals with ingredients or notes are in the book, and the editor's panel for the Recipe book view says how many that is and names the ones without. Tap the search box and a keyboard comes up on the wall, in your household's language, and the words search the whole book; tap a recipe and it opens on the recipe card. To open the book from a small Meal Planner on another screen, use its **Open a screen** button (see [Open a screen](/docs/editor#open-a-screen)). On a touchscreen, the heart on each photo and on the recipe card makes the recipe a favorite, in Mealie when you use it. The tiles scroll with a finger and go back to the top on their own a minute later.

With Mealie connected the book is Mealie's recipes, even if you plan meals in Home Screens. Recipes added, changed or deleted in Mealie show up on the wall by themselves within a couple of minutes, once nobody is using the book; tap the chip that is already lit to see them right away. Without Mealie it is the meals in your library that have ingredients or notes, and a meal saved on a phone shows up within a few seconds. The small Meal Planner's **Recipe book** view lists the same recipes in a narrow column, and opens the whole book over the screen to search.

### Send a recipe to the wall from your phone

Searching is quickest on a phone. In Meals on the phone, every recipe in the **Library** has a wall button, and a planned meal's sheet has **Show on the wall**: the recipe opens on the wall picked at the top of the remote, on the same card you would get by tapping it there. With **Every wall** picked in a home with more than one wall, the phone asks which wall the first time and remembers your answer for recipes. Sent it to the wrong place? Tap **Take it down** in the message that follows.

## Next steps

- [Chores and rewards](/docs/chores): the other half of the family remote
- [On your phone](/docs/remote-control): timers, photos, and controlling the wall
- [Modules](/docs/modules#personal): the meal planner's views

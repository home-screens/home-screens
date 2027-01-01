import { describe, it, expect } from 'vitest';
import { LOCALES, FALLBACK_LOCALE } from '@/i18n/manifest';
import { BUILT_IN_NAMESPACES } from '@/i18n/types';
import { flatten, loadDict } from './helpers/dict';
import { getAllModuleDefinitions } from '@/lib/module-registry';

/**
 * Untranslated-value ratchet: the third side of the parity guarantee.
 *
 * `locale-parity.test.ts` catches orphan keys and
 * `dictionary-completeness.test.ts` catches missing keys, but both compare
 * *key sets* only. A locale seeded by copying `en-US/*.json` and translating
 * incrementally passes both at 0% translated: which is exactly how da-DK
 * shipped 2,743 verbatim-English strings while both ratchets stayed green.
 *
 * This file compares *values*: a locale entry byte-identical to its en-US
 * source is presumed untranslated. Two escape hatches keep that presumption
 * honest:
 *
 *  - `SHARED_UNTRANSLATABLE`: entries that are correctly identical in every
 *    locale: brand names (NASA, Immich, Todoist), technical tokens (URL, TTL,
 *    DHCP, SHA-256), units, and templates that are pure interpolation
 *    (`{name} ({id})`). These never count against any locale.
 *  - `BUDGETS`: per-locale allowance for the remaining long tail, which is a
 *    mix of real gaps and words that happen to be spelled the same in that
 *    language ("Horizontal" in es/fr/pt, "Tickets" in de/nl). Budgets may only
 *    go down; `translation-coverage` fails both when a locale regresses past
 *    its budget and when a budget has gone stale after an improvement.
 */

/** Correctly identical in every locale: brand names, tokens, units, pure interpolation. */
const SHARED_UNTRANSLATABLE: ReadonlySet<string> = new Set([
  // The two temperature scales are named after people: the same word in most of the shipped languages.
  'core|setup.place.fahrenheit',
  'core|setup.place.celsius',
  // The subscription's name.
  'core|settingsPages.remoteAccess',
  'editor|settings.dataPage.plus.tile.name',
  // "note" and "notes" are the French and Danish words too.
  'remote|savedNotes.scrapbook.count',
  // Polaroid is the camera's own name, and "collage" is the word in most of the shipped languages.
  'editor|configSections.pictureFrame.framePolaroid',
  'editor|configSections.fullscreen-photo.modeCollage',
  // Docker is a product name.
  'editor|settings.systemPage.version.dockerBadge',
  // Standings column headings that stay the US abbreviations everywhere:
  // win percentage, games back and last ten are only drawn for US leagues.
  'modules|standings.columns.pct',
  'modules|standings.columns.gamesBack',
  'modules|standings.columns.last10',
  // The wall keyboard's key back to the letters reads "abc" on phone
  // keyboards in every shipped language.
  'modules|wallKeyboard.lettersKey',
  // The one-word answer to a notice: "OK" is the everyday word in every
  // shipped language.
  'core|actions.ok',
  // Apple's product name, which every shipped language keeps as-is (the
  // three choices beneath it are translated words).
  'editor|common.livePhotos',
    // Rows main added while the photo-source branch was open.
    'editor|backgroundPicker.sourcesGroup',
  // The product name, rendered as the watermark's eyebrow on an empty display.
  'core|emptyDisplay.eyebrow',
  // The photo credit is two names and a slash ("Ana Ruiz / Unsplash"), the
  // smallest wording the Unsplash API guidelines accept; no word to translate.
  'modules|photo-slideshow.photoCredit',
  // Unit abbreviations on the paused pill's countdown ("4 min", "45 s").
  'core|pagination.minutes',
  // The same abbreviations on the calendar's add and change forms ("30 min",
  // "1 h 30 min"), and a line that is only its two slots ("4:00 PM · 2 hours").
  'modules|calendar.eventForm.minutes',
  'modules|calendar.eventForm.hoursMinutes',
  'modules|calendar.eventForm.length30',
  'modules|calendar.eventForm.endsLength',
  'remote|calendarTab.form.minutes',
  'remote|calendarTab.form.hoursMinutes',
  'editor|settings.calendarPage.adding.length30',
  // Product names over the two groups of calendars in Settings > Calendar.
  'editor|settings.calendarPage.adding.groupGoogle',
  'editor|settings.calendarPage.adding.groupICloud',
  'core|pagination.seconds',
  // Unit abbreviations beside the timer's plus and minus, on its preset
  // buttons, and in the editor's list of lengths ("{minutes} min").
  'core|timer.oneMinute',
  'modules|quick-timer.unit',
  'editor|configSections.quick-timer.minutesShort',
  'core|meal.tags.snack',
  'editor|accentColorPicker.presets.cyan',
  'editor|accentColorPicker.presets.orange',
  'editor|accentColorPicker.presets.pink',
  // "Beta" is the same software term in every shipped language; the update
  // choice's other labels are translated words.
  'editor|settings.systemPage.channel.beta.label',
  // Brand names of the rotation sources, spelled the same everywhere.
  // Brand names of the sidebar footer's community links, spelled the same everywhere.
  'editor|settings.sidebar.github',
  'editor|settings.sidebar.discord',
  // Brand and product names on the Mealie card and the Meals page's
  // "Your meal plan lives in" choice, spelled the same everywhere.
  'editor|settings.integrationsPage.mealie.name',
  'editor|settings.mealsPage.planSource.homeScreens',
  'editor|settings.mealsPage.planSource.mealie',
  // "{minutes} min", the unit on a dish's time in the meal planner window.
  'editor|mealPlannerModal.time.minutes',
  // The phone's "Your meal plan lives in" choice: the two apps' names.
  'remote|mealsSettings.planSource.homeScreens',
  'remote|mealsSettings.planSource.mealie',
  // "{slot}, {date}": the meal sheet's spoken name, two interpolated pieces.
  'remote|mealSheet.ariaLabel',
  // "{name}, {slot}, {day}": a planned cell's spoken name in the planner window.
  'editor|mealPlannerModal.weekGrid.mealCellAriaLabel',
  'editor|canvas.zoomPercent',
  // "{days}, {time}": punctuation around two interpolated fragments.
  'editor|scheduleEditor.summary.short',
  // "{screens} · {when}": the profile card's collapsed summary is the screen
  // count and the schedule, both already localized, joined by a separator.
  'editor|settings.profilesPage.card.summaryScheduled',
  // "{name} ({count})": an opener already named and localized, with how many.
  'editor|screenSettings.openerNameCount',
  'editor|configSections.calendar.googleCalendar',
  'editor|configSections.calendar.googleCalendarNumbered',
  'editor|configSections.clock.elapsedFormat',
  'editor|configSections.clock.precisionAuto',
  'editor|configSections.countdown.format',
  'editor|configSections.countdown.precisionAuto',
  'editor|configSections.display-control.layout',
  'editor|configSections.display-control.layoutPanel',
  // "Dock" is the Mac's word for it in every shipped language.
  'editor|configSections.display-control.layoutDock',
  'editor|configSections.fullscreen-calendar.anchorWeekend',
  'editor|configSections.fullscreen-calendar.googleCalendar',
  'editor|configSections.fullscreen-calendar.googleCalendarNumbered',
  'editor|configSections.fullscreen-calendar.viewAgenda',
  'editor|configSections.fullscreen-photo.transitionZoom',
  'editor|configSections.fullscreen-weather.mapStyleStandard',
  // The card is named by the one word for wind, which German and Dutch spell as English does.
  'editor|configSections.fullscreen-weather.cardWind',
  'editor|configSections.fullscreen-weather.viewPanorama',
  'editor|configSections.icon.animation',
  'editor|configSections.iframe.url',
  'editor|configSections.image.tabUrl',
  'editor|configSections.multi-month.layout',
  'editor|configSections.news.addCustomPlaceholder',
  'editor|configSections.news.addKind.reddit',
  'editor|configSections.news.addRedditPlaceholder',
  'editor|configSections.news.addYoutubePlaceholder',
  'editor|configSections.news.sourceReddit',
  'editor|configSections.qr-code.authWEP',
  'editor|configSections.qr-code.authWPA',
  'editor|configSections.qr-code.dataUrlOrTextPlaceholder',
  'editor|configSections.rain-map.styleStandard',
  'editor|configSections.rain-map.zoom',
  'editor|configSections.shape.amplitude',
  'editor|configSections.shape.orientationDiagonal',
  'editor|configSections.shape.viewPolygon',
  'editor|configSections.shape.viewZigzag',
  'editor|configSections.text.effectOptions.neon',
  'editor|configSections.text.interval',
  'editor|configSections.text.markdown',
  'editor|configSections.text.revealOptions.zoom',
  'editor|configSections.text.sections.layout',
  'editor|configSections.text.wrapOptions.normal',
  'editor|configSections.todoist.groupBy.label',
  'editor|configSections.video.chooseVideo',
  'editor|configSections.video.tabUrl',
  'editor|configSections.weather.providers.openweathermap',
  'editor|configSections.weather.providers.pirateweather',
  'editor|configSections.weather.providers.weatherapi',
  'editor|fields.rotation',
  // A loanword in every shipped locale but French, and a brand name.
  'editor|iconPicker.tabEmoji',
  'editor|iconPicker.tabFontAwesome',
  'editor|imageBrowserModal.uploadMediaButton',
  'editor|imageBrowserModal.videoCountSingular',
  'editor|installFromUrlModal.pluginFallbackName',
  'editor|layoutImportModal.countsLine',
  'editor|mealPlannerModal.detail.minPlaceholder',
  'editor|mealPlannerModal.detail.recipeUrlPlaceholder',
  'editor|mealPlannerModal.detail.tagsLabel',
  'editor|modulePalette.pluginBadge',
  // "{used} / {max}": the length counter in the editor's notes window, pure interpolation.
  'editor|notesBoardModal.counter',
  'editor|page.toolbar.pluginsButton',
  'editor|propertyPanel.fields.x',
  'editor|propertyPanel.fields.y',
  'editor|registry.types.todoist',
  'editor|registry.types.video',
  'editor|scheduleEditor.statusTitle',
  'editor|screenSettings.inheritsHintValue',
  'editor|screenTabs.secondsSuffix',
  'editor|screenTabs.stickyBadge',
  // Keyboard key cap shown in the screen search popover; "esc" is the printed key name everywhere.
  'editor|screenSearch.keys.escape',
  'editor|settings.automationPage.displayPicker.optionLabel',
  'editor|settings.backlinkBanner.multiDisplayLabel',
  'editor|settings.calendarPage.google.googleCloudConsoleLink',
  'editor|settings.calendarPage.google.heading',
  'editor|settings.dataPage.configBackups.download',
  'editor|settings.dataPage.autoBackup.copies.download',
  // The radio label is the name storage boxes print in their own settings ("WebDAV"), the same in every language.
  'editor|settings.dataPage.autoBackup.folder.kindWebdav',
  'editor|settings.defaultDisplayPage.fields.cursorHideValue',
  'editor|settings.defaultDisplayPage.fields.pauseTimeoutSeconds',
  'editor|settings.defaultDisplayPage.fields.transitionDurationValue',
  'editor|settings.defaultDisplayPage.transitionOptions.zoom',
  'editor|settings.displaysIndex.breadcrumb',
  'editor|settings.displaysIndex.formIdLabel',
  'editor|settings.displaysIndex.rotationDegrees',
  'editor|settings.displaysIndex.rotationNormal',
  'editor|settings.displaysIndex.statusOffline',
  'editor|settings.displaysIndex.statusOnline',
  'editor|settings.header.backToEditor',
  'editor|settings.header.theme.system',
  'editor|settings.integrationsPage.google.name',
  'editor|settings.integrationsPage.immich.name',
  'editor|settings.integrationsPage.microsoft.name',
  'editor|settings.integrationsPage.todoist.name',
  'editor|settings.integrationsPage.tomtom.name',
  'editor|settings.integrationsPage.unsplash.name',
  'editor|settings.networkPage.diagnostics.host.gatewayLabel',
  'editor|settings.networkPage.diagnostics.host.internetLabel',
  'editor|settings.networkPage.diagnostics.host.latencyMs',
  'editor|settings.networkPage.diagnostics.host.latencyUnderOneMs',
  'editor|settings.networkPage.hostname.placeholder',
  'editor|settings.networkPage.interface.addressing.dhcp',
  'editor|settings.networkPage.interface.signalLabel',
  'editor|settings.networkPage.interface.state.connectedWithAddress',
  'editor|settings.networkPage.interface.type.ethernet',
  'editor|settings.networkPage.interface.type.wifi',
  'editor|settings.networkPage.interface.type.wifiUsb',
  'editor|settings.networkPage.ipSettings.gatewayLabel',
  'editor|settings.networkPage.ipSettings.method.auto',
  'editor|settings.networkPage.wifiScan.scanButton',
  'editor|settings.networkPage.wifiScan.scanCooldownButton',
  'editor|settings.perDisplayPage.header.statusOffline',
  'editor|settings.perDisplayPage.header.statusOnline',
  'editor|settings.perDisplayPage.overview.transitionLabels.zoom',
  'editor|settings.pluginInstallPreview.sha256Heading',
  'editor|settings.pluginInstallPreview.versionPrefix',
  'editor|settings.pluginStorePanel.beta.badge',
  'editor|settings.pluginStorePanel.developer.devBadge',
  'editor|settings.pluginStorePanel.developer.tipsHeading',
  'editor|settings.pluginStorePanel.title',
  'editor|settings.profilesPage.displayPicker.optionLabel',
  'editor|settings.rulesPage.displayPicker.optionLabel',
  'editor|settings.securityPage.ipAllowlist.ipv4Warning.linkLocal',
  'editor|settings.securityPage.ipAllowlist.lockedOutHintCode',
  'editor|settings.sharedStatePage.displayPicker.optionLabel',
  'editor|settings.sidebar.displays',
  'core|settingsPages.displays',
  'core|settingsPages.stats',
  'editor|settings.statsSection.browser',
  'editor|settings.statsSection.cacheTtl',
  'editor|settings.statsSection.cacheUrl',
  'editor|settings.statsSection.deviceMemoryGb',
  'editor|settings.statsSection.offline',
  'editor|settings.statsSection.platform',
  'editor|settings.statsSection.serverTitle',
  'editor|settings.statsSection.throttleOk',
  'editor|settings.systemPage.version.heading',
  'editor|settings.weatherPage.providerCard.testButton',
  'editor|upgradeModal.console.live',
  'editor|visibilityConditions.matchLabel',
  'editor|visibilityConditions.providerHealthNote',
  'editor|visibilityConditions.statusTitle',
  'editor|visibilityConditions.valuePlaceholder',
  'modules|affirmations.categories.motivational',
  'modules|air-quality.pollutants.o3',
  'modules|air-quality.pollutants.pm10',
  'modules|air-quality.pollutants.pm25',
  'modules|calendar.viewLabels.agenda',
  'modules|chore-chart.iconLabels.apple',
  'modules|chore-chart.iconLabels.baby',
  'modules|chore-chart.iconLabels.circle-dollar-sign',
  'modules|chore-chart.iconLabels.circle-user',
  'modules|chore-chart.iconLabels.pizza',
  'modules|chore-chart.iconLabels.popcorn',
  'modules|chore-chart.iconLabels.spray-can',
  'modules|chore-chart.iconLabels.tent',
  'modules|chore-chart.iconLabels.timer',
  'modules|chore-chart.iconLabels.toilet',
  'modules|chore-chart.iconLabels.tv',
  'modules|chore-chart.iconLabels.user',
  'modules|chore-chart.iconLabels.user-round',
  'modules|chore-chart.iconLabels.wifi',
  'modules|clock.barHoursLabel',
  'modules|clock.barMinutesLabel',
  'modules|clock.barSecondsLabel',
  'modules|clock.binaryHoursLabel',
  'modules|clock.binaryMinutesLabel',
  'modules|clock.binarySecondsLabel',
  'modules|countdown.unitMinutes',
  'modules|crypto.headers.percent',
  'modules|fullscreen-calendar.freeTime.hours',
  'modules|fullscreen-calendar.freeTime.minutes',
  'modules|fullscreen-calendar.viewLabels.agenda',
  'modules|fullscreen-chore-chart.weeklyTicketsValue',
  'modules|fullscreen-weather.cards.wind',
  'modules|fullscreen-weather.nowcast.minutes',
  'modules|fullscreen-weather.stats.wind',
  'modules|garbage-day.frequency.weekly',
  'modules|meal-planner.recipe.batchTimes',
  'modules|meal-planner.time.minutes',
  'modules|meal-planner.time.minutesShort',
  'modules|stock-ticker.headers.symbol',
  'modules|todoist.priority.normal',
  'modules|traffic.unitMin',
  'modules|weather.alertCount',
  'modules|weather.tableHeaders.temp',
  'modules|weather.timeline.minutes15',
  'modules|weather.timeline.minutes30',
  'modules|weather.timeline.minutes45',
  'modules|weather.timeline.minutes60',
  'remote|alertSender.duration10s',
  'remote|alertSender.duration1Min',
  'remote|alertSender.duration30s',
  'remote|alertSender.duration5Min',
  'remote|alertSender.typeInfo',
  'remote|choresManage.choreForm.rotationLabel',
  'remote|choresTab.memberAriaLabel',
  'remote|mealForm.minPlaceholder',
  'remote|mealForm.recipeUrlPlaceholder',
  'remote|mealForm.tagsLabel',
  // "{slot} · {day}": pure interpolation, nothing to translate.
  'remote|mealsPlan.picker.subtitle',
  // "{used} / {max}": the note length counter, pure interpolation.
  'remote|notes.counter',
  'remote|settingsSheet.data.heading',
  'remote|settingsSheet.system.heading',
  'remote|settingsSheet.theme.system',
  'remote|timers.pause',
  'remote|timers.start',
  'remote|timers.stop',
  // The wall's timer buttons and Timers sheet say the same words as the phone.
  'core|timer.pause',
  'core|timer.stop',
  'modules|display-control.start',
  // The wall's photo buttons say "Pause" the way the timer buttons do.
  'modules|photoControls.pause',
  // Photo sources: product and planet names, the same in every language.
  'editor|photoSources.kinds.immich',
  'editor|photoSources.kinds.onedrive',
  'editor|photoSources.kinds.unsplash',
  'editor|photoSources.picker.tabs.immich',
  'editor|photoSources.picker.tabs.unsplash',
  'editor|photoSources.picker.tabs.nasa',
  // Museum and painter names, and the "Louvre Museum (museum)" template.
  'editor|photoSources.art.artistPlaceholder',
  // A shape and how many paintings have it: only the two values and brackets.
  'editor|photoSources.art.shapeCount',
  'editor|photoSources.art.picker.ideas.louvre',
  'editor|photoSources.art.picker.ideas.rijksmuseum',
  'editor|photoSources.art.picker.ideas.vanGogh',
  'editor|photoSources.art.picker.matchItem',
  // System Health: the product name, a pure "{name}: {concern}" pattern, the
  // "OK" a power column shows (as throttleOk), and the two unit names.
  'modules|system-health.homeScreens',
  'modules|system-health.displays.nameConcern',
  'modules|system-health.power.okShort',
  'editor|configSections.system-health.units.celsius',
  'editor|configSections.system-health.units.fahrenheit',
]);

/**
 * Per-locale: words this language genuinely spells the same as English.
 * "Horizontal"/"Vertical" in es/fr/pt, "Ticket(s)" everywhere (every locale
 * deliberately adopted the loanword: see `chore-chart.totalTickets`),
 * "Canvas"/"Blur"/"Screensaver" in nl, "six" in fr, "zero" in pt. Each entry
 * was checked against how the same concept is worded elsewhere in that
 * locale's own files; anything internally inconsistent was translated instead.
 */
const LOCALE_UNTRANSLATABLE: Readonly<Record<string, ReadonlySet<string>>> = {
  'da-DK': new Set([
    // "Person" is the same word in this language (what a camera alert says it saw).
    'core|alerts.seen.person',
    // System Health's "Normal" is the Danish word too.
    'modules|system-health.temperature.normal',
    // Danish calls the device "display" in the editor; "skærm" is a rotating screen.
    'editor|settings.sharedStatePage.displayPicker.label',
    'editor|settings.statsSection.displayTitle',
    // "min" is the Danish minute abbreviation too (the timer's buttons and lengths).
    'core|timer.minutesShort',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'remote|timers.addMinute',
    'remote|timers.minUnit',
    'remote|timers.minutesShort',
    // "Pen" and "Orange" are the same words in Danish (the drawing sheet's pens).
    'modules|notes.draw.pen',
    'modules|notes.draw.inks.orange',
    // Standings column abbreviations, the 7D chart caption and "Final": the
    // short form this language uses is the English one.
    'modules|crypto.chartLabels.week',
    'modules|standings.columns.overtime',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.pointsAgainst',
    'modules|standings.columns.diff',
    // Compass letters that are the same in this language (north is N everywhere).
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.s',
    // Art labels that read the same in this language.
    'editor|photoSources.art.picker.matchTypes.museum',
    // "Dessert" is the Danish word too (a meal's course, a kind of dish).
    'modules|meal-planner.courses.dessert',
    'core|meal.kind.dessert',
    // "Bonus" is the same word in this language (the ticket history's bonus line).
    'remote|rewardsView.tickets.bonusLine',
    // "Bonus" is the same word in this language (bonus chores).
    'modules|chore-chart.bonus.heading',
    'modules|chore-chart.choreForm.kindBonus',
    // "Person" is the same word in Danish (a label beside an icon's use).
    'core|customIcons.kinds.person',
    // "Person" is the same word in Danish (who a reward is for).
    'remote|rewardsView.manage.memberCountSingular',
    // Wall names that are the same word in Danish.
    'editor|backgroundPicker.starters.pattern-diagonal',
    'editor|backgroundPicker.starters.sand',
    'core|launcher.editor.title',
    // "Halloween" is the same word in this language.
    'editor|configSections.calendarRules.artNames.halloween',
    // "Person" is the same word in this language.
    'editor|configSections.fullscreen-chore-chart.layoutByPerson',
    'editor|configSections.financial.symbolLabel',
    // '1D' / '5D' chart captions: day = día / dag / dia / dag, so the letter matches en-US
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'editor|propertyPanel.fields.h',
    'editor|settings.integrationsPage.microsoft.clientIdLabel',
    // "Upload" is the same word in Danish (media page).
    'editor|settings.mediaPage.upload',
    'editor|settings.defaultDisplayPage.themeNames.obsidian',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|fullscreen-calendar.am',
    'modules|fullscreen-calendar.pm',
    'modules|video.name',
    // "Offline" is the standard word in Danish.
    'remote|displayHero.stateOffline',
    // "Video" is the same word here (the phone's photo viewer and tile labels).
    'remote|photosTab.videoLabel',
    'remote|photosTab.viewer.videoDetails',
    // "Whiteboard" and "Layouts" are the everyday Danish words too (the notes views and their picker heading).
    'editor|configSections.notes.viewWhiteboard',
    // The same word again, as a look for downloaded drawings.
    'core|savedNotes.looks.marker',
    'editor|configSections.notes.groupLayouts',
    // Photo sources: the same words in this language.
    'editor|photoSources.immich.album',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.saturn',
    'editor|photoSources.nasa.ideas.jupiter',
    // The English is now sentence case, so this language's own words match it.
    'editor|configSections.video.uploadVideo',
  ]),
  'de-DE': new Set([
    // "Name" is the German word too (the box a person's name is typed in during setup).
    'core|setup.people.placeholder',
    // "Person" is the same word in this language (what a camera alert says it saw).
    'core|alerts.seen.person',
    // System Health: Normal, Warm, Thermometer and Computer are German words too.
    'modules|system-health.temperature.normal',
    'modules|system-health.temperature.warm',
    'editor|configSections.system-health.views.thermometer',
    'editor|configSections.system-health.computer',
    // "Orange" is the same word in German (a pen colour on the drawing sheet).
    'modules|notes.draw.inks.orange',
    // The calendar apps by their own names, as this language already writes them.
    'remote|calendarTab.appleCalendar',
    // Standings column abbreviations, the 7D chart caption and "Final": the
    // short form this language uses is the English one.
    'modules|standings.columns.overtime',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.pointsAgainst',
    'modules|standings.columns.diff',
    // Compass letters that are the same in this language (north is N everywhere).
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.s',
    'modules|fullscreen-weather.compass.w',
    // Art labels that read the same in this language: "Gold" is the German word too (a picture frame).
    'editor|photoSources.art.frames.gold',
    // "Bonus" is the same word in this language (the ticket history's bonus line).
    'remote|rewardsView.tickets.bonusLine',
    // "Bonus" is the same word in this language (bonus chores).
    'modules|chore-chart.bonus.heading',
    'modules|chore-chart.choreForm.kindBonus',
    // "Name", "Person" and "Routine" are the same words in German.
    'core|customIcons.review.nameLabel',
    'core|customIcons.kinds.person',
    'core|customIcons.kinds.routine',
    // "In {group}": the preposition "in" is the same word in this language.
    'modules|chore-chart.choreForm.groupMemberNote',
    // "(optional)" is the German word too.
    'editor|timetableModal.dates.optional',
    // 'Name' is the German word too
    'editor|todoListModal.nameLabel',
    // Wall names that are the same word in German.
    'editor|backgroundPicker.starters.pattern-diagonal',
    'editor|backgroundPicker.starters.sand',
    'core|launcher.editor.title',
    // "Person" is the same word in this language.
    'editor|configSections.fullscreen-chore-chart.layoutByPerson',
    'core|launcher.display.title',
    'core|actions.name',
    'core|meal.tags.meal-prep',
    'core|meal.tags.vegan',
    'editor|choreChartModal.choreForm.ticketsLabel',
    // "Halloween" is the same word in this language.
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.countdown.namePlaceholder',
    'editor|configSections.display-control.layoutPad',
    'editor|configSections.financial.symbolLabel',
    'editor|configSections.greeting.name',
    'editor|configSections.icon.flipHorizontal',
    'editor|configSections.shape.orientationHorizontal',
    'editor|configSections.sports.viewTicker',
    'editor|configSections.standings.viewConference',
    'editor|configSections.text.orientationOptions.horizontal',
    'editor|configSections.todoist.viewModes.board',
    'editor|layoutExportModal.nameLabel',
    'editor|layoutImportModal.visualSummary',
    'editor|mealPlannerModal.detail.nameLabel',
    'editor|propertyPanel.fields.h',
    'editor|propertyPanel.fields.w',
    'editor|propertyPanel.sections.position',
    'editor|propertyPanel.sections.text',
    'editor|registry.types.countdown',
    'editor|registry.types.text',
    'editor|settings.alertFormFields.positionLabel',
    'editor|settings.displaysIndex.formNameLabel',
    'editor|settings.integrationsPage.microsoft.clientIdLabel',
    // "Videos" and "Name" are the German words too (media page).
    'editor|settings.mediaPage.videos',
    'editor|settings.mediaPage.sortName',
    'editor|settings.networkPage.hostname.heading',
    'editor|settings.perDisplayPage.overview.transitionLabels.crossfade',
    'editor|settings.pluginAuth.garmin.mfaPlaceholder',
    'editor|settings.pluginStorePanel.community.label',
    'editor|settings.pluginStorePanel.tabs.updates',
    'editor|settings.sharedStatePage.displayPicker.label',
    'editor|settings.statsSection.hostname',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.systemPage.version.branchLabel',
    'editor|settings.weatherPage.imperialOption',
    'modules|affirmations.categories.affirmations',
    'modules|chore-chart.iconLabels.drama',
    'modules|chore-chart.iconLabels.gamepad-2',
    'modules|chore-chart.iconLabels.party-popper',
    'modules|chore-chart.iconLabels.puzzle',
    'modules|chore-chart.iconLabels.sticker',
    'modules|chore-chart.iconLabels.ticket',
    'modules|countdown.name',
    'modules|meal-planner.slotShort.snack',
    'modules|meal-planner.slots.snack',
    'modules|video.name',
    'modules|weather.tableHeaders.wind',
    'remote|alertSender.titlePlaceholder',
    'remote|backupReminder.backupButton',
    'remote|choresManage.choreForm.nameLabel',
    'remote|choresManage.choreForm.ticketsLabel',
    // "Offline" is the standard word in German.
    'remote|displayHero.stateOffline',
    // "Details" is the standard word in German.
    'editor|settings.shared.secretField.detailsToggle',
    'editor|settings.defaultDisplayPage.themeNames.obsidian',
    'editor|upgradeModal.errors.details',
    'remote|mealForm.ingredientNamePlaceholder',
    'remote|mealsTab.subNav.plan',
    'remote|rewardForm.nameLabel',
    'remote|settingsSheet.system.hostLabel',
    'remote|timers.routineName',
    // "Video" is the same word here (the phone's photo viewer and tile labels).
    'remote|photosTab.videoLabel',
    'remote|photosTab.viewer.videoDetails',
    // "Whiteboard", "Letterboard" and "Layouts" are the everyday German words too (the notes views and their picker heading).
    'editor|configSections.notes.viewWhiteboard',
    // The same word again, as a look for downloaded drawings.
    'core|savedNotes.looks.marker',
    'editor|configSections.notes.viewLetterboard',
    'editor|configSections.notes.groupLayouts',
    // Photo sources: the same words in this language.
    'editor|photoSources.immich.album',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.saturn',
    'editor|photoSources.nasa.ideas.jupiter',
    // The English is now sentence case, so this language's own words match it.
    'editor|configSections.date.viewBanner',
  ]),
  'es-ES': new Set([
    // "Animal" is the same word in this language (what a camera alert says it saw).
    'core|alerts.seen.animal',
    // System Health's "Normal" is the Spanish word too.
    'modules|system-health.temperature.normal',
    // "Color" is the same word in Spanish (the label over the drawing sheet's pens).
    'modules|notes.draw.color',
    // The calendar apps by their own names, as this language already writes them.
    'remote|calendarTab.googleCalendar',
    'remote|calendarTab.appleCalendar',
    // Standings column abbreviations, the 7D chart caption and "Final": the
    // short form this language uses is the English one.
    'modules|sports.final',
    'modules|crypto.chartLabels.week',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.points',
    // Compass letters that are the same in this language (north is N everywhere).
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.e',
    'modules|fullscreen-weather.compass.s',
    // Triple is the Spanish word too (a triple batch).
    'modules|meal-planner.recipe.batchTriple',
    // "tickets" is the loanword this locale uses (the adjust sheet's unit label).
    'remote|rewardsView.adjust.ticketsLabel',
    // 'Color' is the Spanish word too
    'core|family.color',
    // "{key}: no" is the Spanish "no" as well.
    'editor|conditionSummary.isNo',
    'remote|lists.colourSwatch',
    'editor|settings.calendarPage.swatches.slot',
    'modules|calendar.calendarsSheet.color',
    'remote|lists.listSheet.colourLabel',
    // "Diagonal" is the same word in Spanish.
    'editor|backgroundPicker.starters.pattern-diagonal',
    'core|launcher.editor.title',
    // '1D' / '5D' chart captions: day = día / dag / dia / dag, so the letter matches en-US
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'core|actions.color',
    'core|timer.minutesShort',
    'editor|choreChartModal.choreForm.ticketsLabel',
    'modules|chore-chart.choreSummary.ticketCountPlural',
    'modules|chore-chart.choreSummary.ticketCountSingular',
    'editor|configSections.affirmations.categoryMindfulness',
    // "Halloween" is the same word in this language.
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.icon.flipHorizontal',
    'editor|configSections.icon.flipVertical',
    'editor|configSections.shape.orientationHorizontal',
    'editor|configSections.shape.orientationVertical',
    'editor|configSections.sports.viewTicker',
    'editor|configSections.text.orientationOptions.horizontal',
    'editor|configSections.text.orientationOptions.vertical',
    'editor|configSections.weather.iconSets.color',
    'editor|fields.color',
    'editor|backgroundPicker.shadeColorLabel',
    'editor|mealPlannerModal.library.filters.favorites',
    'editor|registry.categories.personal',
    'editor|settings.networkPage.interfaces.heading',
    'editor|settings.statsSection.sourceHub',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.systemPage.changelog.heading',
    'editor|settings.weatherPage.imperialOption',
    'modules|chore-chart.iconLabels.chef-hat',
    'modules|chore-chart.ticketsCount',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|fullscreen-calendar.am',
    'modules|fullscreen-calendar.pm',
    'modules|fullscreen-chore-chart.rewardsStore.redemptionCost',
    'modules|fullscreen-chore-chart.rewardsStore.rewardCost',
    'modules|fullscreen-chore-chart.ticketCount',
    'modules|fullscreen-chore-chart.rewardHistory.ticketsUnit',
    'modules|fullscreen-chore-chart.ticketsCount',
    'modules|weather.tableHeaders.humidity',
    'remote|choresManage.choreForm.ticketsLabel',
    'remote|choresTab.ticketCountPlural',
    'remote|choresTab.ticketCountSingular',
    'remote|mobileColorPicker.colorLabel',
    'remote|rewardForm.visible',
    'remote|rewardsView.ticketCountPlural',
    'remote|rewardsView.ticketCountSingular',
    'remote|settingsSheet.system.hostLabel',
    'remote|tabs.control',
    'remote|timers.addMinute',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'remote|timers.minUnit',
    'remote|timers.minutesShort',
    // "Total" is what a Spanish till receipt prints (the notes Receipt view).
    'modules|notes.receiptTotal',
    // Photo sources: the same words in this language.
    'editor|photoSources.nasa.ideas.aurora',
    'editor|photoSources.picker.tabs.library',
    'editor|photoSources.picker.ideas',
    // The English is now sentence case, so this language's own words match it.
    'core|meal.tags.meal-prep',
    'editor|configSections.date.viewBanner',
    // "Display" is this language's word for one of the editor's displays,
    // as on the Displays page.
    'editor|settings.sharedStatePage.displayPicker.label',
    'editor|settings.statsSection.displayTitle',
  ]),
  'fr-FR': new Set([
    // "Animal" is the same word in this language (what a camera alert says it saw).
    'core|alerts.seen.animal',
    // System Health: Normal, minute(s) and Compact are French words too.
    'modules|system-health.temperature.normal',
    'modules|system-health.uptimeUnit.minutes.one',
    'modules|system-health.uptimeUnit.minutes.other',
    'editor|configSections.system-health.views.compact',
    // "module" and "modules" are the French words too (how much is in an earlier save).
    'editor|settings.dataPage.earlierSaves.modules',
    // "Orange" is the same word in French (a pen colour on the drawing sheet).
    'modules|notes.draw.inks.orange',
    // Standings column abbreviations, the 7D chart caption and "Final": the
    // short form this language uses is the English one.
    'modules|standings.columns.diff',
    'modules|standings.columns.points',
    // Compass letters that are the same in this language (north is N everywhere).
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.e',
    'modules|fullscreen-weather.compass.s',
    // "Photos" is the French word too (the name of a photo screen made from the Open button section).
    'editor|propertyPanel.openButton.twinScreenName.fullscreen-photo',
    // Art labels that read the same in this language.
    'editor|photoSources.art.picker.matchTypes.movement',
    // Sources and Collection(s) are the French words too (the background sources).
    'editor|backgroundPicker.sourcesGroup',
    'editor|photoSources.modes.collections',
    'editor|photoSources.unsplash.collectionLabel',
    // Rows main added while the photo-source branch was open.
    'modules|meal-planner.recipeBook.filters.dessert',
    // Saturation is the French word too (the background effect).
    'editor|backgroundPicker.effectsSaturationLabel',
    // Double and Triple are the French words too (a double batch).
    'modules|meal-planner.recipe.batchDouble',
    'modules|meal-planner.recipe.batchTriple',
    // "Desserts" is the French plural too (the meal picker's course heading, the library filter).
    'editor|mealPlannerModal.picker.groupHeading.dessert',
    'remote|mealPicker.savedAs.dessert',
    'editor|mealPlannerModal.library.filters.dessert',
    'remote|mealsTab.library.filters.dessert',
    // "Dessert" is the French word for a meal's dessert course and kind of dish.
    'modules|meal-planner.courses.dessert',
    'core|meal.kind.dessert',
    // "Notes" is the French word too (the wall recipe's Notes card, as on the phone's meal form).
    'modules|meal-planner.recipe.notes',
    // "Bonus", "tickets" and "Simple" are the same words in this language.
    'remote|rewardsView.tickets.bonusLine',
    'remote|rewardsView.adjust.ticketsLabel',
    'editor|configSections.fullscreen-chore-chart.celebrationSimple',
    // "Conditions" is the same word in French (the Weather module's Conditions view).
    'editor|configSections.fullscreen-weather.viewConditions',
    // "Bonus" is the same word in this language (bonus chores).
    'modules|chore-chart.bonus.heading',
    'modules|chore-chart.choreForm.kindBonus',
    // "Routine" is the same word in French.
    'core|customIcons.kinds.routine',
    // "Dates" is the French word too.
    'editor|timetableModal.tabs.dates',
    // 'Focus' and 'Compact' are the French words too
    'editor|configSections.todo.viewFocus',
    'editor|configSections.todo.viewCompact',
    'core|timer.minutesShort',
    'editor|backgroundPicker.intervals.minutes',
    'editor|choreChartModal.choreForm.dateLabel',
    'editor|choreChartModal.choreForm.ticketsLabel',
    'modules|chore-chart.choreSummary.ticketCountPlural',
    'modules|chore-chart.choreSummary.ticketCountSingular',
    'editor|common.orientation',
    'editor|configSections.affirmations.categoryAffirmations',
    'editor|configSections.affirmations.categoryCompliments',
    'editor|configSections.calendar.sources',
    // "Halloween" is the same word in this language.
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.financial.viewCompact',
    'editor|configSections.fullscreen-calendar.sources',
    'editor|configSections.fullscreen-photo.mode',
    'editor|configSections.fullscreen-photo.photo',
    'editor|configSections.fullscreen-photo.transition',
    'editor|configSections.icon.flipHorizontal',
    'editor|configSections.icon.flipVertical',
    'editor|configSections.icon.style',
    'editor|backgroundPicker.shadeStyleLabel',
    'editor|configSections.news.viewCompact',
    'editor|configSections.photo-slideshow.transition',
    'editor|configSections.qr-code.mode',
    'editor|configSections.rain-map.latitude',
    'editor|configSections.rain-map.longitude',
    'editor|configSections.shape.direction',
    'editor|configSections.shape.orientation',
    'editor|configSections.shape.orientationHorizontal',
    'editor|configSections.shape.orientationVertical',
    'editor|configSections.shape.viewRectangle',
    'editor|configSections.shape.viewTriangle',
    'editor|configSections.standings.viewCompact',
    'editor|configSections.text.direction',
    'editor|configSections.text.gradientAngle',
    'editor|configSections.text.orientation',
    'editor|configSections.text.orientationOptions.horizontal',
    'editor|configSections.text.orientationOptions.vertical',
    'editor|configSections.weather.views.compact',
    'editor|imageBrowserModal.photoCountPlural',
    'editor|imageBrowserModal.photoCountSingular',
    'editor|layoutExportModal.moduleCountPlural',
    'editor|layoutExportModal.moduleCountSingular',
    'editor|layoutImportModal.moduleCountPlural',
    'editor|layoutImportModal.moduleCountSingular',
    'editor|layoutImportModal.screenPillPlural',
    'editor|layoutImportModal.screenPillSingular',
    'editor|mealPlannerModal.detail.notesLabel',
    'editor|mealPlannerModal.library.filters.favorites',
    'editor|modulePalette.modulesHeading',
    'editor|propertyPanel.fields.h',
    'editor|propertyPanel.sections.conditions',
    'editor|propertyPanel.sections.config',
    'editor|propertyPanel.sections.position',
    'editor|propertyPanel.sections.secrets',
    'editor|propertyPanel.sections.style',
    'editor|registry.types.affirmations',
    'editor|registry.types.date',
    'editor|registry.types.image',
    'editor|screenSettings.moduleCountPlural',
    'editor|screenSettings.moduleCountSingular',
    'editor|settings.alertFormFields.positionLabel',
    'editor|settings.defaultDisplayPage.canvas.orientationPortrait',
    'editor|settings.integrationsPage.groups.services',
    'editor|settings.locationPage.latitudeLabel',
    'editor|settings.locationPage.longitudeLabel',
    'editor|settings.networkPage.diagnostics.heading',
    'editor|settings.networkPage.interfaces.heading',
    'editor|settings.networkPage.wifiConnect.interfaceLabel',
    'editor|settings.perDisplayPage.overview.fieldLabels.transitionEffect',
    'editor|settings.pluginAuth.garmin.mfaPlaceholder',
    'editor|settings.rulesPage.card.actionKindLabel',
    'editor|settings.sidebar.groups.admin',
    'editor|settings.statsSection.configurationTitle',
    'editor|settings.statsSection.dataConfiguration',
    'editor|settings.statsSection.moduleSummary',
    'editor|settings.statsSection.modules',
    'editor|settings.statsSection.sourceHub',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.defaultDisplayPage.themeNames.horizon',
    'editor|visibilityConditions.conditionsTitle',
    'modules|affirmations.categories.affirmations',
    'modules|affirmations.categories.compliments',
    'modules|affirmations.categories.gratitude',
    'modules|affirmations.name',
    'modules|chore-chart.iconLabels.badge-check',
    'modules|chore-chart.iconLabels.chef-hat',
    'modules|chore-chart.iconLabels.crown',
    'modules|chore-chart.iconLabels.palette',
    'modules|chore-chart.iconLabels.puzzle',
    'modules|chore-chart.iconLabels.volleyball',
    'modules|chore-chart.ticketsCount',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|clock.word.hours.6',
    'modules|clock.word.minuteOnes.6',
    'modules|clock.word.minuteJoin',
    'modules|clock.word.onesCompound.6',
    'modules|fullscreen-calendar.am',
    'modules|fullscreen-calendar.pm',
    'modules|fullscreen-chore-chart.rewardsStore.redemptionCost',
    'modules|fullscreen-chore-chart.rewardsStore.rewardCost',
    'modules|fullscreen-chore-chart.ticketCount',
    'modules|fullscreen-chore-chart.rewardHistory.ticketsUnit',
    'modules|fullscreen-chore-chart.ticketsCount',
    'modules|image.name',
    'remote|alertSender.messageLabel',
    'remote|alertSender.typeUrgent',
    'remote|choresManage.choreForm.dateLabel',
    'remote|choresManage.choreForm.ticketsLabel',
    'remote|choresTab.ticketCountPlural',
    'remote|choresTab.ticketCountSingular',
    'remote|mealForm.notesLabel',
    'remote|mealsTab.subNav.plan',
    'remote|photosTab.header',
    'remote|rewardForm.visible',
    'remote|rewardsView.ticketCountPlural',
    'remote|rewardsView.ticketCountSingular',
    'remote|tabs.photos',
    'remote|timers.addMinute',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'modules|display-control.routines',
    'remote|timers.minUnit',
    'remote|timers.minutesShort',
    'remote|timers.routines',
    'remote|timers.stepMinutes',
    // "Photo" and "Google Photos" are the same words in French (the phone's Photos tab).
    'remote|photosTab.what.photos',
    'remote|photosTab.photoLabel',
    'remote|photosTab.addFromGoogle',
    'remote|photosTab.viewer.label',
    // "Notes" is the French word too (the notes board's name, tab and heading).
    'remote|tabs.notes',
    'remote|notes.title',
    'modules|notes.name',
    'modules|notes.defaultTitle',
    'editor|registry.types.notes',
    'editor|configSections.notes.defaultTitle',
    // 'Focus' and 'Compact' are the French words too (the notes views, as in the to-do views).
    'editor|configSections.notes.viewFocus',
    'editor|configSections.notes.viewCompact',
    // "Total" is what a French till receipt prints (the notes Receipt view).
    'modules|notes.receiptTotal',
    // Photo sources: the same words in this language.
    'editor|photoSources.immich.album',
    'editor|photoSources.immich.albums',
    'editor|photoSources.library.photoCount',
    'editor|photoSources.unsplash.ideas.nature',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.jupiter',
    // The English is now sentence case, so this language's own words match it.
    'core|meal.tags.meal-prep',
  ]),
  'nl-NL': new Set([
    // System Health: Warm, Compact, Thermometer, Details and Computer are Dutch words too.
    'modules|system-health.temperature.warm',
    'editor|configSections.system-health.views.compact',
    'editor|configSections.system-health.views.thermometer',
    'editor|configSections.system-health.sections.details',
    'editor|configSections.system-health.computer',
    // "module" and "modules" are the Dutch words too (how much is in an earlier save).
    'editor|settings.dataPage.earlierSaves.modules',
    // "Pen" is the same word in Dutch (the label over the drawing sheet's two pens).
    'modules|notes.draw.pen',
    // "Letters" is the Dutch word too: what the wall keyboard's abc key goes back to.
    'modules|wallKeyboard.lettersAria',
    // Standings column abbreviations, the 7D chart caption and "Final": the
    // short form this language uses is the English one.
    'modules|crypto.chartLabels.week',
    'modules|standings.columns.overtime',
    // Compass letters that are the same in this language (north is N everywhere).
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.w',
    // Art labels that read the same in this language.
    'editor|photoSources.art.picker.matchTypes.museum',
    // Filters is the Dutch word too (the Immich mode).
    'editor|photoSources.modes.filters',
    // Rows main added while the photo-source branch was open.
    'editor|backgroundPicker.effectsContrastLabel',
    'modules|meal-planner.recipeBook.filters.comfort',
    'modules|lookAhead.later',
    // Later is the Dutch word too (the phone's calendar card).
    'remote|calendarControls.later',
    // Contrast is the Dutch word too (the background effect).
    // Half is the Dutch word too (a half batch).
    'modules|meal-planner.recipe.batchHalf',
    // "Bonus" and "tickets" are the same words in this language.
    'remote|rewardsView.tickets.bonusLine',
    'remote|rewardsView.adjust.ticketsLabel',
    // Dutch standings abbreviate a win as W (gewonnen), same letter as English.
    'modules|sports.win',
    // "Media" is the Dutch word too (a template category).
    'editor|templatePicker.categories.Media',
    // "Bonus" is the same word in this language (bonus chores).
    'modules|chore-chart.bonus.heading',
    'modules|chore-chart.choreForm.kindBonus',
    // "Routine" is the same word in Dutch.
    'core|customIcons.kinds.routine',
    // "In {group}": the preposition "in" is the same word in this language.
    'modules|chore-chart.choreForm.groupMemberNote',
    'remote|lists.itemSheet.textLabel',
    // 'Focus', 'Compact', 'Item' and 'Week' are the Dutch words too
    'editor|configSections.todo.viewFocus',
    'editor|configSections.todo.viewCompact',
    'editor|configSections.timetable.viewWeek',
    'editor|todoListModal.itemTextLabel',
    'core|launcher.editor.title',
    // '1D' / '5D' chart captions: day = día / dag / dia / dag, so the letter matches en-US
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'core|actions.label',
    'core|meal.tags.comfort',
    'core|meal.tags.lunch',
    'core|timer.minutesShort',
    'editor|accentColorPicker.presets.amber',
    'editor|choreChartModal.choreForm.ticketsLabel',
    'modules|chore-chart.choreSummary.ticketCountPlural',
    'modules|chore-chart.choreSummary.ticketCountSingular',
    'editor|configSections.affirmations.categoryMindfulness',
    // "Halloween" is the same word in this language.
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.clock.referenceLabel',
    'editor|configSections.display-control.layoutPad',
    'editor|configSections.financial.tickerUnitCoin',
    'editor|configSections.financial.viewCompact',
    'editor|configSections.fullscreen-meal-planner.viewWeek',
    'editor|configSections.garbage-day.recycling',
    'editor|configSections.icon.animationFlip',
    'editor|configSections.news.viewCompact',
    'editor|configSections.qr-code.label',
    'editor|configSections.sports.viewTicker',
    'editor|configSections.standings.viewCompact',
    'editor|configSections.standings.viewConference',
    'editor|configSections.text.contentRotationPlaceholder',
    'editor|configSections.text.effect',
    'editor|configSections.text.sections.effect',
    'editor|configSections.text.sections.marquee',
    'editor|configSections.todoist.groupBy.project',
    'editor|configSections.traffic.labelPlaceholder',
    'editor|configSections.traffic.routes',
    'editor|configSections.weather.views.compact',
    'editor|layoutExportModal.moduleCountPlural',
    'editor|layoutExportModal.moduleCountSingular',
    'editor|layoutImportModal.moduleCountPlural',
    'editor|layoutImportModal.moduleCountSingular',
    'editor|modulePalette.modulesHeading',
    'editor|propertyPanel.fields.h',
    'editor|screenSettings.moduleCountPlural',
    'editor|screenSettings.moduleCountSingular',
    'editor|screenSettings.secondsUnit',
    // "Screensaver" is the Dutch word too, as in the Sleep settings.
    'editor|screenTabs.screensaverBadge',
    'editor|settings.alertFormFields.apiTypesPart1',
    'editor|settings.defaultDisplayPage.canvas.heading',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplay',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplaySection',
    'editor|settings.defaultDisplayPage.transitionOptions.blur',
    'editor|settings.defaultDisplayPage.transitionOptions.crossfade',
    'editor|settings.displaysIndex.tabsSuffix',
    'editor|settings.integrationsPage.microsoft.clientIdLabel',
    'editor|settings.networkPage.interfaces.heading',
    'editor|settings.networkPage.wifiConnect.interfaceLabel',
    'editor|settings.perDisplayPage.display.canvasHeading',
    'editor|settings.perDisplayPage.display.perDisplayBadge',
    'editor|settings.perDisplayPage.header.subtabs.overrides',
    'editor|settings.perDisplayPage.overview.transitionLabels.blur',
    'editor|settings.perDisplayPage.overview.transitionLabels.crossfade',
    'editor|settings.pluginAuth.garmin.mfaPlaceholder',
    'editor|settings.pluginStorePanel.community.label',
    'editor|settings.pluginStorePanel.tabs.updates',
    'editor|settings.sidebar.perDisplay',
    'editor|settings.sleepFormFields.screensaverLabel',
    'editor|settings.statsSection.modules',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.statsSection.throttling',
    'editor|settings.systemPage.changelog.heading',
    'editor|settings.systemPage.version.branchLabel',
    'editor|visibilityConditions.matchEquals',
    'modules|affirmations.categories.compliments',
    'modules|affirmations.categories.mindfulness',
    'modules|calendar.viewLabels.week',
    'modules|calendar.weekShort',
    'modules|fullscreen-calendar.weekNumber', // "Week 25" is Dutch too
    'modules|chore-chart.iconLabels.backpack',
    'modules|chore-chart.iconLabels.badge-check',
    'modules|chore-chart.iconLabels.bed',
    'modules|chore-chart.iconLabels.chef-hat',
    'modules|chore-chart.iconLabels.drama',
    'modules|chore-chart.iconLabels.droplets',
    'modules|chore-chart.iconLabels.sticker',
    'modules|chore-chart.iconLabels.ticket',
    'modules|chore-chart.ticketsCount',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|clock.weekShort',
    'modules|countdown.unitSeconds',
    'modules|date.weekAbbrev',
    'modules|date.weekShort',
    'modules|fullscreen-calendar.am',
    'modules|fullscreen-calendar.pm',
    'modules|fullscreen-calendar.viewLabels.weekList',
    'modules|fullscreen-chore-chart.rewardsStore.redemptionCost',
    'modules|fullscreen-chore-chart.rewardsStore.rewardCost',
    'modules|fullscreen-chore-chart.ticketCount',
    'modules|fullscreen-chore-chart.rewardHistory.ticketsUnit',
    'modules|fullscreen-chore-chart.ticketsCount',
    'modules|garbage-day.labels.recycling',
    'modules|meal-planner.slotShort.lunch',
    'modules|meal-planner.slots.lunch',
    'modules|weather.highLow',
    'modules|weather.tableHeaders.wind',
    'modules|year-progress.week',
    'modules|video.name',
    'remote|choresManage.choreForm.ticketsLabel',
    'remote|choresTab.ticketCountPlural',
    'remote|choresTab.ticketCountSingular',
    // "Offline" is the standard word in Dutch.
    'remote|displayHero.stateOffline',
    // "Details" is the standard word in Dutch.
    'editor|settings.shared.secretField.detailsToggle',
    'editor|settings.defaultDisplayPage.themeNames.horizon',
    'editor|upgradeModal.errors.details',
    'remote|mealsTab.library.filters.comfort',
    'remote|mealsTab.subNav.plan',
    // "Week" is the Dutch word too (the Meals tab's week view).
    'remote|mealsTab.subNav.week',
    'remote|rewardsView.ticketCountPlural',
    'remote|rewardsView.ticketCountSingular',
    'remote|settingsSheet.system.hostLabel',
    'remote|settingsSheet.system.uptimeLabel',
    'remote|tabs.timers',
    'remote|timers.addMinute',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'core|timer.secondsShort',
    'modules|display-control.routines',
    'modules|display-control.timers',
    'remote|timers.minUnit',
    'remote|timers.minutesShort',
    'remote|timers.routines',
    'remote|timers.secUnit',
    'remote|timers.secondsShort',
    'remote|timers.title',
    // "Video" is the same word here (the phone's photo viewer and tile labels).
    'remote|photosTab.videoLabel',
    'remote|photosTab.viewer.videoDetails',
    // 'Focus' and 'Compact' are the Dutch words too (the notes views, as in the to-do views).
    'editor|configSections.notes.viewFocus',
    'editor|configSections.notes.viewCompact',
    // "Whiteboard" is the everyday Dutch word too (the notes Whiteboard view).
    'editor|configSections.notes.viewWhiteboard',
    // The same word again, as a look for downloaded drawings.
    'core|savedNotes.looks.marker',
    // Photo sources: the same words in this language.
    'editor|photoSources.immich.album',
    'editor|photoSources.immich.albums',
    'editor|photoSources.unsplash.ideas.abstract',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.jupiter',
  ]),
  'pt-BR': new Set([
    // "1 backup": the word this language uses for one, as in every other line about backups.
    'editor|settings.remoteAccessPage.storage.keptValue',
    // "Animal" is the same word in this language (what a camera alert says it saw).
    'core|alerts.seen.animal',
    // System Health's "Normal" is the Portuguese word too.
    'modules|system-health.temperature.normal',
    // Standings column abbreviations, the 7D chart caption and "Final": the
    // short form this language uses is the English one.
    'modules|crypto.chartLabels.week',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.points',
    // Compass letters that are the same in this language (north is N everywhere).
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.e',
    'modules|fullscreen-weather.compass.s',
    // "backup" is the everyday Brazilian noun, used across the whole Backups page.
    'editor|settings.dataPage.autoBackup.keepUnit',
    // "tickets" is the loanword this locale uses (the adjust sheet's unit label).
    'remote|rewardsView.adjust.ticketsLabel',
    'remote|lists.itemSheet.textLabel',
    // 'Item' is the Portuguese word too
    'editor|todoListModal.itemTextLabel',
    // "Diagonal" is the same word in Portuguese.
    'editor|backgroundPicker.starters.pattern-diagonal',
    'core|launcher.editor.title',
    // '1D' / '5D' chart captions: day = día / dag / dia / dag, so the letter matches en-US
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'core|timer.minutesShort',
    'editor|choreChartModal.choreForm.ticketsLabel',
    'modules|chore-chart.choreSummary.ticketCountPlural',
    'modules|chore-chart.choreSummary.ticketCountSingular',
    // "Halloween" is the same word in this language.
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.fullscreen-photo.transitionFade',
    'editor|configSections.icon.animationFade',
    'editor|configSections.icon.animationFlip',
    'editor|configSections.icon.flipHorizontal',
    'editor|configSections.icon.flipVertical',
    'editor|configSections.photo-slideshow.transitionFade',
    'editor|configSections.rain-map.latitude',
    'editor|configSections.rain-map.longitude',
    'editor|configSections.shape.orientationHorizontal',
    'editor|configSections.shape.orientationVertical',
    'editor|configSections.sports.viewTicker',
    'editor|configSections.text.contentRotationPlaceholder',
    'editor|configSections.text.orientationOptions.horizontal',
    'editor|configSections.text.orientationOptions.vertical',
    'editor|configSections.text.revealOptions.fade',
    'editor|configSections.text.sections.marquee',
    'editor|mealPlannerModal.library.filters.favorites',
    'editor|propertyPanel.sections.config',
    'editor|registry.types.qr-code',
    'editor|settings.defaultDisplayPage.canvas.heading',
    'editor|settings.defaultDisplayPage.transitionOptions.fade',
    'editor|settings.locationPage.latitudeLabel',
    'editor|settings.locationPage.longitudeLabel',
    'editor|settings.networkPage.interfaces.heading',
    'editor|settings.networkPage.wifiConnect.interfaceLabel',
    'editor|settings.perDisplayPage.display.canvasHeading',
    'editor|settings.perDisplayPage.overview.transitionLabels.crossfade',
    'editor|settings.perDisplayPage.overview.transitionLabels.fade',
    'editor|settings.statsSection.displayTitle',
    'editor|settings.statsSection.sourceHub',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.systemPage.changelog.heading',
    'editor|settings.weatherPage.imperialOption',
    'modules|chore-chart.iconLabels.bone',
    'modules|chore-chart.iconLabels.chef-hat',
    'modules|chore-chart.ticketsCount',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|clock.word.minutes.0',
    'modules|fullscreen-calendar.am',
    'modules|fullscreen-calendar.pm',
    'modules|fullscreen-chore-chart.rewardsStore.redemptionCost',
    'modules|fullscreen-chore-chart.rewardsStore.rewardCost',
    'modules|fullscreen-chore-chart.ticketCount',
    'modules|fullscreen-chore-chart.rewardHistory.ticketsUnit',
    'modules|fullscreen-chore-chart.ticketsCount',
    'remote|backupReminder.backupButton',
    'remote|choresManage.choreForm.ticketsLabel',
    'remote|choresTab.ticketCountPlural',
    'remote|choresTab.ticketCountSingular',
    'remote|rewardsView.ticketCountPlural',
    'remote|rewardsView.ticketCountSingular',
    'remote|settingsSheet.system.hostLabel',
    'remote|tabs.timers',
    'remote|timers.addMinute',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'modules|display-control.timers',
    'remote|timers.minUnit',
    'remote|timers.minutesShort',
    'remote|timers.title',
    // "Layouts" is the everyday Brazilian word too (the notes view picker heading).
    'editor|configSections.notes.groupLayouts',
    // "Total" is what a Brazilian till receipt prints (the notes Receipt view).
    'modules|notes.receiptTotal',
    // Photo sources: the same words in this language.
    'editor|photoSources.picker.tabs.library',
    // The English is now sentence case, so this language's own words match it.
    'modules|qr-code.name',
    'editor|configSections.clock.viewFlip',
    'editor|configSections.date.viewBanner',
    'editor|configSections.text.effectOptions.fade-in',
  ]),
  'it-IT': new Set([
    // Italian says "password", as everywhere else in this dictionary.
    'core|setup.names.lock',
    'core|setup.lock.password',
    'core|setup.done.rows.password',
    // "In Home Screens Plus" reads the same in Italian.
    'editor|settings.dataPage.plus.tile.mark',
    // Each of these was checked by a reader of the language: the same word in Italian
    // ("Bonus", "Video", "Album"), a brand, a unit or an abbreviation it uses unchanged.
    'core|login.passwordPlaceholder',
    'core|timer.minutesShort',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'core|launcher.editor.title',
    'core|customIcons.kinds.routine',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|clock.word.minutes.0',
    'modules|chore-chart.iconLabels.chef-hat',
    'modules|chore-chart.iconLabels.puzzle',
    'modules|chore-chart.choreForm.kindBonus',
    'modules|chore-chart.bonus.heading',
    'modules|sports.vs',
    'modules|standings.columns.overtime',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.diff',
    'modules|video.name',
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.e',
    'modules|fullscreen-weather.compass.s',
    'editor|settings.sidebar.perDisplay',
    'editor|settings.dataPage.backupPassword.passwordLabel',
    'editor|settings.dataPage.autoBackup.folder.password',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplaySection',
    'editor|settings.perDisplayPage.display.perDisplayBadge',
    'editor|settings.networkPage.wifiConnect.passwordLabel',
    'editor|settings.systemPage.version.rcBuildBadge',
    'editor|settings.sharedStatePage.displayPicker.label',
    'editor|settings.pluginAuth.garmin.emailPlaceholder',
    'editor|settings.pluginAuth.garmin.passwordPlaceholder',
    'editor|settings.pluginStorePanel.community.label',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.statsSection.displayTitle',
    'editor|settings.defaultDisplayPage.themeNames.aurora',
    'editor|backgroundPicker.starters.aurora',
    'editor|sudoPrompt.passwordPlaceholder',
    'editor|configSections.news.sourceUnnamed',
    'editor|configSections.news.addPresetLabel',
    'editor|configSections.qr-code.password',
    'editor|configSections.standings.viewConference',
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.notes.viewNeon',
    'editor|configSections.system-health.computer',
    'editor|templatePicker.categories.Dashboard',
    'editor|conditionSummary.isNo',
    'editor|photoSources.immich.album',
    'editor|photoSources.nasa.ideas.aurora',
    'remote|displayHero.stateOffline',
    'remote|rewardsView.tickets.bonusLine',
    'remote|photosTab.videoLabel',
    'remote|photosTab.addFromGoogle',
    'remote|photosTab.viewer.videoDetails',
    'remote|timers.addMinute',
    'remote|timers.minutesShort',
    'remote|timers.minUnit',
    'remote|calendarTab.googleCalendar',
  ]),
  'sv-SE': new Set([
    // Each of these was checked by a reader of the language: the same word in Swedish
    // ("Bonus", "Video", "Album"), a brand, a unit or an abbreviation it uses unchanged.
    'core|meal.tags.lunch',
    'core|timer.minutesShort',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'core|alerts.seen.person',
    'core|customIcons.kinds.person',
    'core|savedNotes.looks.marker',
    'modules|fullscreen-calendar.ariaLabels.eventAtTime',
    'modules|weather.highLow',
    'modules|meal-planner.slotShort.lunch',
    'modules|meal-planner.slots.lunch',
    'modules|chore-chart.iconLabels.shopping-bag',
    'modules|chore-chart.choreForm.kindBonus',
    'modules|chore-chart.bonus.heading',
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'modules|standings.columns.overtime',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.pointsAgainst',
    'modules|standings.columns.diff',
    'modules|word-of-day.pos.verb',
    'modules|word-of-day.pos.adverb',
    'modules|affirmations.categories.affirmations',
    'modules|affirmations.categories.mindfulness',
    'modules|crypto.chartLabels.week',
    'modules|video.name',
    'modules|timetable.lunch',
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.s',
    'modules|notes.draw.inks.orange',
    'editor|registry.types.text',
    'editor|settings.sidebar.perDisplay',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplay',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplaySection',
    'editor|settings.perDisplayPage.display.perDisplayBadge',
    'editor|settings.integrationsPage.microsoft.clientIdLabel',
    'editor|settings.sharedStatePage.displayPicker.label',
    'editor|settings.statsSection.sourceReporter',
    'editor|settings.statsSection.displayTitle',
    'editor|settings.defaultDisplayPage.themeNames.obsidian',
    'editor|backgroundPicker.starters.sand',
    'editor|timetableModal.lunchBrush',
    'editor|timetableModal.schools.holidayRegionWord',
    'editor|propertyPanel.sections.text',
    'editor|propertyPanel.fields.h',
    'editor|configSections.affirmations.categoryMindfulness',
    'editor|configSections.clock.elapsedPrecision',
    'editor|configSections.countdown.precision',
    'editor|configSections.financial.symbolLabel',
    'editor|configSections.fullscreen-chore-chart.layoutByPerson',
    'editor|configSections.timetable.layout',
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.notes.viewWhiteboard',
    'editor|configSections.notes.viewNeon',
    'editor|configSections.system-health.trend',
    'editor|photoSources.immich.album',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.jupiter',
    'editor|photoSources.art.period',
    'editor|photoSources.art.picker.ideas.impressionism',
    'editor|photoSources.art.picker.matchTypes.museum',
    'remote|displayHero.stateOffline',
    'remote|rewardsView.manage.memberCountSingular',
    'remote|rewardsView.tickets.bonusLine',
    'remote|photosTab.videoLabel',
    'remote|photosTab.addFromGoogle',
    'remote|photosTab.viewer.videoDetails',
    'remote|timers.addMinute',
    'remote|timers.minutesShort',
    'remote|timers.minUnit',
    'remote|calendarTab.googleCalendar',
  ]),
  'nb-NO': new Set([
    // Each of these was checked by a reader of the language: the same word in Norwegian
    // ("Bonus", "Video", "Album"), a brand, a unit or an abbreviation it uses unchanged.
    'core|meal.kind.dessert',
    'core|timer.minutesShort',
    'core|timer.addMinute',
    'core|timer.holdShort',
    'core|timer.subtractMinute',
    'core|launcher.editor.title',
    'core|alerts.seen.person',
    'core|customIcons.kinds.person',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|fullscreen-calendar.ariaLabels.eventAtTime',
    'modules|weather.highLow',
    'modules|system-health.temperature.normal',
    'modules|meal-planner.slotShort.lunch',
    'modules|meal-planner.courses.dessert',
    'modules|chore-chart.choreForm.kindBonus',
    'modules|chore-chart.bonus.heading',
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'modules|standings.columns.overtime',
    'modules|standings.columns.pointsFor',
    'modules|standings.columns.pointsAgainst',
    'modules|standings.columns.diff',
    'modules|word-of-day.pos.verb',
    'modules|word-of-day.pos.adverb',
    'modules|crypto.chartLabels.week',
    'modules|video.name',
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.s',
    'editor|settings.sidebar.perDisplay',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplay',
    'editor|settings.defaultDisplayPage.multiDisplayNotePerDisplaySection',
    'editor|settings.perDisplayPage.display.perDisplayBadge',
    'editor|settings.mediaPage.viewer.type',
    'editor|settings.integrationsPage.mealie.testButton',
    'editor|settings.integrationsPage.microsoft.clientIdLabel',
    'editor|settings.sharedStatePage.displayPicker.label',
    'editor|settings.statsSection.displayTitle',
    'editor|settings.walls.forDisplay',
    'editor|settings.defaultDisplayPage.themeNames.obsidian',
    'editor|backgroundPicker.starters.sand',
    'editor|timetableModal.schools.holidayRegionWord',
    'editor|propertyPanel.fields.h',
    'editor|configSections.affirmations.categoryMindfulness',
    'editor|configSections.financial.symbolLabel',
    'editor|configSections.fullscreen-chore-chart.layoutByPerson',
    'editor|configSections.shape.endStyleFlat',
    'editor|configSections.timetable.layout',
    'editor|configSections.calendarRules.kind',
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.notes.viewNeon',
    'editor|photoSources.immich.album',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.saturn',
    'editor|photoSources.nasa.ideas.jupiter',
    'editor|photoSources.art.picker.matchTypes.museum',
    'remote|mealsTab.subNav.plan',
    'remote|rewardsView.manage.memberCountSingular',
    'remote|rewardsView.tickets.bonusLine',
    'remote|settingsSheet.system.diskLabel',
    'remote|photosTab.videoLabel',
    'remote|photosTab.addFromGoogle',
    'remote|photosTab.viewer.videoDetails',
    'remote|timers.addMinute',
    'remote|timers.minutesShort',
    'remote|timers.minUnit',
    'remote|calendarTab.googleCalendar',
  ]),
  'pl-PL': new Set([
    // Each of these was checked by a reader of the language: the same word in Polish
    // ("Bonus", "Video", "Album"), a brand, a unit or an abbreviation it uses unchanged.
    'core|timer.minutesShort',
    'core|timer.addMinute',
    'core|timer.subtractMinute',
    'modules|clock.am',
    'modules|clock.pm',
    'modules|clock.word.minutes.0',
    'modules|fullscreen-calendar.ariaLabels.eventAtTime',
    'modules|chore-chart.iconLabels.puzzle',
    'modules|chore-chart.bonus.heading',
    'modules|sports.win',
    'modules|sports.vs',
    'modules|stock-ticker.chartLabels.day',
    'modules|stock-ticker.chartLabels.week',
    'modules|crypto.chartLabels.week',
    'modules|fullscreen-weather.compass.n',
    'modules|fullscreen-weather.compass.e',
    'modules|fullscreen-weather.compass.s',
    'modules|fullscreen-weather.compass.w',
    'editor|settings.mediaPage.viewer.folder',
    'editor|settings.profilesPage.nameSuggestions.weekend',
    'editor|settings.statsSection.sourceReporter',
    'editor|backgroundPicker.starters.ocean',
    'editor|timetableModal.schools.holidayRegionWord',
    'editor|configSections.display-control.layoutPad',
    'editor|configSections.financial.symbolLabel',
    'editor|configSections.shape.fillGradient',
    'editor|configSections.text.separator',
    'editor|configSections.text.sections.gradient',
    'editor|configSections.calendarRules.artNames.halloween',
    'editor|configSections.notes.viewNeon',
    'editor|configSections.system-health.trend',
    'editor|photoSources.immich.album',
    'editor|photoSources.onedrive.folder',
    'editor|photoSources.library.folder',
    'editor|photoSources.unsplash.ideas.ocean',
    'editor|photoSources.nasa.ideas.mars',
    'editor|photoSources.nasa.ideas.saturn',
    'editor|photoSources.modes.folder',
    'remote|displayHero.stateOffline',
    'remote|mealsTab.subNav.plan',
    'remote|rewardsView.tickets.bonusLine',
    'remote|photosTab.addFromGoogle',
    'remote|timers.addMinute',
    'remote|timers.minutesShort',
    'remote|timers.minUnit',
    'remote|calendarTab.googleCalendar',
  ]),
};

/**
 * Per-locale allowance for anything not covered by the two lists above. Zero
 * everywhere: every shipped locale is fully translated. Lower a number when
 * you translate more; never raise one to make a build pass.
 */
const BUDGETS: Readonly<Record<string, number>> = {
  'da-DK': 0,
  'de-DE': 0,
  'es-ES': 0,
  'fr-FR': 0,
  'nl-NL': 0,
  'pt-BR': 0,
  'it-IT': 0,
  'sv-SE': 0,
  'nb-NO': 0,
  'pl-PL': 0,
};

/**
 * Values with no letters at all (numbers, symbols, `{count}%`) can never be
 * "translated". Deliberately no minimum length: an earlier `length > 2` guard
 * hid 37 short entries, among them real misses like `" of "`, `"or"`, `"Up"`,
 * `"To"` and `"No"` sitting untranslated in da-DK. Short symbols that really
 * are universal (`OK`, `ID`, `X`/`Y`, `O₃`, `AM`/`PM`) belong in one of the
 * allowlists, where the decision is visible, rather than in a length rule.
 */
function isTranslatable(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  return /\p{L}/u.test(value);
}

/** Plural-form objects arrive whole from `flatten`; compare them structurally. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

function untranslatedKeys(locale: string): string[] {
  const out: string[] = [];
  const localeAllow = LOCALE_UNTRANSLATABLE[locale] ?? new Set<string>();
  for (const ns of BUILT_IN_NAMESPACES) {
    const baseline = loadDict(FALLBACK_LOCALE, ns);
    const dict = loadDict(locale, ns);
    if (!baseline || !dict) continue;
    const en = flatten(baseline);
    const loc = flatten(dict);
    for (const [key, value] of Object.entries(en)) {
      const id = `${ns}|${key}`;
      if (SHARED_UNTRANSLATABLE.has(id) || localeAllow.has(id)) continue;
      if (typeof value === 'string' && !isTranslatable(value)) continue;
      if (sameValue(loc[key], value)) out.push(id);
    }
  }
  return out;
}

describe('translation coverage (untranslated-value ratchet)', () => {
  const locales = Object.keys(LOCALES).filter((l) => l !== FALLBACK_LOCALE);

  for (const locale of locales) {
    const budget = BUDGETS[locale];

    it(`${locale}: no more than ${budget ?? 0} values left identical to en-US`, () => {
      expect(budget, `${locale} has no entry in BUDGETS`).toBeDefined();
      const found = untranslatedKeys(locale);
      const overflow = found.slice(0, 25).join('\n  ');
      expect(
        found.length,
        `${locale} has ${found.length} values identical to en-US (budget ${budget}).\n` +
          `Translate them, or add genuinely-untranslatable entries to SHARED_UNTRANSLATABLE.\n  ${overflow}`,
      ).toBeLessThanOrEqual(budget);
    });

    it(`${locale}: budget is not stale`, () => {
      const found = untranslatedKeys(locale);
      expect(
        found.length,
        `${locale} now has only ${found.length} untranslated values: lower its BUDGETS entry to ${found.length}.`,
      ).toBeGreaterThanOrEqual(budget);
    });
  }
});

/**
 * Every built-in module needs a `registry.types.<type>` label in every locale.
 *
 * The palette, canvas, and PropertyPanel all render `t('registry.types.' + type)`,
 * so a missing entry ships the raw key as the module's name. The untranslated-value
 * ratchet above cannot catch it: it only compares keys that exist in en-US against
 * their locale counterparts, and a type absent from *every* dictionary is invisible
 * to it. (fullscreen-weather shipped with exactly this gap.)
 */
describe('registry module labels', () => {
  const builtinTypes = getAllModuleDefinitions()
    .map((d) => d.type)
    .filter((t) => !t.startsWith('plugin:'));

  for (const locale of Object.keys(LOCALES)) {
    it(`${locale}: every built-in module type has a registry label`, () => {
      const dict = loadDict(locale, 'editor') as
        | { registry?: { types?: Record<string, unknown> } }
        | null;
      const types = dict?.registry?.types ?? {};
      const missing = builtinTypes.filter((t) => typeof types[t] !== 'string' || !types[t]);
      expect(
        missing,
        `${locale} is missing registry.types entries for: ${missing.join(', ')}`,
      ).toEqual([]);
    });
  }
});

/**
 * Repeated-sentence ratchet.
 *
 * The same English sentence stored under two keys gets translated twice, and
 * the two translations drift: the phone, the editor and the wall then word one
 * failure three ways in the same household language, and a wording fix has to
 * be found in every copy. A sentence two surfaces say belongs in `core`, under
 * one key, which every surface loads.
 *
 * This counts the en-US values of five or more words that sit under more than
 * one entry, across all namespaces. The branches of one plural entry
 * (`one` / `other`) are one entry, so a plural whose forms read the same in
 * English never counts. The number may only go down: lower
 * `REPEATED_SENTENCE_BASELINE` when a sentence is merged, and merge rather
 * than raise it when a new copy appears.
 */
const REPEATED_SENTENCE_MIN_WORDS = 5;
const REPEATED_SENTENCE_BASELINE = 58;

function repeatedSentences(): Map<string, string[]> {
  const entriesByText = new Map<string, Set<string>>();
  for (const ns of BUILT_IN_NAMESPACES) {
    const dict = loadDict(FALLBACK_LOCALE, ns);
    if (!dict) continue;
    for (const [key, value] of Object.entries(flatten(dict))) {
      const texts = typeof value === 'string' ? [value] : Object.values(value as Record<string, unknown>);
      for (const text of texts) {
        if (typeof text !== 'string' || text.trim().split(/\s+/).length < REPEATED_SENTENCE_MIN_WORDS) continue;
        const entries = entriesByText.get(text) ?? new Set<string>();
        entries.add(`${ns}|${key}`);
        entriesByText.set(text, entries);
      }
    }
  }
  const repeated = new Map<string, string[]>();
  for (const [text, entries] of entriesByText) {
    if (entries.size > 1) repeated.set(text, [...entries]);
  }
  return repeated;
}

describe('repeated sentences (one key per sentence ratchet)', () => {
  const repeated = repeatedSentences();
  const listing = [...repeated].map(([text, entries]) => `"${text}"\n    ${entries.join('\n    ')}`).join('\n  ');

  it(`no more than ${REPEATED_SENTENCE_BASELINE} en-US sentences sit under more than one key`, () => {
    expect(
      repeated.size,
      `${repeated.size} sentences of ${REPEATED_SENTENCE_MIN_WORDS} or more words are stored under more than one key ` +
        `(baseline ${REPEATED_SENTENCE_BASELINE}). Use the existing key, or move the sentence to core and point every call site at it.\n  ${listing}`,
    ).toBeLessThanOrEqual(REPEATED_SENTENCE_BASELINE);
  });

  it('baseline is not stale', () => {
    expect(
      repeated.size,
      `Only ${repeated.size} repeated sentences are left: lower REPEATED_SENTENCE_BASELINE to ${repeated.size}.`,
    ).toBeGreaterThanOrEqual(REPEATED_SENTENCE_BASELINE);
  });
});

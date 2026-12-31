'use client';

import Link from 'next/link';
import Toggle from '@/components/ui/Toggle';
import FullscreenAccentPicker from './FullscreenAccentPicker';
import LabeledInput from '@/components/ui/LabeledInput';
import LabeledSelect from '@/components/ui/LabeledSelect';
import Slider from '@/components/ui/Slider';
import FullscreenThemeSelect from './FullscreenThemeSelect';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import { effectiveWeatherPlacement, viewShowsWeekNumbers, viewUsesWeekStart, viewTraits } from '@/components/modules/fullscreen-calendar/view-traits';
import { resolveCalendarAccent } from '@/lib/calendar-event-surface';
import { useFullscreenThemeTokens } from '@/hooks/useFullscreenThemeTokens';
import { useLocale, useTranslate } from '@/i18n';
import { formatList } from '@/i18n/formatters';
import { useCalendarSources } from './CalendarSourceFilter';
import { CalendarRulesEditor } from './CalendarRulesEditor';
import { CalendarFold, CalendarRulesGroup, CalendarTouchGroup, CalendarViewsFold, CalendarWeeksFold, CalendarWhatShowsGroup, useCalendarGroupLabels, useSharedViewHint } from './CalendarSettingsGroups';
import { fullscreenThemeName } from '@/components/editor/settings/shared/fullscreen-theme-name';
import { useEditorStore } from '@/stores/editor-store';
import type { FullscreenCalendarView, TodayHighlightStyle, EventOverlapMode, WeatherPlacement, AgendaSeparators, ScheduleStartAnchor, HourWindowMode } from '@/types/config';
import { ROLLING_HOURS_DEFAULT, ROLLING_HOURS_MAX, ROLLING_HOURS_MIN } from '@/lib/calendar-hour-window';
import { clampRollingWeeks, clampWeeksToShow } from '@/lib/calendar-utils';
import { FULLSCREEN_CALENDAR_VIEW_ORDER, viewsOnOffer } from '@/lib/calendar-wall-switch';
import { useFamilyData } from '@/hooks/useFamilyData';
import { settingsPath } from '@/lib/settings-route';
import type { ModuleInstance, FullscreenCalendarConfig } from '@/types/config';
import { useDensityOptions, useMultiDayEventOptions, useWeekStartOptions } from './option-hooks';
import { useTypographySizeOptions } from './useTypographySizeOptions';
import FieldHint from '@/components/ui/FieldHint';

const SHOW_DESCRIPTION_KEY = {
  'schedule': 'scheduleShowDescription',
  'week-list': 'weekShowDescription',
  'day-timeline': 'dayShowDescription',
  'agenda': 'agendaShowDescription',
  'family-grid': 'familyShowDescription',
  'up-next': 'upNextShowDescription',
} as const;

export function FullscreenCalendarConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  const locale = useLocale();
  // The wall's own words for each view, so the Touch ticks name its buttons.
  const tModules = useTranslate('modules');
  const { config: c, set } = useModuleConfig<Partial<FullscreenCalendarConfig>>(mod, screenId);
  const view = c.view ?? 'schedule';
  const MULTI_DAY_OPTIONS = useMultiDayEventOptions();
  // What the picker shows while accentColor is empty: the accent the module
  // paints with, resolved through the same chain as the display (inherited
  // theme included) so the swatch and the kiosk can never disagree.
  const themeAccent = resolveCalendarAccent('', useFullscreenThemeTokens('fullscreen-calendar', c.theme));

  const VIEW_OPTIONS: { value: FullscreenCalendarView; label: string }[] = [
    { value: 'schedule', label: t('configSections.fullscreen-calendar.viewSchedule') },
    { value: 'week-list', label: t('configSections.fullscreen-calendar.viewWeekList') },
    { value: 'month-grid', label: t('configSections.fullscreen-calendar.viewMonthGrid') },
    { value: 'day-timeline', label: t('configSections.fullscreen-calendar.viewDayTimeline') },
    { value: 'agenda', label: t('configSections.fullscreen-calendar.viewAgenda') },
    { value: 'family-grid', label: t('configSections.fullscreen-calendar.viewFamilyGrid') },
    { value: 'up-next', label: t('configSections.fullscreen-calendar.viewUpNext') },
    { value: 'free-time', label: t('configSections.fullscreen-calendar.viewFreeTime') },
    { value: 'multi-week', label: t('configSections.fullscreen-calendar.viewMultiWeek') },
    { value: 'rolling', label: t('configSections.fullscreen-calendar.viewRolling') },
  ];

  const HOUR_WINDOW_OPTIONS: { value: HourWindowMode; label: string }[] = [
    { value: 'fixed', label: t('configSections.fullscreen-calendar.hourWindowFixed') },
    { value: 'rolling', label: t('configSections.fullscreen-calendar.hourWindowRolling') },
  ];

  const DENSITY_OPTIONS = useDensityOptions();

  const TYPOGRAPHY_OPTIONS = useTypographySizeOptions();

  const TODAY_HIGHLIGHT_OPTIONS: { value: TodayHighlightStyle; label: string }[] = [
    { value: 'full', label: t('configSections.fullscreen-calendar.todayHighlightFull') },
    { value: 'subtle', label: t('configSections.fullscreen-calendar.todayHighlightSubtle') },
    { value: 'minimal', label: t('configSections.fullscreen-calendar.todayHighlightMinimal') },
    { value: 'off', label: t('configSections.fullscreen-calendar.todayHighlightOff') },
  ];

  const OVERLAP_OPTIONS: { value: EventOverlapMode; label: string }[] = [
    { value: 'columns', label: t('configSections.fullscreen-calendar.overlapSideBySide') },
    { value: 'stacked', label: t('configSections.fullscreen-calendar.overlapStacked') },
  ];

  const START_DAY_OPTIONS = useWeekStartOptions();

  const WEATHER_PLACEMENT_OPTIONS: { value: WeatherPlacement; label: string }[] = [
    { value: 'off', label: t('configSections.fullscreen-calendar.weatherOff') },
    { value: 'header', label: t('configSections.fullscreen-calendar.weatherHeader') },
    { value: 'days', label: t('configSections.fullscreen-calendar.weatherDays') },
    { value: 'events', label: t('configSections.fullscreen-calendar.weatherEvents') },
    { value: 'days-and-events', label: t('configSections.fullscreen-calendar.weatherDaysAndEvents') },
  ];

  const SEPARATOR_OPTIONS: { value: AgendaSeparators; label: string }[] = [
    { value: 'none', label: t('configSections.fullscreen-calendar.separatorsNone') },
    { value: 'weeks', label: t('configSections.fullscreen-calendar.separatorsWeeks') },
    { value: 'weeks-and-months', label: t('configSections.fullscreen-calendar.separatorsWeeksMonths') },
  ];

  const START_ANCHOR_OPTIONS: { value: ScheduleStartAnchor; label: string }[] = [
    { value: 'today', label: t('configSections.fullscreen-calendar.anchorToday') },
    { value: 'start-of-week', label: t('configSections.fullscreen-calendar.anchorStartOfWeek') },
    { value: 'next-weekend', label: t('configSections.fullscreen-calendar.anchorWeekend') },
  ];

  // View-shape flags come from the shared registry, so the editor's gating
  // can never disagree with what the view actually renders.
  const { weather: viewWeather } = viewTraits(view);
  // The theme the Default tile stands for, so the Look summary can name it.
  const defaultThemeId = useEditorStore((st) => st.config?.settings.fullscreenTheme) ?? 'linen';
  const { members } = useFamilyData();
  const peopleCount = members.length;

  const { availableSources, googleAuthError } = useCalendarSources('configSections.fullscreen-calendar');

  // Everything below asks about the views on offer, not only the calendar's
  // own: a setting hidden for the own view still shapes a view a button borrows.
  const weekShape = (v: FullscreenCalendarView) => ({ view: v, scheduleStartAnchor: c.scheduleStartAnchor, agendaSeparators: c.agendaSeparators });
  const offered = viewsOnOffer(view, c.wallViews, FULLSCREEN_CALENDAR_VIEW_ORDER, c.eventTapDetails === true);
  const any = (uses: (v: FullscreenCalendarView) => boolean) => offered.some(uses);
  const labelFor = (v: FullscreenCalendarView) => VIEW_OPTIONS.find((o) => o.value === v)?.label ?? v;
  const usesWeekStart = any((v) => viewUsesWeekStart(weekShape(v)));
  const usesWeekNumbers = any((v) => viewShowsWeekNumbers(weekShape(v)));
  const groups = useCalendarGroupLabels();
  // One answer for several views: each block that shows it says so.
  const sharedHint = useSharedViewHint(offered, labelFor);
  const isTimeGrid = (v: FullscreenCalendarView) => viewTraits(v).isTimeGrid;
  const isListView = (v: FullscreenCalendarView) => viewTraits(v).isListView;

  // Up next always fades its Earlier rows, Free time draws no past events and
  // Rolling weeks starts on today, so the fade switch does nothing in any of them.
  // Agenda has past events to fade only while it keeps today's finished ones.
  const dimsPastIn = (v: FullscreenCalendarView) => (v === 'agenda' ? c.agendaShowFinishedToday === true : v !== 'up-next' && v !== 'free-time' && v !== 'rolling');
  const dimsPast = any(dimsPastIn);
  // The views with room for where an event is.
  const showsLocation = any((v) => v === 'day-timeline' || v === 'week-list' || v === 'agenda' || v === 'up-next');
  const showsGridTimes = any((v) => v === 'month-grid' || v === 'multi-week' || v === 'rolling');
  // Long bars keep every line of a day grid one title tall, so there is nothing to wrap there.
  const wrapsTitles = any((v) => v === 'schedule' || (c.multiDayEvents !== 'bars' && (v === 'month-grid' || v === 'multi-week' || v === 'rolling')));
  const anyListView = any(isListView);
  const anyTimeGrid = any(isTimeGrid);
  const anyManyDays = any((v) => !viewTraits(v).isSingleDay);

  const themeName = fullscreenThemeName(c.theme ?? defaultThemeId, t);
  // Theme and text size only: the spacing options are whole sentences.
  const lookSummary = [themeName, TYPOGRAPHY_OPTIONS.find((o) => o.value === (c.typographySize ?? 'medium'))?.label].filter(Boolean).join(' · ');

  /** One view's own settings: what only that view draws with. */
  const viewFields = (v: FullscreenCalendarView) => {
    const traits = viewTraits(v);
    const descriptionKey = v in SHOW_DESCRIPTION_KEY ? SHOW_DESCRIPTION_KEY[v as keyof typeof SHOW_DESCRIPTION_KEY] : null;
    return (
      <>
        {traits.isPersonView && (
          <FieldHint>
            {peopleCount > 0
              ? t('configSections.fullscreen-calendar.peopleConfigured', { count: peopleCount })
              : t('configSections.fullscreen-calendar.peopleHint')}
            {' '}
            <Link href={settingsPath({ kind: 'defaults', page: 'calendar' })} className="text-hs-accent hover:underline">
              {t('configSections.fullscreen-calendar.peopleLink')}
            </Link>
          </FieldHint>
        )}
        {traits.isTimeGrid && (
          <>
            <LabeledSelect
              label={t('configSections.fullscreen-calendar.hourWindow')}
              value={c.hourWindow ?? 'fixed'}
              onChange={(value) => set({ hourWindow: value })}
              options={HOUR_WINDOW_OPTIONS}
              hint={sharedHint(v, isTimeGrid)}
            />
            {c.hourWindow === 'rolling' ? (
              <LabeledInput
                label={t('configSections.fullscreen-calendar.rollingHours')}
                type="number"
                min={ROLLING_HOURS_MIN}
                max={ROLLING_HOURS_MAX}
                value={c.rollingHours ?? ROLLING_HOURS_DEFAULT}
                onChange={(value) => set({ rollingHours: Number(value) })}
                hint={sharedHint(v, isTimeGrid)}
              />
            ) : (
              <>
                <LabeledInput
                  label={t('configSections.fullscreen-calendar.startHour')}
                  type="number"
                  min={0}
                  max={23}
                  value={v === 'schedule' ? (c.scheduleHourStart ?? 6) : (c.dayHourStart ?? 6)}
                  onChange={(value) => set(v === 'schedule' ? { scheduleHourStart: Number(value) } : { dayHourStart: Number(value) })}
                />
                <LabeledInput
                  label={t('configSections.fullscreen-calendar.endHour')}
                  type="number"
                  min={1}
                  max={24}
                  value={v === 'schedule' ? (c.scheduleHourEnd ?? 22) : (c.dayHourEnd ?? 22)}
                  onChange={(value) => set(v === 'schedule' ? { scheduleHourEnd: Number(value) } : { dayHourEnd: Number(value) })}
                />
              </>
            )}
          </>
        )}
        {v === 'free-time' && (
          <>
            <LabeledInput
              label={t('configSections.fullscreen-calendar.startHour')}
              type="number"
              min={0}
              max={23}
              value={c.freeTimeHourStart ?? 7}
              onChange={(value) => set({ freeTimeHourStart: Number(value) })}
            />
            <LabeledInput
              label={t('configSections.fullscreen-calendar.endHour')}
              type="number"
              min={1}
              max={24}
              value={c.freeTimeHourEnd ?? 22}
              onChange={(value) => set({ freeTimeHourEnd: Number(value) })}
            />
            <Toggle label={t('configSections.fullscreen-calendar.showTomorrow')} checked={c.freeTimeShowTomorrow !== false} onChange={(value) => set({ freeTimeShowTomorrow: value })} />
          </>
        )}
        {v === 'up-next' && (
          <>
            <LabeledInput
              label={t('configSections.fullscreen-calendar.laterCount')}
              type="number"
              min={0}
              max={6}
              value={c.upNextLaterCount ?? 3}
              onChange={(value) => set({ upNextLaterCount: Number(value) })}
            />
            <Toggle label={t('configSections.fullscreen-calendar.showEarlier')} checked={c.upNextShowEarlier !== false} onChange={(value) => set({ upNextShowEarlier: value })} />
            <Toggle label={t('configSections.fullscreen-calendar.showTomorrow')} checked={c.upNextShowTomorrow !== false} onChange={(value) => set({ upNextShowTomorrow: value })} />
          </>
        )}
        {v === 'family-grid' && (
          <Toggle label={t('configSections.fullscreen-calendar.showEveryoneRow')} checked={c.familyShowEveryoneRow !== false} onChange={(value) => set({ familyShowEveryoneRow: value })} />
        )}
        {v === 'schedule' && (
          <>
            <LabeledInput
              label={t('configSections.fullscreen-calendar.daysToShowAuto')}
              type="number"
              min={0}
              max={7}
              value={c.scheduleDaysToShow ?? 0}
              onChange={(value) => set({ scheduleDaysToShow: Number(value) })}
            />
            <LabeledSelect
              label={t('configSections.fullscreen-calendar.startAnchor')}
              value={c.scheduleStartAnchor ?? 'today'}
              onChange={(value) => set({ scheduleStartAnchor: value })}
              options={START_ANCHOR_OPTIONS}
            />
          </>
        )}
        {v === 'week-list' && (
          <>
            <Toggle label={t('configSections.fullscreen-calendar.collapsePastDays')} checked={c.weekCollapsePastDays !== false} onChange={(value) => set({ weekCollapsePastDays: value })} />
            <Toggle label={t('configSections.fullscreen-calendar.showMeals')} checked={c.showMeals === true} onChange={(value) => set({ showMeals: value })} />
            <Toggle label={t('configSections.fullscreen-calendar.showChores')} checked={c.showChores === true} onChange={(value) => set({ showChores: value })} />
          </>
        )}
        {v === 'month-grid' && (
          <LabeledInput
            label={t('configSections.fullscreen-calendar.maxEventsPerCellAuto')}
            type="number"
            min={0}
            max={8}
            value={c.monthMaxEventsPerCell ?? 0}
            onChange={(value) => set({ monthMaxEventsPerCell: Number(value) })}
          />
        )}
        {v === 'multi-week' && (
          <Slider
            label={t('configSections.fullscreen-calendar.rollingWeeks')}
            value={clampWeeksToShow(c.weeksToShow)}
            min={2}
            max={12}
            step={1}
            onChange={(value) => set({ weeksToShow: value })}
          />
        )}
        {v === 'rolling' && (
          <Slider
            label={t('configSections.fullscreen-calendar.rollingWeeks')}
            value={clampRollingWeeks(c.rollingWeeksToShow)}
            min={1}
            max={8}
            step={1}
            onChange={(value) => set({ rollingWeeksToShow: value })}
          />
        )}
        {v === 'agenda' && (
          <>
            <LabeledInput
              label={t('configSections.fullscreen-calendar.daysAhead')}
              type="number"
              min={7}
              max={30}
              value={c.agendaDaysAhead ?? 14}
              onChange={(value) => set({ agendaDaysAhead: Number(value) })}
            />
            <Toggle label={t('configSections.fullscreen-calendar.hideEmptyDays')} checked={!!c.agendaHideEmptyDays} onChange={(value) => set({ agendaHideEmptyDays: value })} />
            <Toggle label={t('configSections.fullscreen-calendar.showFinishedToday')} checked={c.agendaShowFinishedToday === true} onChange={(value) => set({ agendaShowFinishedToday: value })} />
            <LabeledSelect
              label={t('configSections.fullscreen-calendar.separators')}
              value={c.agendaSeparators ?? 'none'}
              onChange={(value) => set({ agendaSeparators: value })}
              options={SEPARATOR_OPTIONS}
            />
          </>
        )}
        {traits.isTimeGrid && (
          <LabeledSelect
            label={t('configSections.fullscreen-calendar.overlappingEvents')}
            value={c.eventOverlap ?? 'columns'}
            onChange={(value) => set({ eventOverlap: value })}
            options={OVERLAP_OPTIONS}
            hint={sharedHint(v, isTimeGrid)}
          />
        )}
        {traits.isListView && (
          <LabeledInput
            label={t('configSections.fullscreen-calendar.emptyDayText')}
            type="text"
            value={c.emptyDayText ?? ''}
            placeholder={t('configSections.fullscreen-calendar.emptyDayTextPlaceholder')}
            onChange={(value) => set({ emptyDayText: value })}
            hint={sharedHint(v, isListView)}
          />
        )}
        {/* Each view keeps its own answer, so the switch sits with the view. */}
        {descriptionKey && (
          <Toggle label={t('common.showDescription')} checked={!!c[descriptionKey]} onChange={(value) => set({ [descriptionKey]: value })} />
        )}
      </>
    );
  };

  return (
    <>
      <LabeledSelect
        label={t('configSections.fullscreen-calendar.view')}
        value={view}
        onChange={(v) => set({ view: v })}
        options={VIEW_OPTIONS}
      />

      <CalendarViewsFold home={view} offered={offered} labelFor={labelFor} fieldsFor={viewFields} />

      <CalendarWeeksFold
        usedBy={offered.filter((v) => viewUsesWeekStart(weekShape(v))).map(labelFor)}
        startDayLabel={usesWeekStart ? START_DAY_OPTIONS.find((o) => o.value === (c.startDay ?? 'sunday'))?.label ?? '' : ''}
        numbersOn={usesWeekNumbers && c.showWeekNumbers === true}
        weekStart={usesWeekStart && (
          <LabeledSelect
            label={t('configSections.calendar.weekStartsOn')}
            value={c.startDay ?? 'sunday'}
            onChange={(v) => set({ startDay: v })}
            options={START_DAY_OPTIONS}
          />
        )}
        // Down the side of the Month grid; in the title of the views that draw one week.
        weekNumbers={usesWeekNumbers && (
          <Toggle label={t('configSections.fullscreen-calendar.showWeekNumbers')} checked={c.showWeekNumbers === true} onChange={(v) => set({ showWeekNumbers: v })} />
        )}
      />

      {/* ── Calendars: the data coming in, before any styling ── */}
      {/* Name tags are left out of the views whose rows are people already. */}
      <CalendarWhatShowsGroup
        keyPrefix="configSections.fullscreen-calendar"
        config={c}
        set={set}
        availableSources={availableSources}
        googleAuthError={googleAuthError}
        nameTags={any((v) => !viewTraits(v).isPersonView)}
      />

      {/* ── Event rows: how one event reads ── */}
      <CalendarFold label={groups.eventRows} when={dimsPast || showsLocation || showsGridTimes || wrapsTitles || anyListView}>
        {showsLocation && (
          <Toggle label={t('configSections.fullscreen-calendar.showLocation')} checked={c.showLocation !== false} onChange={(v) => set({ showLocation: v })} />
        )}
        {showsGridTimes && (
          <Toggle label={t('configSections.timetable.showStartTimes')} checked={c.gridShowTimes === true} onChange={(v) => set({ gridShowTimes: v })} />
        )}
        {showsGridTimes && (
          <LabeledSelect
            label={t('configSections.calendar.multiDayEvents')}
            value={c.multiDayEvents ?? 'each-day'}
            onChange={(v) => set({ multiDayEvents: v })}
            options={MULTI_DAY_OPTIONS}
          />
        )}
        {wrapsTitles && (
          <Toggle
            label={t('configSections.fullscreen-calendar.wrapEventTitles')}
            checked={c.wrapEventTitles === true}
            onChange={(v) => set({ wrapEventTitles: v })}
          />
        )}
        {anyListView && (
          <>
            <Toggle label={t('configSections.fullscreen-calendar.showCountdown')} checked={c.showCountdown === true} onChange={(v) => set({ showCountdown: v })} />
            {c.showCountdown === true && (
              <Toggle label={t('configSections.fullscreen-calendar.countdownAllDay')} checked={c.countdownAllDay === true} onChange={(v) => set({ countdownAllDay: v })} />
            )}
            <Toggle label={t('configSections.fullscreen-calendar.showProgressBar')} checked={c.showProgressBar === true} onChange={(v) => set({ showProgressBar: v })} />
          </>
        )}
        {dimsPast && (
          <Toggle label={t('configSections.fullscreen-calendar.dimPastEvents')} checked={c.dimPastEvents !== false} onChange={(v) => set({ dimPastEvents: v })}
            // Only a view a wall button opens has anything to dim: say which.
            description={dimsPastIn(view) ? undefined : t('configSections.calendarGroups.weeksUsedBy', { views: formatList(offered.filter(dimsPastIn).map(labelFor), locale) })}
          />
        )}
      </CalendarFold>

      {/* ── Look: whole-module styling ── */}
      <CalendarFold label={groups.look} summary={lookSummary}>
        <FullscreenThemeSelect
          value={c.theme}
          onChange={(theme) => set({ theme })}
          defaultOptionKey="configSections.fullscreen-calendar.themeDefault"
        />
        <LabeledSelect
          label={t('common.density')}
          value={c.density ?? 'cozy'}
          onChange={(v) => set({ density: v })}
          options={DENSITY_OPTIONS}
        />
        <LabeledSelect
          label={t('configSections.fullscreen-calendar.typographySize')}
          value={c.typographySize ?? 'medium'}
          onChange={(v) => set({ typographySize: v })}
          options={TYPOGRAPHY_OPTIONS}
        />
        <FullscreenAccentPicker label={t('configSections.fullscreen-calendar.accentColor')} value={c.accentColor} themeAccent={themeAccent} onChange={(v) => set({ accentColor: v })} />
        {/* Today highlight and weekend shade: the single-day views have neither to draw. */}
        {anyManyDays && (
          <LabeledSelect
            label={t('configSections.fullscreen-calendar.todayHighlight')}
            value={c.todayHighlightStyle ?? 'full'}
            onChange={(v) => set({ todayHighlightStyle: v })}
            options={TODAY_HIGHLIGHT_OPTIONS}
          />
        )}
        {anyManyDays && (
          <Toggle label={t('configSections.fullscreen-calendar.shadeWeekends')} checked={c.shadeWeekends !== false} onChange={(v) => set({ shadeWeekends: v })} />
        )}
        {/* A now-line needs a time axis; the list views and month grid have none. */}
        {anyTimeGrid && (
          <Toggle label={t('configSections.fullscreen-calendar.showNowLine')} checked={c.showNowLine !== false} onChange={(v) => set({ showNowLine: v })} />
        )}
        <LabeledSelect
          label={t('configSections.fullscreen-calendar.weatherPlacement')}
          // The EFFECTIVE placement for the current view: a richer placement
          // chosen in another view degrades to the header pill at render time,
          // and the select shows that same truth instead of an option this
          // view can't express.
          value={effectiveWeatherPlacement(view, c)}
          onChange={(v) => set({ weatherPlacement: v })}
          options={
            // Each view offers only the placements it can render: driven by
            // the same registry the display uses to pick weather surfaces.
            WEATHER_PLACEMENT_OPTIONS.filter((o) => {
              if (o.value === 'off' || o.value === 'header') return true;
              if (o.value === 'days') return viewWeather.days;
              if (o.value === 'events') return viewWeather.events;
              return viewWeather.days && viewWeather.events; // days-and-events
            })
          }
        />
      </CalendarFold>

      {/* ── Advanced looks: the rule engines, collapsed ── */}
      <CalendarRulesGroup eventRules={c.eventRules} dayRules={c.dayRules}>
        <CalendarRulesEditor
          eventRules={c.eventRules}
          dayRules={c.dayRules}
          availableSources={availableSources}
          onChange={(patch) => set(patch)}
        />
      </CalendarRulesGroup>

      {/* ── Touch: interaction, not appearance ── */}
      <CalendarTouchGroup
        keyPrefix="configSections.fullscreen-calendar"
        config={c}
        set={set}
        views={{ home: view, order: FULLSCREEN_CALENDAR_VIEW_ORDER, labelFor: (v) => tModules(viewTraits(v).labelKey) }}
      />
    </>
  );
}

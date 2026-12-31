'use client';

import Toggle from '@/components/ui/Toggle';
import ColorPicker from '@/components/ui/ColorPicker';
import LabeledInput from '@/components/ui/LabeledInput';
import LabeledSelect from '@/components/ui/LabeledSelect';
import Slider from '@/components/ui/Slider';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import { clampRollingWeeks, clampWeeksToShow, isGridView, isThemedGridView, defaultGridMaxEventsPerCell, cardViewUsesWeekStart, cardViewShowsWeekNumbers } from '@/lib/calendar-utils';
import { DEFAULT_CALENDAR_ACCENT } from '@/lib/calendar-color';
import { useTranslate } from '@/i18n';
import { useCalendarSources } from './CalendarSourceFilter';
import { CalendarRulesEditor } from './CalendarRulesEditor';
import { CalendarFold, CalendarRulesGroup, CalendarTouchGroup, CalendarViewsFold, CalendarWeeksFold, CalendarWhatShowsGroup, useCalendarGroupLabels, useSharedViewHint } from './CalendarSettingsGroups';
import type { CalendarEventRule, CalendarDayRule, AgendaSeparators, CalendarAllDayStyle, CalendarLegendPlacement, CalendarLegendMode, CalendarMultiDayEvents, CalendarPeopleFilter as CalendarPeopleFilterValue, CalendarTitleFilter, CalendarViewMode, EventTapStyle, ModuleInstance } from '@/types/config';
import { CALENDAR_CARD_VIEW_ORDER, viewsOnOffer } from '@/lib/calendar-wall-switch';
import { CARD_VIEW_BUTTONS } from '@/components/modules/calendar/view-buttons';
import { useMultiDayEventOptions, useWeekStartOptions } from './option-hooks';

export function CalendarConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  // The wall's own words for each view, so the Touch ticks name its buttons.
  const tModules = useTranslate('modules');
  const { config: c, set } = useModuleConfig<{
    viewMode?: CalendarViewMode;
    daysToShow?: number;
    showTime?: boolean;
    showLocation?: boolean;
    showEventBackground?: boolean;
    allDayStyle?: CalendarAllDayStyle;
    maxEvents?: number;
    showWeekNumbers?: boolean;
    sourceFilter?: string[];
    titleFilter?: CalendarTitleFilter;
    accentColor?: string;
    dailyShowDescription?: boolean;
    agendaShowDescription?: boolean;
    agendaShowFinishedToday?: boolean;
    eventTapDetails?: boolean;
    eventTapStyle?: EventTapStyle;
    addEvents?: boolean;
    wallViews?: CalendarViewMode[];
    showOnePerson?: boolean;
    weeksToShow?: number;
    gridMaxEventsPerCell?: number;
    gridDayLabelScale?: number;
    startDay?: string;
    gridEventStyle?: string;
    gridEventPillBackground?: boolean;
    gridTheme?: string;
    multiDayEvents?: CalendarMultiDayEvents;
    showCountdown?: boolean;
    showProgressBar?: boolean;
    emptyDayText?: string;
    agendaSeparators?: AgendaSeparators;
    showLegend?: CalendarLegendPlacement;
    legendMode?: CalendarLegendMode;
    showNameTags?: boolean;
    showDayNotes?: boolean;
    peopleFilter?: CalendarPeopleFilterValue;
    dimPastEvents?: boolean;
    showNowRule?: boolean;
    eventRules?: CalendarEventRule[];
    dayRules?: CalendarDayRule[];
  }>(mod, screenId);
  const viewMode = c.viewMode ?? 'daily';
  const gridTheme = c.gridTheme ?? 'banner';

  const VIEW_MODES = [
    { value: 'daily', label: t('configSections.calendar.viewDaily') },
    { value: 'agenda', label: t('configSections.calendar.viewAgenda') },
    { value: 'week', label: t('configSections.calendar.viewWeek') },
    { value: 'multi-week', label: t('configSections.calendar.viewMultiWeek') },
    { value: 'rolling', label: t('configSections.calendar.viewRolling') },
    { value: 'month', label: t('configSections.calendar.viewMonth') },
  ] as const;

  const START_DAY_OPTIONS = useWeekStartOptions();
  const MULTI_DAY_OPTIONS = useMultiDayEventOptions();

  const GRID_EVENT_STYLE_OPTIONS = [
    { value: 'classic', label: t('configSections.calendar.gridEventStyleClassic') },
    { value: 'colored', label: t('configSections.calendar.gridEventStyleColored') },
  ] as const;

  const GRID_THEME_OPTIONS = [
    { value: 'banner', label: t('configSections.calendar.themeBanner') },
    { value: 'clean', label: t('configSections.calendar.themeClean') },
    { value: 'minimal', label: t('configSections.calendar.themeMinimal') },
    { value: 'vivid', label: t('configSections.calendar.themeVivid') },
  ] as const;

  const { availableSources, googleAuthError } = useCalendarSources('configSections.calendar');
  const groups = useCalendarGroupLabels();

  // Everything below asks about the views on offer, not only the calendar's
  // own: a setting hidden for the own view still shapes a view a button borrows.
  const offered = viewsOnOffer(viewMode, c.wallViews, CALENDAR_CARD_VIEW_ORDER, c.eventTapDetails === true);
  const any = (uses: (v: CalendarViewMode) => boolean) => offered.some(uses);
  const labelFor = (v: CalendarViewMode) => VIEW_MODES.find((o) => o.value === v)?.label ?? v;
  // One number for several views: each block that shows it says so.
  const sharedHint = useSharedViewHint(offered, labelFor);
  const isList = (v: CalendarViewMode) => v === 'daily' || v === 'agenda';
  const countsWeeks = (v: CalendarViewMode) => v === 'multi-week' || v === 'rolling';
  const usesWeekStart = any((v) => cardViewUsesWeekStart(v, c.agendaSeparators));
  const usesWeekNumbers = any(cardViewShowsWeekNumbers);
  const anyListView = any((v) => v === 'daily' || v === 'agenda');
  const anyDaily = any((v) => v === 'daily');
  const anyThemedGrid = any(isThemedGridView);
  // The modern themes carry their own pill styling; gridEventStyle and the
  // pill toggle only apply to the themed grids under the banner theme (and
  // to the week grid always).
  const showsGridEventStyle = any((v) => isGridView(v) && !(isThemedGridView(v) && gridTheme !== 'banner'));
  const classicPills = (c.gridEventStyle ?? 'classic') === 'classic';
  // The lists always offer the time switch; the week grid's classic pills
  // show start times when there is a column to read them in.
  const showsTime = anyListView || (any((v) => v === 'week') && classicPills);

  /** One view's own settings: what only that view draws with. */
  const viewFields = (v: CalendarViewMode) => {
    const rolling = v === 'rolling';
    const list = isList(v);
    return (
      <>
        {v === 'daily' && (
          <LabeledInput
            label={t('configSections.calendar.daysToShow')}
            type="number"
            min={1}
            max={14}
            value={c.daysToShow ?? 3}
            onChange={(value) => set({ daysToShow: Number(value) })}
          />
        )}
        {v === 'agenda' && (
          <LabeledInput
            label={t('configSections.calendar.maxEvents')}
            type="number"
            min={1}
            max={100}
            value={c.maxEvents ?? 20}
            onChange={(value) => set({ maxEvents: Number(value) })}
          />
        )}
        {/* The rolling grid clamps its weeks 1-8, the multi-week grid 2-12. */}
        {countsWeeks(v) && (
          <Slider
            label={t('configSections.calendar.weeksToShow')}
            value={rolling ? clampRollingWeeks(c.weeksToShow) : clampWeeksToShow(c.weeksToShow)}
            min={rolling ? 1 : 2}
            max={rolling ? 8 : 12}
            step={1}
            onChange={(value) => set({ weeksToShow: value })}
            hint={sharedHint(v, countsWeeks)}
          />
        )}
        {isGridView(v) && (
          <Slider
            label={t('configSections.calendar.eventsPerCell')}
            value={c.gridMaxEventsPerCell ?? defaultGridMaxEventsPerCell(v)}
            min={2}
            max={10}
            step={1}
            onChange={(value) => set({ gridMaxEventsPerCell: value })}
            hint={sharedHint(v, isGridView)}
          />
        )}
        {isGridView(v) && (
          <Slider
            label={t('configSections.calendar.dayLabelScale')}
            value={c.gridDayLabelScale ?? 1}
            min={0.8}
            max={2}
            step={0.1}
            displayValue={`${Math.round((c.gridDayLabelScale ?? 1) * 100)}%`}
            onChange={(value) => set({ gridDayLabelScale: value })}
            hint={sharedHint(v, isGridView)}
          />
        )}
        {v === 'agenda' && (
          <LabeledSelect
            label={t('configSections.calendar.separators')}
            value={c.agendaSeparators ?? 'none'}
            onChange={(value) => set({ agendaSeparators: value })}
            options={[
              { value: 'none', label: t('configSections.calendar.separatorsNone') },
              { value: 'weeks', label: t('configSections.calendar.separatorsWeeks') },
              { value: 'weeks-and-months', label: t('configSections.calendar.separatorsWeeksMonths') },
            ]}
          />
        )}
        {v === 'agenda' && (
          <Toggle
            label={t('configSections.calendar.showFinishedToday')}
            checked={c.agendaShowFinishedToday === true}
            onChange={(value) => set({ agendaShowFinishedToday: value })}
          />
        )}
        {list && (
          <LabeledInput
            label={t('configSections.calendar.emptyDayText')}
            type="text"
            value={c.emptyDayText ?? ''}
            placeholder={t('configSections.calendar.emptyDayTextPlaceholder')}
            onChange={(value) => set({ emptyDayText: value })}
            hint={sharedHint(v, isList)}
          />
        )}
        {/* Each list keeps its own answer, so the switch sits with the view. */}
        {v === 'daily' && (
          <Toggle label={t('common.showDescription')} checked={!!c.dailyShowDescription} onChange={(value) => set({ dailyShowDescription: value })} />
        )}
        {v === 'agenda' && (
          <Toggle label={t('common.showDescription')} checked={!!c.agendaShowDescription} onChange={(value) => set({ agendaShowDescription: value })} />
        )}
      </>
    );
  };

  return (
    <>
      <LabeledSelect
        label={t('configSections.calendar.viewMode')}
        value={viewMode}
        onChange={(v) => set({ viewMode: v })}
        options={VIEW_MODES}
      />

      <CalendarViewsFold home={viewMode} offered={offered} labelFor={labelFor} fieldsFor={viewFields} />

      <CalendarWeeksFold
        usedBy={offered.filter((v) => cardViewUsesWeekStart(v, c.agendaSeparators)).map(labelFor)}
        startDayLabel={usesWeekStart ? START_DAY_OPTIONS.find((o) => o.value === (c.startDay ?? 'sunday'))?.label ?? '' : ''}
        numbersOn={usesWeekNumbers && !!c.showWeekNumbers}
        weekStart={usesWeekStart && (
          <LabeledSelect
            label={t('configSections.calendar.weekStartsOn')}
            value={c.startDay ?? 'sunday'}
            onChange={(v) => set({ startDay: v })}
            options={START_DAY_OPTIONS}
          />
        )}
        weekNumbers={usesWeekNumbers && (
          <Toggle label={t('configSections.calendar.showWeekNumbers')} checked={!!c.showWeekNumbers} onChange={(v) => set({ showWeekNumbers: v })} />
        )}
      />

      {/* ── Calendars: the data coming in, before any styling ── */}
      <CalendarWhatShowsGroup
        keyPrefix="configSections.calendar"
        config={c}
        set={set}
        availableSources={availableSources}
        googleAuthError={googleAuthError}
      />

      {/* ── Event rows: how one event reads ── */}
      <CalendarFold label={groups.eventRows} when={anyListView || showsTime || showsGridEventStyle || anyThemedGrid}>
        {showsTime && (
          <Toggle label={t('configSections.calendar.showTime')} checked={c.showTime !== false} onChange={(v) => set({ showTime: v })} />
        )}
        {anyListView && (
          <>
            <Toggle label={t('configSections.calendar.showLocation')} checked={!!c.showLocation} onChange={(v) => set({ showLocation: v })} />
            <Toggle label={t('configSections.calendar.showEventBackground')} checked={c.showEventBackground !== false} onChange={(v) => set({ showEventBackground: v })} />
            <LabeledSelect
              label={t('configSections.calendar.allDayStyle')}
              value={c.allDayStyle ?? 'full'}
              onChange={(v) => set({ allDayStyle: v })}
              options={[
                { value: 'full', label: t('configSections.calendar.allDayStyleFull') },
                { value: 'title-only', label: t('configSections.calendar.allDayStyleTitleOnly') },
              ]}
            />
            <Toggle label={t('configSections.calendar.showCountdown')} checked={c.showCountdown === true} onChange={(v) => set({ showCountdown: v })} />
            <Toggle label={t('configSections.calendar.showProgressBar')} checked={c.showProgressBar === true} onChange={(v) => set({ showProgressBar: v })} />
          </>
        )}
        {anyDaily && (
          <>
            <Toggle label={t('configSections.calendar.dimPastEvents')} checked={c.dimPastEvents === true} onChange={(v) => set({ dimPastEvents: v })} />
            <Toggle label={t('configSections.calendar.showNowRule')} checked={c.showNowRule === true} onChange={(v) => set({ showNowRule: v })} />
          </>
        )}
        {anyThemedGrid && (
          <LabeledSelect
            label={t('configSections.calendar.multiDayEvents')}
            value={c.multiDayEvents ?? 'each-day'}
            onChange={(v) => set({ multiDayEvents: v })}
            options={MULTI_DAY_OPTIONS}
          />
        )}
        {showsGridEventStyle && (
          <LabeledSelect
            label={t('configSections.calendar.gridEventStyle')}
            value={c.gridEventStyle ?? 'classic'}
            onChange={(v) => set({ gridEventStyle: v })}
            options={GRID_EVENT_STYLE_OPTIONS}
          />
        )}
        {showsGridEventStyle && !classicPills && (
          <Toggle
            label={t('configSections.calendar.gridEventPill')}
            checked={!!c.gridEventPillBackground}
            onChange={(v) => set({ gridEventPillBackground: v })}
          />
        )}
      </CalendarFold>

      {/* ── Look: whole-module styling ── */}
      <CalendarFold label={groups.look} summary={anyThemedGrid ? GRID_THEME_OPTIONS.find((o) => o.value === gridTheme)?.label : undefined}>
        {anyThemedGrid && (
          <LabeledSelect
            label={t('configSections.calendar.gridTheme')}
            value={gridTheme}
            onChange={(v) => set({ gridTheme: v })}
            options={GRID_THEME_OPTIONS}
          />
        )}
        <ColorPicker
          label={t('configSections.calendar.accentColor')}
          swatches="accent"
          value={c.accentColor ?? DEFAULT_CALENDAR_ACCENT}
          onChange={(v) => set({ accentColor: v })}
          defaultValue={DEFAULT_CALENDAR_ACCENT}
          resetLabel={t('common.resetToDefault')}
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
        keyPrefix="configSections.calendar"
        config={c}
        set={set}
        views={{ home: viewMode, order: CALENDAR_CARD_VIEW_ORDER, labelFor: (v) => tModules(CARD_VIEW_BUTTONS[v]?.labelKey ?? v) }}
        cardHeight={mod.size.h}
      />
    </>
  );
}

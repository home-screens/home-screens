'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import AccordionSection from '@/components/editor/AccordionSection';
import LabeledSelect from '@/components/ui/LabeledSelect';
import SectionHeading from '@/components/ui/SectionHeading';
import Toggle from '@/components/ui/Toggle';
import FieldHint from '@/components/ui/FieldHint';
import { CHECKBOX_CLASS } from '@/components/ui/input-classes';
import { useLocale, useTranslate } from '@/i18n';
import { formatList } from '@/i18n/formatters';
import { useEditorStore } from '@/stores/editor-store';
import type {
  CalendarDayRule, CalendarEventRule, CalendarLegendMode, CalendarLegendPlacement,
  CalendarPeopleFilter as CalendarPeopleFilterValue, CalendarTitleFilter, EventTapStyle,
} from '@/types/config';
import { CalendarDayNotesToggle } from './CalendarDayNotesToggle';
import { CalendarPeopleFilter, LegendModeSelect, NameTagsToggle, ShowOnePersonToggle, useCalendarRoster } from './CalendarPeopleControls';
import { canPickAnotherView, CARD_SWITCH_MIN_HEIGHT, wallViewChoices } from '@/lib/calendar-wall-switch';
import { CalendarSourceFilter, type CalendarSource } from './CalendarSourceFilter';
import { CalendarTitleFilterControl } from './CalendarTitleFilter';
import Notice from '@/components/ui/Notice';
import { settingsPlaceText } from '@/lib/settings-route';
import { editorFetch } from '@/lib/editor-fetch';
import { entryForModule } from '@/lib/calendar-event-form';
import { peopleSelection } from '@/lib/calendar-people';
import { hasPeopleFilter } from '@/lib/family-groups';
import { calendarPeopleForFamily } from '@/lib/module-props';
import type { CalendarEntryInfo } from '@/lib/calendar-event-writes';

/**
 * Shared grouping shell for the two calendar config sections. Both modules
 * render the same six groups in the same order (view picker (ungrouped),
 * Calendars, <current view>, Event rows, Look, Advanced looks, Touch) so
 * learning one panel teaches the other. Headings are `SectionHeading` (the
 * same primitive `TextConfigSection` uses) and the rules live behind a
 * collapsed `AccordionSection`, because they are the tallest and least-often
 * touched block.
 */

const KEY = 'configSections.calendarGroups';

/** Heading for a group; renders nothing when the group has no visible rows,
 *  so a view whose group is entirely conditional never shows a bare label. */
export function CalendarGroup({ label, when = true, children }: {
  label: string;
  when?: boolean;
  children: ReactNode;
}) {
  if (!when) return null;
  return (
    <>
      <SectionHeading>{label}</SectionHeading>
      {children}
    </>
  );
}

/**
 * A group of the calendar settings that folds. `summary` says what the group
 * holds while it is shut, so folding never hides what is set. Renders nothing
 * when the group has no rows for the views on offer.
 */
export function CalendarFold({ label, summary, defaultOpen = false, when = true, children }: {
  label: string;
  summary?: string;
  defaultOpen?: boolean;
  when?: boolean;
  children: ReactNode;
}) {
  if (!when) return null;
  return (
    <div className="border-t border-hs-border pt-1" data-calendar-fold>
      <AccordionSection title={label} defaultOpen={defaultOpen} badge={summary || undefined}>
        {children}
      </AccordionSection>
    </div>
  );
}

/**
 * One view's own settings inside the Views fold: the calendar's own view
 * open, each view a wall button switches to shut until it is wanted.
 */
function CalendarViewBlock({ view, label, own, children }: {
  view: string;
  label: string;
  own: boolean;
  children: ReactNode;
}) {
  const t = useTranslate('editor');
  const [open, setOpen] = useState(own);
  return (
    <div className="rounded-lg border border-hs-border-strong bg-hs-card/45" data-view-block={view}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-2.5 py-2 text-left"
      >
        <ChevronRight className={`h-3 w-3 flex-shrink-0 text-hs-text-faint transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />
        <span className="truncate text-[13px] font-medium text-hs-text-body">{label}</span>
        <span className={`ml-auto whitespace-nowrap text-[11px] ${own ? 'text-hs-accent-hover' : 'text-hs-text-faint'}`}>
          {t(own ? `${KEY}.wallViewsOwn` : `${KEY}.viewOnWall`)}
        </span>
      </button>
      {open && <div className="space-y-3 px-2.5 pb-3 pt-1">{children}</div>}
    </div>
  );
}

/**
 * The Views fold: a block for the calendar's own view, then one for each view
 * the wall's buttons offer, so a borrowed view's settings can be changed
 * without making it the calendar's own first.
 */
export function CalendarViewsFold<V extends string>({ home, offered, labelFor, fieldsFor }: {
  home: V;
  offered: readonly V[];
  labelFor: (view: V) => string;
  fieldsFor: (view: V) => ReactNode;
}) {
  const t = useTranslate('editor');
  const others = offered.filter((view) => view !== home);
  const summary = others.length === 0 ? labelFor(home) : `${labelFor(home)} + ${others.length}`;
  return (
    <CalendarFold label={t(`${KEY}.views`)} summary={summary} defaultOpen>
      <div className="space-y-1.5">
        {[home, ...others].map((view) => (
          // Keyed by the view and whether it is the own one, so a block opens
          // when its view becomes the calendar's and shuts when it stops being.
          <CalendarViewBlock key={`${view}:${view === home}`} view={view} label={labelFor(view)} own={view === home}>
            {fieldsFor(view)}
          </CalendarViewBlock>
        ))}
      </div>
      <FieldHint>{t(`${KEY}.viewsHint`)}</FieldHint>
    </CalendarFold>
  );
}

/**
 * The help line for a setting several views share, drawn in each view's own
 * block: it names the other views on offer that change with it. Nothing when
 * no other view on offer uses it.
 */
export function useSharedViewHint<V extends string>(offered: readonly V[], labelFor: (view: V) => string) {
  const t = useTranslate('editor');
  const locale = useLocale();
  return (view: V, uses: (view: V) => boolean): string | undefined => {
    const others = offered.filter((other) => other !== view && uses(other)).map(labelFor);
    return others.length === 0 ? undefined : t(`${KEY}.alsoChanges`, { views: formatList(others, locale) });
  };
}

/**
 * The Weeks fold: the first day of the week and week numbers, which several
 * views share. Each shows while any view on offer uses it, and the fold names
 * those views so a setting the own view ignores is not a puzzle.
 */
export function CalendarWeeksFold({ weekStart, weekNumbers, usedBy, startDayLabel, numbersOn }: {
  weekStart: ReactNode;
  weekNumbers: ReactNode;
  /** The names of the views on offer that use either setting. */
  usedBy: string[];
  /** The chosen first day in words, for the summary; empty when no view uses it. */
  startDayLabel: string;
  numbersOn: boolean;
}) {
  const t = useTranslate('editor');
  const locale = useLocale();
  if (usedBy.length === 0) return null;
  const summary = [startDayLabel, numbersOn ? t(`${KEY}.weeksSummaryNumbers`) : ''].filter(Boolean).join(' · ');
  return (
    <CalendarFold label={t(`${KEY}.weeks`)} summary={summary} defaultOpen>
      {weekStart}
      {weekNumbers}
      <FieldHint>{t(`${KEY}.weeksUsedBy`, { views: formatList(usedBy, locale) })}</FieldHint>
    </CalendarFold>
  );
}

export function useCalendarGroupLabels() {
  const t = useTranslate('editor');
  return {
    eventRows: t(`${KEY}.eventRows`),
    look: t(`${KEY}.look`),
    // calendars and touch are whole shared groups (below) with their own headings.
    // advancedLooks is deliberately absent: CalendarRulesGroup owns that
    // heading and translates the key itself.
  };
}

/**
 * Collapsed home for the two rule lists. The badge reports how many rules
 * exist so collapsing never hides configured state: an empty list says so
 * rather than showing nothing, which would read the same as "not loaded".
 */
export function CalendarRulesGroup({ eventRules, dayRules, children }: {
  eventRules: CalendarEventRule[] | undefined;
  dayRules: CalendarDayRule[] | undefined;
  children: ReactNode;
}) {
  const t = useTranslate('editor');
  const count = (eventRules?.length ?? 0) + (dayRules?.length ?? 0);
  const badge = count === 0
    ? t(`${KEY}.ruleCountNone`)
    : count === 1
      ? t(`${KEY}.ruleCountOne`)
      : t(`${KEY}.ruleCountOther`, { count });
  return (
    <CalendarFold label={t(`${KEY}.advancedLooks`)} summary={badge}>
      {children}
    </CalendarFold>
  );
}

/** Where each calendar module keeps its own wording in the `editor` dictionary. */
type CalendarKeyPrefix = 'configSections.calendar' | 'configSections.fullscreen-calendar';

// Stable selector fallback: a literal `?? []` inside a zustand selector
// re-renders forever when the key is absent (React #185, tab crash).
const EMPTY_IDS: string[] = [];

/** The fields of "Calendars", the same on both calendar modules. */
interface WhatShowsConfig {
  sourceFilter?: string[];
  peopleFilter?: CalendarPeopleFilterValue;
  titleFilter?: CalendarTitleFilter;
  showLegend?: CalendarLegendPlacement;
  legendMode?: CalendarLegendMode;
  showNameTags?: boolean;
  showDayNotes?: boolean;
}

/**
 * "Calendars": which calendars, people and titles come in, the colour key,
 * name tags and day notes. One group for both calendar modules, so a control
 * or a warning added here reaches both. The caller keeps `useCalendarSources`
 * (its rules editor needs the list too, and each call asks the hub for the
 * Google calendars) and hands over what it returned.
 */
export function CalendarWhatShowsGroup({ keyPrefix, config: c, set, availableSources, googleAuthError, nameTags = true }: {
  keyPrefix: CalendarKeyPrefix;
  config: WhatShowsConfig;
  set: (patch: Partial<WhatShowsConfig>) => void;
  availableSources: CalendarSource[];
  /** The hub's Google sign-in has run out, so its calendars cannot be named. */
  googleAuthError: boolean;
  /** Off in the views whose rows are people already, where a tag would say nothing. */
  nameTags?: boolean;
}) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const roster = useCalendarRoster();
  const googleCalendarIds = useEditorStore((s) => s.config?.settings?.calendar?.googleCalendarIds ?? EMPTY_IDS);
  const legendOptions: { value: CalendarLegendPlacement; label: string }[] = [
    { value: 'off', label: t(`${keyPrefix}.legendOff`) },
    { value: 'header', label: t(`${keyPrefix}.legendHeader`) },
    { value: 'footer', label: t(`${keyPrefix}.legendFooter`) },
  ];
  const authExpired = googleAuthError && googleCalendarIds.length > 0;
  const picked = c.sourceFilter?.length ?? 0;
  const filtered = picked > 0 || c.peopleFilter !== undefined || (c.titleFilter?.terms.length ?? 0) > 0;
  const summary = picked === 0 ? t(`${keyPrefix}.allSources`) : `${picked} / ${availableSources.length}`;
  return (
    <>
      {/* Above the fold, not in it: a sign-in that ran out must show while the group is shut. */}
      {authExpired && (
        <Notice tone="warning" size="sm">{t('configSections.calendar.googleAuthExpired', { place: settingsPlaceText(tCore, 'calendar') })}</Notice>
      )}
      {/* Open from the start while anything is left out, so a filter is never folded away. */}
      <CalendarFold label={t(`${KEY}.calendars`)} summary={summary} defaultOpen={filtered}>
        <CalendarSourceFilter
          keyPrefix={keyPrefix}
          availableSources={availableSources}
          sourceFilter={c.sourceFilter ?? []}
          onChange={(next) => set({ sourceFilter: next })}
        />
        <CalendarPeopleFilter value={c.peopleFilter} onChange={(next) => set({ peopleFilter: next })} members={roster.members} groups={roster.groups} owners={roster.owners} />
        <CalendarTitleFilterControl
          keyPrefix={keyPrefix}
          titleFilter={c.titleFilter}
          onChange={(next) => set({ titleFilter: next })}
        />
        <LabeledSelect
          label={t(`${keyPrefix}.showLegend`)}
          value={c.showLegend ?? 'off'}
          onChange={(v) => set({ showLegend: v })}
          options={legendOptions}
        />
        {(c.showLegend ?? 'off') !== 'off' && (
          <LegendModeSelect value={c.legendMode ?? 'calendars'} onChange={(next) => set({ legendMode: next })} owners={roster.owners} groups={roster.groups} />
        )}
        {nameTags && <NameTagsToggle checked={c.showNameTags === true} onChange={(next) => set({ showNameTags: next })} owners={roster.owners} />}
        <CalendarDayNotesToggle checked={c.showDayNotes !== false} onChange={(next) => set({ showDayNotes: next })} />
      </CalendarFold>
    </>
  );
}

interface TouchConfig<V extends string> {
  eventTapDetails?: boolean;
  eventTapStyle?: EventTapStyle;
  addEvents?: boolean;
  wallViews?: V[];
  showOnePerson?: boolean;
  /** Read only here: which calendars the module shows decides where its new events can go. */
  sourceFilter?: string[];
  peopleFilter?: CalendarPeopleFilterValue;
}

/** The module's views for "Switch views on the wall": its own, all of them in order, and the wall's word for each. */
export interface TouchViews<V extends string> {
  home: V;
  order: readonly V[];
  labelFor: (view: V) => string;
}

/**
 * "Touch": whether a tap opens an event, how the details are drawn, whether a
 * tapped day offers "Add event" once adding events is on, and which views and
 * people the wall's buttons offer. Shared by both calendar modules.
 * `cardHeight` is the Calendar card's height, for the note that a short card
 * shows no buttons; the full-screen calendar passes none.
 */
export function CalendarTouchGroup<V extends string>({ keyPrefix, config: c, set, views, cardHeight }: {
  keyPrefix: CalendarKeyPrefix;
  config: TouchConfig<V>;
  set: (patch: Partial<TouchConfig<V>>) => void;
  views: TouchViews<V>;
  cardHeight?: number;
}) {
  const t = useTranslate('editor');
  const roster = useCalendarRoster();
  const tapStyleOptions: { value: EventTapStyle; label: string }[] = [
    { value: 'sheet', label: t(`${keyPrefix}.eventTapStyleSheet`) },
    { value: 'card', label: t(`${keyPrefix}.eventTapStyleCard`) },
  ];
  const tapOn = c.eventTapDetails === true;
  const buttons = tapOn ? wallViewChoices(views.home, c.wallViews, views.order).length - 1 : 0;
  const summary = [
    t(`${KEY}.${tapOn ? 'summaryOn' : 'summaryOff'}`),
    buttons === 1 ? t(`${KEY}.viewButtonsOne`) : buttons > 1 ? t(`${KEY}.viewButtonsOther`, { count: buttons }) : '',
  ].filter(Boolean).join(' · ');
  return (
    <CalendarFold label={t(`${KEY}.touch`)} summary={summary}>
      <Toggle label={t(`${keyPrefix}.eventTapDetails`)} checked={c.eventTapDetails === true} onChange={(v) => set({ eventTapDetails: v })} />
      {c.eventTapDetails === true && (
        <LabeledSelect
          label={t(`${keyPrefix}.eventTapStyle`)}
          value={c.eventTapStyle ?? 'sheet'}
          onChange={(v) => set({ eventTapStyle: v })}
          options={tapStyleOptions}
        />
      )}
      {c.eventTapDetails === true && <AddEventsToggle checked={c.addEvents !== false} onChange={(v) => set({ addEvents: v })} sourceFilter={c.sourceFilter} peopleFilter={c.peopleFilter} />}
      {c.eventTapDetails === true && (
        <>
          <WallViewsPicker views={views} picked={c.wallViews} onChange={(next) => set({ wallViews: next })} />
          <ShowOnePersonToggle checked={c.showOnePerson === true} onChange={(v) => set({ showOnePerson: v })} owners={roster.owners} />
          {cardHeight !== undefined && cardHeight < CARD_SWITCH_MIN_HEIGHT && ((c.wallViews?.length ?? 0) > 0 || c.showOnePerson === true) && (
            <FieldHint tone="warning" data-testid="wall-switch-short-card">
              {t(`${KEY}.wallSwitchShortCard`, { min: CARD_SWITCH_MIN_HEIGHT, height: Math.round(cardHeight) })}
            </FieldHint>
          )}
        </>
      )}
    </CalendarFold>
  );
}

/**
 * "Switch views on the wall": the module's views as a check list, the
 * calendar's own ticked for good, three more at most. What is ticked becomes
 * the row of view buttons on a touch wall.
 */
function WallViewsPicker<V extends string>({ views, picked, onChange }: { views: TouchViews<V>; picked: V[] | undefined; onChange: (next: V[]) => void }) {
  const t = useTranslate('editor');
  const { home, order, labelFor } = views;
  const ticked = new Set((picked ?? []).filter((view) => view !== home && order.includes(view)));
  const full = !canPickAnotherView(home, picked, order);
  const toggle = (view: V, on: boolean) =>
    onChange(order.filter((v) => v !== home && (v === view ? on : ticked.has(v))));
  return (
    <div className="flex flex-col gap-1" data-field-id="wallViews">
      <span className="text-xs text-hs-text-muted">{t(`${KEY}.wallViews`)}</span>
      <div className="rounded-md bg-hs-card border border-hs-border-strong">
        {order.map((view) => {
          const own = view === home;
          const on = own || ticked.has(view);
          const locked = own || (!on && full);
          return (
            <label
              key={view}
              data-wall-view-option={view}
              className={`flex items-center gap-2.5 px-3 py-1.5 ${locked ? 'cursor-default' : 'cursor-pointer hover:bg-hs-hover'}`}
            >
              <input type="checkbox" className={CHECKBOX_CLASS} checked={on} disabled={locked} onChange={(event) => toggle(view, event.target.checked)} />
              <span className={`text-sm truncate ${locked && !own ? 'text-hs-text-faint' : 'text-hs-text-body'}`}>{labelFor(view)}</span>
              {own && <span className="ml-auto text-[11px] text-hs-text-faint whitespace-nowrap">{t(`${KEY}.wallViewsOwn`)}</span>}
            </label>
          );
        })}
      </div>
      <FieldHint>
        {full ? t(`${KEY}.wallViewsFull`) : t(`${KEY}.wallViewsHint`, { view: labelFor(home) })}
      </FieldHint>
    </div>
  );
}

/**
 * "Add events from a day" and its help line, for every calendar module that
 * opens a day.
 */
export function AddEventsToggle({ checked, onChange, sourceFilter, peopleFilter }: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The module's Calendars choice and its "Show only these people", which decide where a new event can go. */
  sourceFilter?: readonly string[];
  peopleFilter?: CalendarPeopleFilterValue;
}) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const nothingTakesEvents = useNothingTakesEvents(sourceFilter, peopleFilter);
  if (nothingTakesEvents) {
    // The switch stays as it was set: ticking another calendar brings Add event back with no second step.
    return (
      <div className="flex flex-col gap-0.5">
        <Toggle label={t(`${KEY}.addEvents`)} checked={checked} onChange={onChange} />
        <FieldHint tone="warning" data-testid="add-events-none">{t(`${KEY}.addEventsNone`)}</FieldHint>
      </div>
    );
  }
  return (
    <Toggle
      label={t(`${KEY}.addEvents`)}
      checked={checked}
      onChange={onChange}
      description={t(`${KEY}.addEventsHelp`, { place: settingsPlaceText(tCore, 'calendar') })}
    />
  );
}

/**
 * Whether a module with these choices shows no calendar a new event can go
 * on, while the household has adding on and some calendar does take events.
 * The wall then offers no "Add event" from it (`entryForModule`, the same
 * rule). Goes by the hub's saved settings, read once when the panel opens.
 */
function useNothingTakesEvents(sourceFilter: readonly string[] | undefined, peopleFilter: CalendarPeopleFilterValue | undefined): boolean {
  const roster = useCalendarRoster();
  const calendar = useEditorStore((s) => s.config?.settings?.calendar);
  const [entry, setEntry] = useState<CalendarEntryInfo | null>(null);
  useEffect(() => {
    let live = true;
    editorFetch('/api/calendar/entry')
      .then(async (res) => {
        if (res.ok && live) setEntry((await res.json()) as CalendarEntryInfo);
      })
      .catch(() => { /* no hint without an answer */ });
    return () => { live = false; };
  }, []);
  return useMemo(() => {
    if (!entry?.enabled || entry.calendars.length === 0) return false;
    const filtered = hasPeopleFilter(peopleFilter);
    // Who owns which calendar is not known yet: say nothing rather than the wrong thing.
    if (filtered && roster.loading) return false;
    const people = filtered ? peopleSelection(peopleFilter, calendarPeopleForFamily(roster.members, calendar), roster.groups) : null;
    return entryForModule(entry, { sourceFilter, people }).calendars.length === 0;
  }, [entry, sourceFilter, peopleFilter, roster.loading, roster.members, roster.groups, calendar]);
}

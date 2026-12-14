'use client';

import { useMemo } from 'react';
import PropertyGroup from './PropertyGroup';
import ScheduleWeekStrip from './ScheduleWeekStrip';
import HomeTimeHint from './HomeTimeHint';
import SunTimesHint from './SunTimesHint';
import FieldHint from '@/components/ui/FieldHint';
import WrappingSelect from '@/components/ui/WrappingSelect';
import { INPUT_CLASS, SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import { useEditorStore } from '@/stores/editor-store';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { useScheduleWindow } from '@/hooks/useScheduleWindow';
import { DAY_PRESETS, matchingDayPreset } from '@/lib/schedule-day-presets';
import { isSunTime } from '@/lib/sun-clock';
import type { ModuleSchedule } from '@/types/config';

/**
 * Where the fields sit, which decides only how they are dressed:
 * `groups` is a module's or screen's Schedule accordion (titled groups),
 * `condition` is a time condition inside the conditions editor (one tight
 * stack), `settings` is a card on a Settings page (roomier boxes).
 */
type Skin = 'groups' | 'condition' | 'settings';

/**
 * `input` is a select's or box's whole class; `box` and `boxGap` are the same
 * split into the box and the space above it, for the shape choice, whose
 * real select lies over its drawn words. `hint` is spacing only: the hint's
 * size comes from the surface (`FieldHint`).
 */
const SKIN: Record<Skin, { input: string; box: string; boxGap: string | undefined; hint: string | undefined; homeHint: string | undefined }> = {
  groups: { input: INPUT_CLASS, box: INPUT_CLASS, boxGap: undefined, hint: 'mt-1.5', homeHint: undefined },
  condition: { input: INPUT_CLASS, box: INPUT_CLASS, boxGap: undefined, hint: undefined, homeHint: '' },
  settings: {
    input: `mt-1 block w-full ${SETTINGS_INPUT_CLASS}`,
    box: `w-full ${SETTINGS_INPUT_CLASS}`,
    boxGap: 'mt-1',
    hint: undefined,
    homeHint: '-mt-1.5',
  },
};

interface ScheduleWindowFieldsProps {
  /** The days and hours being edited. `invert` is drawn by the strip, never changed here. */
  window: ModuleSchedule;
  onPatch: (next: Partial<ModuleSchedule>) => void;
  skin: Skin;
  labels: { from: string; until: string };
  testIds: { shape: string; endDay: string };
  /** `opened`: a screen that shows only when opened, whose schedule says when it can be opened. */
  wording?: 'show' | 'opened';
}

/**
 * The body of every day-and-time window in the editor: how it repeats, the
 * week strip, From and Until, and the day a stretch ends on. A module's
 * schedule, a screen's, a time condition and a profile's schedule all store
 * the same four fields and must agree about what they mean, so they draw
 * them from here; each keeps its own switch for turning the window on and
 * its own wording for hiding during it.
 */
export default function ScheduleWindowFields({
  window,
  onPatch,
  skin,
  labels,
  testIds,
  wording = 'show',
}: ScheduleWindowFieldsProps) {
  const t = useTranslate('editor');
  const formattingLocale = useFormattingLocale();
  const timeFormat = useEditorStore((s) => s.config?.settings.timeFormat);
  const dayNames = useMemo(
    () => getLocalizedDayNames(formattingLocale, 'full'),
    [formattingLocale],
  );
  const { shape, spanDays, startDay, toggleDay, setShape } = useScheduleWindow(window, onPatch);
  const look = SKIN[skin];
  const grouped = skin === 'groups';
  const labelGap = skin === 'settings' ? 'block' : 'flex flex-col gap-0.5';

  /* The whole meaning of this choice is in its words, a sentence in every
     language, and the column is narrow (a condition inside a group is
     narrower still), so the chosen one wraps rather than being cut off. */
  const shapeSelect = (
    <WrappingSelect
      value={shape}
      options={[
        { value: 'repeat', label: t('scheduleEditor.shapeRepeat') },
        { value: 'span', label: t('scheduleEditor.shapeSpan') },
      ]}
      onChange={setShape}
      boxClassName={look.box}
      className={look.boxGap}
      aria-label={t('scheduleEditor.repeatTitle')}
      data-testid={testIds.shape}
      nameTestId={`${testIds.shape}-name`}
    />
  );

  /* One click for the three sets of days nearly every schedule uses; picking
     weekends day by day on the strip takes five. A stretch across several
     days starts on one day, so it has no set of days to pick. */
  const activePreset = matchingDayPreset(window.daysOfWeek);
  const dayPresets = shape === 'repeat' && (
    <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label={t('scheduleEditor.dayPresetsLabel')} data-testid="schedule-day-presets">
      {DAY_PRESETS.map((preset) => {
        const on = activePreset === preset.id;
        return (
          <button
            key={preset.id}
            type="button"
            aria-pressed={on}
            onClick={() => onPatch({ daysOfWeek: preset.days ? [...preset.days] : undefined })}
            className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors first-letter:uppercase ${
              on
                ? 'border-hs-accent bg-hs-accent/15 text-hs-text-primary'
                : 'border-hs-border-strong text-hs-text-muted hover:bg-hs-hover hover:text-hs-text-secondary'
            }`}
          >
            {t(`scheduleEditor.summary.${preset.id}`)}
          </button>
        );
      })}
    </div>
  );

  /* The strip shows the same facts a summary sentence and a row of day chips
     would and, unlike them, shows which day an overnight window ends on. */
  const strip = (
    <ScheduleWeekStrip
      wording={wording}
      schedule={window}
      timeFormat={timeFormat}
      shape={shape}
      onToggleDay={toggleDay}
      onDragEdge={onPatch}
    />
  );

  /* One end of the window: its caption above, what kind of time it is, and a
     clock box only for a set time. Sunrise and sunset need no box: the wall
     works them out each day from the household's location. The controls
     follow their caption rather than sitting inside a label: a label
     wrapping two controls folds the chosen option's words into the time
     box's name. The kind wraps rather than being cut off, as the shape
     choice does: a condition four groups deep leaves it about 70 px, less
     than "Sonnenuntergang" or "Coucher du soleil" needs. */
  const end = (field: 'startTime' | 'endTime', label: string) => {
    const value = window[field];
    const kind: 'set' | 'sunrise' | 'sunset' = isSunTime(value) ? value : 'set';
    const testId = `schedule-${field === 'startTime' ? 'from' : 'until'}-kind`;
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs text-hs-text-muted">{label}</span>
        <WrappingSelect
          value={kind}
          options={[
            { value: 'set', label: t('scheduleEditor.sun.kinds.set') },
            { value: 'sunrise', label: t('scheduleEditor.sun.kinds.sunrise') },
            { value: 'sunset', label: t('scheduleEditor.sun.kinds.sunset') },
          ]}
          onChange={(next) => onPatch({ [field]: next === 'set' ? undefined : next })}
          boxClassName={look.box}
          aria-label={t('scheduleEditor.sun.kindLabel', { end: label })}
          data-testid={testId}
          nameTestId={`${testId}-name`}
          hyphenate
        />
        {kind === 'set' && (
          <input
            type="time"
            value={value ?? ''}
            aria-label={label}
            onChange={(e) => onPatch({ [field]: e.target.value || undefined })}
            className={look.box}
          />
        )}
      </div>
    );
  };

  /* From and Until sit side by side only where each column can show its
     longest choice ("Sonnenuntergang", "Coucher du soleil", "Et fast
     tidspunkt"); in the property panel and a condition they stack. */
  const times = (
    <div className="@container">
      <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
        {end('startTime', labels.from)}
        <div className={skin === 'settings' ? undefined : 'flex flex-col gap-0.5'}>
          {end('endTime', labels.until)}
          {/* A span has one start day, so its end can be named outright rather
              than counted in days. The keyboard path to the same thing
              dragging the strip's end does. */}
          {shape === 'span' && (
            <select
              aria-label={t('scheduleEditor.endsOnLabel')}
              data-testid={testIds.endDay}
              value={String(spanDays)}
              onChange={(e) => onPatch({ endDayOffset: Number(e.target.value) })}
              className={`${look.input} mt-1`}
            >
              {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {dayNames[(startDay + n) % 7]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    </div>
  );

  /* A native time input ignores `placeholder`, so an empty window reads as
     "--:-- --" and nothing else says that empty means all day. */
  const usesSun = isSunTime(window.startTime) || isSunTime(window.endTime);
  const hints = (
    <>
      {usesSun && <SunTimesHint className={look.hint} />}
      <HomeTimeHint className={look.homeHint} />
      <FieldHint className={look.hint}>
        {t(wording === 'opened' ? 'scheduleEditor.opened.allDayHint' : 'scheduleEditor.allDayHint')}
      </FieldHint>
    </>
  );

  if (grouped) {
    return (
      <>
        <PropertyGroup title={t('scheduleEditor.repeatTitle')} accent={1}>
          {shapeSelect}
        </PropertyGroup>
        <PropertyGroup title={t('scheduleEditor.weekPreviewTitle')} accent={2}>
          {dayPresets}
          {strip}
        </PropertyGroup>
        <PropertyGroup title={t('scheduleEditor.timeWindowTitle')} accent={3}>
          {times}
          {hints}
        </PropertyGroup>
      </>
    );
  }

  return (
    <>
      <label className={labelGap}>
        <span className="text-xs text-hs-text-muted">{t('scheduleEditor.repeatTitle')}</span>
        {shapeSelect}
      </label>
      {dayPresets}
      {strip}
      {times}
      {hints}
    </>
  );
}

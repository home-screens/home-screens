'use client';

import { useState } from 'react';
import Toggle from '@/components/ui/Toggle';
import Button from '@/components/ui/Button';
import LabeledField from '@/components/ui/LabeledField';
import { useModuleConfig } from '@/hooks/useModuleConfig';
import { useListEditor } from '@/hooks/useListEditor';
import ViewSelect from '@/components/editor/ViewSelect';
import { NESTED_INPUT_CLASS } from '@/components/editor/PropertyPanel';
import { useTranslate, useFormattingLocale } from '@/i18n';
import type { ModuleInstance, CountdownEvent, CountdownView, CountdownConfig, CountdownFormat, CountdownPrecision } from '@/types/config';
import { selectCountdownUnits } from '@/components/modules/countdown/countdown-utils';
import type { TimeRemaining } from '@/components/modules/countdown/types';
import { formatDuration } from '@/lib/duration-format';
import { localISODateTime } from '@/lib/timezone';
import { addIsoDays } from '@/lib/iso-date';
import HolidayPickerModal from '@/components/editor/HolidayPickerModal';
import { useEditorHouseholdNow } from '@/components/editor/useEditorHouseholdClock';
import DayArtPicker from '@/components/editor/DayArtPicker';
import HomeTimeHint from '@/components/editor/HomeTimeHint';
import {
  DEFAULT_PICTURE_DAYS_BEFORE,
  carryHolidayPicture,
  daysBeforeFromInput,
  fillsAllYear,
  pictureCanFillScreen,
  pictureChosen,
  pictureRemoved,
  pictureWindowDays,
  placedPicture,
  slidersMatter,
  withYearly,
} from '@/components/editor/countdown-picture-rules';
import FieldHint from '@/components/ui/FieldHint';
import IconButton from '@/components/ui/IconButton';
import LabeledInput from '@/components/ui/LabeledInput';
import Slider from '@/components/ui/Slider';
import StatusPill from '@/components/ui/StatusPill';

/**
 * The days box. It keeps what is being typed to itself and stores the number
 * once the box is left, so going from 14 to 7 never stores the 1 in between.
 * A box left empty or at 0 shows the stored value again.
 */
function DaysBeforeInput({ label, days, onDays }: { label: string; days: number; onDays: (days: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <LabeledInput
      label={label}
      type="number"
      min={1}
      max={365}
      value={typed ?? days}
      onChange={setTyped}
      onBlur={() => {
        const next = typed === null ? undefined : daysBeforeFromInput(typed);
        if (next !== undefined && next !== days) onDays(next);
        setTyped(null);
      }}
      className={NESTED_INPUT_CLASS}
    />
  );
}

export function CountdownConfigSection({ mod, screenId }: { mod: ModuleInstance; screenId: string }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const formattingLocale = useFormattingLocale();
  const householdNow = useEditorHouseholdNow();
  const { config: c, set } = useModuleConfig<CountdownConfig>(mod, screenId);
  const events = c.events ?? [];
  const view = c.view ?? 'all';
  // What the panel shows for an event's picture is where the wall puts it.
  const canFillScreen = pictureCanFillScreen(mod);
  const placed = (ev: CountdownEvent) => placedPicture(ev, canFillScreen);

  const VIEWS: { value: CountdownView; label: string }[] = [
    { value: 'all', label: t('configSections.countdown.viewAll') },
    { value: 'next', label: t('configSections.countdown.viewNext') },
  ];

  const FORMATS: { value: CountdownFormat; label: string }[] = [
    { value: 'flip', label: t('configSections.countdown.formatFlip') },
    { value: 'units', label: t('configSections.countdown.formatUnits') },
    { value: 'unitsUpper', label: t('configSections.countdown.formatUnitsUpper') },
    { value: 'unitsShort', label: t('configSections.countdown.formatUnitsShort') },
    { value: 'colon', label: t('configSections.countdown.formatColon') },
    { value: 'words', label: t('configSections.countdown.formatWords') },
    { value: 'wordsTitle', label: t('configSections.countdown.formatWordsTitle') },
  ];

  const PRECISIONS: { value: CountdownPrecision; label: string }[] = [
    { value: 'auto', label: t('configSections.countdown.precisionAuto') },
    { value: 'days', label: t('configSections.countdown.precisionDays') },
    { value: 'daysHours', label: t('configSections.countdown.precisionDaysHours') },
    { value: 'daysHoursMinutes', label: t('configSections.countdown.precisionDaysHoursMinutes') },
    { value: 'daysHoursMinutesSeconds', label: t('configSections.countdown.precisionDaysHoursMinutesSeconds') },
  ];

  const formatVal = c.format ?? 'flip';
  const precisionVal = c.precision ?? 'auto';

  // Live preview from a fixed sample duration (5d 3h 12m) run through the real
  // countdown pipeline. Flip cards have no text rendering, so skip the preview.
  const sample: TimeRemaining = { days: 5, hours: 3, minutes: 12, seconds: 0, past: false, totalMs: 0 };
  const formatPreview =
    formatVal === 'flip'
      ? null
      : formatDuration(selectCountdownUnits(sample, precisionVal), formatVal, formattingLocale);

  // A new event starts this time tomorrow on the household's wall clock, not
  // UTC's or the laptop's: the date is stored without a zone and the wall
  // reads it in the household's. Starting it "now" made it already past, so
  // with past events hidden (the default) Add looked like it did nothing.
  const nowStamp = localISODateTime(householdNow);
  const tomorrow = addIsoDays(nowStamp.slice(0, 10), 1);
  const { add: addEvent, remove: removeEvent, update: updateEvent } = useListEditor<CountdownEvent>(
    events,
    'events',
    set,
    { name: t('configSections.countdown.defaultEventName'), date: `${tomorrow}${nowStamp.slice(10)}` }
  );

  const [showHolidayPicker, setShowHolidayPicker] = useState(false);

  const handleHolidayConfirm = (holidayEvents: CountdownEvent[], country: string) => {
    // Replace all holiday events with the new selection, preserving custom events
    // and the picture settings of holidays that remain
    const nonHolidays = events.filter((e) => e.source !== 'holiday');
    const previous = new Map(events.filter((e) => e.source === 'holiday').map((e) => [e.name, e]));
    const merged = holidayEvents.map((h) => carryHolidayPicture(h, previous.get(h.name)));
    set({ events: [...nonHolidays, ...merged], holidayCountry: country });
  };

  return (
    <div className="space-y-2">
      {/* View selector */}
      <ViewSelect
        value={view}
        onChange={(v) => set({ view: v })}
        options={VIEWS}
        className={NESTED_INPUT_CLASS}
      />

      {/* Show past events: only relevant for "all" view */}
      {view === 'all' && (
        <Toggle label={t('configSections.countdown.showPastEvents')} checked={!!c.showPastEvents} onChange={(v) => set({ showPastEvents: v })} />
      )}

      <Toggle
        label={t('configSections.countdown.stayOnDay')}
        checked={!!c.stayUntilEndOfDay}
        onChange={(v) => set({ stayUntilEndOfDay: v })}
        description={t('configSections.countdown.stayOnDayHelp')}
      />

      {/* Max is 5.2, not 4: the Next view used to render at scale x 1.3, and
          migration v6 folded that multiplier into the stored value, so an
          existing countdown can legitimately arrive here at up to 4 x 1.3. */}
      <LabeledField label={t('configSections.countdown.scalePercent', { percent: ((c.scale ?? 1) * 100).toFixed(0) })}>
        <input
          type="range"
          min="0.5"
          max="5.2"
          step="0.1"
          value={c.scale ?? 1}
          onChange={(e) => set({ scale: Number(e.target.value) })}
          className="w-full accent-hs-accent"
        />
      </LabeledField>

      {/* Format + precision (shared with Clock's elapsed view; applies to all views) */}
      <div className="flex flex-col gap-1">
        <LabeledField label={t('configSections.countdown.format')}>
          <select
            value={formatVal}
            onChange={(e) => set({ format: e.target.value as CountdownFormat })}
            className={NESTED_INPUT_CLASS}
          >
            {FORMATS.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        </LabeledField>
        <LabeledField label={t('configSections.countdown.precision')}>
          <select
            value={precisionVal}
            onChange={(e) => set({ precision: e.target.value as CountdownPrecision })}
            className={NESTED_INPUT_CLASS}
          >
            {PRECISIONS.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </LabeledField>
        {formatPreview !== null && (
          <span className="text-xs text-hs-text-faint">{formatPreview}</span>
        )}
      </div>

      {/* Events header with Add + Browse Holidays */}
      <div className="flex items-center justify-between">
        <span className="text-xs text-hs-text-muted">{t('configSections.countdown.events')}</span>
        <div className="flex items-center gap-1">
          <Button size="sm" onClick={() => setShowHolidayPicker(true)}>{t('configSections.countdown.holidaysButton')}</Button>
          <Button size="sm" onClick={addEvent}>{tCore('actions.add')}</Button>
        </div>
      </div>

      {/* Event list */}
      {events.map((ev) => {
        const isHoliday = ev.source === 'holiday';
        return (
          <div key={ev.id} className="p-2 bg-hs-card rounded space-y-1">
            <div className="flex items-center gap-1">
              {isHoliday && (
                <StatusPill tone="success" size="sm">{t('configSections.countdown.holidayBadge')}</StatusPill>
              )}
              <input
                type="text"
                value={ev.name}
                onChange={(e) => updateEvent(ev.id, { name: e.target.value })}
                placeholder={t('configSections.countdown.namePlaceholder')}
                className={`flex-1 ${NESTED_INPUT_CLASS}`}
                readOnly={isHoliday}
              />
              <IconButton label={t('configSections.countdown.removeEvent')} onClick={() => removeEvent(ev.id)} />
            </div>
            {!isHoliday && (
              <>
                <input
                  type="datetime-local"
                  value={ev.date.includes('T') ? ev.date.slice(0, 16) : ev.date + 'T00:00'}
                  onChange={(e) => updateEvent(ev.id, { date: e.target.value })}
                  className={NESTED_INPUT_CLASS}
                />
                <HomeTimeHint className="" />
                <Toggle
                  label={t('configSections.countdown.repeatYearly')}
                  checked={ev.recurring === 'yearly'}
                  onChange={(checked) => {
                    // The whole event is replaced, so the recurring key is removed
                    // entirely rather than set to undefined.
                    set({ events: events.map((item) => (item.id === ev.id ? withYearly(item, checked) : item)) });
                  }}
                />
              </>
            )}
            {isHoliday && (
              <FieldHint>
                {t('configSections.countdown.holidayRecurringInfo', { date: ev.date.slice(0, 10) })}
              </FieldHint>
            )}
            {/* Picture: where it goes, then how it sits behind the countdown */}
            <div className="flex flex-col gap-2 border-t border-hs-border pt-2">
              <DayArtPicker
                opensOn="library"
                value={ev.backgroundImage}
                onChange={(url) => updateEvent(ev.id, url ? pictureChosen(ev, url) : pictureRemoved())}
              />
              {ev.backgroundImage && (
                <>
                  {/* Off and fixed while the countdown is on every screen; the saved choice comes back with one screen. */}
                  <Toggle
                    label={t('configSections.countdown.pictureFullscreen')}
                    checked={placed(ev).backgroundFullscreen !== false}
                    disabled={!canFillScreen}
                    description={t(canFillScreen ? 'configSections.countdown.pictureFullscreenHelp' : 'configSections.countdown.pictureOnEveryScreen')}
                    descriptionTestId="countdown-picture-fullscreen-help"
                    onChange={(on) => updateEvent(ev.id, { backgroundFullscreen: on })}
                  />
                  {fillsAllYear(placed(ev)) && (
                    <FieldHint tone="warning" data-testid="countdown-picture-all-year">
                      {t('configSections.countdown.pictureFillsAllYear')}
                    </FieldHint>
                  )}
                  {placed(ev).backgroundFullscreen !== false && (
                    <>
                      <Toggle
                        label={t('configSections.countdown.pictureOnlyNear')}
                        checked={pictureWindowDays(ev) !== undefined}
                        description={t('configSections.countdown.pictureOnlyNearHelp')}
                        onChange={(on) => updateEvent(ev.id, { backgroundFullscreenFromDays: on ? DEFAULT_PICTURE_DAYS_BEFORE : undefined })}
                      />
                      {pictureWindowDays(ev) !== undefined && (
                        <DaysBeforeInput
                          label={t('configSections.countdown.pictureDaysBefore')}
                          days={pictureWindowDays(ev) ?? DEFAULT_PICTURE_DAYS_BEFORE}
                          onDays={(days) => updateEvent(ev.id, { backgroundFullscreenFromDays: days })}
                        />
                      )}
                    </>
                  )}
                  {slidersMatter(placed(ev)) && (
                    <>
                      {placed(ev).backgroundFullscreen !== false && (
                        <FieldHint>{t('configSections.countdown.pictureSlidersHelp')}</FieldHint>
                      )}
                      <Slider
                        label={t('configSections.countdown.pictureDimming')}
                        value={Math.round((ev.backgroundDim ?? 0.4) * 100)}
                        min={0}
                        max={90}
                        step={5}
                        displayValue={`${Math.round((ev.backgroundDim ?? 0.4) * 100)}%`}
                        onChange={(v) => updateEvent(ev.id, { backgroundDim: v === 40 ? undefined : v / 100 })}
                      />
                      <Slider
                        label={t('configSections.calendarRules.artScale')}
                        value={ev.backgroundScale ?? 100}
                        min={10}
                        max={100}
                        step={2}
                        displayValue={`${ev.backgroundScale ?? 100}%`}
                        onChange={(v) => updateEvent(ev.id, { backgroundScale: v === 100 ? undefined : v })}
                      />
                      <Slider
                        label={t('configSections.calendarRules.artPositionX')}
                        value={ev.backgroundPositionX ?? 50}
                        min={0}
                        max={100}
                        step={2}
                        displayValue={`${ev.backgroundPositionX ?? 50}%`}
                        onChange={(v) => updateEvent(ev.id, { backgroundPositionX: v === 50 ? undefined : v })}
                      />
                      <Slider
                        label={t('configSections.calendarRules.artPositionY')}
                        value={ev.backgroundPositionY ?? 50}
                        min={0}
                        max={100}
                        step={2}
                        displayValue={`${ev.backgroundPositionY ?? 50}%`}
                        onChange={(v) => updateEvent(ev.id, { backgroundPositionY: v === 50 ? undefined : v })}
                      />
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })}

      {/* Holiday Picker Modal */}
      {showHolidayPicker && (
        <HolidayPickerModal
          initialCountry={c.holidayCountry}
          existingEvents={events}
          onConfirm={handleHolidayConfirm}
          onClose={() => setShowHolidayPicker(false)}
        />
      )}
    </div>
  );
}

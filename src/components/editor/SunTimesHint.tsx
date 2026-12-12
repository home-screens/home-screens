'use client';

import { useFormattingLocale, useTranslate } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { useRealClock } from '@/hooks/useTZClock';
import { formatClockMinutes } from '@/lib/clock-time';
import { hasHouseholdPlace, sunMinutesToday } from '@/lib/sun-clock';
import { settingsPlaceText } from '@/lib/settings-route';
import FieldHint from '@/components/ui/FieldHint';
import Notice from '@/components/ui/Notice';

/**
 * Under a window that names sunrise or sunset: when those are today, so the
 * words have a clock time beside them, or what is missing when the wall
 * cannot work them out. A sun time nobody can work out counts as left empty,
 * and the line says so, since the window is then wider than it reads.
 */
export default function SunTimesHint({ className }: { className?: string }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const settings = useEditorStore((s) => s.config?.settings);
  const timeFormat = useHouseholdTimeFormat(settings?.timeFormat);
  // The answer changes at midnight; a look every few minutes is plenty.
  const now = useRealClock(5 * 60_000);

  if (!hasHouseholdPlace(settings)) {
    return (
      <Notice tone="warning" size="sm" className={className} testId="sun-times-no-place">
        {t('scheduleEditor.sun.noPlace', { place: settingsPlaceText(tCore, 'location') })}
      </Notice>
    );
  }
  const sunrise = sunMinutesToday('sunrise', now);
  const sunset = sunMinutesToday('sunset', now);
  if (sunrise === null || sunset === null) {
    return <FieldHint className={className} data-testid="sun-times-none">{t('scheduleEditor.sun.noneToday')}</FieldHint>;
  }
  const clock = (minutes: number) => formatClockMinutes(minutes, timeFormat, locale);
  return (
    <FieldHint className={className} data-testid="sun-times-today">
      {t('scheduleEditor.sun.today', { sunrise: clock(sunrise), sunset: clock(sunset) })}
    </FieldHint>
  );
}

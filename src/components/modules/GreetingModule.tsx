'use client';

import { useTZClock } from '@/hooks/useTZClock';
import type { GreetingConfig, ModuleStyle } from '@/types/config';
import ModuleWrapper from './ModuleWrapper';
import { useScaledFontSize } from '@/hooks/useScaledFontSize';
import { useEventBus } from '@/hooks/useEventBus';
import type { WeatherCondition } from '@/lib/event-bus';
import { useTranslate } from '@/i18n';
import type { TranslateFn } from '@/i18n';
import { dayPartFor, type DayPart } from '@/lib/day-part';
import { greetingInk } from '@/lib/greeting-ink';
import { useFamilyData } from '@/hooks/useFamilyData';
import { isBirthdayOn } from '@/lib/family-birthdays';

interface GreetingModuleProps {
  config: GreetingConfig;
  style: ModuleStyle;
  timezone?: string;
}

/** Morning and afternoon talk about the day ahead; evening and night about the evening and the night. */
const WEATHER_KEYS: Record<DayPart, string> = {
  morning: 'greeting.weather',
  afternoon: 'greeting.weather',
  evening: 'greeting.weatherEvening',
  night: 'greeting.weatherNight',
};

function getWeatherSuffix(condition: WeatherCondition, part: DayPart, t: TranslateFn): string | null {
  const base = WEATHER_KEYS[part];
  switch (condition) {
    case 'rain':
    case 'drizzle': return t(`${base}.rain`);
    case 'snow': return t(`${base}.snow`);
    case 'thunderstorm': return t(`${base}.thunderstorm`);
    case 'clear': return t(`${base}.clear`);
    default: return null;
  }
}

export default function GreetingModule({ config, style, timezone }: GreetingModuleProps) {
  const t = useTranslate('modules');
  const now = useTZClock(timezone);
  const weather = useEventBus('weather.conditions');
  const { containerRef, scaledFontSize } = useScaledFontSize(style, 0.12);

  // No name saved greets the default; a name saved empty (the Morning
  // Dashboard template's, or one cleared in the editor) greets nobody, with
  // no comma left hanging.
  const name = (config.name ?? t('greeting.defaultName')).trim();
  const part = dayPartFor(now.getHours());
  // On the birthday of the family member this card greets, it says so all day.
  const { members } = useFamilyData();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const birthday = !!name && members.some((member) => member.birthday
    && member.name.trim().toLowerCase() === name.toLowerCase() && isBirthdayOn(member.birthday, today));
  const greeting = birthday ? t('greeting.birthday') : t(`greeting.${part}`);
  const accent = greetingInk(part, config.accentColor, style.textColor);
  const weatherAware = config.weatherAware ?? true;
  const suffix = weatherAware && weather ? getWeatherSuffix(weather.condition, part, t) : null;

  return (
    <ModuleWrapper style={style}>
      <div
        ref={containerRef}
        className="flex flex-col items-center justify-center h-full"
        style={{ fontSize: `${scaledFontSize}px` }}
      >
        <p className="text-center font-light" style={{ fontSize: '2em', color: accent }}>
          {name ? `${greeting}, ${name}` : greeting}
        </p>
        {suffix && (
          <p className="text-center font-light mt-1" style={{ fontSize: '0.8em', opacity: 0.5 }}>
            {suffix}
          </p>
        )}
      </div>
    </ModuleWrapper>
  );
}

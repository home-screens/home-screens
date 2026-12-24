'use client';

import { Fragment } from 'react';
import { CloudRain, Droplets, Wind } from 'lucide-react';
import { windUnitLabel } from '@/lib/weather/units';
import { getWeatherIcon } from '@/lib/weather-icons';
import { TEXT_OPACITY, DIVIDER, NO_VALUE } from '@/lib/constants';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { WeatherStat } from '../WeatherStat';
import { dayLabel } from './day-label';
import { useFitFontSize } from '@/hooks/useFitFontSize';
import { useTZClock } from '@/hooks/useTZClock';
import { localISODate } from '@/lib/timezone';
import { WeatherEmptyState } from './WeatherEmptyState';
import { getLocalizedConditionLabel } from './condition-label';
import { formatPrecipAmount } from '@/lib/weather/condition-sentences';
import type { WeatherViewProps } from './types';
import { ModuleTitleRow } from '../shared/ModuleTitleRow';

export default function WeatherTableView({ config, forecast, units, timezone, scaledFontSize }: WeatherViewProps) {
  const formattingLocale = useFormattingLocale();
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const tWeather = useTranslate('weather');
  const dayLabels = { today: tCore('today'), tomorrowShort: t('weather.tomorrowShort') };
  // Ticks so "Today" moves at the household's midnight, not at the next refresh.
  const todayISO = localISODate(useTZClock(timezone, 60_000));
  const days = forecast.slice(0, config.daysToShow);
  const windUnit = windUnitLabel(units);
  const showHighLow = config.showHighLow !== false;

  // A column is drawn when a day has something for it: a source that sends no
  // humidity for its days (Open-Meteo), or no chance of rain (Yr outside the
  // Nordic countries), leaves no heading over an empty strip.
  const sends = (key: 'precipProbability' | 'precipAmount' | 'humidity' | 'windSpeed') => days.some((day) => day[key] != null);
  const showChance = config.showPrecipitation !== false && sends('precipProbability');
  const showAmount = !!config.showPrecipAmount && sends('precipAmount');
  const showHumidity = !!config.showHumidity && sends('humidity');
  const showWind = !!config.showWind && sends('windSpeed');

  // Headings and numbers share the columns of one grid, so each heading stands
  // over its own numbers whichever columns are on. "Rain" covers the chance
  // and the amount together.
  const headings: { key: string; text: string; span?: number }[] = [
    { key: 'day', text: t('weather.tableHeaders.day') },
    { key: 'sky', text: '' },
    ...(showHighLow ? [{ key: 'temp', text: t('weather.tableHeaders.temp') }] : []),
    ...(showChance || showAmount ? [{ key: 'rain', text: t('weather.tableHeaders.rain'), span: showChance && showAmount ? 2 : 1 }] : []),
    ...(showHumidity ? [{ key: 'humidity', text: t('weather.tableHeaders.humidity') }] : []),
    ...(showWind ? [{ key: 'wind', text: t('weather.tableHeaders.wind') }] : []),
  ];
  const columns = headings.reduce((sum, h) => sum + (h.span ?? 1), 0);
  const missing = <span style={{ fontSize: '0.7em', opacity: TEXT_OPACITY.dim }}>{NO_VALUE}</span>;

  // The starting size follows the height alone, and every column on is wider
  // than many boxes: the wind ran off the edge.
  const { boxRef, contentRef, fontSize } = useFitFontSize(
    scaledFontSize,
    [days.length, headings.map((h) => h.key).join(','), columns, config.showTitle !== false].join('|'),
  );

  return (
    <div ref={boxRef} className="w-full h-full overflow-hidden" style={{ fontSize: `${fontSize}px` }}>
    <div ref={contentRef} className="w-full h-full flex flex-col">
      {config.showTitle !== false && <ModuleTitleRow title={t('weather.forecast')} />}
      {days.length === 0 ? (
        <WeatherEmptyState message={t('weather.noForecastData')} />
      ) : (
        <div
          className="grid flex-1 min-h-0 whitespace-nowrap"
          style={{ gridTemplateColumns: `repeat(${columns - 1}, auto) 1fr`, alignContent: 'space-around' }}
          data-testid="weather-table"
        >
          {/* The space between columns is padding inside the cells, so the
              line under the headings runs unbroken across them. */}
          {headings.map((h) => (
            <div key={h.key} className={`pb-1 ${h.key === 'day' ? '' : 'pl-3'}`} data-weather-heading={h.key} style={{ gridColumn: `span ${h.span ?? 1}`, borderBottom: `1px solid ${DIVIDER.visible}` }}>
              <span style={{ fontSize: '0.7em', opacity: TEXT_OPACITY.tertiary }}>{h.text}</span>
            </div>
          ))}

          {days.map((day) => {
            const Icon = getWeatherIcon(day.icon, config.iconSet);
            const cell = (key: string, content: React.ReactNode) => (
              <div className={`flex items-center ${key === 'day' ? '' : 'pl-3'}`} data-weather-cell={key} style={{ fontSize: '0.85em' }}>{content}</div>
            );
            return (
              <Fragment key={day.date}>
                {cell('day', <span style={{ fontSize: '0.9em', opacity: TEXT_OPACITY.secondary }}>{dayLabel(day.date, todayISO, formattingLocale, dayLabels, config.showRelativeDayLabels !== false)}</span>)}
                {cell('sky', <Icon size="1.4em" strokeWidth={1.5} className="shrink-0" aria-label={getLocalizedConditionLabel(day.icon, tWeather)} role="img" />)}
                {showHighLow && cell('temp', (
                  <div className="flex gap-1">
                    <span className="font-medium">{Math.round(day.high)}&deg;</span>
                    <span style={{ opacity: TEXT_OPACITY.dim }}>{Math.round(day.low)}&deg;</span>
                  </div>
                ))}
                {showChance && cell('chance', day.precipProbability != null ? <WeatherStat icon={CloudRain} value={day.precipProbability} unit="%" visible /> : missing)}
                {showAmount && cell('amount', day.precipAmount != null
                  ? <span style={{ fontSize: '0.7em', opacity: TEXT_OPACITY.tertiary }} data-testid="weather-precip-amount">{formatPrecipAmount(day.precipAmount, units, formattingLocale)}</span>
                  : missing)}
                {showHumidity && cell('humidity', day.humidity != null ? <WeatherStat icon={Droplets} value={day.humidity} unit="%" visible /> : missing)}
                {showWind && cell('wind', day.windSpeed != null ? <WeatherStat icon={Wind} value={day.windSpeed} unit={` ${windUnit}`} visible /> : missing)}
              </Fragment>
            );
          })}
        </div>
      )}
    </div>
    </div>
  );
}

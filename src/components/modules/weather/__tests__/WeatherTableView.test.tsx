// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { ForecastDay } from '@/lib/weather';
import type { WeatherConfig } from '@/types/config';
import WeatherTableView from '../WeatherTableView';
import { renderView, viewProps, WEEK } from './view-test-helpers';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-15T19:10:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** What stands under each heading, first day, by walking the grid the way the browser fills it. */
function underHeadings(): Record<string, string> {
  const cells = [...screen.getByTestId('weather-table').children] as HTMLElement[];
  const headings = cells.filter((c) => c.dataset.weatherHeading);
  const row = cells.slice(headings.length);
  const out: Record<string, string> = {};
  let column = 0;
  for (const h of headings) {
    const span = Number(/span (\d)/.exec(h.style.gridColumn)?.[1] ?? 1);
    const text = row.slice(column, column + span).map((c) => c.textContent).join(' ').trim();
    if (h.textContent) out[h.textContent] = text;
    column += span;
  }
  return out;
}

const days = (over: Partial<ForecastDay>) => WEEK.map((d) => ({ ...d, precipAmount: 0.4, humidity: 71, ...over }));
const show = (forecast: ForecastDay[], config: Partial<WeatherConfig> = {}) =>
  renderView(<WeatherTableView {...viewProps({ forecast }, { showPrecipAmount: true, showHumidity: true, showWind: true, ...config })} />);

describe('WeatherTableView', () => {
  it('puts every number under its own heading with the rain amount on', () => {
    show(days({}));
    expect(underHeadings()).toEqual({ Day: 'Today', Temp: '58°41°', Rain: '10% 0.4 in', Hum: '71%', Wind: '9 mph' });
  });

  it('drops the heading of a figure the source never sends', () => {
    show(days({ humidity: undefined }));
    expect(underHeadings()).toEqual({ Day: 'Today', Temp: '58°41°', Rain: '10% 0.4 in', Wind: '9 mph' });
    cleanup();
    show(days({ precipProbability: undefined, precipAmount: undefined }));
    expect(underHeadings()).toEqual({ Day: 'Today', Temp: '58°41°', Hum: '71%', Wind: '9 mph' });
  });

  it('keeps the amount under Rain without a chance beside it', () => {
    show(days({ precipProbability: undefined }));
    expect(underHeadings()).toMatchObject({ Rain: '0.4 in', Hum: '71%' });
    cleanup();
    show(days({}), { showPrecipitation: false });
    expect(underHeadings()).toMatchObject({ Rain: '0.4 in', Hum: '71%' });
  });

  it('marks one missing figure in its place, so the rest stay put', () => {
    const forecast = days({});
    forecast[0] = { ...forecast[0], precipProbability: undefined };
    show(forecast);
    expect(underHeadings()).toMatchObject({ Rain: '\u2013 0.4 in', Hum: '71%', Wind: '9 mph' });
  });
});

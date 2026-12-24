// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { WeatherView } from '@/types/config';
import WeatherCombinedView from '../WeatherCombinedView';
import WeatherCompactView from '../WeatherCompactView';
import WeatherCurrentView from '../WeatherCurrentView';
import WeatherDailyView from '../WeatherDailyView';
import WeatherHourlyView from '../WeatherHourlyView';
import WeatherNarrativeView from '../WeatherNarrativeView';
import WeatherRibbonView from '../WeatherRibbonView';
import WeatherTableView from '../WeatherTableView';
import WeatherTimelineView from '../WeatherTimelineView';
import WeatherWeekView from '../WeatherWeekView';
import { hourlyRun, renderView, stubBox, viewProps, WEEK } from './view-test-helpers';

/**
 * Yr sends no chance of rain outside the Nordic countries. No view may turn
 * that into a number, nor keep a heading, legend or band for it.
 */
const VIEWS: [WeatherView, React.ComponentType<Parameters<typeof WeatherWeekView>[0]>][] = [
  ['current', WeatherCurrentView], ['hourly', WeatherHourlyView], ['daily', WeatherDailyView],
  ['combined', WeatherCombinedView], ['compact', WeatherCompactView], ['table', WeatherTableView],
  ['narrative', WeatherNarrativeView], ['week', WeatherWeekView], ['timeline', WeatherTimelineView],
  ['ribbon', WeatherRibbonView],
];
const withoutChance = {
  hourly: hourlyRun().map((h) => ({ ...h, icon: 'cloud-rain', precipProbability: undefined })),
  forecast: WEEK.map((d) => ({ ...d, icon: 'cloud-rain', precipProbability: undefined })),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-15T19:10:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each([[640, 360], [500, 800]])('without a chance of rain, in a %d x %d box', (width, height) => {
  it.each(VIEWS)('%s shows no percentage, legend or rain heading', (view, View) => {
    stubBox(width, height);
    const { container } = renderView(<View {...viewProps(withoutChance, { view })} />);
    expect(container.textContent).toContain('58');
    expect(container.textContent).not.toMatch(/undefined|NaN/);
    // A hidden "0%" keeps its place in the week's rows, as a dry day's does.
    const seen = [...container.querySelectorAll<HTMLElement>('*')]
      .filter((el) => /%/.test(el.textContent ?? '') && el.children.length <= 1 && !el.closest('[style*="visibility: hidden"]'));
    expect(seen).toEqual([]);
    expect(screen.queryByText(/chance of rain|chance of precip/i)).toBeNull();
    expect(screen.queryByText('Rain')).toBeNull();
  });
});

it.each([['hourly', WeatherHourlyView], ['combined', WeatherCombinedView]] as const)('%s keeps an hour without a chance level with its neighbours', (view, View) => {
  stubBox(640, 360);
  const hourly = hourlyRun().map((h, i) => ({ ...h, precipProbability: i % 2 ? undefined : 40 }));
  renderView(<View {...viewProps({ hourly }, { view })} />);
  const lines = screen.getAllByTestId('weather-hour').map((column) => column.children.length);
  expect(lines.length).toBeGreaterThan(2);
  expect(new Set(lines).size).toBe(1);
});

it('keeps the legend and the band for a dry forecast, which is a real 0%', () => {
  stubBox(640, 360);
  const { container } = renderView(<WeatherTimelineView {...viewProps({ hourly: hourlyRun().map((h) => ({ ...h, precipProbability: 0 })) })} />);
  expect(container.querySelector('.lucide-droplet')).toBeTruthy();
});

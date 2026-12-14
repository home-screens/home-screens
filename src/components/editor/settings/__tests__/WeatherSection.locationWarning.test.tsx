// @vitest-environment jsdom

/**
 * With no town saved, the Weather page says where the town is really set:
 * the Location & language page, named the way the sidebar names it.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/hooks/useSecretStatus', () => ({
  useSecretStatus: () => ({ status: {}, loading: true, refetch: vi.fn() }),
}));

import WeatherSection from '../WeatherSection';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';
import deDEEditor from '@/translations/de-DE/editor.json';
import deDECore from '@/translations/de-DE/core.json';

const values = (lat: string, lon: string) => ({ provider: 'open-meteo', units: 'metric', lat, lon, radarServerUrl: '' });

describe('WeatherSection with no town saved', () => {
  afterEach(() => cleanup());

  it('points to the page where the town is set', () => {
    render(
      <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
        <WeatherSection values={values('0', '0')} onChange={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByTestId('weather-location-warning').textContent).toBe(
      'Weather needs to know where you live. Set your town under Settings > Location & language.',
    );
    expect(document.body.textContent).not.toContain('Detect');
  });

  it("names the page in the household's language", () => {
    render(
      <I18nProvider locale="de-DE" blob={{ editor: deDEEditor, core: deDECore }}>
        <WeatherSection values={values('0', '0')} onChange={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByTestId('weather-location-warning').textContent).toContain('Einstellungen > Standort & Sprache');
  });

  it('says nothing once a town is saved', () => {
    render(
      <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
        <WeatherSection values={values('44.7133', '-93.4227')} onChange={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.queryByTestId('weather-location-warning')).toBeNull();
  });
});

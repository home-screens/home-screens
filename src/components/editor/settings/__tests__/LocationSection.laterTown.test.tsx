// @vitest-environment jsdom

/**
 * A home's first town fills its zone and units. A later town changes neither
 * by itself: a parent who corrects a wrong first town ("London", then
 * "London, Ontario") is told what still belongs to the old one, offered the
 * new town's zone and units one click each, and the line goes away once they
 * match or the parent keeps theirs. The help under the zone says the same
 * whenever the saved town keeps a different clock.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { useState } from 'react';

const mocks = vi.hoisted(() => ({ editorFetch: vi.fn() }));

vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch }));

import LocationSection from '../LocationSection';
import type { WeatherUnits } from '@/lib/weather-units';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

function json(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

interface Town {
  latitude: number;
  longitude: number;
  displayName: string;
  timezone?: string;
  countryCode?: string;
}

const LONDON_ONTARIO: Town = { latitude: 42.9849, longitude: -81.2453, displayName: 'London, Ontario, CA', timezone: 'America/Toronto', countryCode: 'CA' };
const GREATER_LONDON: Town = { latitude: 51.5074, longitude: -0.1278, displayName: 'Greater London, England, GB', timezone: 'Europe/London', countryCode: 'GB' };

/** The town search answers `town`; the saved place's own zone is `savedPlaceZone`. */
function mockHub(town: Town, savedPlaceZone: string | null = null) {
  mocks.editorFetch.mockImplementation(async (url: string) => {
    if (url === '/api/time') return json(200, { iso: new Date().toISOString(), timezone: 'UTC' });
    if (url.startsWith('/api/geocode?q=')) return json(200, town);
    if (url.startsWith('/api/geocode?lat=')) {
      return savedPlaceZone ? json(200, { timezone: savedPlaceZone }) : json(404, { error: 'Time zone not found' });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
}

interface Saved {
  lat: string;
  lon: string;
  locationName: string | null;
  timezone: string;
  units: string;
}

/** The page as the Settings form drives it: every change is saved and read back. */
function renderPage(initial: Saved) {
  const changes: Array<Partial<Saved>> = [];
  const unitChanges: WeatherUnits[] = [];
  function Page() {
    const [saved, setSaved] = useState(initial);
    return (
      <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
        <LocationSection
          values={saved}
          onChange={(updates) => {
            changes.push(updates);
            setSaved((s) => ({ ...s, ...updates }));
          }}
          units={saved.units}
          onUnitsChange={(units) => {
            unitChanges.push(units);
            setSaved((s) => ({ ...s, units }));
          }}
        />
      </I18nProvider>
    );
  }
  render(<Page />);
  return { changes, unitChanges };
}

async function lookUp(query: string, found: string) {
  fireEvent.change(screen.getByLabelText('Your town or zip code'), { target: { value: query } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
  });
  await waitFor(() => expect(screen.getByText(new RegExp(`^Found ${found}\\.`))).toBeTruthy());
}

const townLine = () => screen.queryByTestId('location-town-differs');
const zoneHelp = () => screen.getByTestId('timezone-help');

describe('LocationSection and a later town', () => {
  beforeEach(() => {
    mocks.editorFetch.mockReset();
  });
  afterEach(() => cleanup());

  it("says a corrected town is on another clock, and changes nothing by itself", async () => {
    mockHub(LONDON_ONTARIO, 'Europe/London');
    const { changes, unitChanges } = renderPage({
      lat: '51.5074', lon: '-0.1278', locationName: 'Greater London, England, GB', timezone: 'Europe/London', units: 'metric',
    });
    await lookUp('London, Ontario', 'London, Ontario, CA');
    for (const update of changes) expect(update).not.toHaveProperty('timezone');
    expect(unitChanges).toEqual([]);
    expect(townLine()!.textContent).toContain('This town is on Toronto time, but your screens are on London time.');
    // Both use °C, so only the zone is offered.
    expect(screen.queryByRole('button', { name: /^Use °/ })).toBeNull();
    // The help under the zone stops calling it the usual case.
    expect(zoneHelp().textContent).toBe(
      'Your town is on Toronto time, not the time zone above. Change it unless your home keeps a different time on purpose.',
    );
  });

  it("sets the town's zone in one click, and the line goes away once it matches", async () => {
    mockHub(LONDON_ONTARIO, 'Europe/London');
    const { changes } = renderPage({
      lat: '51.5074', lon: '-0.1278', locationName: 'Greater London, England, GB', timezone: 'Europe/London', units: 'metric',
    });
    await lookUp('London, Ontario', 'London, Ontario, CA');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use Toronto time' }));
    });
    expect(changes).toContainEqual({ timezone: 'America/Toronto' });
    expect(townLine()).toBeNull();
    expect(zoneHelp().textContent).toBe('Usually the same as your town. Change it only if your home keeps a different time.');
  });

  it('offers the zone and the units one click each when both belong to the old town', async () => {
    mockHub(GREATER_LONDON, 'America/New_York');
    const { changes, unitChanges } = renderPage({
      lat: '37.5407', lon: '-77.4360', locationName: 'Richmond, Virginia, US', timezone: 'America/New_York', units: 'imperial',
    });
    await lookUp('Richmond, London', 'Greater London, England, GB');
    expect(townLine()!.textContent).toContain(
      'This town is on London time and usually uses °C, but your screens are on New York time and your weather shows °F.',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use °C' }));
    });
    expect(unitChanges).toEqual(['metric']);
    // The zone is still offered on its own.
    expect(townLine()!.textContent).toContain('This town is on London time, but your screens are on New York time.');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use London time' }));
    });
    expect(changes).toContainEqual({ timezone: 'Europe/London' });
    expect(townLine()).toBeNull();
  });

  it('keeps what is saved when the parent says so', async () => {
    mockHub(GREATER_LONDON, 'America/New_York');
    const { changes, unitChanges } = renderPage({
      lat: '37.5407', lon: '-77.4360', locationName: 'Richmond, Virginia, US', timezone: 'America/New_York', units: 'imperial',
    });
    await lookUp('Richmond, London', 'Greater London, England, GB');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Keep as it is' }));
    });
    expect(townLine()).toBeNull();
    for (const update of changes) expect(update).not.toHaveProperty('timezone');
    expect(unitChanges).toEqual([]);
  });

  it('says nothing when the later town matches what is saved', async () => {
    mockHub(GREATER_LONDON, 'Europe/London');
    renderPage({
      lat: '51.5', lon: '-0.12', locationName: 'London, England, GB', timezone: 'Europe/London', units: 'metric',
    });
    await lookUp('London', 'Greater London, England, GB');
    expect(townLine()).toBeNull();
  });

  it("fills a home's first town as before, with nothing left to offer", async () => {
    mockHub(GREATER_LONDON);
    const { changes, unitChanges } = renderPage({ lat: '', lon: '', locationName: null, timezone: '', units: 'imperial' });
    await lookUp('London', 'Greater London, England, GB');
    expect(changes).toContainEqual(expect.objectContaining({ timezone: 'Europe/London' }));
    expect(unitChanges).toEqual(['metric']);
    expect(townLine()).toBeNull();
  });

  it('tells a saved town on another clock apart from one on the same clock when the page opens', async () => {
    mockHub(GREATER_LONDON, 'Europe/Paris');
    renderPage({ lat: '48.8566', lon: '2.3522', locationName: 'Paris, FR', timezone: 'Europe/Berlin', units: 'metric' });
    await waitFor(() => expect(mocks.editorFetch).toHaveBeenCalledWith('/api/geocode?lat=48.8566&lon=2.3522'));
    // Let the answer land before reading the help.
    const answer = mocks.editorFetch.mock.results.find((_, i) => String(mocks.editorFetch.mock.calls[i][0]).startsWith('/api/geocode?lat='));
    await act(async () => {
      await (await answer!.value).json();
    });
    // Paris and Berlin keep one clock all year: the usual help stays.
    expect(zoneHelp().textContent).toBe('Usually the same as your town. Change it only if your home keeps a different time.');
    cleanup();

    mockHub(GREATER_LONDON, 'America/Toronto');
    renderPage({ lat: '42.9849', lon: '-81.2453', locationName: 'London, Ontario, CA', timezone: 'Europe/London', units: 'metric' });
    await waitFor(() => expect(zoneHelp().textContent).toContain('Your town is on Toronto time, not the time zone above.'));
  });
});

// @vitest-environment jsdom

/**
 * A new install starts on °F and mph. A home's first town brings its
 * country's units with it and says so; a home that already has a town keeps
 * the units it chose (`LocationSection.laterTown.test.tsx` covers what it is
 * offered instead), and a lookup that names no country changes nothing.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ editorFetch: vi.fn() }));

vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch }));

import LocationSection from '../LocationSection';
import { I18nProvider } from '@/i18n/provider';
import enUSEditor from '@/translations/en-US/editor.json';
import enUSCore from '@/translations/en-US/core.json';

function json(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function mockGeocode(extra: Record<string, unknown>) {
  mocks.editorFetch.mockImplementation(async (url: string) => {
    if (url === '/api/time') return json(200, { iso: new Date().toISOString(), timezone: 'UTC' });
    if (url.startsWith('/api/geocode?q=') || url === '/api/geocode?detect=ip') {
      return json(200, { latitude: 55.6761, longitude: 12.5683, displayName: 'Copenhagen, DK', timezone: 'Europe/Copenhagen', ...extra });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
}

function renderSection(units: string, place: { lat: string; lon: string } = { lat: '0', lon: '0' }) {
  const onUnitsChange = vi.fn();
  render(
    <I18nProvider locale="en-US" blob={{ editor: enUSEditor, core: enUSCore }}>
      <LocationSection
        values={{ locationName: null, timezone: 'Europe/Copenhagen', ...place }}
        onChange={vi.fn()}
        units={units}
        onUnitsChange={onUnitsChange}
      />
    </I18nProvider>,
  );
  return onUnitsChange;
}

async function lookUp() {
  fireEvent.change(screen.getByLabelText('Your town or zip code'), { target: { value: 'Copenhagen' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
  });
  await waitFor(() => expect(screen.getByText(/^Found Copenhagen, DK\./)).toBeTruthy());
}

const unitsLine = () => screen.queryByTestId('location-units-set');

describe("LocationSection and a home's first town", () => {
  beforeEach(() => {
    mocks.editorFetch.mockReset();
  });
  afterEach(() => cleanup());

  it('switches a new home outside the US to °C and says where to change it', async () => {
    mockGeocode({ countryCode: 'DK' });
    const onUnitsChange = renderSection('imperial');
    await lookUp();
    expect(onUnitsChange).toHaveBeenCalledWith('metric');
    expect(unitsLine()!.textContent!.trim()).toBe('Temperatures in °C. Change it under Settings > Weather.');
  });

  it('does the same for the internet location', async () => {
    mockGeocode({ countryCode: 'DK' });
    const onUnitsChange = renderSection('imperial', { lat: '', lon: '' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use my internet location' }));
    });
    await waitFor(() => expect(onUnitsChange).toHaveBeenCalledWith('metric'));
    expect(unitsLine()).not.toBeNull();
  });

  it('leaves a new home in the US alone and says nothing', async () => {
    mockGeocode({ countryCode: 'US' });
    const onUnitsChange = renderSection('imperial');
    await lookUp();
    expect(onUnitsChange).not.toHaveBeenCalled();
    expect(unitsLine()).toBeNull();
  });

  it('never changes the units of a home that already has a town', async () => {
    mockGeocode({ countryCode: 'DK' });
    const onUnitsChange = renderSection('imperial', { lat: '44.7133', lon: '-93.4227' });
    await lookUp();
    expect(onUnitsChange).not.toHaveBeenCalled();
    expect(unitsLine()).toBeNull();
  });

  it('changes nothing when the lookup names no country', async () => {
    mockGeocode({});
    const onUnitsChange = renderSection('imperial');
    await lookUp();
    expect(onUnitsChange).not.toHaveBeenCalled();
    expect(unitsLine()).toBeNull();
  });
});
